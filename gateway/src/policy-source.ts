/**
 * Chooses the policy a request is checked against (#788 S6): the highest revision among
 *
 *   1. the deployed `policy.json`,
 *   2. the last bundle this deployment accepted, saved in the quota Durable Object,
 *   3. the bundle in KV under `policy:active`.
 *
 * KV alone could widen access: if a bundle that removed a source is deleted, damaged or
 * replaced by an older one, a new isolate would fall back to a `policy.json` that still lists
 * that source. So a bundle is saved in the Durable Object before it is used, and only a
 * higher revision replaces it. When the saved bundle cannot be read, a new isolate refuses
 * requests and a running one keeps what it has.
 *
 * Both are read at most every 60 s per isolate.
 */
import type { KvNamespaceLike } from './kill-switch.ts';
import {
  createPolicyRegistry,
  resolveTrustRoot,
  type PolicyRegistry,
  type TrustRoot,
} from './policy-artifact.ts';
import {
  isPolicyRevision,
  samePolicyContent,
  verifyPolicyBundle,
  type PolicyChannel,
  type VerifiedBundle,
} from './policy-bundle.ts';

const POLICY_KEY = 'policy:active';
const POLICY_CACHE_MS = 60_000;
/** Two isolates may save at the same moment; the loser reads again. */
const SAVE_ATTEMPTS = 3;

/** Only a deploy or a `GATEWAY_TRUST_ROOT` change gives a saved bundle one of these. */
const RETIRED_KEY_REASONS: ReadonlySet<string> = new Set([
  'key_not_allowed',
  'key_revoked',
  'key_unknown',
]);

export interface SavedBundle {
  readonly bundle: string | null;
  /** Changes on every save, so a save cannot overwrite one it has not seen. */
  readonly version: number;
}

export interface PolicyStore {
  read(): Promise<SavedBundle>;
  /** False when another isolate saved first. */
  save(bundle: string, expectedVersion: number): Promise<boolean>;
}

export interface ActivePolicy {
  readonly registry: PolicyRegistry;
  readonly origin: 'deployed' | 'bundle' | 'unavailable';
  readonly revision: number | null;
  /** Why the bundle in KV is not used, if it is not. */
  readonly rejected: string | null;
}

export interface PolicySourceOptions {
  readonly deployed: unknown;
  readonly trustRootOverride?: unknown;
  readonly channel: PolicyChannel;
  readonly kv: KvNamespaceLike | undefined;
  readonly store: PolicyStore;
  readonly now: () => number;
  readonly log?: ((event: Record<string, unknown>) => void) | undefined;
}

export interface PolicySource {
  readonly channel: PolicyChannel;
  current(): Promise<ActivePolicy>;
}

const EMPTY_TRUST_ROOT = { keys: [], revokedKeys: [], revokedDigests: [] };

export function createPolicySource(options: PolicySourceOptions): PolicySource {
  const { channel, kv, store, now, log } = options;
  const artifact: Readonly<Record<string, unknown>> =
    typeof options.deployed === 'object' && options.deployed !== null
      ? { ...options.deployed }
      : {};
  const deployedRevision = isPolicyRevision(artifact['revision']) ? artifact['revision'] : null;
  const bundleKeys = Array.isArray(artifact['bundleKeys'])
    ? artifact['bundleKeys'].filter((id): id is string => typeof id === 'string')
    : [];
  const deployed: ActivePolicy = {
    registry: createPolicyRegistry(options.deployed, {
      ...(options.trustRootOverride !== undefined
        ? { trustRootOverride: options.trustRootOverride }
        : {}),
      nowMs: now(),
    }),
    origin: 'deployed',
    revision: deployedRevision,
    rejected: null,
  };
  const unavailable: ActivePolicy = {
    registry: createPolicyRegistry(undefined),
    origin: 'unavailable',
    revision: null,
    rejected: null,
  };
  // Without a usable trust root no signature verifies, so every bundle is refused.
  const trustRoot = resolveTrustRoot(artifact, options.trustRootOverride).then((root) =>
    root.ok ? root.value : EMPTY_TRUST_ROOT,
  );

  let active: ActivePolicy | null = null;
  let readAt = 0;
  let inflight: Promise<ActivePolicy> | null = null;
  /** The saved bundle rarely changes; checking it again every minute would cost CPU. */
  let lastSaved: { readonly raw: string; readonly result: VerifiedBundle } | null = null;
  /** The same for a bundle in KV that is not used, under the keys it was checked with. */
  let lastUnused: {
    readonly raw: string;
    readonly trustRoot: TrustRoot;
    readonly rejected: string | null;
  } | null = null;

  async function verifySaved(raw: string): Promise<VerifiedBundle> {
    if (lastSaved?.raw === raw) return lastSaved.result;
    const result = await verifyPolicyBundle(raw, {
      channel,
      trustRoot: await trustRoot,
      bundleKeys,
      nowMs: now(),
    });
    lastSaved = { raw, result };
    return result;
  }

  async function readKv(): Promise<{ readonly raw: string | null; readonly failed: boolean }> {
    try {
      return { raw: (await kv?.get(POLICY_KEY)) ?? null, failed: false };
    } catch {
      return { raw: null, failed: true };
    }
  }

  /** The policy to use when KV offers nothing better, and what a new bundle has to beat. */
  async function baseline(saved: string | null) {
    const root = await trustRoot;
    const fromDeploy = { policy: deployed, floor: deployedRevision ?? 0, trustRoot: root };
    if (saved === null) return fromDeploy;
    const result = await verifySaved(saved);
    if (result.ok) {
      if (result.revision <= fromDeploy.floor) return fromDeploy;
      const { registry, revision } = result;
      const policy: ActivePolicy = { registry, origin: 'bundle', revision, rejected: null };
      return { policy, floor: revision, trustRoot: result.trustRoot };
    }
    if (RETIRED_KEY_REASONS.has(result.reason)) return fromDeploy;
    log?.({ event: 'policy_saved_unusable', reason: result.reason });
    const floor = Math.max(fromDeploy.floor, result.revision ?? 0);
    return { policy: unavailable, floor, trustRoot: root };
  }

  async function load(): Promise<ActivePolicy> {
    const [firstSaved, offered] = await Promise.all([store.read(), readKv()]);
    let saved = firstSaved;
    for (let attempt = 0; attempt < SAVE_ATTEMPTS; attempt += 1) {
      const base = await baseline(saved.bundle);
      const root = base.trustRoot;
      const refuse = (reason: string): ActivePolicy => {
        log?.({ event: 'policy_rejected', reason, using: base.policy.revision });
        return { ...base.policy, rejected: reason };
      };
      if (offered.failed) return refuse('kv_unavailable');
      const { raw } = offered;
      if (raw === null) return base.policy;
      if (raw === saved.bundle) {
        const result = await verifySaved(raw);
        return result.ok ? base.policy : refuse(result.reason);
      }
      if (lastUnused?.raw === raw && lastUnused.trustRoot === root) {
        return lastUnused.rejected === null ? base.policy : refuse(lastUnused.rejected);
      }
      const candidate = await verifyPolicyBundle(raw, {
        channel,
        trustRoot: root,
        bundleKeys,
        nowMs: now(),
      });
      if (!candidate.ok) {
        // Time alone can make this one valid, so it is checked again.
        if (candidate.reason !== 'key_not_yet_valid') {
          lastUnused = { raw, trustRoot: root, rejected: candidate.reason };
        }
        return refuse(candidate.reason);
      }
      if (candidate.revision <= base.floor) {
        // After a deploy, KV often still holds the bundle that `policy.json` was signed with.
        const isDeployed =
          base.policy.origin === 'deployed' &&
          candidate.revision === deployedRevision &&
          samePolicyContent(candidate.content, artifact);
        lastUnused = { raw, trustRoot: root, rejected: isDeployed ? null : 'older' };
        return isDeployed ? base.policy : refuse('older');
      }
      if (await store.save(raw, saved.version)) {
        log?.({ event: 'policy_applied', channel, revision: candidate.revision });
        // Checked with the deployed keys alone, as `verifySaved` would.
        if (root === (await trustRoot)) lastSaved = { raw, result: candidate };
        const { registry, revision } = candidate;
        return { registry, origin: 'bundle', revision, rejected: null };
      }
      saved = await store.read();
    }
    throw new Error('the saved policy kept changing');
  }

  async function refresh(): Promise<ActivePolicy> {
    const startedAt = now();
    try {
      active = await load();
      readAt = startedAt;
      return active;
    } catch (error) {
      // The next request tries again.
      const reason = error instanceof Error ? error.message : 'unknown';
      log?.({ event: 'policy_store_unavailable', reason });
      return active ?? unavailable;
    }
  }

  return {
    channel,
    current() {
      if (active !== null && now() - readAt < POLICY_CACHE_MS) return Promise.resolve(active);
      inflight ??= refresh().finally(() => {
        inflight = null;
      });
      return inflight;
    },
  };
}

/**
 * The signed policy bundle (#788 S6): the entries of `policy.json` in one document that the
 * owner signs offline with the gateway key and stores in KV, so a new source needs no deploy.
 *
 * The signature covers every field, including the channel, so a nightly bundle cannot be
 * replayed on the production Worker. A bundle carries no public keys: only the deployed
 * policy (and `GATEWAY_TRUST_ROOT`) says which keys count, and its `bundleKeys` says which of
 * them may sign a bundle.
 */
import { canonicalDocumentText } from './canonical.ts';
import { createPolicyRegistry, type PolicyRegistry, type TrustRoot } from './policy-artifact.ts';
import {
  CATALOG_TRUST_FORMAT_VERSION,
  domainSigningText,
  mergeTrustRoots,
  parseTrustRoot,
  verifyTrustedSignature,
} from './signatures.ts';

const POLICY_BUNDLE_SIGNING_DOMAIN = 'mangaverse.gateway-policy.v1';
export const MAX_POLICY_BUNDLE_LENGTH = 512 * 1024;

export type PolicyChannel = 'stable' | 'nightly';

export interface PolicyBundle {
  readonly policyVersion: number;
  readonly minimumClientVersion: number;
  readonly channel: PolicyChannel;
  readonly revision: number;
  readonly keyId: string;
  readonly revokedKeys?: readonly string[];
  readonly revokedDigests?: readonly string[];
  readonly entries: readonly unknown[];
  readonly signature: string;
}

export interface BundleTrust {
  readonly channel: PolicyChannel;
  readonly trustRoot: TrustRoot;
  /** Key ids that may sign a bundle. */
  readonly bundleKeys: readonly string[];
  readonly nowMs: number;
}

export type VerifiedBundle =
  | {
      readonly ok: true;
      readonly revision: number;
      /** The deployed keys plus this bundle's own revocations. */
      readonly trustRoot: TrustRoot;
      readonly registry: PolicyRegistry;
      /** The signed fields, to compare with another policy. */
      readonly content: Readonly<Record<string, unknown>>;
    }
  | { readonly ok: false; readonly reason: string; readonly revision?: number };

const REQUIRED_FIELDS = [
  'policyVersion',
  'minimumClientVersion',
  'channel',
  'revision',
  'keyId',
  'entries',
  'signature',
] as const;
const FIELDS: ReadonlySet<string> = new Set([...REQUIRED_FIELDS, 'revokedKeys', 'revokedDigests']);

/** Missing or unknown means `stable`, so a typo never opens nightly sources in production. */
export function policyChannel(raw: string | undefined): PolicyChannel {
  return raw === 'nightly' ? 'nightly' : 'stable';
}

export function isPolicyRevision(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 1;
}

/** True when two policies decide every request alike, whatever their revision or keys. */
export function samePolicyContent(
  left: Readonly<Record<string, unknown>>,
  right: Readonly<Record<string, unknown>>,
): boolean {
  const text = (policy: Readonly<Record<string, unknown>>): string =>
    canonicalDocumentText([
      policy['policyVersion'],
      policy['minimumClientVersion'],
      policy['revokedKeys'] ?? [],
      policy['revokedDigests'] ?? [],
      policy['entries'],
    ]);
  return text(left) === text(right);
}

function bundleSigningBytes(bundle: Readonly<Record<string, unknown>>): Uint8Array {
  const { signature: _signature, ...signed } = bundle;
  return new TextEncoder().encode(domainSigningText(POLICY_BUNDLE_SIGNING_DOMAIN, signed));
}

/** Used by `scripts/gateway-policy.mjs` and the tests; the Worker never holds a private key. */
export async function signPolicyBundle(
  bundle: Omit<PolicyBundle, 'signature'>,
  sign: (bytes: Uint8Array) => Promise<string> | string,
): Promise<PolicyBundle> {
  return { ...bundle, signature: await sign(bundleSigningBytes({ ...bundle })) };
}

function parseBundle(raw: string): Readonly<Record<string, unknown>> | undefined {
  try {
    const value: unknown = JSON.parse(raw);
    return typeof value === 'object' && value !== null && !Array.isArray(value)
      ? { ...value }
      : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Verifies one bundle text. Nothing in it is used before the signature is checked. The registry
 * checks each entry before its first use, and drops a bad one on its own, as in the deployed policy.
 */
export async function verifyPolicyBundle(raw: string, trust: BundleTrust): Promise<VerifiedBundle> {
  if (raw.length > MAX_POLICY_BUNDLE_LENGTH) return { ok: false, reason: 'too_large' };
  const bundle = parseBundle(raw);
  if (bundle === undefined) return { ok: false, reason: 'malformed' };
  const { keyId, revision, signature } = bundle;
  const revocations = parseTrustRoot({
    formatVersion: CATALOG_TRUST_FORMAT_VERSION,
    keys: [],
    revokedKeys: bundle['revokedKeys'],
    revokedDigests: bundle['revokedDigests'],
  });
  if (
    REQUIRED_FIELDS.some((name) => bundle[name] === undefined) ||
    Object.keys(bundle).some((name) => !FIELDS.has(name)) ||
    typeof keyId !== 'string' ||
    typeof signature !== 'string' ||
    !isPolicyRevision(revision) ||
    !revocations.ok
  ) {
    return { ok: false, reason: 'fields' };
  }
  if (!trust.bundleKeys.includes(keyId)) return { ok: false, reason: 'key_not_allowed' };

  let bytes: Uint8Array;
  try {
    bytes = bundleSigningBytes(bundle);
  } catch {
    // Nested too deeply to write out again.
    return { ok: false, reason: 'malformed' };
  }
  const signed = await verifyTrustedSignature(
    { keyId, signature, bytes },
    trust.trustRoot,
    trust.nowMs,
  );
  if (!signed.ok) return { ok: false, reason: signed.reason, revision };
  if (bundle['channel'] !== trust.channel) return { ok: false, reason: 'channel', revision };

  const trustRoot = mergeTrustRoots(trust.trustRoot, revocations.value);
  const registry = createPolicyRegistry(
    {
      policyVersion: bundle['policyVersion'],
      minimumClientVersion: bundle['minimumClientVersion'],
      entries: bundle['entries'],
    },
    { trustRoot, nowMs: trust.nowMs },
  );
  const { fatal } = await registry.header();
  if (fatal !== undefined) return { ok: false, reason: fatal, revision };
  return { ok: true, revision, trustRoot, registry, content: bundle };
}

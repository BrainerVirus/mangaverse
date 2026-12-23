/**
 * The owner policy artifact runtime (proposal §4 Gateway v2 item 1, S14a).
 *
 * The committed `gateway/policy.json` is the reviewable deployment file. At
 * first use the registry compiles every entry's reviewed descriptor document,
 * re-computes its canonical SHA-256 digest and refuses an entry whose digest,
 * provider/version identity or plan shape does not verify. A request resolves
 * only through an active, verified entry; an unknown provider/version/digest,
 * a forged digest or an unverifiable policy fails closed with a typed error and
 * never reaches an upstream fetch.
 */
import { documentDigest } from './canonical.ts';
import {
  CATALOG_TRUST_FORMAT_VERSION,
  DESCRIPTOR_FORMAT_VERSION,
  mergeTrustRoots,
  parseTrustRoot,
  verifyGatewayDescriptor,
} from './signatures.ts';
import {
  compileReviewedDocument,
  validatePlanIntent,
  type CompiledDocument,
  type CompiledOperationPlan,
  type PlanConstraint,
  type RequestIntent,
} from './plan.ts';

export interface PolicyEntryInput {
  readonly providerId?: unknown;
  readonly version?: unknown;
  readonly revision?: unknown;
  readonly digest?: unknown;
  readonly publisherId?: unknown;
  readonly keyId?: unknown;
  readonly signature?: unknown;
  readonly enabled?: unknown;
  readonly validFrom?: unknown;
  readonly validUntil?: unknown;
  readonly disabledOperations?: unknown;
  readonly document?: unknown;
}

export interface PolicyArtifactInput {
  readonly policyVersion?: unknown;
  readonly minimumClientVersion?: unknown;
  readonly publisherKeys?: unknown;
  readonly revokedKeys?: unknown;
  readonly revokedDigests?: unknown;
  readonly entries?: unknown;
  /** Only goes up. A KV bundle must be higher than the deployed policy (policy-source.ts). */
  readonly revision?: unknown;
  /** Key ids that may sign a KV bundle; must also be in the trust root. */
  readonly bundleKeys?: unknown;
}

export interface PolicyRegistryOptions {
  /** JSON text or object from owner deployment env (`GATEWAY_TRUST_ROOT`). */
  readonly trustRootOverride?: unknown;
  /** An already checked root, for a KV bundle, which carries no keys of its own. */
  readonly trustRoot?: TrustRoot;
  readonly nowMs?: number;
}

export interface CompiledPolicyEntry {
  readonly providerId: string;
  readonly version: string;
  readonly revision: number;
  readonly digest: string;
  readonly publisherId: string;
  readonly keyId: string;
  readonly signature: string;
  readonly document: CompiledDocument;
  readonly enabled: boolean;
  readonly validFromMs: number | undefined;
  readonly validUntilMs: number | undefined;
  readonly disabledOperations: ReadonlySet<string>;
}

export interface PublicPolicyEntry {
  readonly providerId: string;
  readonly version: string;
  readonly revision: number;
  readonly digest: string;
  readonly publisherId: string;
  readonly keyId: string;
  readonly signature: string;
  readonly enabled: boolean;
  readonly validFrom: string | undefined;
  readonly validUntil: string | undefined;
  readonly operations: readonly string[];
  readonly resources: readonly string[];
  readonly domains: readonly string[];
  readonly disabledOperations: readonly string[];
  readonly schemaVersion: number;
}

export interface PolicySummary {
  readonly minimumClientVersion: number;
  readonly entries: readonly PublicPolicyEntry[];
  readonly failures: number;
  /** Why the whole policy is unusable, if it is. */
  readonly fatal: string | undefined;
}

export type PolicyRefusalError =
  | 'plan_not_found'
  | 'plan_mismatch'
  | 'plan_verification_failed'
  | 'policy_unavailable'
  | 'route_disabled'
  | 'plan_denied';

export interface PolicyEvaluationInput {
  readonly providerId: string;
  readonly version: string | undefined;
  readonly digest: string | undefined;
  readonly operation: string | undefined;
  readonly intent: RequestIntent;
  readonly nowMs: number;
}

export type PolicyEvaluation =
  | {
      readonly ok: true;
      readonly entry: CompiledPolicyEntry;
      readonly plan: CompiledOperationPlan;
      readonly url: URL;
    }
  | {
      readonly ok: false;
      readonly status: 403 | 503;
      readonly error: PolicyRefusalError;
      readonly reason: string;
      readonly constraint: PlanConstraint | undefined;
    };

export interface PolicyRegistry {
  evaluate(input: PolicyEvaluationInput): Promise<PolicyEvaluation>;
  summary(): Promise<PolicySummary>;
  findPublic(providerId: string, revision: number): Promise<PublicPolicyEntry | undefined>;
}

const HEX_DIGEST = /^[a-f0-9]{64}$/;
const OPERATION_PATTERN = /^[a-z][A-Za-z0-9-]*$/;
const IDENTIFIER_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function stringField(record: Record<string, unknown>, key: string): string | undefined {
  const value = record[key];
  return typeof value === 'string' ? value : undefined;
}

function parseTime(value: unknown): number | undefined | 'invalid' {
  if (value === undefined || value === null) return undefined;
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim().length > 0) {
    const parsed = Date.parse(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return 'invalid';
}

function isoTime(value: number | undefined): string | undefined {
  return value === undefined ? undefined : new Date(value).toISOString();
}

const CONSTRAINT_RANK: Readonly<Record<PlanConstraint, number>> = {
  method: 1,
  url: 2,
  origin: 3,
  domain: 4,
  path: 5,
  query: 6,
  header: 7,
  language: 8,
};

interface CompiledState {
  readonly entries: readonly CompiledPolicyEntry[];
  readonly failuresByProvider: ReadonlyMap<string, string>;
  readonly failuresByVersion: ReadonlyMap<string, string>;
  readonly failuresByDigest: ReadonlyMap<string, string>;
  readonly minimumClientVersion: number;
  readonly fatal: string | undefined;
}

function failure(
  status: 403 | 503,
  error: PolicyRefusalError,
  reason: string,
  constraint?: PlanConstraint,
): PolicyEvaluation {
  return {
    ok: false,
    status,
    error,
    reason,
    constraint,
  };
}

async function parseTrustOverrideInput(
  raw: unknown,
): Promise<{ readonly ok: true; readonly value: unknown } | { readonly ok: false }> {
  if (raw === undefined) return { ok: true, value: undefined };
  if (typeof raw !== 'string') return { ok: true, value: raw };
  return new Response(raw).json().then(
    (value) => ({ ok: true as const, value }),
    () => ({ ok: false as const }),
  );
}

const POLICY_ARTIFACT_FIELDS = new Set([
  'policyVersion',
  'minimumClientVersion',
  'publisherKeys',
  'revokedKeys',
  'revokedDigests',
  'entries',
  'revision',
  'bundleKeys',
]);
const OVERRIDE_WRAPPER_FIELDS = new Set(['publisherKeys', 'revokedKeys', 'revokedDigests']);

function normalizeOverrideRoot(
  raw: unknown,
): { readonly ok: true; readonly value: unknown } | { readonly ok: false } {
  if (!isRecord(raw)) return { ok: true, value: raw };
  if (raw['publisherKeys'] !== undefined || 'publisherKeys' in raw) {
    if (Object.keys(raw).some((key) => !OVERRIDE_WRAPPER_FIELDS.has(key))) {
      return { ok: false };
    }
    return {
      ok: true,
      value: {
        formatVersion: CATALOG_TRUST_FORMAT_VERSION,
        keys: raw['publisherKeys'],
        ...(raw['revokedKeys'] !== undefined ? { revokedKeys: raw['revokedKeys'] } : {}),
        ...(raw['revokedDigests'] !== undefined ? { revokedDigests: raw['revokedDigests'] } : {}),
      },
    };
  }
  return { ok: true, value: raw };
}

export interface TrustRoot {
  readonly keys: readonly { readonly keyId: string }[];
  readonly revokedKeys: readonly string[];
  readonly revokedDigests: readonly string[];
}

/** The deployed public keys and revocations, with the owner's env override merged in. */
export async function resolveTrustRoot(
  artifact: Readonly<Record<string, unknown>>,
  trustRootOverride: unknown,
): Promise<
  { readonly ok: true; readonly value: TrustRoot } | { readonly ok: false; readonly reason: string }
> {
  const overrideParsed = await parseTrustOverrideInput(trustRootOverride);
  if (!overrideParsed.ok) return { ok: false, reason: 'trust_root_override_invalid' };
  const artifactHasKeys = artifact['publisherKeys'] !== undefined;
  if (!artifactHasKeys && trustRootOverride === undefined) {
    return { ok: false, reason: 'trust_root_missing' };
  }
  const baseRootParsed = parseTrustRoot({
    formatVersion: CATALOG_TRUST_FORMAT_VERSION,
    keys: artifact['publisherKeys'] ?? [],
    ...(artifact['revokedKeys'] !== undefined ? { revokedKeys: artifact['revokedKeys'] } : {}),
    ...(artifact['revokedDigests'] !== undefined
      ? { revokedDigests: artifact['revokedDigests'] }
      : {}),
  });
  if (!baseRootParsed.ok) return { ok: false, reason: 'trust_root_invalid' };
  let trustRoot = baseRootParsed.value;
  if (overrideParsed.value !== undefined) {
    const normalizedOverride = normalizeOverrideRoot(overrideParsed.value);
    if (!normalizedOverride.ok) return { ok: false, reason: 'trust_root_override_invalid' };
    const overrideRootParsed = parseTrustRoot(normalizedOverride.value);
    if (!overrideRootParsed.ok) return { ok: false, reason: 'trust_root_override_invalid' };
    trustRoot = mergeTrustRoots(baseRootParsed.value, overrideRootParsed.value);
  }
  return { ok: true, value: trustRoot };
}

async function compileState(
  artifact: unknown,
  options: PolicyRegistryOptions = {},
): Promise<CompiledState> {
  const empty = {
    entries: [] as CompiledPolicyEntry[],
    failuresByProvider: new Map<string, string>(),
    failuresByVersion: new Map<string, string>(),
    failuresByDigest: new Map<string, string>(),
    minimumClientVersion: 1,
    fatal: undefined as string | undefined,
  };
  if (!isRecord(artifact)) return { ...empty, fatal: 'policy_not_object' };
  if (Object.keys(artifact).some((key) => !POLICY_ARTIFACT_FIELDS.has(key))) {
    return { ...empty, fatal: 'policy_unknown_fields' };
  }
  if (artifact['policyVersion'] !== 1) return { ...empty, fatal: 'policy_version' };
  const minClient = artifact['minimumClientVersion'];
  if (typeof minClient !== 'number' || !Number.isSafeInteger(minClient) || minClient < 1) {
    return { ...empty, fatal: 'minimum_client_version' };
  }
  const rawEntries = artifact['entries'];
  if (!Array.isArray(rawEntries)) return { ...empty, fatal: 'entries' };

  const trust =
    options.trustRoot !== undefined
      ? { ok: true as const, value: options.trustRoot }
      : await resolveTrustRoot(artifact, options.trustRootOverride);
  if (!trust.ok) return { ...empty, fatal: trust.reason };
  const trustRoot = trust.value;
  const nowMs = options.nowMs ?? Date.now();
  if (!Number.isFinite(nowMs)) return { ...empty, fatal: 'verification_time_invalid' };

  const entries: CompiledPolicyEntry[] = [];
  const failuresByProvider = new Map<string, string>();
  const failuresByVersion = new Map<string, string>();
  const failuresByDigest = new Map<string, string>();

  for (const raw of rawEntries) {
    if (!isRecord(raw)) {
      failuresByProvider.set('*', 'entry_not_object');
      continue;
    }
    const providerId = stringField(raw, 'providerId');
    const version = stringField(raw, 'version');
    const digest = stringField(raw, 'digest');
    const revision = raw['revision'];
    const failKey = (reason: string): void => {
      if (providerId !== undefined) failuresByProvider.set(providerId, reason);
      if (providerId !== undefined && version !== undefined) {
        failuresByVersion.set(`${providerId}@${version}`, reason);
      }
      if (digest !== undefined) failuresByDigest.set(digest, reason);
    };
    if (providerId === undefined || version === undefined) {
      failKey('entry_identity');
      continue;
    }
    if (digest === undefined || !HEX_DIGEST.test(digest)) {
      failKey('entry_digest_shape');
      continue;
    }
    if (typeof revision !== 'number' || !Number.isSafeInteger(revision) || revision < 1) {
      failKey('entry_revision');
      continue;
    }
    const publisherId = stringField(raw, 'publisherId');
    const keyId = stringField(raw, 'keyId');
    const signature = stringField(raw, 'signature');
    if (
      publisherId === undefined ||
      !IDENTIFIER_PATTERN.test(publisherId) ||
      keyId === undefined ||
      !IDENTIFIER_PATTERN.test(keyId)
    ) {
      failKey('entry_signing_identity');
      continue;
    }
    if (signature === undefined || signature.length === 0) {
      failKey('entry_signature_missing');
      continue;
    }
    if (typeof raw['enabled'] !== 'boolean') {
      failKey('entry_enabled');
      continue;
    }
    const validFrom = parseTime(raw['validFrom']);
    const validUntil = parseTime(raw['validUntil']);
    if (validFrom === 'invalid' || validUntil === 'invalid') {
      failKey('entry_validity');
      continue;
    }
    const disabledRaw = raw['disabledOperations'];
    const disabledOperations = new Set<string>();
    if (disabledRaw !== undefined) {
      if (!Array.isArray(disabledRaw)) {
        failKey('entry_disabled_operations');
        continue;
      }
      let bad = false;
      for (const op of disabledRaw) {
        if (typeof op !== 'string' || !OPERATION_PATTERN.test(op)) {
          bad = true;
          break;
        }
        disabledOperations.add(op);
      }
      if (bad) {
        failKey('entry_disabled_operations');
        continue;
      }
    }
    const documentRaw = raw['document'];
    let computed: string;
    try {
      computed = await documentDigest(documentRaw);
    } catch {
      failKey('document_digest');
      continue;
    }
    if (computed !== digest) {
      failKey('document_digest_mismatch');
      continue;
    }
    const compiled = compileReviewedDocument(documentRaw);
    if (!compiled.ok) {
      failKey(`document_invalid:${compiled.error.code}:${compiled.error.path}`);
      continue;
    }
    if (compiled.value.providerId !== providerId || compiled.value.version !== version) {
      failKey('document_identity_mismatch');
      continue;
    }
    const verified = await verifyGatewayDescriptor(
      {
        formatVersion: DESCRIPTOR_FORMAT_VERSION,
        descriptorType: 'gateway',
        publisherId,
        providerId,
        version,
        revision,
        keyId,
        digest,
        signature,
      },
      trustRoot,
      nowMs,
    );
    if (!verified.ok) {
      failKey(`entry_signature:${verified.reason}`);
      continue;
    }
    entries.push({
      providerId,
      version,
      revision,
      digest,
      publisherId,
      keyId,
      signature,
      document: compiled.value,
      enabled: raw['enabled'] === true,
      validFromMs: validFrom === undefined ? undefined : validFrom,
      validUntilMs: validUntil === undefined ? undefined : validUntil,
      disabledOperations,
    });
  }

  return {
    entries,
    failuresByProvider,
    failuresByVersion,
    failuresByDigest,
    minimumClientVersion: minClient,
    fatal: undefined,
  };
}

function publicEntryOf(entry: CompiledPolicyEntry): PublicPolicyEntry {
  return {
    providerId: entry.providerId,
    version: entry.version,
    revision: entry.revision,
    digest: entry.digest,
    publisherId: entry.publisherId,
    keyId: entry.keyId,
    signature: entry.signature,
    enabled: entry.enabled,
    validFrom: isoTime(entry.validFromMs),
    validUntil: isoTime(entry.validUntilMs),
    operations: [...entry.document.operations.keys()],
    resources: [...entry.document.resources.keys()],
    domains: entry.document.domains,
    disabledOperations: [...entry.disabledOperations],
    schemaVersion: entry.document.schemaVersion,
  };
}

export function createPolicyRegistry(
  artifact: unknown,
  options: PolicyRegistryOptions = {},
): PolicyRegistry {
  let statePromise: Promise<CompiledState> | undefined;
  const state = (): Promise<CompiledState> => {
    statePromise ??= compileState(artifact, options);
    return statePromise;
  };

  async function evaluate(input: PolicyEvaluationInput): Promise<PolicyEvaluation> {
    const current = await state();
    if (current.fatal !== undefined) {
      return failure(503, 'policy_unavailable', current.fatal);
    }
    let candidates = current.entries.filter((entry) => entry.providerId === input.providerId);
    if (candidates.length === 0) {
      if (current.failuresByProvider.has(input.providerId)) {
        return failure(503, 'plan_verification_failed', 'provider_entry_failed_verification');
      }
      return failure(403, 'plan_not_found', 'provider_not_reviewed');
    }
    if (input.version !== undefined) {
      const byVersion = candidates.filter((entry) => entry.version === input.version);
      if (byVersion.length === 0) {
        if (current.failuresByVersion.has(`${input.providerId}@${input.version}`)) {
          return failure(503, 'plan_verification_failed', 'version_entry_failed_verification');
        }
        return failure(403, 'plan_not_found', 'version_not_reviewed');
      }
      candidates = byVersion;
    }
    if (input.digest !== undefined) {
      const byDigest = candidates.filter((entry) => entry.digest === input.digest);
      if (byDigest.length === 0) {
        if (current.failuresByDigest.has(input.digest)) {
          return failure(503, 'plan_verification_failed', 'digest_entry_failed_verification');
        }
        return failure(403, 'plan_mismatch', 'digest_not_reviewed');
      }
      candidates = byDigest;
    }
    candidates = [...candidates].sort((left, right) => right.revision - left.revision);
    const entry = candidates[0];
    if (entry === undefined) return failure(403, 'plan_not_found', 'no_entry');

    if (!entry.enabled) return failure(403, 'route_disabled', 'disabled');
    if (entry.validFromMs !== undefined && input.nowMs < entry.validFromMs) {
      return failure(403, 'route_disabled', 'not_yet_valid');
    }
    if (entry.validUntilMs !== undefined && input.nowMs >= entry.validUntilMs) {
      return failure(403, 'route_disabled', 'expired');
    }

    if (input.operation !== undefined) {
      if (entry.disabledOperations.has(input.operation)) {
        return failure(403, 'route_disabled', 'operation_disabled');
      }
      const plan =
        entry.document.operations.get(input.operation) ??
        entry.document.resources.get(input.operation);
      if (plan === undefined) return failure(403, 'plan_not_found', 'operation_not_reviewed');
      const alternatives = plan.steps ?? [plan];
      let matchedPlan: CompiledOperationPlan | undefined;
      let matchedUrl: URL | undefined;
      let best: { readonly constraint: PlanConstraint; readonly reason: string } | undefined;
      for (const alternative of alternatives) {
        const validated = validatePlanIntent(entry.document, alternative, input.intent);
        if (validated.ok) {
          matchedPlan = alternative;
          matchedUrl = validated.url;
          break;
        }
        if (
          best === undefined ||
          CONSTRAINT_RANK[validated.constraint] > CONSTRAINT_RANK[best.constraint]
        ) {
          best = { constraint: validated.constraint, reason: validated.reason };
        }
      }
      if (matchedPlan === undefined || matchedUrl === undefined) {
        return failure(
          403,
          'plan_denied',
          best?.reason ?? 'no_request_step_matches',
          best?.constraint,
        );
      }
      return { ok: true, entry, plan: matchedPlan, url: matchedUrl };
    }

    // Untyped legacy caller fallback: no operation named. The server still
    // refuses to widen anything. It tries every enabled reviewed plan for this
    // provider/version/digest in declared order and uses the first that matches
    // the bounded target (deterministic first-validate, fail-closed no-match);
    // a disabled plan that would match is reported as a disabled route, not
    // silently ignored. A typed operation above never falls back to this path.
    const operationPlans: { readonly name: string; readonly plan: CompiledOperationPlan }[] = [];
    for (const [name, plan] of entry.document.operations) {
      if (plan.steps !== undefined) {
        for (const step of plan.steps) operationPlans.push({ name, plan: step });
      } else {
        operationPlans.push({ name, plan });
      }
    }
    const resourcePlans: { readonly name: string; readonly plan: CompiledOperationPlan }[] = [];
    for (const [name, plan] of entry.document.resources) resourcePlans.push({ name, plan });

    let best:
      | { readonly constraint: PlanConstraint; readonly reason: string; readonly rank: number }
      | undefined;
    const recordFailure = (constraint: PlanConstraint, reason: string): void => {
      const rank = CONSTRAINT_RANK[constraint];
      if (best === undefined || rank > best.rank) {
        best = { constraint, reason, rank };
      }
    };

    // Check operations before resources so a wildcard-tail resource sharing the
    // same origin cannot bypass a disabled operation on an untyped caller.
    for (const { name, plan } of operationPlans) {
      if (entry.disabledOperations.has(name)) continue;
      const validated = validatePlanIntent(entry.document, plan, input.intent);
      if (validated.ok) return { ok: true, entry, plan, url: validated.url };
      recordFailure(validated.constraint, validated.reason);
    }
    for (const { name, plan } of operationPlans) {
      if (!entry.disabledOperations.has(name)) continue;
      if (validatePlanIntent(entry.document, plan, input.intent).ok) {
        return failure(403, 'route_disabled', 'operation_disabled');
      }
    }
    for (const { name, plan } of resourcePlans) {
      if (entry.disabledOperations.has(name)) continue;
      const validated = validatePlanIntent(entry.document, plan, input.intent);
      if (validated.ok) return { ok: true, entry, plan, url: validated.url };
      recordFailure(validated.constraint, validated.reason);
    }
    for (const { name, plan } of resourcePlans) {
      if (!entry.disabledOperations.has(name)) continue;
      if (validatePlanIntent(entry.document, plan, input.intent).ok) {
        return failure(403, 'route_disabled', 'operation_disabled');
      }
    }
    return failure(
      403,
      'plan_denied',
      best?.reason ?? 'no_plan_matches',
      best?.constraint ?? 'origin',
    );
  }

  async function summary(): Promise<PolicySummary> {
    const current = await state();
    return {
      minimumClientVersion: current.minimumClientVersion,
      fatal: current.fatal,
      entries: current.entries.map(publicEntryOf),
      failures:
        current.fatal !== undefined
          ? 1
          : current.failuresByProvider.size +
            current.failuresByVersion.size +
            current.failuresByDigest.size,
    };
  }

  async function findPublic(
    providerId: string,
    revision: number,
  ): Promise<PublicPolicyEntry | undefined> {
    const current = await state();
    const entry = current.entries.find(
      (candidate) => candidate.providerId === providerId && candidate.revision === revision,
    );
    return entry === undefined ? undefined : publicEntryOf(entry);
  }

  return { evaluate, summary, findPublic };
}

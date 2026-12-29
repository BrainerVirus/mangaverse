/**
 * The owner policy artifact runtime (proposal §4 Gateway v2 item 1, S14a).
 *
 * The committed `gateway/policy.json` is the reviewable deployment file. Before an
 * entry is first used, the registry compiles its reviewed descriptor document,
 * re-computes its canonical SHA-256 digest and refuses an entry whose digest,
 * provider/version identity or plan shape does not verify. A request checks only the
 * entries of its own provider, because checking all of them costs more CPU than the
 * free plan allows one request. A request resolves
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

export interface PolicySummary extends PolicyHeader {
  readonly entries: readonly PublicPolicyEntry[];
  readonly failures: number;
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
      readonly body?: string | undefined;
      readonly contentType?: string | undefined;
    }
  | {
      readonly ok: false;
      readonly status: 403 | 503;
      readonly error: PolicyRefusalError;
      readonly reason: string;
      readonly constraint: PlanConstraint | undefined;
    };

export interface PolicyHeader {
  readonly minimumClientVersion: number;
  /** Why the whole policy is unusable, if it is. */
  readonly fatal: string | undefined;
}

export interface PolicyRegistry {
  /** Checks the policy itself and none of its entries. */
  header(): Promise<PolicyHeader>;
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
  body: 9,
};

interface OpenedPolicy extends PolicyHeader {
  readonly rawEntries: readonly unknown[];
  readonly trustRoot: TrustRoot;
  readonly nowMs: number;
}

interface EntryFailure {
  readonly providerId: string | undefined;
  readonly version: string | undefined;
  readonly digest: string | undefined;
  readonly reason: string;
}

type EntryResult =
  | { readonly ok: true; readonly entry: CompiledPolicyEntry }
  | { readonly ok: false; readonly failure: EntryFailure };

interface CompiledState {
  readonly entries: readonly CompiledPolicyEntry[];
  readonly failedProviders: ReadonlySet<string>;
  readonly failedVersions: ReadonlySet<string>;
  readonly failedDigests: ReadonlySet<string>;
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

async function openPolicy(
  artifact: unknown,
  options: PolicyRegistryOptions = {},
): Promise<OpenedPolicy> {
  const refuse = (fatal: string): OpenedPolicy => ({
    minimumClientVersion: 1,
    fatal,
    rawEntries: [],
    trustRoot: { keys: [], revokedKeys: [], revokedDigests: [] },
    nowMs: 0,
  });
  if (!isRecord(artifact)) return refuse('policy_not_object');
  if (Object.keys(artifact).some((key) => !POLICY_ARTIFACT_FIELDS.has(key))) {
    return refuse('policy_unknown_fields');
  }
  if (artifact['policyVersion'] !== 1) return refuse('policy_version');
  const minimumClientVersion = artifact['minimumClientVersion'];
  if (
    typeof minimumClientVersion !== 'number' ||
    !Number.isSafeInteger(minimumClientVersion) ||
    minimumClientVersion < 1
  ) {
    return refuse('minimum_client_version');
  }
  const rawEntries: unknown = artifact['entries'];
  if (!Array.isArray(rawEntries)) return refuse('entries');

  const trust =
    options.trustRoot !== undefined
      ? { ok: true as const, value: options.trustRoot }
      : await resolveTrustRoot(artifact, options.trustRootOverride);
  if (!trust.ok) return refuse(trust.reason);
  const nowMs = options.nowMs ?? Date.now();
  if (!Number.isFinite(nowMs)) return refuse('verification_time_invalid');
  return { minimumClientVersion, fatal: undefined, rawEntries, trustRoot: trust.value, nowMs };
}

/** Every check one entry has to pass before anything in it is used. */
async function compileEntry(
  raw: unknown,
  trustRoot: TrustRoot,
  nowMs: number,
): Promise<EntryResult> {
  if (!isRecord(raw)) {
    const reason = 'entry_not_object';
    return {
      ok: false,
      failure: { providerId: '*', version: undefined, digest: undefined, reason },
    };
  }
  const providerId = stringField(raw, 'providerId');
  const version = stringField(raw, 'version');
  const digest = stringField(raw, 'digest');
  const revision = raw['revision'];
  const fail = (reason: string): EntryResult => ({
    ok: false,
    failure: { providerId, version, digest, reason },
  });
  if (providerId === undefined || version === undefined) return fail('entry_identity');
  if (digest === undefined || !HEX_DIGEST.test(digest)) return fail('entry_digest_shape');
  if (typeof revision !== 'number' || !Number.isSafeInteger(revision) || revision < 1) {
    return fail('entry_revision');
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
    return fail('entry_signing_identity');
  }
  if (signature === undefined || signature.length === 0) return fail('entry_signature_missing');
  if (typeof raw['enabled'] !== 'boolean') return fail('entry_enabled');
  const validFromMs = parseTime(raw['validFrom']);
  const validUntilMs = parseTime(raw['validUntil']);
  if (validFromMs === 'invalid' || validUntilMs === 'invalid') return fail('entry_validity');
  const disabledRaw = raw['disabledOperations'];
  const disabledOperations = new Set<string>();
  if (disabledRaw !== undefined) {
    if (!Array.isArray(disabledRaw)) return fail('entry_disabled_operations');
    for (const operation of disabledRaw) {
      if (typeof operation !== 'string' || !OPERATION_PATTERN.test(operation)) {
        return fail('entry_disabled_operations');
      }
      disabledOperations.add(operation);
    }
  }
  const documentRaw = raw['document'];
  let computed: string;
  try {
    computed = await documentDigest(documentRaw);
  } catch {
    return fail('document_digest');
  }
  if (computed !== digest) return fail('document_digest_mismatch');
  const compiled = compileReviewedDocument(documentRaw);
  if (!compiled.ok) {
    return fail(`document_invalid:${compiled.error.code}:${compiled.error.path}`);
  }
  if (compiled.value.providerId !== providerId || compiled.value.version !== version) {
    return fail('document_identity_mismatch');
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
  if (!verified.ok) return fail(`entry_signature:${verified.reason}`);
  const entry: CompiledPolicyEntry = {
    providerId,
    version,
    revision,
    digest,
    publisherId,
    keyId,
    signature,
    document: compiled.value,
    enabled: raw['enabled'],
    validFromMs,
    validUntilMs,
    disabledOperations,
  };
  return { ok: true, entry };
}

function collectState(results: readonly EntryResult[]): CompiledState {
  const entries: CompiledPolicyEntry[] = [];
  const failedProviders = new Set<string>();
  const failedVersions = new Set<string>();
  const failedDigests = new Set<string>();
  for (const result of results) {
    if (result.ok) {
      entries.push(result.entry);
      continue;
    }
    const { providerId, version, digest } = result.failure;
    if (providerId !== undefined) failedProviders.add(providerId);
    if (providerId !== undefined && version !== undefined) {
      failedVersions.add(`${providerId}@${version}`);
    }
    if (digest !== undefined) failedDigests.add(digest);
  }
  return { entries, failedProviders, failedVersions, failedDigests };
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
  let opening: Promise<OpenedPolicy> | undefined;
  const open = (): Promise<OpenedPolicy> => {
    opening ??= openPolicy(artifact, options);
    return opening;
  };
  /** Each entry is checked once, by its place in the policy. */
  const checked = new Map<number, Promise<EntryResult>>();

  /** Checks one provider's entries, or all of them when no provider is given. */
  async function state(providerId?: string): Promise<CompiledState> {
    const { rawEntries, trustRoot, nowMs } = await open();
    const results: Promise<EntryResult>[] = [];
    for (const [index, raw] of rawEntries.entries()) {
      if (providerId !== undefined && !(isRecord(raw) && raw['providerId'] === providerId)) {
        continue;
      }
      const result = checked.get(index) ?? compileEntry(raw, trustRoot, nowMs);
      checked.set(index, result);
      results.push(result);
    }
    return collectState(await Promise.all(results));
  }

  async function header(): Promise<PolicyHeader> {
    const { minimumClientVersion, fatal } = await open();
    return { minimumClientVersion, fatal };
  }

  async function evaluate(input: PolicyEvaluationInput): Promise<PolicyEvaluation> {
    const { fatal } = await open();
    if (fatal !== undefined) return failure(503, 'policy_unavailable', fatal);
    const current = await state(input.providerId);
    let candidates = current.entries;
    if (candidates.length === 0) {
      if (current.failedProviders.has(input.providerId)) {
        return failure(503, 'plan_verification_failed', 'provider_entry_failed_verification');
      }
      return failure(403, 'plan_not_found', 'provider_not_reviewed');
    }
    if (input.version !== undefined) {
      const byVersion = candidates.filter((entry) => entry.version === input.version);
      if (byVersion.length === 0) {
        if (current.failedVersions.has(`${input.providerId}@${input.version}`)) {
          return failure(503, 'plan_verification_failed', 'version_entry_failed_verification');
        }
        return failure(403, 'plan_not_found', 'version_not_reviewed');
      }
      candidates = byVersion;
    }
    if (input.digest !== undefined) {
      const byDigest = candidates.filter((entry) => entry.digest === input.digest);
      if (byDigest.length === 0) {
        if (current.failedDigests.has(input.digest)) {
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
      let matchedBody: string | undefined;
      let matchedContentType: string | undefined;
      let best: { readonly constraint: PlanConstraint; readonly reason: string } | undefined;
      for (const alternative of alternatives) {
        const validated = validatePlanIntent(entry.document, alternative, input.intent);
        if (validated.ok) {
          matchedPlan = alternative;
          matchedUrl = validated.url;
          matchedBody = validated.body;
          matchedContentType = validated.contentType;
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
      return {
        ok: true,
        entry,
        plan: matchedPlan,
        url: matchedUrl,
        ...(matchedBody !== undefined ? { body: matchedBody } : {}),
        ...(matchedContentType !== undefined ? { contentType: matchedContentType } : {}),
      };
    }

    // Untyped legacy caller fallback: no operation named. Only GET is permitted
    // without an explicit operation name; POST must always select its reviewed plan.
    if (input.intent.method !== 'GET') {
      return failure(403, 'plan_denied', 'POST requires an explicit operation.', 'method');
    }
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
    const { minimumClientVersion, fatal } = await open();
    const current = await state();
    return {
      minimumClientVersion,
      fatal,
      entries: current.entries.map(publicEntryOf),
      failures:
        fatal !== undefined
          ? 1
          : current.failedProviders.size + current.failedVersions.size + current.failedDigests.size,
    };
  }

  async function findPublic(
    providerId: string,
    revision: number,
  ): Promise<PublicPolicyEntry | undefined> {
    const current = await state(providerId);
    const entry = current.entries.find((candidate) => candidate.revision === revision);
    return entry === undefined ? undefined : publicEntryOf(entry);
  }

  return { header, evaluate, summary, findPublic };
}

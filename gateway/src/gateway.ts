/**
 * MangaVerse web gateway Worker (S14 / gateway v2).
 *
 * `POST /fetch` with the form fields `provider`, `version`, `digest`, `operation` and
 * `url` fetches one reviewed provider destination on behalf of a signed-in, invited
 * user. The fields are in the body because Cloudflare can log URLs but not bodies.
 * `GET /fetch?provider=...&url=...` still works for web clients released before that;
 * remove it one release later. The gateway:
 *
 * - compiles the reviewed descriptor document from `gateway/policy.json`, or
 *   from a newer signed bundle in KV (policy-source.ts), on the server and
 *   verifies its canonical digest;
 * - checks reviewed GET or POST upstream requests, origin, declared domain,
 *   path template, query names and literal values, declared header subset,
 *   canonicalized form/JSON body bounds, language mode/count and redirect edges
 *   against that compiled plan before any outbound request;
 * - verifies Supabase JWTs and the invite/session gates exactly as S4/S5
 *   (positive cache keyed `(issuer, sub, sid)` ≤ 30 s, fail-closed verifier);
 * - consults the KV kill switch for whole-gateway, host, provider, route,
 *   user and session kills; a cold KV failure fails closed;
 * - enforces account minute/daily, per-site minute, endpoint park and the
 *   shared daily budget in one strongly coordinated Durable Object across
 *   isolates, with a reserve kept for revocation/health traffic;
 * - bounds redirects, bytes, time and concurrency and streams bodies through
 *   without ever storing pages.
 *
 * A missing/unknown/forged plan, a disabled route, a KV/provider kill or a
 * limiter outage yields a typed refusal with zero upstream traffic. The legacy
 * permissive `/fetch?url=` form is retired: `provider` is required.
 */
import policyArtifact from '../policy.json' with { type: 'json' };
import { ALLOWED_HOSTS } from './allowlist.ts';
import { createAuthVerifier, type AuthEnv } from './auth.ts';
import { createKillSwitch, type KillSwitchEnv, type KillSwitchState } from './kill-switch.ts';
import {
  endpointClass,
  parseRetryAfter,
  readNonNegativeInt,
  readPositiveInt,
  type Admission,
  type HostConsumeResult,
  type InvocationDecision,
  type QuotaGrant,
  type QuotaRefusal,
} from './limits.ts';
import {
  coverCacheKey,
  createMetadataCache,
  metadataCacheKey,
  type BufferedResponse,
  type CacheApiLike,
  type CachedResponse,
} from './metadata-cache.ts';
import {
  contentTypeAllowed,
  hasImagePace,
  isResourcePlan,
  matchRedirect,
  validatePlanIntent,
  type CompiledOperationPlan,
} from './plan.ts';
import { webTrafficHeaders, type WebTrafficRequestKind } from './web-traffic-headers.ts';
import type { CompiledPolicyEntry } from './policy-artifact.ts';
import { policyChannel } from './policy-bundle.ts';
import { createPolicySource, type PolicyStore } from './policy-source.ts';
import { gatewaySignedDescriptor } from './signatures.ts';
import { isBlockedNetworkHost, parseTargetUrl } from './policy.ts';
import { quotaConfigFromEnv, type QuotaEnv } from './quota-do.ts';

/** Derives the default standard web-traffic request kind from a reviewed plan. */
function requestKindForPlan(plan: CompiledOperationPlan): WebTrafficRequestKind {
  if (isResourcePlan(plan.name)) return 'image';
  const types = plan.contentTypes;
  if (types.length > 0 && types.every((type) => type.startsWith('image/'))) return 'image';
  const hasHtml = types.includes('text/html');
  const hasJson = types.includes('application/json');
  if (hasHtml && !hasJson) return 'html';
  if (hasJson && !hasHtml) return 'json';
  return 'any';
}

/** Mirrors the desktop redirect bound. */
const MAX_REDIRECTS = 5;
const DEFAULT_TIMEOUT_MS = 10_000;
const DEFAULT_MAX_BYTES = 8 * 1024 * 1024;
/** An upstream 429 without `Retry-After` parks its host for this long. */
const DEFAULT_UPSTREAM_PARK_MS = 60_000;
const DEFAULT_QUOTA_TIMEOUT_MS = 5_000;
/** A burst whose bucket or slot frees within this is held, not refused. */
const DEFAULT_QUOTA_HOLD_MS = 3_000;
/** Shortest re-check while holding, so a near-full bucket cannot spin the Durable Object. */
const MIN_HOLD_STEP_MS = 50;
const DEFAULT_METADATA_CACHE_TTL_MS = 300_000;
/** Oldest metadata copy that may answer while the source refuses or fails. */
const DEFAULT_METADATA_STALE_MAX_AGE_MS = 86_400_000;
/**
 * With a stale copy standing by, a hung source is given up on this early: the web client
 * stops waiting after 15 s, before the ordinary upstream timeout would let the copy answer.
 */
const STALE_FALLBACK_TIMEOUT_MS = 5_000;
const DEFAULT_COVER_CACHE_TTL_MS = 86_400_000;
/** Browser HTTP SWR window for public covers after max-age expires (7 days). */
const DEFAULT_COVER_SWR_SECONDS = 604_800;
/** Covers above 2 MiB still stream through on a miss, just never enter the cache. */
const MAX_CACHED_COVER_BYTES = 2 * 1024 * 1024;
const REGISTRY_CACHE_CONTROL = 'public, max-age=300, stale-while-revalidate=3600';
/** W6 metadata cache covers reviewed read-only metadata GETs only; never pages/images. */
const METADATA_CACHE_OPERATIONS: ReadonlySet<string> = new Set([
  'search',
  'browseLatest',
  'browsePopular',
  'browseTrending',
  'browseRecent',
  'browseTopRated',
  'browseFinished',
  'browseGenre',
  'detail',
  'chapters',
]);
/** Fits the longest URL, `headers`, and percent-encoded 16 KiB reviewed POST body. */
const MAX_FETCH_FORM_BYTES = 64 * 1024;
const PROVIDER_PATTERN = /^[a-z0-9][a-z0-9._-]*$/;
const OPERATION_PATTERN = /^[a-z][A-Za-z0-9-]*$/;
const VERSION_PATTERN = /^[0-9A-Za-z][0-9A-Za-z._-]{0,63}$/;
const DIGEST_PATTERN = /^[a-f0-9]{64}$/;

export interface QuotaNamespaceLike {
  idFromName(name: string): unknown;
  get(id: unknown): { fetch(request: Request): Promise<Response> };
}

export interface GatewayEnv extends AuthEnv, KillSwitchEnv, QuotaEnv {
  /**
   * Comma-separated http(s) origins allowed for CORS. Unset or empty keeps the
   * legacy `*` behavior for a private, invite-only site; invalid entries fail
   * closed (no `access-control-allow-origin` header is emitted).
   */
  readonly GATEWAY_ORIGIN?: string;
  readonly GATEWAY_TIMEOUT_MS?: string;
  readonly GATEWAY_MAX_BYTES?: string;
  /** Secret required on GET /health (`x-health-token` header). Unset fails closed (404). */
  readonly HEALTH_TOKEN?: string;
  /** `nightly` accepts nightly policy bundles; anything else accepts stable ones. */
  readonly GATEWAY_CHANNEL?: string;
  /** Optional owner public-key trust-root JSON (never private keys). */
  readonly GATEWAY_TRUST_ROOT?: string;
  readonly QUOTA_TIMEOUT_MS?: string;
  /** Longest a rate-limited burst is held before it is refused (default 3 s; 0 refuses at once). */
  readonly QUOTA_HOLD_MS?: string;
  /** W6 metadata cache TTL in ms (default 300 s; 0 disables cache and single-flight). */
  readonly METADATA_CACHE_TTL_MS?: string;
  /** Oldest metadata copy served while the source refuses or fails (default 24 h; 0 disables). */
  readonly METADATA_STALE_MAX_AGE_MS?: string;
  /** Cover image edge cache TTL in ms (default 24 h; 0 disables cover caching). */
  readonly COVER_CACHE_TTL_MS?: string;
  /** Durable Object namespace binding for strongly coordinated quotas. */
  readonly GATEWAY_QUOTA?: QuotaNamespaceLike;
}

export interface GatewayDeps {
  /** Injected in tests; defaults to the Worker's global `fetch`. */
  readonly fetchImpl?: typeof fetch;
  readonly now?: () => number;
  /** Injected in tests; waits while a short burst is held. */
  readonly sleep?: (ms: number) => Promise<void>;
  /** Tests may provide their own owner policy artifact; production uses `policy.json`. */
  readonly policy?: unknown;
  /** Tests may inject a Cache API stub or `null` to force the per-isolate Map fallback. */
  readonly cacheApi?: CacheApiLike | null;
  readonly log?: (event: Record<string, unknown>) => void;
}

interface RequestContext {
  readonly env: GatewayEnv;
  readonly now: () => number;
  readonly fetchImpl: typeof fetch;
  readonly log: ((event: Record<string, unknown>) => void) | undefined;
  readonly cors: Readonly<Record<string, string>>;
  readonly killSwitch: ReturnType<typeof createKillSwitch>;
  readonly quota: QuotaClient;
  readonly hold: HoldBurst;
}

type HoldBurst = (
  ask: (holdMs: number) => Promise<HostConsumeResult>,
  first?: HostConsumeResult,
) => Promise<HostConsumeResult>;

/**
 * Holds a request through a short host rate wait instead of refusing it, so a
 * page's opening burst is smoothed rather than answered 429. Upstream parks and the
 * daily limits are never held: waiting cannot clear those. `first` is an answer the caller has.
 */
function createBurstHold(maxHoldMs: number, sleep: (ms: number) => Promise<void>): HoldBurst {
  return async (ask, first) => {
    let remaining = maxHoldMs;
    let given = first;
    for (;;) {
      const budget = remaining >= MIN_HOLD_STEP_MS ? remaining : 0;
      const decision = given ?? (await ask(budget));
      given = undefined;
      if (decision.ok) {
        if (decision.waitMs > 0) await sleep(decision.waitMs);
        return decision;
      }
      if (decision.kind !== 'host_rate') return decision;
      if (decision.retryAfterMs > budget) return decision;
      const wait = Math.max(MIN_HOLD_STEP_MS, decision.retryAfterMs);
      await sleep(wait);
      remaining -= wait;
    }
  };
}

class LimiterUnavailableError extends Error {
  constructor(reason: string) {
    super(reason);
    this.name = 'LimiterUnavailableError';
  }
}

interface QuotaStatusSnapshot {
  readonly budgetRemaining: number;
  readonly effectiveBudget: number;
  readonly limits?: Record<string, unknown>;
  readonly refusals?: Record<string, unknown>;
  readonly upstream?: Record<string, unknown>;
}

interface HostRequest {
  readonly host: string;
  readonly endpoint: string;
  readonly providerId: string;
  readonly image: boolean;
}

interface QuotaClient {
  readonly policyStore: PolicyStore;
  countInvocation(): Promise<InvocationDecision>;
  /** Counts the request, admits the account and, with `host`, takes the host, in one call. */
  admit(userId: string, holdMs: number, host?: HostRequest): Promise<Admission>;
  consumeHost(userId: string, holdMs: number, host: HostRequest): Promise<HostConsumeResult>;
  releaseHost(host: string, leaseId: string): Promise<void>;
  /** Whether the source is parked, without taking a turn. */
  checkPark(
    host: string,
    endpoint: string,
    providerId: string,
  ): Promise<{ readonly ok: true } | (QuotaRefusal & { readonly kind: 'endpoint_parked' })>;
  parkProvider(
    providerId: string,
    domains: readonly string[],
    host: string,
    endpoint: string,
    retryAfterMs: number,
  ): Promise<void>;
  recordRefusal(source: string, scope: string): Promise<void>;
  status(): Promise<QuotaStatusSnapshot>;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function readInvocation(body: unknown): InvocationDecision {
  if (
    !isRecord(body) ||
    body['ok'] !== true ||
    typeof body['budgetSpent'] !== 'boolean' ||
    typeof body['budgetRemaining'] !== 'number' ||
    typeof body['retryAfterMs'] !== 'number'
  ) {
    throw new LimiterUnavailableError('quota_count_shape');
  }
  return {
    ok: true,
    budgetSpent: body['budgetSpent'],
    budgetRemaining: body['budgetRemaining'],
    retryAfterMs: body['retryAfterMs'],
  };
}

function readUserDecision(body: unknown): QuotaGrant | QuotaRefusal {
  if (isRecord(body)) {
    const { ok, waitMs, kind, retryAfterMs } = body;
    if (ok === true && typeof waitMs === 'number') return { ok, waitMs };
    if (
      ok === false &&
      (kind === 'user_rate' || kind === 'user_daily') &&
      typeof retryAfterMs === 'number'
    ) {
      return { ok, kind, retryAfterMs };
    }
  }
  throw new LimiterUnavailableError('quota_user_shape');
}

function readHostDecision(body: unknown): HostConsumeResult {
  if (isRecord(body)) {
    const { ok, waitMs, leaseId, kind, retryAfterMs } = body;
    if (ok === true && typeof waitMs === 'number') {
      return { ok, waitMs, ...(typeof leaseId === 'string' ? { leaseId } : {}) };
    }
    if (
      ok === false &&
      (kind === 'host_rate' || kind === 'endpoint_parked') &&
      typeof retryAfterMs === 'number'
    ) {
      return { ok, kind, retryAfterMs };
    }
  }
  throw new LimiterUnavailableError('quota_host_shape');
}

function createQuotaClient(ctx: {
  readonly env: GatewayEnv;
  readonly now: () => number;
  readonly timeoutMs: number;
}): QuotaClient {
  async function call(action: Record<string, unknown>): Promise<Record<string, unknown>> {
    const binding = ctx.env.GATEWAY_QUOTA;
    if (binding === undefined) throw new LimiterUnavailableError('quota_not_bound');
    let stub: { fetch(request: Request): Promise<Response> };
    try {
      stub = binding.get(binding.idFromName('global'));
    } catch {
      throw new LimiterUnavailableError('quota_id');
    }
    let response: Response;
    try {
      response = await stub.fetch(
        new Request('https://quota.internal/quota', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ ...action, now: ctx.now() }),
          signal: AbortSignal.timeout(Math.max(100, ctx.timeoutMs)),
        }),
      );
    } catch {
      throw new LimiterUnavailableError('quota_fetch');
    }
    if (!response.ok) {
      await response.body?.cancel().catch(() => undefined);
      throw new LimiterUnavailableError('quota_status');
    }
    let body: unknown;
    try {
      body = await response.json();
    } catch {
      throw new LimiterUnavailableError('quota_body');
    }
    if (!isRecord(body)) throw new LimiterUnavailableError('quota_shape');
    return body;
  }

  return {
    policyStore: {
      async read() {
        const { ok, bundle, version } = await call({ action: 'policy_read' });
        if (
          ok !== true ||
          (bundle !== null && typeof bundle !== 'string') ||
          typeof version !== 'number'
        ) {
          throw new LimiterUnavailableError('policy_read_shape');
        }
        return { bundle, version };
      },
      async save(bundle, expectedVersion) {
        const body = await call({ action: 'policy_save', bundle, expectedVersion });
        if (body['ok'] !== true || typeof body['saved'] !== 'boolean') {
          throw new LimiterUnavailableError('policy_save_shape');
        }
        return body['saved'];
      },
    },
    async countInvocation() {
      return readInvocation(await call({ action: 'count' }));
    },
    async admit(userId, holdMs, host) {
      const body = await call({
        action: 'admit',
        userId,
        holdMs,
        ...(host !== undefined ? { host } : {}),
      });
      const invocation = readInvocation(body['invocation']);
      if (invocation.budgetSpent) return { invocation };
      const user = readUserDecision(body['user']);
      if (!user.ok || host === undefined) return { invocation, user };
      return { invocation, user, host: readHostDecision(body['host']) };
    },
    async consumeHost(userId, holdMs, host) {
      return readHostDecision(await call({ action: 'host', userId, holdMs, ...host }));
    },
    async checkPark(host, endpoint, providerId) {
      const { ok, kind, retryAfterMs } = await call({
        action: 'park_check',
        host,
        endpoint,
        providerId,
      });
      if (ok === true) return { ok };
      if (ok === false && kind === 'endpoint_parked' && typeof retryAfterMs === 'number') {
        return { ok, kind, retryAfterMs };
      }
      throw new LimiterUnavailableError('quota_park_shape');
    },
    async releaseHost(host, leaseId) {
      const body = await call({ action: 'release', host, leaseId });
      if (body['ok'] !== true) throw new LimiterUnavailableError('quota_release_shape');
    },
    async parkProvider(providerId, domains, host, endpoint, retryAfterMs) {
      const body = await call({
        action: 'park',
        providerId,
        domains,
        host,
        endpoint,
        retryAfterMs,
      });
      if (body['ok'] !== true) throw new LimiterUnavailableError('quota_park_shape');
    },
    async recordRefusal(source, scope) {
      const body = await call({ action: 'record_refusal', source, scope });
      if (body['ok'] !== true) throw new LimiterUnavailableError('quota_refusal_shape');
    },
    async status() {
      const body = await call({ action: 'status' });
      if (
        body['ok'] !== true ||
        typeof body['budgetRemaining'] !== 'number' ||
        typeof body['effectiveBudget'] !== 'number'
      ) {
        throw new LimiterUnavailableError('quota_status_shape');
      }
      return {
        budgetRemaining: body['budgetRemaining'],
        effectiveBudget: body['effectiveBudget'],
        ...(isRecord(body['limits']) ? { limits: body['limits'] } : {}),
        ...(isRecord(body['refusals']) ? { refusals: body['refusals'] } : {}),
        ...(isRecord(body['upstream']) ? { upstream: body['upstream'] } : {}),
      };
    },
  };
}

type CorsPolicy =
  | { readonly mode: 'wildcard' }
  | { readonly mode: 'allowlist'; readonly origins: ReadonlySet<string> }
  | { readonly mode: 'invalid' };

/** Parses a bare `scheme://host[:port]` origin, rejecting paths, queries, userinfo and wildcards. */
function parseOriginValue(raw: string): string | undefined {
  const value = raw.trim();
  if (value.length === 0 || !/^https?:\/\/[^/?#@\s]+$/i.test(value)) return undefined;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return undefined;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return undefined;
  if (url.username !== '' || url.password !== '' || url.search !== '' || url.hash !== '') {
    return undefined;
  }
  return url.origin;
}

function parseCorsPolicy(raw: string | undefined): CorsPolicy {
  const value = raw?.trim() ?? '';
  if (value.length === 0) return { mode: 'wildcard' };
  const entries = value
    .split(',')
    .map((entry) => entry.trim())
    .filter((entry) => entry.length > 0);
  if (entries.length === 0) return { mode: 'wildcard' };
  const origins = new Set<string>();
  for (const entry of entries) {
    const normalized = parseOriginValue(entry);
    if (normalized === undefined) return { mode: 'invalid' };
    origins.add(normalized);
  }
  return { mode: 'allowlist', origins };
}

function corsHeaders(policy: CorsPolicy, requestOrigin: string | null): Record<string, string> {
  const headers: Record<string, string> = {
    'access-control-allow-methods': 'GET, POST, OPTIONS',
    'access-control-allow-headers': 'authorization, x-health-token',
    // `Age` lets the web client date a stale copy by when the source gave it.
    'access-control-expose-headers': 'retry-after, age',
    // Browsers cap this (Chromium at 2 h). A POST always has the same URL, so one preflight
    // covers them all; the GET form needs one per target.
    'access-control-max-age': '7200',
    vary: 'Origin',
  };
  if (policy.mode === 'wildcard') {
    headers['access-control-allow-origin'] = '*';
    return headers;
  }
  if (policy.mode === 'allowlist') {
    const normalized = requestOrigin === null ? undefined : parseOriginValue(requestOrigin);
    if (normalized !== undefined && policy.origins.has(normalized)) {
      headers['access-control-allow-origin'] = normalized;
    }
  }
  return headers;
}

function json(
  body: Record<string, unknown>,
  status: number,
  headers: Readonly<Record<string, string>>,
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      ...headers,
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
    },
  });
}

function retryAfterSeconds(ms: number): string {
  return String(Math.max(1, Math.ceil(ms / 1000)));
}

function rateLimitedResponse(
  cors: Readonly<Record<string, string>>,
  body: Record<string, unknown>,
  retryAfterMs: number,
): Response {
  const seconds = retryAfterSeconds(retryAfterMs);
  return new Response(
    JSON.stringify({ ...body, retryAfterMs, retryAfterSeconds: Number(seconds) }),
    {
      status: 429,
      headers: {
        ...cors,
        'content-type': 'application/json; charset=utf-8',
        'retry-after': seconds,
        'cache-control': 'no-store',
      },
    },
  );
}

function budgetResponse(cors: Readonly<Record<string, string>>, retryAfterMs: number): Response {
  const seconds = retryAfterSeconds(retryAfterMs);
  return new Response(
    JSON.stringify({
      error: 'budget_reached',
      source: 'gateway_quota',
      scope: 'budget',
      message: 'The gateway has reached its daily request budget. Try again after midnight UTC.',
      retryAfterMs,
      retryAfterSeconds: Number(seconds),
    }),
    {
      status: 503,
      headers: {
        ...cors,
        'content-type': 'application/json; charset=utf-8',
        'retry-after': seconds,
        'cache-control': 'no-store',
      },
    },
  );
}

const PASSTHROUGH_HEADERS = [
  'content-type',
  'content-length',
  'cache-control',
  'etag',
  'last-modified',
] as const;

function hasNonIdentityEncoding(headers: Headers): boolean {
  const encoding = headers.get('content-encoding')?.trim().toLowerCase() ?? '';
  return encoding.length > 0 && encoding !== 'identity';
}

/** Safe upstream headers plus the gateway's sandboxing headers (no CORS). */
function upstreamHeaders(response: Response): Record<string, string> {
  const headers: Record<string, string> = {};
  const encoded = hasNonIdentityEncoding(response.headers);
  for (const name of PASSTHROUGH_HEADERS) {
    if (encoded && name === 'content-length') continue;
    const value = response.headers.get(name);
    if (value !== null) headers[name] = value;
  }
  if (headers['content-type'] === undefined) headers['content-type'] = 'application/octet-stream';
  // Upstream bytes are data for the app, never a page on the gateway origin: an
  // upstream text/html or image/svg+xml body must not run script here if opened directly.
  headers['x-content-type-options'] = 'nosniff';
  headers['content-security-policy'] = "default-src 'none'; sandbox";
  return headers;
}

/** Headers from a gateway-generated JSON response, stripped of per-request CORS. */
function gatewayResponseHeaders(response: Response): Record<string, string> {
  const headers: Record<string, string> = {};
  response.headers.forEach((value, name) => {
    const lower = name.toLowerCase();
    if (lower.startsWith('access-control-') || lower === 'vary') return;
    headers[lower] = value;
  });
  if (headers['content-type'] === undefined) {
    headers['content-type'] = 'application/json; charset=utf-8';
  }
  if (headers['cache-control'] === undefined) headers['cache-control'] = 'no-store';
  headers['x-content-type-options'] = 'nosniff';
  headers['content-security-policy'] = "default-src 'none'; sandbox";
  return headers;
}

function bufferedResponse(
  cors: Readonly<Record<string, string>>,
  buffered: CachedResponse,
  cacheTtlMs = 0,
  cacheKind?: CacheKind,
): Response {
  const headers: Record<string, string> = {
    ...cors,
    ...buffered.headers,
    'x-content-type-options': 'nosniff',
    'content-security-policy': "default-src 'none'; sandbox",
  };
  if (buffered.staleAgeMs !== undefined) {
    // The browser must not hold an old copy as if it were fresh.
    // Rounded up, so a copy never looks newer than it is.
    headers['age'] = String(Math.ceil(buffered.staleAgeMs / 1000));
    headers['cache-control'] = 'no-store';
  } else if (buffered.cacheable && cacheTtlMs > 0) {
    const maxAge = Math.max(1, Math.floor(cacheTtlMs / 1000));
    headers['cache-control'] =
      cacheKind === 'cover'
        ? `private, max-age=${maxAge}, stale-while-revalidate=${DEFAULT_COVER_SWR_SECONDS}`
        : `private, max-age=${maxAge}`;
  } else {
    headers['cache-control'] = 'no-store';
  }
  const bodyless = buffered.status === 204 || buffered.status === 205 || buffered.status === 304;
  return new Response(bodyless ? null : buffered.body.slice(), {
    status: buffered.status,
    headers,
  });
}

const encoder = new TextEncoder();

function jsonErrorBuffered(status: number, body: Record<string, unknown>): BufferedResponse {
  return {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
    },
    body: encoder.encode(JSON.stringify(body)),
    cacheable: false,
  };
}

interface ReadCappedResult {
  readonly ok: boolean;
  readonly bytes: Uint8Array;
}

async function readCappedBody(
  body: ReadableStream<Uint8Array> | null,
  maxBytes: number,
): Promise<ReadCappedResult> {
  if (body === null) return { ok: true, bytes: new Uint8Array(0) };
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value === undefined) continue;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel().catch(() => undefined);
      return { ok: false, bytes: new Uint8Array(0) };
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return { ok: true, bytes };
}

type CacheKind = 'metadata' | 'cover';

function metadataResponseCacheable(response: Response, headers: Record<string, string>): boolean {
  if (response.status !== 200) return false;
  if (response.headers.get('set-cookie') !== null) return false;
  const control = (headers['cache-control'] ?? '').toLowerCase();
  if (control.includes('no-store') || control.includes('private')) return false;
  const mediaType = (headers['content-type'] ?? '').split(';')[0]?.trim().toLowerCase() ?? '';
  return (
    mediaType === 'application/json' ||
    mediaType.endsWith('+json') ||
    mediaType === 'text/html' ||
    mediaType === 'application/xhtml+xml'
  );
}

function coverResponseCacheable(
  response: Response,
  headers: Record<string, string>,
  byteLength: number,
): boolean {
  if (response.status !== 200) return false;
  if (byteLength <= 0 || byteLength > MAX_CACHED_COVER_BYTES) return false;
  if (response.headers.get('set-cookie') !== null) return false;
  const control = (headers['cache-control'] ?? '').toLowerCase();
  if (control.includes('no-store') || control.includes('private')) return false;
  const mediaType = (headers['content-type'] ?? '').split(';')[0]?.trim().toLowerCase() ?? '';
  return mediaType.startsWith('image/') && mediaType !== 'image/svg+xml';
}

function isCoverCacheEligible(
  entry: CompiledPolicyEntry,
  plan: CompiledOperationPlan,
  operationParam: string,
  targetUrl: URL,
): boolean {
  if (plan.name !== 'cover') return false;
  if (operationParam === 'cover') return true;
  if (operationParam.length > 0) return false;
  const pagePlan = entry.document.resources.get('page');
  if (pagePlan === undefined) return true;
  // Untyped caller: only treat as a cover when the URL cannot also match `page`
  // (e.g. MangaDex `/covers/...` vs `/data/...`), never on wildcard-tail providers
  // where `cover` and `page` share `/{*path}`.
  return !validatePlanIntent(entry.document, pagePlan, {
    url: targetUrl.toString(),
    method: 'GET',
  }).ok;
}

/** Wraps a response body so an upstream concurrency lease is released on completion/cancel/error. */
function wrapWithRelease(
  stream: ReadableStream<Uint8Array>,
  release: () => Promise<void>,
): ReadableStream<Uint8Array> {
  const reader = stream.getReader();
  let finished = false;
  const finish = async (): Promise<void> => {
    if (finished) return;
    finished = true;
    await release();
  };
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        const { done, value } = await reader.read();
        if (done) {
          await finish();
          controller.close();
          return;
        }
        if (value !== undefined) controller.enqueue(value);
      } catch (error) {
        try {
          await finish();
        } finally {
          controller.error(error);
        }
      }
    },
    async cancel(reason) {
      try {
        await reader.cancel(reason).catch(() => undefined);
      } finally {
        await finish();
      }
    },
  });
}

/** Reads an upstream outcome into an independently-readable buffered result for cache/single-flight. */
async function bufferOutcome(
  outcome: FetchOutcome,
  cacheKind: CacheKind,
): Promise<BufferedResponse> {
  if (outcome.kind !== 'response') {
    const response = outcome.response;
    let bytes: Uint8Array;
    try {
      bytes = new Uint8Array(await response.arrayBuffer());
    } catch {
      await response.body?.cancel().catch(() => undefined);
      bytes = new Uint8Array(0);
    }
    return {
      status: response.status,
      headers: gatewayResponseHeaders(response),
      body: bytes,
      cacheable: false,
      ...(outcome.transient === true ? { transient: true } : {}),
    };
  }
  const response = outcome.response;
  try {
    let read: ReadCappedResult;
    try {
      read = await readCappedBody(response.body, outcome.maxBytes);
    } catch {
      return {
        ...jsonErrorBuffered(502, { error: 'upstream_error', host: outcome.host }),
        transient: true,
      };
    }
    if (!read.ok) {
      return jsonErrorBuffered(502, { error: 'body_too_large', host: outcome.host });
    }
    const headers = upstreamHeaders(response);
    headers['content-length'] = String(read.bytes.byteLength);
    const cacheable =
      cacheKind === 'metadata'
        ? metadataResponseCacheable(response, headers)
        : coverResponseCacheable(response, headers, read.bytes.byteLength);
    return {
      status: response.status,
      headers,
      body: read.bytes,
      cacheable,
      answered: true,
    };
  } finally {
    await outcome.release?.();
  }
}

/** Streams a body while refusing to pass more than the cap on to the client. */
function cappedBody(
  body: ReadableStream<Uint8Array> | null,
  maxBytes: number,
): ReadableStream<Uint8Array> | null {
  if (body === null) return null;
  let seen = 0;
  return body.pipeThrough(
    new TransformStream<Uint8Array, Uint8Array>({
      transform(chunk, controller) {
        seen += chunk.byteLength;
        if (seen > maxBytes) {
          controller.error(new Error('upstream body exceeded the gateway cap'));
          return;
        }
        controller.enqueue(chunk);
      },
    }),
  );
}

interface UpstreamResult {
  readonly kind: 'response';
  readonly response: Response;
  readonly host: string;
  readonly hops: number;
  readonly maxBytes: number;
  /** Releases the upstream host concurrency lease once body handling finishes. */
  readonly release?: () => Promise<void>;
}

type FetchOutcome =
  | UpstreamResult
  | {
      readonly kind: 'refused' | 'error';
      readonly response: Response;
      /**
       * A rate limit, timeout, transport failure or 5xx. Policy refusals, kills, limiter
       * outages and broken bounds are not transient: a stale copy must never mask those.
       */
      readonly transient?: true;
    };

interface FetchPlanContext {
  readonly entry: CompiledPolicyEntry;
  readonly plan: CompiledOperationPlan;
  readonly body?: string | undefined;
  readonly contentType?: string | undefined;
  readonly userId: string;
  readonly timeoutMs: number;
  readonly maxBytes: number;
  readonly maxRedirects: number;
  /** The first host's answer, when it came with the admission. */
  readonly hostDecision?: HostConsumeResult | undefined;
  /** Whether that answer is older than a wait for the account. */
  readonly waited: boolean;
  readonly killState: KillSwitchState;
}

function leaseReleaser(quota: QuotaClient, host: string, leaseId: string): () => Promise<void> {
  let pending: Promise<void> | undefined;
  return () => {
    if (pending === undefined) {
      // Release failures are tolerated: the lease's expiry is the crash bound.
      pending = quota.releaseHost(host, leaseId).catch(() => undefined);
    }
    return pending;
  };
}

function parseHeadersParam(
  raw: string | null,
):
  | { readonly ok: true; readonly value: Record<string, string> | undefined }
  | { readonly ok: false } {
  if (raw === null || raw.length === 0) return { ok: true, value: undefined };
  if (raw.length > 4096) return { ok: false };
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { ok: false };
  }
  if (!isRecord(parsed)) return { ok: false };
  const entries = Object.entries(parsed);
  if (entries.length > 16) return { ok: false };
  const out: Record<string, string> = {};
  for (const [name, value] of entries) {
    if (typeof name !== 'string' || typeof value !== 'string') return { ok: false };
    if (name.length === 0 || name.length > 64) return { ok: false };
    out[name] = value;
  }
  return { ok: true, value: out };
}

function normalizedHost(url: URL): string {
  return url.hostname.toLowerCase().replace(/\.$/, '');
}

/**
 * `endpointClass`, but only with a first segment the reviewed policy spells out. Where it has
 * a placeholder the segment can be a title, and this value is logged and stored.
 */
function reviewedEndpoint(
  document: CompiledPolicyEntry['document'],
  plan: CompiledOperationPlan,
  host: string,
  pathname: string,
): string {
  const endpoint = endpointClass(host, pathname);
  const templates = [...plan.paths, ...document.redirects.flatMap((edge) => edge.paths)];
  return templates.some(
    (path) => !/^\/*[^/]*\{/.test(path) && endpointClass(host, path) === endpoint,
  )
    ? endpoint
    : host;
}

function hostRequest(
  entry: CompiledPolicyEntry,
  plan: CompiledOperationPlan,
  target: URL,
): HostRequest {
  const host = normalizedHost(target);
  return {
    host,
    endpoint: reviewedEndpoint(entry.document, plan, host, target.pathname),
    providerId: entry.providerId,
    image: hasImagePace(entry.document, plan.name, host, target.pathname),
  };
}

type FetchFieldsResult =
  | { readonly ok: true; readonly params: URLSearchParams }
  | { readonly ok: false; readonly reason: 'body_too_large' | 'read_error' };

/** The request's fields: a POST form body, or the query string of the older GET form. */
async function readFetchFields(request: Request): Promise<FetchFieldsResult> {
  if (request.method === 'GET') {
    return { ok: true, params: new URL(request.url).searchParams };
  }
  try {
    const body = await readCappedBody(request.body, MAX_FETCH_FORM_BYTES);
    if (!body.ok) return { ok: false, reason: 'body_too_large' };
    return { ok: true, params: new URLSearchParams(new TextDecoder().decode(body.bytes)) };
  } catch {
    // The caller went away mid-body.
    return { ok: false, reason: 'read_error' };
  }
}

/**
 * The turn of a request that waited for it, or the refusal of a source that has asked everyone to
 * stop meanwhile. Its lease goes back unless the request may go out.
 */
async function stillOpen(
  quota: QuotaClient,
  { host, endpoint, providerId }: HostRequest,
  turn: HostConsumeResult & { readonly ok: true },
): Promise<HostConsumeResult> {
  let open = false;
  try {
    const park = await quota.checkPark(host, endpoint, providerId);
    open = park.ok;
    return park.ok ? turn : park;
  } finally {
    if (!open && turn.leaseId !== undefined) await leaseReleaser(quota, host, turn.leaseId)();
  }
}

async function fetchUpstream(
  ctx: RequestContext,
  start: URL,
  planContext: FetchPlanContext,
): Promise<FetchOutcome> {
  const { killSwitch, quota, log } = ctx;
  const { entry, plan, userId, timeoutMs, maxBytes, maxRedirects, killState } = planContext;
  let target = start;
  let activeContentTypes: readonly string[] = plan.contentTypes;

  for (let hop = 0; hop <= maxRedirects; hop += 1) {
    const host = normalizedHost(target);
    const endpoint = reviewedEndpoint(entry.document, plan, host, target.pathname);
    if (killSwitch.isHostDisabled(killState, host)) {
      return { kind: 'refused', response: json({ error: 'not_available' }, 404, ctx.cors) };
    }
    let hostDecision: HostConsumeResult;
    try {
      const request = hostRequest(entry, plan, target);
      hostDecision = await ctx.hold(
        (holdMs) => quota.consumeHost(userId, holdMs, request),
        hop === 0 ? planContext.hostDecision : undefined,
      );
      if (hostDecision.ok && (hostDecision.waitMs > 0 || (hop === 0 && planContext.waited))) {
        hostDecision = await stillOpen(quota, request, hostDecision);
      }
    } catch (error) {
      log?.({
        event: 'limiter_unavailable',
        stage: error instanceof LimiterUnavailableError ? error.message : 'host',
      });
      return {
        kind: 'error',
        response: json({ error: 'limiter_unavailable' }, 503, ctx.cors),
      };
    }
    if (!hostDecision.ok) {
      const source =
        hostDecision.kind === 'endpoint_parked' ? 'upstream_mangadex' : 'gateway_quota';
      log?.({
        event: 'quota_refused',
        source,
        scope: hostDecision.kind,
        provider: entry.providerId,
        operation: plan.name,
        host,
        endpoint,
        retryAfterMs: hostDecision.retryAfterMs,
      });
      return {
        kind: 'refused',
        transient: true,
        response: rateLimitedResponse(
          ctx.cors,
          {
            error: 'rate_limited',
            source,
            scope: hostDecision.kind,
            host,
            endpoint,
          },
          hostDecision.retryAfterMs,
        ),
      };
    }
    const { leaseId } = hostDecision;
    const release = leaseId === undefined ? undefined : leaseReleaser(quota, host, leaseId);
    let keepLease = false;
    try {
      let response: Response;
      const startedAt = ctx.now();
      try {
        const outboundHeaders: Record<string, string> = {
          ...webTrafficHeaders(requestKindForPlan(plan), {
            ...(entry.document.userAgent !== undefined
              ? { userAgent: entry.document.userAgent }
              : {}),
          }),
          ...(plan.declaredHeaders ?? {}),
          ...(planContext.contentType !== undefined
            ? { 'content-type': planContext.contentType }
            : {}),
          'accept-encoding': 'gzip, br',
        };
        if (plan.imageReferer === 'origin' && entry.document.sourceOrigin !== undefined) {
          outboundHeaders['referer'] = `${entry.document.sourceOrigin}/`;
        }
        response = await ctx.fetchImpl(target, {
          method: plan.method,
          redirect: 'manual',
          headers: outboundHeaders,
          ...(planContext.body !== undefined ? { body: planContext.body } : {}),
          signal: AbortSignal.timeout(timeoutMs),
        });
      } catch (error) {
        const timeout = error instanceof Error && error.name === 'TimeoutError';
        log?.({
          event: 'upstream_failed',
          host,
          hop,
          provider: entry.providerId,
          operation: plan.name,
          reason: timeout ? 'timeout' : 'transport',
        });
        return {
          kind: 'error',
          transient: true,
          response: json(
            { error: timeout ? 'upstream_timeout' : 'upstream_error', host },
            502,
            ctx.cors,
          ),
        };
      }

      const elapsedMs = ctx.now() - startedAt;
      log?.({
        event: 'upstream',
        host,
        status: response.status,
        hop,
        elapsedMs,
        provider: entry.providerId,
        operation: plan.name,
      });

      if (response.status >= 300 && response.status < 400) {
        // Non-idempotent POST requests are never replayed or downgraded across redirects.
        if (plan.method !== 'GET') {
          await response.body?.cancel().catch(() => undefined);
          return {
            kind: 'refused',
            response: json({ error: 'redirect_not_allowed' }, 403, ctx.cors),
          };
        }
        const location = response.headers.get('location');
        if (location === null) {
          return {
            kind: 'error',
            response: json({ error: 'upstream_error', host }, 502, ctx.cors),
          };
        }
        if (hop === maxRedirects) {
          await response.body?.cancel().catch(() => undefined);
          return {
            kind: 'refused',
            response: json({ error: 'too_many_redirects' }, 502, ctx.cors),
          };
        }
        let next: URL;
        try {
          next = new URL(location, target);
        } catch {
          await response.body?.cancel().catch(() => undefined);
          return {
            kind: 'refused',
            response: json({ error: 'invalid_redirect' }, 502, ctx.cors),
          };
        }
        const parsed = parseTargetUrl(next.toString());
        if (!parsed.ok) {
          await response.body?.cancel().catch(() => undefined);
          return {
            kind: 'refused',
            response: json(
              {
                error:
                  parsed.reason === 'blocked_host' ? 'blocked_address' : 'redirect_not_allowed',
              },
              403,
              ctx.cors,
            ),
          };
        }
        const match = matchRedirect(entry.document, plan, host, parsed.value.url.toString());
        if (!match.ok) {
          await response.body?.cancel().catch(() => undefined);
          return {
            kind: 'refused',
            response: json({ error: 'redirect_not_allowed' }, 403, ctx.cors),
          };
        }
        await response.body?.cancel().catch(() => undefined);
        target = parsed.value.url;
        activeContentTypes = match.contentTypes;
        continue;
      }

      if (response.status === 429) {
        const parkMs = parseRetryAfter(
          response.headers.get('retry-after'),
          DEFAULT_UPSTREAM_PARK_MS,
          {
            epochValue: response.headers.get('x-ratelimit-retry-after'),
            nowMs: ctx.now(),
          },
        );
        try {
          await quota.parkProvider(
            entry.providerId,
            entry.document.domains,
            host,
            endpoint,
            parkMs,
          );
        } catch (error) {
          await response.body?.cancel().catch(() => undefined);
          log?.({
            event: 'limiter_unavailable',
            stage: error instanceof LimiterUnavailableError ? error.message : 'park',
          });
          return {
            kind: 'error',
            response: json({ error: 'limiter_unavailable' }, 503, ctx.cors),
          };
        }
        await response.body?.cancel().catch(() => undefined);
        log?.({
          event: 'upstream_parked',
          source: 'upstream_mangadex',
          provider: entry.providerId,
          operation: plan.name,
          host,
          endpoint,
          parkMs,
        });
        return {
          kind: 'refused',
          transient: true,
          response: rateLimitedResponse(
            ctx.cors,
            {
              error: 'rate_limited',
              source: 'upstream_mangadex',
              scope: 'endpoint_parked',
              host,
              endpoint,
            },
            parkMs,
          ),
        };
      }

      if (response.status >= 500) {
        await response.body?.cancel().catch(() => undefined);
        return {
          kind: 'error',
          transient: true,
          response: json({ error: 'upstream_error', status: response.status, host }, 502, ctx.cors),
        };
      }

      if (response.status === 405) {
        // Never forward an upstream 405: the web client treats a 405 with
        // `{"error":"method_not_allowed"}` as an older gateway that only accepts GET.
        await response.body?.cancel().catch(() => undefined);
        return {
          kind: 'error',
          response: json({ error: 'upstream_error', status: 405, host }, 502, ctx.cors),
        };
      }

      const declared = Number(response.headers.get('content-length') ?? Number.NaN);
      if (Number.isFinite(declared) && declared > maxBytes) {
        await response.body?.cancel().catch(() => undefined);
        return {
          kind: 'error',
          response: json({ error: 'body_too_large', host }, 502, ctx.cors),
        };
      }
      if (
        response.status !== 204 &&
        response.status !== 205 &&
        response.status !== 304 &&
        !contentTypeAllowed(activeContentTypes, response.headers.get('content-type'))
      ) {
        await response.body?.cancel().catch(() => undefined);
        return {
          kind: 'error',
          response: json({ error: 'content_type_not_allowed', host }, 502, ctx.cors),
        };
      }

      keepLease = true;
      return {
        kind: 'response',
        response,
        host,
        hops: hop + 1,
        maxBytes,
        ...(release !== undefined ? { release } : {}),
      };
    } finally {
      if (!keepLease) await release?.();
    }
  }

  return { kind: 'refused', response: json({ error: 'too_many_redirects' }, 502, ctx.cors) };
}

function passThrough(ctx: RequestContext, upstream: UpstreamResult): Response {
  const headers: Record<string, string> = {
    ...ctx.cors,
    ...upstreamHeaders(upstream.response),
    'cache-control': 'no-store',
  };
  const declared = Number(upstream.response.headers.get('content-length') ?? Number.NaN);
  const encoded = hasNonIdentityEncoding(upstream.response.headers);
  let body =
    !encoded && Number.isFinite(declared) && declared <= upstream.maxBytes
      ? upstream.response.body
      : cappedBody(upstream.response.body, upstream.maxBytes);
  if (upstream.release !== undefined) {
    const release = upstream.release;
    if (body === null) {
      void release();
    } else {
      body = wrapWithRelease(body, release);
    }
  }
  return new Response(body, {
    status: upstream.response.status,
    headers,
  });
}

/** Constant-time-ish equality for the health secret (length still leaks, as usual). */
function tokenMatches(presented: string, expected: string): boolean {
  if (presented.length !== expected.length) return false;
  let diff = 0;
  for (let i = 0; i < presented.length; i += 1) {
    diff |= presented.charCodeAt(i) ^ expected.charCodeAt(i);
  }
  return diff === 0;
}

export function createGateway(env: GatewayEnv, deps: GatewayDeps = {}) {
  const now = deps.now ?? (() => Date.now());
  // Bind the global: workerd's `fetch` rejects a call whose `this` is not the
  // global scope ("Illegal invocation"), and the handler passes it as a value.
  const fetchImpl =
    deps.fetchImpl ??
    ((input: RequestInfo | URL, init?: RequestInit) => globalThis.fetch(input, init));
  const log = deps.log;
  const auth = createAuthVerifier({
    env,
    deps: { fetchImpl, now, ...(log !== undefined ? { log } : {}) },
  });
  const killSwitch = createKillSwitch(env, now);
  const corsPolicy = parseCorsPolicy(env.GATEWAY_ORIGIN);
  const timeoutMs = readPositiveInt(env.GATEWAY_TIMEOUT_MS, DEFAULT_TIMEOUT_MS);
  const maxBytes = readPositiveInt(env.GATEWAY_MAX_BYTES, DEFAULT_MAX_BYTES);
  const quotaTimeoutMs = readPositiveInt(env.QUOTA_TIMEOUT_MS, DEFAULT_QUOTA_TIMEOUT_MS);
  const quota = createQuotaClient({ env, now, timeoutMs: quotaTimeoutMs });
  const policySource = createPolicySource({
    deployed: deps.policy ?? policyArtifact,
    trustRootOverride: env.GATEWAY_TRUST_ROOT,
    channel: policyChannel(env.GATEWAY_CHANNEL),
    kv: env.GATEWAY_KV,
    store: quota.policyStore,
    now,
    log,
  });
  const quotaHoldMs = readNonNegativeInt(env.QUOTA_HOLD_MS, DEFAULT_QUOTA_HOLD_MS);
  const sleep = deps.sleep ?? ((ms) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const hold = createBurstHold(quotaHoldMs, sleep);
  const cache = createMetadataCache({
    ttlMs: readNonNegativeInt(env.METADATA_CACHE_TTL_MS, DEFAULT_METADATA_CACHE_TTL_MS),
    maxStaleAgeMs: readNonNegativeInt(
      env.METADATA_STALE_MAX_AGE_MS,
      DEFAULT_METADATA_STALE_MAX_AGE_MS,
    ),
    now,
    ...(deps.cacheApi !== undefined ? { cacheApi: deps.cacheApi } : {}),
  });
  const coverCache = createMetadataCache({
    ttlMs: readNonNegativeInt(env.COVER_CACHE_TTL_MS, DEFAULT_COVER_CACHE_TTL_MS),
    now,
    maxMemoryEntries: 256,
    maxMemoryBytes: 16 * 1024 * 1024,
    ...(deps.cacheApi !== undefined ? { cacheApi: deps.cacheApi } : {}),
  });

  const limiterRefusal = (stage: string, cors: Readonly<Record<string, string>>): Response => {
    log?.({ event: 'limiter_unavailable', stage });
    return json({ error: 'limiter_unavailable' }, 503, cors);
  };

  async function handleHealth(
    request: Request,
    cors: Readonly<Record<string, string>>,
  ): Promise<Response> {
    // Monitoring-only: requires the HEALTH_TOKEN secret so anonymous pings
    // neither learn configuration nor spend the fetch budget. Health never
    // counts as a fetch invocation.
    const expected = env.HEALTH_TOKEN?.trim() ?? '';
    if (expected.length === 0) return json({ error: 'not_found' }, 404, cors);
    if (!tokenMatches(request.headers.get('x-health-token') ?? '', expected)) {
      return json({ error: 'unauthorized' }, 401, cors);
    }
    const policy = await policySource.current();
    const summary = await policy.registry.summary();
    let status: QuotaStatusSnapshot | undefined;
    let limiterAvailable = true;
    try {
      status = await quota.status();
    } catch {
      limiterAvailable = false;
    }
    const fallbackConfig = quotaConfigFromEnv(env);
    const fallbackLimits = {
      userRpm: fallbackConfig.userRpm,
      userBurst: fallbackConfig.userBurst,
      hostRpm: fallbackConfig.hostRpm,
      hostBurst: fallbackConfig.hostBurst,
      hostUserSharePercent: fallbackConfig.hostUserSharePercent,
      hostConcurrency: fallbackConfig.hostConcurrency,
      hostConcurrencyLeaseMs: fallbackConfig.hostConcurrencyLeaseMs,
      userDaily: fallbackConfig.userDaily,
      dailyKeptForOthers: fallbackConfig.dailyKeptForOthers,
      dailyBudget: fallbackConfig.dailyBudget,
      dailyReserve: fallbackConfig.dailyReserve,
    };
    const limits = {
      ...fallbackLimits,
      ...(status?.limits ?? {}),
      metadataCacheTtlMs: cache.ttlMs,
      metadataStaleMaxAgeMs: cache.maxStaleAgeMs,
      coverCacheTtlMs: coverCache.ttlMs,
    };
    const refusals = status?.refusals ?? {};
    const upstream = status?.upstream ?? {
      rateLimited429: 0,
      parks: 0,
      byHost: {},
      parkHorizons: [],
    };
    const hostCount = new Set(
      summary.entries.flatMap((entry) => entry.domains.map((domain) => domain.toLowerCase())),
    ).size;
    return json(
      {
        status: limiterAvailable ? 'ok' : 'degraded',
        authConfigured: (env.SUPABASE_URL ?? '').length > 0,
        allowlistedHosts: hostCount > 0 ? hostCount : ALLOWED_HOSTS.length,
        budgetRemaining: status?.budgetRemaining ?? 0,
        effectiveBudget: status?.effectiveBudget ?? 0,
        limiterConfigured: env.GATEWAY_QUOTA !== undefined,
        limiterAvailable,
        policyEntries: summary.entries.length,
        policyFailures: summary.failures,
        policy: {
          channel: policySource.channel,
          origin: policy.origin,
          revision: policy.revision,
          rejected: policy.rejected,
        },
        minimumClientVersion: summary.minimumClientVersion,
        limits,
        cache: cache.stats(),
        coverCache: coverCache.stats(),
        refusals,
        upstream,
      },
      200,
      cors,
    );
  }

  async function handleRegistry(
    request: Request,
    invocation: InvocationDecision,
    path: string,
    cors: Readonly<Record<string, string>>,
  ): Promise<Response> {
    if (request.method !== 'GET') return json({ error: 'method_not_allowed' }, 405, cors);
    if (invocation.budgetSpent) {
      try {
        await quota.recordRefusal('gateway_quota', 'budget');
      } catch {
        // Counter persistence is best-effort; the stop still applies.
      }
      log?.({
        event: 'budget_refused',
        source: 'gateway_quota',
        scope: 'budget',
        retryAfterMs: invocation.retryAfterMs,
      });
      return budgetResponse(cors, invocation.retryAfterMs);
    }
    const parts = path.split('/');
    if (parts.length !== 4 || parts[1] !== 'registry') {
      return json({ error: 'not_found' }, 404, cors);
    }
    let providerId: string;
    try {
      providerId = decodeURIComponent(parts[2] ?? '').toLowerCase();
    } catch {
      return json({ error: 'not_found' }, 404, cors);
    }
    const revisionRaw = parts[3] ?? '';
    if (!PROVIDER_PATTERN.test(providerId) || !/^[1-9][0-9]{0,9}$/.test(revisionRaw)) {
      return json({ error: 'not_found' }, 404, cors);
    }
    const { registry } = await policySource.current();
    const { fatal, minimumClientVersion } = await registry.header();
    if (fatal !== undefined) return json({ error: 'policy_unavailable' }, 503, cors);
    const entry = await registry.findPublic(providerId, Number(revisionRaw));
    if (entry === undefined) return json({ error: 'not_found' }, 404, cors);
    return new Response(
      JSON.stringify({
        policyVersion: 1,
        minimumClientVersion,
        entry,
        signedDescriptor: gatewaySignedDescriptor(entry),
      }),
      {
        status: 200,
        headers: {
          ...cors,
          'content-type': 'application/json; charset=utf-8',
          'cache-control': REGISTRY_CACHE_CONTROL,
        },
      },
    );
  }

  /** `meter` tells the caller that the admission has counted this invocation. */
  async function handleFetch(
    request: Request,
    meter: { counted: boolean },
    cors: Readonly<Record<string, string>>,
  ): Promise<Response> {
    if (request.method !== 'GET' && request.method !== 'POST') {
      return json({ error: 'method_not_allowed' }, 405, cors);
    }

    const authOutcome = await auth.verify(request.headers.get('authorization'));
    if (!authOutcome.ok) {
      log?.({ event: 'auth_refused', status: authOutcome.status, reason: authOutcome.reason });
      return json({ error: authOutcome.error }, authOutcome.status, cors);
    }
    const userId = authOutcome.userId;

    const killState = await killSwitch.read();
    if (!killState.available) {
      log?.({ event: 'gateway_unavailable', reason: 'kill_switch_cold_failure' });
      return json({ error: 'gateway_unavailable' }, 503, cors);
    }
    if (killSwitch.isGatewayDisabled(killState)) {
      return json({ error: 'gateway_disabled' }, 503, cors);
    }
    if (
      killSwitch.isUserDisabled(killState, userId) ||
      killSwitch.isSessionDisabled(killState, userId, authOutcome.sessionId)
    ) {
      return json({ error: 'not_available' }, 404, cors);
    }
    const userKill = await killSwitch.readUserDisabled(userId);
    if (!userKill.available) {
      log?.({ event: 'gateway_unavailable', reason: 'kill_switch_user_cold_failure' });
      return json({ error: 'gateway_unavailable' }, 503, cors);
    }
    if (userKill.disabled) {
      return json({ error: 'not_available' }, 404, cors);
    }

    const fieldsResult = await readFetchFields(request);
    if (!fieldsResult.ok) {
      if (fieldsResult.reason === 'body_too_large') {
        return json({ error: 'plan_denied', constraint: 'body' }, 403, cors);
      }
      return json({ error: 'bad_url' }, 400, cors);
    }
    const params = fieldsResult.params;
    const raw = params.get('url');
    if (raw === null || raw.length === 0) {
      return json({ error: 'bad_url' }, 400, cors);
    }
    const parsed = parseTargetUrl(raw);
    if (!parsed.ok) {
      if (parsed.reason === 'blocked_host') {
        return json({ error: 'blocked_address' }, 403, cors);
      }
      return json({ error: 'bad_url' }, 400, cors);
    }
    if (killSwitch.isHostDisabled(killState, normalizedHost(parsed.value.url))) {
      return json({ error: 'not_available' }, 404, cors);
    }

    const providerParam = params.get('provider')?.trim().toLowerCase() ?? '';
    if (providerParam.length === 0) {
      // The legacy permissive `/fetch?url=` form is retired; no provider claim
      // means no reviewed plan to check, so fail closed before any fetch.
      return json({ error: 'plan_required' }, 403, cors);
    }
    if (!PROVIDER_PATTERN.test(providerParam)) {
      return json({ error: 'plan_not_found' }, 403, cors);
    }
    const operationParam = params.get('operation')?.trim() ?? '';
    if (operationParam.length > 0 && !OPERATION_PATTERN.test(operationParam)) {
      return json({ error: 'plan_not_found' }, 403, cors);
    }
    const versionParam = params.get('version')?.trim();
    if (
      versionParam !== undefined &&
      versionParam.length > 0 &&
      !VERSION_PATTERN.test(versionParam)
    ) {
      return json({ error: 'plan_not_found' }, 403, cors);
    }
    const digestParam = params.get('digest')?.trim().toLowerCase();
    if (digestParam !== undefined && digestParam.length > 0 && !DIGEST_PATTERN.test(digestParam)) {
      return json({ error: 'plan_mismatch' }, 403, cors);
    }
    const headersParam = parseHeadersParam(params.get('headers'));
    if (!headersParam.ok) {
      return json({ error: 'plan_denied', constraint: 'header' }, 403, cors);
    }
    const rawMethodParam = params.get('method')?.trim();
    const upstreamMethod =
      rawMethodParam === undefined || rawMethodParam.length === 0
        ? 'GET'
        : rawMethodParam.toUpperCase();
    const hasBodyParam = params.has('body');
    const upstreamBody = hasBodyParam ? (params.get('body') ?? '') : undefined;
    const rawContentType = params.get('contentType')?.trim();
    const upstreamContentType =
      rawContentType !== undefined && rawContentType.length > 0 ? rawContentType : undefined;

    // Legacy `GET /fetch` may never tunnel upstream POST methods or request bodies.
    if (request.method === 'GET') {
      if (upstreamMethod !== 'GET') {
        return json({ error: 'plan_denied', constraint: 'method' }, 403, cors);
      }
      if (hasBodyParam || upstreamContentType !== undefined) {
        return json({ error: 'plan_denied', constraint: 'body' }, 403, cors);
      }
    }

    const { registry } = await policySource.current();
    const evaluation = await registry.evaluate({
      providerId: providerParam,
      version: versionParam !== undefined && versionParam.length > 0 ? versionParam : undefined,
      digest: digestParam !== undefined && digestParam.length > 0 ? digestParam : undefined,
      operation: operationParam.length > 0 ? operationParam : undefined,
      intent: {
        url: raw,
        method: upstreamMethod,
        ...(headersParam.value !== undefined ? { headers: headersParam.value } : {}),
        ...(upstreamBody !== undefined ? { body: upstreamBody } : {}),
        ...(upstreamContentType !== undefined ? { contentType: upstreamContentType } : {}),
      },
      nowMs: now(),
    });
    if (!evaluation.ok) {
      log?.({
        event: 'plan_refused',
        provider: providerParam,
        operation: operationParam.length > 0 ? operationParam : undefined,
        status: evaluation.status,
        error: evaluation.error,
        reason: evaluation.reason,
        ...(evaluation.constraint !== undefined ? { constraint: evaluation.constraint } : {}),
      });
      const body: Record<string, unknown> = { error: evaluation.error };
      if (evaluation.constraint !== undefined) body['constraint'] = evaluation.constraint;
      return json(body, evaluation.status, cors);
    }
    const {
      entry,
      plan,
      url: targetUrl,
      body: canonicalBody,
      contentType: canonicalContentType,
    } = evaluation;

    if (killSwitch.isProviderDisabled(killState, entry.providerId, entry.version, entry.digest)) {
      return json({ error: 'not_available', scope: 'provider' }, 404, cors);
    }
    if (
      killSwitch.isRouteDisabled(
        killState,
        entry.providerId,
        entry.version,
        entry.digest,
        plan.name,
      )
    ) {
      return json({ error: 'not_available', scope: 'route' }, 404, cors);
    }
    // The initial host kill was already checked before plan resolution, so a
    // disabled host is refused even when the path is not reviewed.

    const targetHost = normalizedHost(targetUrl);
    const targetEndpoint = reviewedEndpoint(entry.document, plan, targetHost, targetUrl.pathname);

    // Never cache POST responses in edge/isolate caches: Cache API rejects POST
    // keys and POST payloads vary by body, so caching would risk cross-request leaks.
    const cacheKind: CacheKind | undefined =
      plan.method !== 'GET'
        ? undefined
        : cache.enabled && METADATA_CACHE_OPERATIONS.has(plan.name)
          ? 'metadata'
          : coverCache.enabled && isCoverCacheEligible(entry, plan, operationParam, targetUrl)
            ? 'cover'
            : undefined;

    let admission: Admission;
    try {
      // A cached answer needs no host turn, so only a request that always goes out asks for it.
      admission = await quota.admit(
        userId,
        quotaHoldMs,
        cacheKind === undefined ? hostRequest(entry, plan, targetUrl) : undefined,
      );
      meter.counted = true;
    } catch (error) {
      return limiterRefusal(
        error instanceof LimiterUnavailableError ? error.message : 'admit',
        cors,
      );
    }
    const { invocation, user: userDecision } = admission;
    if (invocation.budgetSpent || userDecision === undefined) {
      log?.({
        event: 'budget_refused',
        source: 'gateway_quota',
        scope: 'budget',
        provider: entry.providerId,
        operation: plan.name,
        host: targetHost,
        endpoint: targetEndpoint,
        retryAfterMs: invocation.retryAfterMs,
      });
      return budgetResponse(cors, invocation.retryAfterMs);
    }
    if (!userDecision.ok) {
      const scope = userDecision.kind;
      log?.({
        event: 'quota_refused',
        source: 'gateway_quota',
        scope,
        provider: entry.providerId,
        operation: plan.name,
        host: targetHost,
        endpoint: targetEndpoint,
        retryAfterMs: userDecision.retryAfterMs,
      });
      if (userDecision.kind === 'user_daily') {
        return rateLimitedResponse(
          cors,
          {
            error: 'rate_limited',
            source: 'gateway_quota',
            scope: 'user_daily',
            host: targetHost,
            endpoint: targetEndpoint,
            message:
              "You have reached your share of the gateway's daily budget. Try again after midnight UTC.",
          },
          userDecision.retryAfterMs,
        );
      }
      return rateLimitedResponse(
        cors,
        {
          error: 'rate_limited',
          source: 'gateway_quota',
          scope: 'user_rate',
          host: targetHost,
          endpoint: targetEndpoint,
        },
        userDecision.retryAfterMs,
      );
    }

    const userWaitMs = userDecision.waitMs;
    if (userWaitMs > 0) await sleep(userWaitMs);
    const hostDecision =
      admission.host?.ok === true
        ? { ...admission.host, waitMs: Math.max(0, admission.host.waitMs - userWaitMs) }
        : admission.host;

    const ctx: RequestContext = {
      env,
      now,
      fetchImpl,
      log,
      cors,
      killSwitch,
      quota,
      hold,
    };
    const effectiveTimeout = Math.min(timeoutMs, entry.document.timeoutMs ?? timeoutMs);
    const effectiveMaxBytes = Math.min(maxBytes, entry.document.maxBytes ?? maxBytes);
    const effectiveMaxRedirects = Math.min(
      MAX_REDIRECTS,
      entry.document.maxRedirects ?? MAX_REDIRECTS,
    );
    const planContext: FetchPlanContext = {
      entry,
      plan,
      ...(canonicalBody !== undefined ? { body: canonicalBody } : {}),
      ...(canonicalContentType !== undefined ? { contentType: canonicalContentType } : {}),
      userId,
      timeoutMs: effectiveTimeout,
      maxBytes: effectiveMaxBytes,
      maxRedirects: effectiveMaxRedirects,
      hostDecision,
      waited: userWaitMs > 0 && hostDecision !== undefined,
      killState,
    };

    if (cacheKind !== undefined) {
      const activeCache = cacheKind === 'cover' ? coverCache : cache;
      const coverReferer =
        cacheKind === 'cover' &&
        plan.imageReferer === 'origin' &&
        entry.document.sourceOrigin !== undefined
          ? `${entry.document.sourceOrigin}/`
          : undefined;
      const cacheKey = (cacheKind === 'metadata' ? metadataCacheKey : coverCacheKey)({
        providerId: entry.providerId,
        version: entry.version,
        digest: entry.digest,
        operation: plan.name,
        url: targetUrl.toString(),
        ...(coverReferer !== undefined ? { referer: coverReferer } : {}),
      });
      // Cache hits and single-flight coalesced reads serve from edge storage
      // without extra DO park/host RPCs or upstream calls. Cache misses still
      // enforce parks, host rate limits and concurrency inside fetchUpstream.
      let buffered: CachedResponse;
      try {
        buffered = await activeCache.getOrFetch(cacheKey, async (hasStale) => {
          const outcome = await fetchUpstream(
            ctx,
            targetUrl,
            hasStale
              ? { ...planContext, timeoutMs: Math.min(effectiveTimeout, STALE_FALLBACK_TIMEOUT_MS) }
              : planContext,
          );
          return bufferOutcome(outcome, cacheKind);
        });
      } catch {
        return json({ error: 'upstream_error' }, 502, cors);
      }
      if (buffered.staleAgeMs !== undefined) {
        log?.({
          event: 'stale_served',
          provider: entry.providerId,
          operation: plan.name,
          host: targetHost,
          endpoint: targetEndpoint,
          ageMs: buffered.staleAgeMs,
        });
      }
      return bufferedResponse(cors, buffered, activeCache.ttlMs, cacheKind);
    }

    const upstream = await fetchUpstream(ctx, targetUrl, planContext);
    if (upstream.kind !== 'response') return upstream.response;
    return passThrough(ctx, upstream);
  }

  async function handle(request: Request): Promise<Response> {
    const path = new URL(request.url).pathname;
    const cors = corsHeaders(corsPolicy, request.headers.get('origin'));
    if (path === '/health') return handleHealth(request, cors);
    // CORS preflights are answered at the edge without touching the global
    // Quota Durable Object so every distinct URL does not pay a serialized RPC
    // round-trip or double-count against the daily budget.
    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: cors });
    }

    // Every non-preflight invocation, denials included, spends the
    // Workers daily allowance. The decision lives in the shared Durable Object;
    // a missing/failing limiter refuses closed instead of using isolate state.
    // An admitted fetch is counted with its admission, so only a denied one asks here.
    let denied: Response | undefined;
    if (path === '/fetch') {
      const meter = { counted: false };
      denied = await handleFetch(request, meter, cors);
      if (meter.counted) return denied;
    }
    let invocation: InvocationDecision;
    try {
      invocation = await quota.countInvocation();
    } catch (error) {
      return limiterRefusal(
        error instanceof LimiterUnavailableError ? error.message : 'count',
        cors,
      );
    }
    if (path.startsWith('/registry/')) return handleRegistry(request, invocation, path, cors);
    return denied ?? json({ error: 'not_found' }, 404, cors);
  }

  return { handle };
}

/** A tiny structural check so a misconfigured deploy fails loudly, not silently open. */
export function isConfigured(env: GatewayEnv): boolean {
  return (
    (env.SUPABASE_URL ?? '').trim().length > 0 && (env.SUPABASE_ANON_KEY ?? '').trim().length > 0
  );
}

export function blockedHostname(hostname: string): boolean {
  return isBlockedNetworkHost(hostname);
}

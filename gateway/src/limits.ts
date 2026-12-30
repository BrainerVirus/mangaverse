/**
 * Strongly coordinated gateway quotas (proposal §4 Gateway v2 item 6, S14).
 *
 * The state machine lives here; `QuotaDurableObject` in `quota-do.ts` owns one
 * instance for the whole deployment and serializes every mutation. That is the
 * cross-isolate mechanism: per-user minute/daily buckets, per-site minute
 * buckets, per-account host share, in-flight host leases, endpoint/provider
 * parks and the shared daily budget are all decided in one named Durable
 * Object rather than per isolate.
 *
 * Buckets use a steady refill rate (`rpm / 60 s`) with a small, separate burst
 * capacity (`USER_BURST` / `HOST_BURST`, defaults 240 / 12). A fresh bucket starts
 * at the burst capacity, never at the full per-minute rate, so a cold bucket
 * cannot fire a destructive burst at MangaDex. A single account also draws from
 * a per-host share bucket (`HOST_USER_SHARE_PERCENT`, default 50) so one heavy
 * account cannot drain the shared host allowance while others need it.
 *
 * KV remains for emergency deny/configuration only, never for strict atomic
 * budgets. A gateway with no bound quota object, or one whose object fails,
 * refuses the request closed (`503 limiter_unavailable`) instead of falling back
 * to an isolate-local counter that would overshoot.
 */

/** The longest wait a request may be granted together with an in-flight lease. */
export const LEASE_WAIT_MS = 1_000;

export interface LimitConfig {
  /** Steady requests per minute one account may make. */
  readonly userRpm: number;
  /** Small burst capacity for a fresh/refilled account bucket. */
  readonly userBurst: number;
  /** Steady requests per minute one upstream host receives through the gateway. */
  readonly hostRpm: number;
  /** Small burst capacity for a fresh/refilled host bucket. */
  readonly hostBurst: number;
  /** Steady image requests per minute for a host, apart from `hostRpm` (not MangaDex). */
  readonly imageRpm: number;
  /** Image requests a fresh or refilled host bucket gives at once. */
  readonly imageBurst: number;
  /** Percentage (1-100) of hostRpm or imageRpm one account may consume from a host bucket. */
  readonly hostUserSharePercent: number;
  /** Concurrent upstream requests allowed in flight per host. */
  readonly hostConcurrency: number;
  /** In-flight lease lifetime; a crashed request's lease expires at this bound. */
  readonly hostConcurrencyLeaseMs: number;
  /** Requests one account may make per UTC day before it needs room to spare. */
  readonly userDaily: number;
  /**
   * Past that share an account goes on while this many requests are left for all the others
   * together, so set it to the share times the other accounts. It is one pool in budget units: a
   * request that has to reach the source costs one to three, more when it waits for a place, and a
   * refused one still costs one.
   * The whole budget, which is what an unset variable means, makes the share a hard limit.
   */
  readonly dailyKeptForOthers: number;
  /** Requests per UTC day before the gateway stops fetching. */
  readonly dailyBudget: number;
  /**
   * Requests kept back from the fetch budget so token revocation, health checks
   * and operator traffic still work after a source spends the allowance.
   */
  readonly dailyReserve: number;
}

export const DEFAULT_LIMITS: LimitConfig = {
  userRpm: 1_200,
  userBurst: 240,
  hostRpm: 240,
  hostBurst: 12,
  imageRpm: 2_400,
  imageBurst: 200,
  hostUserSharePercent: 50,
  hostConcurrency: 8,
  hostConcurrencyLeaseMs: 15_000,
  userDaily: 10_000,
  dailyKeptForOthers: 100_000,
  dailyBudget: 100_000,
  dailyReserve: 5_000,
};

export interface BucketState {
  tokens: number;
  updatedAt: number;
}

export interface UserDayState {
  day: string;
  count: number;
}

export interface ProviderPark {
  /** Epoch milliseconds until which the provider is parked. */
  until: number;
  /** Reviewed host patterns (`example.com` or `*.example.com`) covered by the park. */
  domains: string[];
}

export interface QuotaCounters {
  /** Refusal counts by source (`gateway_quota` / `upstream_mangadex`) then scope. */
  refusals: Record<string, Record<string, number>>;
  /** Upstream 429 responses observed per UTC day. */
  upstream429: number;
  /** Upstream park actions recorded per UTC day. */
  parks: number;
  /** Upstream 429 count by host name (bounded by the reviewed policy hosts). */
  upstream429ByHost: Record<string, number>;
}

/** One Durable Object's complete persisted quota state. Plain JSON. */
export interface QuotaState {
  day: string;
  /** Random secret for the day's account tags; empty until the first account request. */
  accountKey: string;
  used: number;
  userBuckets: Record<string, BucketState>;
  hostBuckets: Record<string, BucketState>;
  /** Per-host per-account share buckets, keyed `host\u0000account tag`. */
  hostUserBuckets: Record<string, BucketState>;
  userDays: Record<string, UserDayState>;
  parked: Record<string, number>;
  parkedProviders: Record<string, ProviderPark>;
  /** Per-host in-flight leases: host -> leaseId -> expiry epoch ms. */
  hostInFlight: Record<string, Record<string, number>>;
  leaseSeq: number;
  counters: QuotaCounters;
}

export interface InvocationDecision {
  readonly ok: true;
  readonly budgetSpent: boolean;
  readonly budgetRemaining: number;
  readonly retryAfterMs: number;
}

export type QuotaRefusal =
  | { readonly ok: false; readonly kind: 'user_rate'; readonly retryAfterMs: number }
  | { readonly ok: false; readonly kind: 'user_daily'; readonly retryAfterMs: number }
  | { readonly ok: false; readonly kind: 'host_rate'; readonly retryAfterMs: number }
  | {
      readonly ok: false;
      readonly kind: 'endpoint_parked';
      readonly retryAfterMs: number;
    };

/** Granted: start after `waitMs`. */
export interface QuotaGrant {
  readonly ok: true;
  readonly waitMs: number;
}

/** Images take no lease, so `leaseId` is absent and nothing has to be released. */
export type HostConsumeResult = (QuotaGrant & { readonly leaseId?: string }) | QuotaRefusal;

/** One request's whole answer: its Worker invocation, its account and, when asked, its host. */
export interface Admission {
  readonly invocation: InvocationDecision;
  /** Absent when the daily budget is spent. */
  readonly user?: QuotaGrant | QuotaRefusal;
  /** Absent unless the caller named a host and the account was let in. */
  readonly host?: HostConsumeResult;
}

export interface HostConsumeInput {
  readonly host: string;
  readonly endpoint: string;
  readonly userId: string;
  readonly providerId?: string;
  readonly now: number;
  /** How long the caller will hold the request; a shorter wait is not a refusal. */
  readonly holdMs?: number;
  /** Image bytes: their own, larger host bucket and no in-flight lease. */
  readonly image?: boolean;
}

export interface ParkHorizon {
  readonly kind: 'endpoint' | 'provider';
  readonly key: string;
  readonly retryAfterMs: number;
  readonly domains?: readonly string[];
}

export interface QuotaStatus {
  readonly budgetRemaining: number;
  readonly effectiveBudget: number;
  readonly limits: {
    readonly userRpm: number;
    readonly userBurst: number;
    readonly hostRpm: number;
    readonly hostBurst: number;
    readonly imageRpm: number;
    readonly imageBurst: number;
    readonly hostUserSharePercent: number;
    readonly hostConcurrency: number;
    readonly hostConcurrencyLeaseMs: number;
    readonly userDaily: number;
    readonly dailyKeptForOthers: number;
    readonly dailyBudget: number;
    readonly dailyReserve: number;
  };
  readonly refusals: Record<string, Record<string, number>>;
  readonly upstream: {
    readonly rateLimited429: number;
    readonly parks: number;
    readonly byHost: Record<string, number>;
    readonly parkHorizons: readonly ParkHorizon[];
  };
}

function utcDayKey(now: number): string {
  return new Date(now).toISOString().slice(0, 10);
}

function msUntilUtcMidnight(now: number): number {
  const nextDay = Date.UTC(
    new Date(now).getUTCFullYear(),
    new Date(now).getUTCMonth(),
    new Date(now).getUTCDate() + 1,
  );
  return Math.max(1, Math.ceil((nextDay - now) / 1000) * 1000);
}

export function createCounters(): QuotaCounters {
  return {
    refusals: {},
    upstream429: 0,
    parks: 0,
    upstream429ByHost: {},
  };
}

export function createQuotaState(now = Date.now()): QuotaState {
  return {
    day: utcDayKey(now),
    accountKey: '',
    used: 0,
    userBuckets: {},
    hostBuckets: {},
    hostUserBuckets: {},
    userDays: {},
    parked: {},
    parkedProviders: {},
    hostInFlight: {},
    leaseSeq: 0,
    counters: createCounters(),
  };
}

/** Defensive load: an old or malformed stored value starts a clean day, never a crash. */
export function normalizeQuotaState(value: unknown, now = Date.now()): QuotaState {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return createQuotaState(now);
  }
  const record = value as Record<string, unknown>;
  const day = typeof record['day'] === 'string' ? record['day'] : utcDayKey(now);
  const used =
    typeof record['used'] === 'number' &&
    Number.isSafeInteger(record['used']) &&
    record['used'] >= 0
      ? record['used']
      : 0;
  return {
    day,
    accountKey: typeof record['accountKey'] === 'string' ? record['accountKey'] : '',
    used,
    userBuckets: bucketRecord(record['userBuckets']),
    hostBuckets: bucketRecord(record['hostBuckets']),
    hostUserBuckets: bucketRecord(record['hostUserBuckets']),
    userDays: userDayRecord(record['userDays']),
    parked: parkedRecord(record['parked']),
    parkedProviders: providerParkRecord(record['parkedProviders']),
    hostInFlight: hostInFlightRecord(record['hostInFlight']),
    leaseSeq:
      typeof record['leaseSeq'] === 'number' &&
      Number.isSafeInteger(record['leaseSeq']) &&
      record['leaseSeq'] >= 0
        ? record['leaseSeq']
        : 0,
    counters: countersRecord(record['counters']),
  };
}

function bucketRecord(value: unknown): Record<string, BucketState> {
  const out: Record<string, BucketState> = {};
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return out;
  for (const [key, entry] of Object.entries(value)) {
    if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) continue;
    const record = entry as Record<string, unknown>;
    const tokens = record['tokens'];
    const updatedAt = record['updatedAt'];
    if (typeof tokens !== 'number' || !Number.isFinite(tokens)) continue;
    if (typeof updatedAt !== 'number' || !Number.isFinite(updatedAt)) continue;
    out[key] = { tokens, updatedAt };
  }
  return out;
}

function userDayRecord(value: unknown): Record<string, UserDayState> {
  const out: Record<string, UserDayState> = {};
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return out;
  for (const [key, entry] of Object.entries(value)) {
    if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) continue;
    const record = entry as Record<string, unknown>;
    const day = record['day'];
    const count = record['count'];
    if (typeof day !== 'string') continue;
    if (typeof count !== 'number' || !Number.isSafeInteger(count) || count < 0) continue;
    out[key] = { day, count };
  }
  return out;
}

function parkedRecord(value: unknown): Record<string, number> {
  const out: Record<string, number> = {};
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return out;
  for (const [key, entry] of Object.entries(value)) {
    if (typeof entry === 'number' && Number.isFinite(entry)) out[key] = entry;
  }
  return out;
}

function providerParkRecord(value: unknown): Record<string, ProviderPark> {
  const out: Record<string, ProviderPark> = {};
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return out;
  for (const [key, entry] of Object.entries(value)) {
    if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) continue;
    const record = entry as Record<string, unknown>;
    const until = record['until'];
    const domains = record['domains'];
    if (typeof until !== 'number' || !Number.isFinite(until)) continue;
    if (!Array.isArray(domains)) continue;
    const cleanDomains = domains.filter(
      (domain): domain is string => typeof domain === 'string' && domain.length > 0,
    );
    out[key] = { until, domains: cleanDomains };
  }
  return out;
}

function hostInFlightRecord(value: unknown): Record<string, Record<string, number>> {
  const out: Record<string, Record<string, number>> = {};
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return out;
  for (const [host, entry] of Object.entries(value)) {
    if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) continue;
    const leases: Record<string, number> = {};
    for (const [leaseId, expiresAt] of Object.entries(entry as Record<string, unknown>)) {
      if (typeof expiresAt === 'number' && Number.isFinite(expiresAt) && expiresAt > 0) {
        leases[leaseId] = expiresAt;
      }
    }
    if (Object.keys(leases).length > 0) out[host] = leases;
  }
  return out;
}

function countersRecord(value: unknown): QuotaCounters {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return createCounters();
  const record = value as Record<string, unknown>;
  const refusals: Record<string, Record<string, number>> = {};
  const rawRefusals = record['refusals'];
  if (typeof rawRefusals === 'object' && rawRefusals !== null && !Array.isArray(rawRefusals)) {
    for (const [source, scopes] of Object.entries(rawRefusals as Record<string, unknown>)) {
      if (typeof scopes !== 'object' || scopes === null || Array.isArray(scopes)) continue;
      const clean: Record<string, number> = {};
      for (const [scope, count] of Object.entries(scopes as Record<string, unknown>)) {
        if (typeof count === 'number' && Number.isSafeInteger(count) && count >= 0) {
          clean[scope] = count;
        }
      }
      if (Object.keys(clean).length > 0) refusals[source] = clean;
    }
  }
  const byHost: Record<string, number> = {};
  const rawByHost = record['upstream429ByHost'];
  if (typeof rawByHost === 'object' && rawByHost !== null && !Array.isArray(rawByHost)) {
    for (const [host, count] of Object.entries(rawByHost as Record<string, unknown>)) {
      if (typeof count === 'number' && Number.isSafeInteger(count) && count >= 0) {
        byHost[host] = count;
      }
    }
  }
  const readCount = (raw: unknown): number =>
    typeof raw === 'number' && Number.isSafeInteger(raw) && raw >= 0 ? raw : 0;
  return {
    refusals,
    upstream429: readCount(record['upstream429']),
    parks: readCount(record['parks']),
    upstream429ByHost: byHost,
  };
}

function clearAccounts(state: QuotaState): void {
  state.accountKey = '';
  state.userBuckets = {};
  state.hostUserBuckets = {};
  state.userDays = {};
}

/**
 * The name an account's counters are stored under: a keyed hash of its id. The key is random
 * and rotated each UTC day so live counters avoid raw account ids and cross-day linking.
 * Because the key lives alongside the counters in Durable Object SQLite (which Cloudflare can
 * restore to any point in the last 30 days), a day's key is not irreversibly gone until that
 * 30-day window passes, and anyone with the stored state plus a candidate account id could
 * still test membership within that window.
 */
export async function quotaAccountTag(
  state: QuotaState,
  userId: string,
  now: number,
): Promise<string> {
  advanceDay(state, now);
  if (state.accountKey === '') {
    // Also drops the plain ids an older Worker stored.
    clearAccounts(state);
    state.accountKey = hex(crypto.getRandomValues(new Uint8Array(32)));
  }
  const encoder = new TextEncoder();
  const algorithm = { name: 'HMAC', hash: 'SHA-256' };
  const key = await crypto.subtle.importKey(
    'raw',
    encoder.encode(state.accountKey),
    algorithm,
    false,
    ['sign'],
  );
  return hex(new Uint8Array(await crypto.subtle.sign(algorithm, key, encoder.encode(userId))));
}

function hex(bytes: Uint8Array): string {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

function advanceDay(state: QuotaState, now: number): void {
  const today = utcDayKey(now);
  if (state.day === today) return;
  state.day = today;
  state.used = 0;
  clearAccounts(state);
  state.parked = {};
  state.parkedProviders = {};
  state.counters = createCounters();
}

export function quotaEffectiveBudget(config: LimitConfig): number {
  return Math.max(0, config.dailyBudget - Math.max(0, config.dailyReserve));
}

export function quotaStatus(state: QuotaState, config: LimitConfig, now: number): QuotaStatus {
  advanceDay(state, now);
  const effectiveBudget = quotaEffectiveBudget(config);
  const parkHorizons: ParkHorizon[] = [];
  for (const [key, until] of Object.entries(state.parked)) {
    if (until > now) parkHorizons.push({ kind: 'endpoint', key, retryAfterMs: until - now });
    else delete state.parked[key];
  }
  for (const [providerId, park] of Object.entries(state.parkedProviders)) {
    if (park.until > now) {
      parkHorizons.push({
        kind: 'provider',
        key: providerId,
        retryAfterMs: park.until - now,
        domains: park.domains,
      });
    } else {
      delete state.parkedProviders[providerId];
    }
  }
  parkHorizons.sort((left, right) => right.retryAfterMs - left.retryAfterMs);
  return {
    effectiveBudget,
    budgetRemaining: Math.max(0, effectiveBudget - state.used),
    limits: {
      userRpm: config.userRpm,
      userBurst: config.userBurst,
      hostRpm: config.hostRpm,
      hostBurst: config.hostBurst,
      imageRpm: config.imageRpm,
      imageBurst: config.imageBurst,
      hostUserSharePercent: config.hostUserSharePercent,
      hostConcurrency: config.hostConcurrency,
      hostConcurrencyLeaseMs: config.hostConcurrencyLeaseMs,
      userDaily: config.userDaily,
      dailyKeptForOthers: config.dailyKeptForOthers,
      dailyBudget: config.dailyBudget,
      dailyReserve: config.dailyReserve,
    },
    refusals: state.counters.refusals,
    upstream: {
      rateLimited429: state.counters.upstream429,
      parks: state.counters.parks,
      byHost: state.counters.upstream429ByHost,
      parkHorizons,
    },
  };
}

/**
 * Counts one non-preflight Workers invocation against the shared daily budget.
 * A request whose count passes the effective budget is refused; the reserve
 * keeps operator/revoke traffic possible.
 */
export function quotaCountInvocation(
  state: QuotaState,
  config: LimitConfig,
  now: number,
): InvocationDecision {
  advanceDay(state, now);
  state.used += 1;
  const effectiveBudget = quotaEffectiveBudget(config);
  return {
    ok: true,
    budgetSpent: state.used > effectiveBudget,
    budgetRemaining: Math.max(0, effectiveBudget - state.used),
    retryAfterMs: msUntilUtcMidnight(now),
  };
}

interface BucketPreview {
  readonly ok: boolean;
  /** Until the token exists: the caller's wait when granted, the retry time when refused. */
  readonly waitMs: number;
  readonly next: BucketState;
}

/**
 * Steady refill (`rpm / 60 s`) with a separate small burst capacity. A fresh
 * bucket starts at `min(burst, rpm)` so it can never spend a full per-minute
 * allowance as an instantaneous burst. A token that exists within `holdMs` is granted now and
 * owed by the bucket (`tokens` goes below zero), so the caller waits once and never asks again.
 */
function previewToken(
  buckets: Record<string, BucketState>,
  key: string,
  rpm: number,
  burst: number,
  now: number,
  holdMs = 0,
): BucketPreview {
  const capacity = Math.max(1, Math.min(Math.max(1, burst), Math.max(1, rpm)));
  const refillPerMs = Math.max(1, rpm) / 60_000;
  const existing = buckets[key];
  const bucket = existing ?? { tokens: capacity, updatedAt: now };
  const elapsed = Math.max(0, now - bucket.updatedAt);
  const tokens = Math.min(capacity, bucket.tokens + elapsed * refillPerMs);
  const waitMs = tokens >= 1 ? 0 : Math.max(1, Math.ceil((1 - tokens) / refillPerMs));
  const ok = waitMs <= holdMs;
  return { ok, waitMs, next: { tokens: ok ? tokens - 1 : tokens, updatedAt: now } };
}

function takeToken(
  buckets: Record<string, BucketState>,
  key: string,
  rpm: number,
  burst: number,
  now: number,
  holdMs: number,
): BucketPreview {
  const preview = previewToken(buckets, key, rpm, burst, now, holdMs);
  buckets[key] = preview.next;
  return preview;
}

function pruneBuckets(buckets: Record<string, BucketState>, now: number): void {
  const keys = Object.keys(buckets);
  if (keys.length <= 5_000) return;
  for (const key of keys) {
    if (Object.keys(buckets).length <= 2_500) break;
    const bucket = buckets[key];
    if (bucket !== undefined && now - bucket.updatedAt > 3_600_000) delete buckets[key];
  }
}

/** Counts a rate refusal unless the caller holds the request through the wait. */
function recordRateRefusal(
  state: QuotaState,
  scope: 'host_rate',
  retryAfterMs: number,
  holdMs: number,
): void {
  if (retryAfterMs > holdMs) recordRefusal(state, 'gateway_quota', scope);
}

function recordRefusal(state: QuotaState, source: string, scope: string): void {
  const bySource = state.counters.refusals[source] ?? {};
  bySource[scope] = (bySource[scope] ?? 0) + 1;
  state.counters.refusals[source] = bySource;
}

/** Exposed for the budget refusal path (budget is decided outside a bucket). */
export function quotaRecordRefusal(
  state: QuotaState,
  source: string,
  scope: string,
  now: number,
): void {
  advanceDay(state, now);
  recordRefusal(state, source, scope);
}

/**
 * One account's minute bucket plus its account-wide daily counter. Both are
 * checked and mutated in the same serialized Durable Object turn, so concurrent
 * isolates cannot both pass the last daily slot.
 */
export function quotaConsumeUser(
  state: QuotaState,
  config: LimitConfig,
  userId: string,
  now: number,
  holdMs = 0,
): QuotaGrant | QuotaRefusal {
  advanceDay(state, now);
  const { userRpm, userBurst } = config;
  const minute = takeToken(state.userBuckets, userId, userRpm, userBurst, now, holdMs);
  pruneBuckets(state.userBuckets, now);
  if (!minute.ok) {
    recordRefusal(state, 'gateway_quota', 'user_rate');
    return { ok: false, kind: 'user_rate', retryAfterMs: minute.waitMs };
  }
  const existing = state.userDays[userId];
  if (existing === undefined || existing.day !== state.day) {
    state.userDays[userId] = { day: state.day, count: 1 };
    return { ok: true, waitMs: minute.waitMs };
  }
  // Most days one or two people read, so what nobody else needs is theirs to use.
  const spare = quotaEffectiveBudget(config) - config.dailyKeptForOthers;
  if (existing.count >= config.userDaily && state.used > spare) {
    recordRefusal(state, 'gateway_quota', 'user_daily');
    return { ok: false, kind: 'user_daily', retryAfterMs: msUntilUtcMidnight(now) };
  }
  existing.count += 1;
  return { ok: true, waitMs: minute.waitMs };
}

/**
 * Counts, admits the account and takes the host in one Durable Object turn. Each was its own
 * request to the object, and the free plan counts those too (100,000 a day for both gateways).
 */
export function quotaAdmit(
  state: QuotaState,
  config: LimitConfig,
  input: { readonly userId: string; readonly now: number; readonly holdMs?: number },
  host?: Omit<HostConsumeInput, 'userId' | 'now' | 'holdMs'>,
): Admission {
  const { userId, now, holdMs = 0 } = input;
  const invocation = quotaCountInvocation(state, config, now);
  if (invocation.budgetSpent) {
    recordRefusal(state, 'gateway_quota', 'budget');
    return { invocation };
  }
  const user = quotaConsumeUser(state, config, userId, now, holdMs);
  if (!user.ok || host === undefined) return { invocation, user };
  return {
    invocation,
    user,
    host: quotaConsumeHost(state, config, { ...host, userId, now, holdMs }),
  };
}

/** Matches an exact host or a `*.domain` wildcard (subdomains only). */
export function domainMatchesHost(pattern: string, host: string): boolean {
  const normalizedPattern = pattern.trim().toLowerCase();
  const normalizedHost = host.trim().toLowerCase();
  if (normalizedPattern.startsWith('*.')) {
    const suffix = normalizedPattern.slice(1);
    return normalizedHost.length > suffix.length && normalizedHost.endsWith(suffix);
  }
  return normalizedHost === normalizedPattern;
}

/** Deterministic bounded resume jitter (0-50 ms), never shortening a park. */
function parkJitterMs(key: string): number {
  let hash = 0;
  for (let index = 0; index < key.length; index += 1) {
    hash = (hash * 31 + key.charCodeAt(index)) >>> 0;
  }
  return hash % 51;
}

function parkRefusalMs(
  state: QuotaState,
  providerId: string | undefined,
  host: string,
  endpoint: string,
  now: number,
): number | undefined {
  for (const key of [endpoint, host]) {
    const until = state.parked[key];
    if (until === undefined) continue;
    if (until > now) return until - now;
    delete state.parked[key];
  }
  if (providerId !== undefined) {
    const providerPark = state.parkedProviders[providerId];
    if (providerPark !== undefined) {
      if (providerPark.until <= now) {
        delete state.parkedProviders[providerId];
      } else if (providerPark.domains.some((pattern) => domainMatchesHost(pattern, host))) {
        return providerPark.until - now;
      }
    }
  }
  return undefined;
}

/**
 * Checks parks without spending a bucket token or concurrency lease. Used before
 * serving a cached metadata response so a parked provider still refuses 429.
 */
export function quotaCheckPark(
  state: QuotaState,
  providerId: string | undefined,
  host: string,
  endpoint: string,
  now: number,
): { readonly ok: true } | QuotaRefusal {
  advanceDay(state, now);
  const parkedFor = parkRefusalMs(state, providerId, host, endpoint, now);
  if (parkedFor === undefined) return { ok: true };
  recordRefusal(state, 'upstream_mangadex', 'endpoint_parked');
  return { ok: false, kind: 'endpoint_parked', retryAfterMs: parkedFor };
}

/** Takes one token from the host's bucket and the account's share of it, or from neither. */
function takeHostTokens(
  state: QuotaState,
  config: LimitConfig,
  { userId, now, holdMs = 0 }: HostConsumeInput,
  pace: {
    readonly bucket: string;
    readonly rpm: number;
    readonly burst: number;
    readonly grantMs: number;
  },
): QuotaGrant | QuotaRefusal {
  const { bucket, rpm, burst, grantMs } = pace;
  const shareRpm = Math.max(1, Math.floor((Math.max(1, rpm) * config.hostUserSharePercent) / 100));
  const shareBurst = Math.max(1, Math.min(burst, shareRpm));
  const shareKey = `${bucket}\u0000${userId}`;
  const share = previewToken(state.hostUserBuckets, shareKey, shareRpm, shareBurst, now, grantMs);
  if (!share.ok) {
    recordRateRefusal(state, 'host_rate', share.waitMs, holdMs);
    state.hostUserBuckets[shareKey] = share.next;
    return { ok: false, kind: 'host_rate', retryAfterMs: share.waitMs };
  }

  const whole = previewToken(state.hostBuckets, bucket, rpm, burst, now, grantMs);
  if (!whole.ok) {
    recordRateRefusal(state, 'host_rate', whole.waitMs, holdMs);
    state.hostBuckets[bucket] = whole.next;
    return { ok: false, kind: 'host_rate', retryAfterMs: whole.waitMs };
  }

  state.hostUserBuckets[shareKey] = share.next;
  state.hostBuckets[bucket] = whole.next;
  pruneBuckets(state.hostUserBuckets, now);
  pruneBuckets(state.hostBuckets, now);
  return { ok: true, waitMs: Math.max(share.waitMs, whole.waitMs) };
}

/**
 * One upstream host's minute bucket with a per-account share, gated by any
 * active endpoint/provider park and a bounded in-flight concurrency lease. The
 * token/share commit and lease registration happen in one serialized turn.
 *
 * Images skip the lease: their bucket already bounds them, and a lease costs a second Durable
 * Object request per picture out of the free plan's 100,000 a day.
 */
export function quotaConsumeHost(
  state: QuotaState,
  config: LimitConfig,
  input: HostConsumeInput,
): HostConsumeResult {
  const { host, endpoint, providerId, now, holdMs = 0 } = input;
  advanceDay(state, now);

  const parkedFor = parkRefusalMs(state, providerId, host, endpoint, now);
  if (parkedFor !== undefined) {
    recordRefusal(state, 'upstream_mangadex', 'endpoint_parked');
    return { ok: false, kind: 'endpoint_parked', retryAfterMs: parkedFor };
  }

  if (input.image === true) {
    return takeHostTokens(state, config, input, {
      bucket: `${host}\u0000image`,
      rpm: config.imageRpm,
      burst: config.imageBurst,
      // Without a lease to take, any wait can be granted instead of asked for again.
      grantMs: holdMs,
    });
  }

  const leases = state.hostInFlight[host] ?? {};
  for (const [leaseId, expiresAt] of Object.entries(leases)) {
    if (expiresAt <= now) delete leases[leaseId];
  }
  const activeLeases = Object.entries(leases);
  if (activeLeases.length >= config.hostConcurrency) {
    const earliest = Math.min(...activeLeases.map(([, expiresAt]) => expiresAt));
    const retryAfterMs = Math.max(100, Math.min(1_000, earliest - now));
    recordRateRefusal(state, 'host_rate', retryAfterMs, holdMs);
    return { ok: false, kind: 'host_rate', retryAfterMs };
  }

  const taken = takeHostTokens(state, config, input, {
    bucket: host,
    rpm: config.hostRpm,
    burst: config.hostBurst,
    // A short wait is granted, not asked for again: each call spends the daily budget. A longer
    // one is not, or waiting requests would take every lease.
    grantMs: Math.min(holdMs, LEASE_WAIT_MS),
  });
  if (!taken.ok) return taken;

  state.leaseSeq += 1;
  const leaseId = `lease-${state.leaseSeq}`;
  leases[leaseId] = now + taken.waitMs + Math.max(1_000, config.hostConcurrencyLeaseMs);
  state.hostInFlight[host] = leases;
  return { ok: true, waitMs: taken.waitMs, leaseId };
}

/** Releases one in-flight lease; safe if called twice or after expiry. */
export function quotaReleaseHost(
  state: QuotaState,
  host: string,
  leaseId: string,
  now: number,
): void {
  advanceDay(state, now);
  const leases = state.hostInFlight[host];
  if (leases === undefined) return;
  delete leases[leaseId];
  if (Object.keys(leases).length === 0) delete state.hostInFlight[host];
}

/** Parks one endpoint class after an upstream 429 (kept for compatibility). */
export function quotaParkEndpoint(
  state: QuotaState,
  endpoint: string,
  retryAfterMs: number,
  now: number,
): void {
  advanceDay(state, now);
  const jitter = parkJitterMs(endpoint);
  const until = now + Math.max(0, retryAfterMs) + jitter;
  const existing = state.parked[endpoint] ?? 0;
  if (until > existing) state.parked[endpoint] = until;
  if (Object.keys(state.parked).length > 5_000) {
    for (const [key, value] of Object.entries(state.parked)) {
      if (value <= now) delete state.parked[key];
    }
  }
}

export interface ProviderParkInput {
  readonly providerId: string;
  readonly domains: readonly string[];
  readonly host: string;
  readonly endpoint: string;
  readonly retryAfterMs: number;
  readonly now: number;
}

/**
 * Parks a provider across all of its reviewed host patterns after an upstream
 * 429 (MangaDex applies 429 to every `*.mangadex.org` and escalation can ban
 * the gateway IP). Also parks the endpoint and host keys for compatibility and
 * increments the upstream 429 / park counters for `/health`.
 */
export function quotaParkProvider(
  state: QuotaState,
  config: LimitConfig,
  input: ProviderParkInput,
): void {
  const { providerId, domains, host, endpoint, retryAfterMs, now } = input;
  void config;
  advanceDay(state, now);
  const jitter = parkJitterMs(`${providerId}|${host}|${endpoint}`);
  const until = now + Math.max(0, retryAfterMs) + jitter;
  quotaParkEndpoint(state, endpoint, retryAfterMs, now);
  const existingEndpoint = state.parked[endpoint] ?? 0;
  if (until > existingEndpoint) state.parked[endpoint] = until;
  const existingHost = state.parked[host] ?? 0;
  if (until > existingHost) state.parked[host] = until;

  const cleanedDomains = new Set<string>();
  for (const domain of domains) {
    if (typeof domain === 'string' && domain.trim().length > 0) {
      cleanedDomains.add(domain.trim().toLowerCase());
    }
  }
  if (host.trim().length > 0) cleanedDomains.add(host.trim().toLowerCase());
  const existingProvider = state.parkedProviders[providerId];
  const mergedDomains = new Set(existingProvider?.domains ?? []);
  for (const domain of cleanedDomains) mergedDomains.add(domain);
  state.parkedProviders[providerId] = {
    until: Math.max(existingProvider?.until ?? 0, until),
    domains: [...mergedDomains],
  };

  state.counters.upstream429 += 1;
  state.counters.parks += 1;
  const byHost = state.counters.upstream429ByHost;
  byHost[host] = (byHost[host] ?? 0) + 1;
  if (Object.keys(state.parked).length > 5_000) {
    for (const [key, value] of Object.entries(state.parked)) {
      if (value <= now) delete state.parked[key];
    }
  }
}

/**
 * The smallest unit an upstream 429 used to park: host plus the first path
 * segment. Kept for diagnostics/fixtures; new parks are provider-wide.
 */
export function endpointClass(host: string, pathname: string): string {
  const segment = pathname
    .split('/')
    .map((part) => part.toLowerCase())
    .find((part) => part.length > 0);
  return segment === undefined ? host : `${host}/${segment}`;
}

/** Reads a positive integer env value, falling back to `fallback`. */
export function readPositiveInt(value: string | undefined, fallback: number): number {
  if (value === undefined) return fallback;
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : fallback;
}

/** Reads a non-negative integer env value, falling back to `fallback`. */
export function readNonNegativeInt(value: string | undefined, fallback: number): number {
  if (value === undefined || value.trim() === '') return fallback;
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed >= 0 ? Math.floor(parsed) : fallback;
}

export interface ParseRetryAfterOptions {
  readonly epochValue?: string | null;
  readonly nowMs?: number;
}

/** One hour is the ceiling for a single upstream park. */
const MAX_PARK_MS = 3_600_000;

/**
 * `Retry-After` is either delta-seconds or an HTTP date; `x-ratelimit-retry-after`
 * is epoch seconds. Return milliseconds, clamped to `[0, 1 h]`, or `fallbackMs`.
 */
export function parseRetryAfter(
  value: string | null,
  fallbackMs: number,
  options: ParseRetryAfterOptions = {},
): number {
  const nowMs = options.nowMs ?? Date.now();
  let best: number | null = null;
  const consider = (ms: number): void => {
    const bounded = Number.isFinite(ms) ? Math.min(Math.max(ms, 0), MAX_PARK_MS) : MAX_PARK_MS;
    if (best === null || bounded > best) best = bounded;
  };

  if (value !== null) {
    const trimmed = value.trim();
    if (/^\d+$/.test(trimmed)) {
      consider(Number(trimmed) * 1000);
    } else {
      const date = Date.parse(trimmed);
      if (!Number.isNaN(date)) consider(date - nowMs);
    }
  }
  const epoch = options.epochValue?.trim();
  if (epoch !== undefined && epoch.length > 0 && /^\d+$/.test(epoch)) {
    consider(Number(epoch) * 1000 - nowMs);
  }

  return best === null ? fallbackMs : best;
}

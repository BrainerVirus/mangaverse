/**
 * Strongly coordinated gateway quotas (proposal §4 Gateway v2 item 6, S14).
 *
 * The state machine lives here; `QuotaDurableObject` in `quota-do.ts` owns one
 * instance for the whole deployment and serializes every mutation. That is the
 * cross-isolate mechanism: per-user minute/daily buckets, per-site minute
 * buckets, endpoint parks and the shared daily budget are all decided in one
 * named Durable Object rather than per isolate.
 *
 * KV remains for emergency deny/configuration only, never for strict atomic
 * budgets. A gateway with no bound quota object, or one whose object fails,
 * refuses the request closed (`503 limiter_unavailable`) instead of falling back
 * to an isolate-local counter that would overshoot.
 */

export interface LimitConfig {
  /** Requests per minute one account may make. */
  readonly userRpm: number;
  /** Requests per minute one upstream host receives through the gateway. */
  readonly hostRpm: number;
  /** Requests one account may make per UTC day. */
  readonly userDaily: number;
  /** Requests per UTC day before the gateway stops fetching. */
  readonly dailyBudget: number;
  /**
   * Requests kept back from the fetch budget so token revocation, health checks
   * and operator traffic still work after a source spends the allowance.
   */
  readonly dailyReserve: number;
}

export const DEFAULT_LIMITS: LimitConfig = {
  userRpm: 60,
  hostRpm: 120,
  userDaily: 10_000,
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

/** One Durable Object's complete persisted quota state. Plain JSON. */
export interface QuotaState {
  day: string;
  used: number;
  userBuckets: Record<string, BucketState>;
  hostBuckets: Record<string, BucketState>;
  userDays: Record<string, UserDayState>;
  parked: Record<string, number>;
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

export interface QuotaStatus {
  readonly budgetRemaining: number;
  readonly effectiveBudget: number;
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

export function createQuotaState(now = Date.now()): QuotaState {
  return {
    day: utcDayKey(now),
    used: 0,
    userBuckets: {},
    hostBuckets: {},
    userDays: {},
    parked: {},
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
    used,
    userBuckets: bucketRecord(record['userBuckets']),
    hostBuckets: bucketRecord(record['hostBuckets']),
    userDays: userDayRecord(record['userDays']),
    parked: parkedRecord(record['parked']),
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
    if (typeof tokens !== 'number' || !Number.isFinite(tokens) || tokens < 0) continue;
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

function advanceDay(state: QuotaState, now: number): void {
  const today = utcDayKey(now);
  if (state.day === today) return;
  state.day = today;
  state.used = 0;
  state.userDays = {};
  state.parked = {};
}

export function quotaEffectiveBudget(config: LimitConfig): number {
  return Math.max(0, config.dailyBudget - Math.max(0, config.dailyReserve));
}

export function quotaStatus(state: QuotaState, config: LimitConfig, now: number): QuotaStatus {
  advanceDay(state, now);
  const effectiveBudget = quotaEffectiveBudget(config);
  return {
    effectiveBudget,
    budgetRemaining: Math.max(0, effectiveBudget - state.used),
  };
}

/**
 * Counts one Workers invocation, preflights included, because the platform
 * allowance counts them. A request whose count passes the effective budget is
 * refused; the reserve keeps operator/revoke traffic possible.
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

function takeToken(
  buckets: Record<string, BucketState>,
  key: string,
  rpm: number,
  now: number,
): { readonly ok: true } | { readonly ok: false; readonly retryAfterMs: number } {
  const capacity = Math.max(1, rpm);
  const refillPerMs = capacity / 60_000;
  const bucket = buckets[key] ?? { tokens: capacity, updatedAt: now };
  const elapsed = Math.max(0, now - bucket.updatedAt);
  bucket.tokens = Math.min(capacity, bucket.tokens + elapsed * refillPerMs);
  bucket.updatedAt = now;
  if (bucket.tokens >= 1) {
    bucket.tokens -= 1;
    buckets[key] = bucket;
    return { ok: true };
  }
  buckets[key] = bucket;
  return { ok: false, retryAfterMs: Math.ceil((1 - bucket.tokens) / refillPerMs) };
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
): { readonly ok: true } | QuotaRefusal {
  advanceDay(state, now);
  const minute = takeToken(state.userBuckets, userId, config.userRpm, now);
  pruneBuckets(state.userBuckets, now);
  if (!minute.ok) {
    return { ok: false, kind: 'user_rate', retryAfterMs: minute.retryAfterMs };
  }
  const existing = state.userDays[userId];
  if (existing === undefined || existing.day !== state.day) {
    state.userDays[userId] = { day: state.day, count: 1 };
    return { ok: true };
  }
  if (existing.count >= config.userDaily) {
    return { ok: false, kind: 'user_daily', retryAfterMs: msUntilUtcMidnight(now) };
  }
  existing.count += 1;
  return { ok: true };
}

/** One upstream host's minute bucket, gated by any active endpoint park. */
export function quotaConsumeHost(
  state: QuotaState,
  config: LimitConfig,
  host: string,
  endpoint: string,
  now: number,
): { readonly ok: true } | QuotaRefusal {
  advanceDay(state, now);
  const parkedUntil = state.parked[endpoint];
  if (parkedUntil !== undefined) {
    if (parkedUntil > now) {
      return { ok: false, kind: 'endpoint_parked', retryAfterMs: parkedUntil - now };
    }
    delete state.parked[endpoint];
  }
  const bucket = takeToken(state.hostBuckets, host, config.hostRpm, now);
  pruneBuckets(state.hostBuckets, now);
  return bucket.ok
    ? { ok: true }
    : { ok: false, kind: 'host_rate', retryAfterMs: bucket.retryAfterMs };
}

/** Parks one endpoint class after an upstream 429. */
export function quotaParkEndpoint(
  state: QuotaState,
  endpoint: string,
  retryAfterMs: number,
  now: number,
): void {
  advanceDay(state, now);
  const until = now + Math.max(0, retryAfterMs);
  const existing = state.parked[endpoint] ?? 0;
  if (until > existing) state.parked[endpoint] = until;
  if (Object.keys(state.parked).length > 5_000) {
    for (const [key, value] of Object.entries(state.parked)) {
      if (value <= now) delete state.parked[key];
    }
  }
}

/**
 * The smallest unit an upstream 429 parks. Matches the host plus the first path
 * segment, so an at-home limit does not stop `/manga` or `/chapter`.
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
  if (value === undefined) return fallback;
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

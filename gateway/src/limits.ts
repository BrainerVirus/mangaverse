/**
 * In-memory limits (spec W7): per-user and per-host token buckets, an upstream
 * `Retry-After` park per host, and a daily request budget.
 *
 * These counters live in one isolate, so they are honest per-isolate limits, not
 * a global quota. Cloudflare runs several isolates; the daily budget is therefore
 * a best-effort stop that can be overshot by the number of live isolates, and it
 * is documented as such. Persistent counters would need a Durable Object, which
 * this slice does not build. The KV kill switch is the only cross-isolate state.
 */

export interface LimitConfig {
  /** Requests per minute one user may make. */
  readonly userRpm: number;
  /** Requests per minute one upstream host receives through the gateway. */
  readonly hostRpm: number;
  /** Requests one user may make per UTC day, as a share of the shared budget. */
  readonly userDaily: number;
  /** Requests per UTC day before the gateway stops fetching. */
  readonly dailyBudget: number;
}

export const DEFAULT_LIMITS: LimitConfig = {
  // A chapter is roughly 30 page images plus a few API calls. 60/min keeps one
  // reader well inside the shared per-host budget without starving other users.
  userRpm: 60,
  // 120/min per host leaves room for two or three simultaneous readers while
  // staying inside a small provider's patience.
  hostRpm: 120,
  // 100,000 / ~10 expected invite-only users. At ~30 image requests a chapter
  // that is ~333 chapters a day, far above normal reading, and one user can no
  // longer spend the whole shared budget (60/min would allow 86,400/day).
  userDaily: 10_000,
  // Free Workers allow 100,000 requests a day (docs/overhaul/10-web.md), counting
  // every invocation: a browser preflights each distinct /fetch URL, so one fetch
  // usually costs two. The count includes preflights so the 503 reflects that.
  dailyBudget: 100_000,
};

interface Bucket {
  tokens: number;
  updatedAt: number;
}

function takeToken(
  buckets: Map<string, Bucket>,
  key: string,
  rpm: number,
  now: number,
): { readonly ok: true } | { readonly ok: false; readonly retryAfterMs: number } {
  const capacity = Math.max(1, rpm);
  const refillPerMs = capacity / 60_000;
  const bucket = buckets.get(key) ?? { tokens: capacity, updatedAt: now };
  const elapsed = Math.max(0, now - bucket.updatedAt);
  bucket.tokens = Math.min(capacity, bucket.tokens + elapsed * refillPerMs);
  bucket.updatedAt = now;
  if (bucket.tokens >= 1) {
    bucket.tokens -= 1;
    buckets.set(key, bucket);
    return { ok: true };
  }
  buckets.set(key, bucket);
  return { ok: false, retryAfterMs: Math.ceil((1 - bucket.tokens) / refillPerMs) };
}

function prune(buckets: Map<string, Bucket>, now: number): void {
  if (buckets.size <= 5_000) return;
  for (const [key, bucket] of buckets) {
    if (buckets.size <= 2_500) break;
    // A bucket untouched for an hour holds at most one full capacity; dropping it
    // only lets that key start full again, which is the same as a fresh key.
    if (now - bucket.updatedAt > 3_600_000) buckets.delete(key);
  }
}

function utcDayKey(now: number): string {
  return new Date(now).toISOString().slice(0, 10);
}

/**
 * The smallest unit an upstream 429 parks. MangaDex's at-home endpoint has its own
 * RPM and emits `x-ratelimit-retry-after`; parking the whole host would also stop
 * `/manga` and `/chapter`. The key is the host plus the first path segment, which
 * is the stable resource class for the APIs this gateway fronts (`/at-home`,
 * `/manga`, `/chapter`); an empty path parks the host itself.
 */
export function endpointClass(host: string, pathname: string): string {
  const segment = pathname
    .split('/')
    .map((part) => part.toLowerCase())
    .find((part) => part.length > 0);
  return segment === undefined ? host : `${host}/${segment}`;
}

export interface LimitDecision {
  readonly ok: true;
}

export type LimitRefusal =
  | { readonly ok: false; readonly kind: 'user_rate'; readonly retryAfterMs: number }
  | { readonly ok: false; readonly kind: 'user_daily'; readonly retryAfterMs: number }
  | { readonly ok: false; readonly kind: 'host_rate'; readonly retryAfterMs: number }
  | {
      readonly ok: false;
      readonly kind: 'endpoint_parked';
      readonly retryAfterMs: number;
    };

interface UserDay {
  readonly day: string;
  count: number;
}

export interface Limits {
  /** One slot for a user; refills continuously. */
  consumeUser(userId: string): LimitDecision | LimitRefusal;
  /** One slot of a user's daily share; resets at UTC midnight. */
  consumeUserDaily(userId: string): LimitDecision | LimitRefusal;
  /** One slot for a host; refills continuously. */
  consumeHost(host: string): LimitDecision | LimitRefusal;
  /** An upstream 429 park for one endpoint class, until `now + retryAfterMs`. */
  parkEndpoint(endpoint: string, retryAfterMs: number): void;
  /** Non-zero while an endpoint is parked after its own `Retry-After`. */
  endpointParkedFor(endpoint: string): number;
  /**
   * Counts one Worker invocation against today's budget. Every request counts,
   * preflights and refusals included, because the platform allowance does.
   */
  countRequest(): void;
  /** True once today's count has passed the budget; the counted request is refused. */
  budgetSpent(): boolean;
  /** Seconds until the UTC day (and the budget) resets. */
  secondsUntilBudgetReset(): number;
  /** Remaining requests today, for `/health`. */
  budgetRemaining(): number;
}

export function createLimits(config: LimitConfig, now: () => number): Limits {
  const userBuckets = new Map<string, Bucket>();
  const hostBuckets = new Map<string, Bucket>();
  const userDays = new Map<string, UserDay>();
  const parked = new Map<string, number>();
  let budgetDay = utcDayKey(now());
  let budgetUsed = 0;

  const ensureDay = (): void => {
    const today = utcDayKey(now());
    if (today === budgetDay) return;
    budgetDay = today;
    budgetUsed = 0;
    userDays.clear();
    parked.clear();
  };

  const msUntilUtcMidnight = (): number => {
    const at = now();
    const nextDay = Date.UTC(
      new Date(at).getUTCFullYear(),
      new Date(at).getUTCMonth(),
      new Date(at).getUTCDate() + 1,
    );
    return Math.max(1, Math.ceil((nextDay - at) / 1000) * 1000);
  };

  return {
    consumeUser(userId) {
      ensureDay();
      const at = now();
      const decision = takeToken(userBuckets, userId, config.userRpm, at);
      prune(userBuckets, at);
      return decision.ok
        ? decision
        : { ok: false, kind: 'user_rate', retryAfterMs: decision.retryAfterMs };
    },
    consumeUserDaily(userId) {
      ensureDay();
      const entry = userDays.get(userId);
      if (entry === undefined || entry.day !== budgetDay) {
        userDays.set(userId, { day: budgetDay, count: 1 });
        return { ok: true };
      }
      if (entry.count >= config.userDaily) {
        return { ok: false, kind: 'user_daily', retryAfterMs: msUntilUtcMidnight() };
      }
      entry.count += 1;
      return { ok: true };
    },
    consumeHost(host) {
      ensureDay();
      const at = now();
      const decision = takeToken(hostBuckets, host, config.hostRpm, at);
      prune(hostBuckets, at);
      return decision.ok
        ? decision
        : { ok: false, kind: 'host_rate', retryAfterMs: decision.retryAfterMs };
    },
    parkEndpoint(endpoint, retryAfterMs) {
      const until = now() + Math.max(0, retryAfterMs);
      const existing = parked.get(endpoint) ?? 0;
      if (until > existing) parked.set(endpoint, until);
      if (parked.size > 5_000) {
        for (const [key, value] of parked) {
          if (value <= now()) parked.delete(key);
        }
      }
    },
    endpointParkedFor(endpoint) {
      ensureDay();
      const until = parked.get(endpoint);
      if (until === undefined) return 0;
      const remaining = until - now();
      if (remaining <= 0) {
        parked.delete(endpoint);
        return 0;
      }
      return remaining;
    },
    countRequest() {
      ensureDay();
      budgetUsed += 1;
    },
    budgetSpent() {
      ensureDay();
      return budgetUsed > config.dailyBudget;
    },
    secondsUntilBudgetReset() {
      return Math.ceil(msUntilUtcMidnight() / 1000);
    },
    budgetRemaining() {
      ensureDay();
      return Math.max(0, config.dailyBudget - budgetUsed);
    },
  };
}

/** Reads a positive integer env value, falling back to `fallback`. */
export function readPositiveInt(value: string | undefined, fallback: number): number {
  if (value === undefined) return fallback;
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : fallback;
}

export interface ParseRetryAfterOptions {
  /**
   * MangaDex's `x-ratelimit-retry-after` value: epoch **seconds** at which the
   * endpoint accepts requests again. Read alongside the standard `Retry-After`;
   * whichever gives the longer horizon wins, so a source's full wait is kept.
   */
  readonly epochValue?: string | null;
  /** Clock for date and epoch conversion; tests inject the harness clock. */
  readonly nowMs?: number;
}

/** One hour is the ceiling for a single upstream park. */
const MAX_PARK_MS = 3_600_000;

/**
 * `Retry-After` is either delta-seconds or an HTTP date; `x-ratelimit-retry-after`
 * is epoch seconds. Return milliseconds, clamped to `[0, 1 h]`, or `fallbackMs`
 * when neither header carries a usable value.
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

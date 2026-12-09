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

export interface LimitDecision {
  readonly ok: true;
}

export type LimitRefusal =
  | { readonly ok: false; readonly kind: 'user_rate'; readonly retryAfterMs: number }
  | { readonly ok: false; readonly kind: 'host_rate'; readonly retryAfterMs: number }
  | {
      readonly ok: false;
      readonly kind: 'host_parked';
      readonly retryAfterMs: number;
    };

export interface Limits {
  /** One slot for a user; refills continuously. */
  consumeUser(userId: string): LimitDecision | LimitRefusal;
  /** One slot for a host; refills continuously. */
  consumeHost(host: string): LimitDecision | LimitRefusal;
  /** A host's upstream 429 park, until `now + retryAfterMs`. */
  parkHost(host: string, retryAfterMs: number): void;
  /** Non-zero while a host is parked after its own `Retry-After`. */
  hostParkedFor(host: string): number;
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
  const parked = new Map<string, number>();
  let budgetDay = utcDayKey(now());
  let budgetUsed = 0;

  const ensureDay = (): void => {
    const today = utcDayKey(now());
    if (today === budgetDay) return;
    budgetDay = today;
    budgetUsed = 0;
    parked.clear();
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
    consumeHost(host) {
      ensureDay();
      const at = now();
      const decision = takeToken(hostBuckets, host, config.hostRpm, at);
      prune(hostBuckets, at);
      return decision.ok
        ? decision
        : { ok: false, kind: 'host_rate', retryAfterMs: decision.retryAfterMs };
    },
    parkHost(host, retryAfterMs) {
      const until = now() + Math.max(0, retryAfterMs);
      const existing = parked.get(host) ?? 0;
      if (until > existing) parked.set(host, until);
      if (parked.size > 5_000) {
        for (const [key, value] of parked) {
          if (value <= now()) parked.delete(key);
        }
      }
    },
    hostParkedFor(host) {
      ensureDay();
      const until = parked.get(host);
      if (until === undefined) return 0;
      const remaining = until - now();
      if (remaining <= 0) {
        parked.delete(host);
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
      const at = now();
      const nextDay = Date.UTC(
        new Date(at).getUTCFullYear(),
        new Date(at).getUTCMonth(),
        new Date(at).getUTCDate() + 1,
      );
      return Math.max(1, Math.ceil((nextDay - at) / 1000));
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

/** `Retry-After` is either delta-seconds or an HTTP date; return milliseconds. */
export function parseRetryAfter(value: string | null, fallbackMs: number): number {
  if (value === null) return fallbackMs;
  const trimmed = value.trim();
  if (/^\d+$/.test(trimmed)) {
    const seconds = Number(trimmed);
    return Math.min(Math.max(seconds, 0), 3_600) * 1000;
  }
  const date = Date.parse(trimmed);
  if (Number.isNaN(date)) return fallbackMs;
  return Math.min(Math.max(date - Date.now(), 0), 3_600_000);
}

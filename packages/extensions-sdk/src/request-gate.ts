import type { AppError } from '@app/shared';
import { createAppError } from '@app/shared';

const DEFAULT_WINDOW_MS = 60_000;
/** A 429 without a usable `Retry-After` means the source is unhappy for a while. */
const DEFAULT_RETRY_AFTER_MS = 60_000;
/** A misbehaving or hostile source cannot park a provider for longer than this. */
/**
 * A wait longer than this is refused rather than slept: the source's horizon is kept in
 * full (never shortened), and callers fail fast with a typed error instead of holding a
 * timer for hours or days.
 */
const MAX_AUTO_WAIT_MS = 15 * 60_000;

export interface RequestGateOptions {
  /** The manifest's declared pace, used when a request carries no override. */
  readonly defaultRequestsPerMinute: number;
  readonly now?: () => number;
  readonly sleep?: (delayMs: number, signal?: AbortSignal) => Promise<void>;
  readonly windowMs?: number;
}

export interface RequestGateAcquireOptions {
  /** Per-request override, e.g. the user's `rateLimitOverrideRpm` setting. */
  readonly requestsPerMinute?: number;
  readonly signal?: AbortSignal;
  /**
   * Fail fast when the wait would exceed this, instead of sleeping. Interactive
   * surfaces (Discover) pass a short bound so a parked provider surfaces its
   * wait to the user rather than holding a spinner. Never extends the built-in
   * 15-minute ceiling.
   */
  readonly maxWaitMs?: number;
  /** Hard burst cap: no more than this many starts in any 1000 ms. */
  readonly maxPerSecond?: number;
  /**
   * Endpoint class this request belongs to (`requestScope(url)`). A park recorded
   * for this scope (or an unscoped host-wide park) delays it; a park on a sibling
   * scope does not.
   */
  readonly scope?: string;
}

export interface RequestGate {
  /**
   * Waits for a slot in the provider's window and resolves when the caller may send
   * its request. A normal over-limit caller waits; `rpm <= 0` or an abort while
   * waiting rejects with `extensions.sdk.ratelimit.blocked`.
   */
  acquire(input?: RequestGateAcquireOptions): Promise<void>;
  /**
   * Records a response so a 429 parks later `acquire` calls until `Retry-After`
   * (or `x-ratelimit-retry-after`) elapses. With a `scope`, only that endpoint
   * class parks; without one the whole gate parks. Returns the applied
   * `retryAfterMs` on a 429, otherwise `undefined`.
   */
  noteResponse(
    status: number,
    headers?: Readonly<Record<string, string>>,
    scope?: string,
  ): number | undefined;
  /** The pending block horizon in epoch milliseconds, or `undefined` when open. */
  blockedUntilMs(): number | undefined;
  /**
   * How long a caller would still wait before a parked gate opens, in milliseconds.
   * `0` when the gate is open. A request client reports this in an aborted or
   * blocked error so the user sees the real wait instead of a bare zero.
   */
  remainingWaitMs(): number;
}

function blockedError(message: string, retryAfterMs: number, aborted = false): AppError {
  return createAppError({
    code: 'extensions.sdk.ratelimit.blocked',
    message,
    details: { retryAfterMs, ...(aborted ? { aborted } : {}) },
  });
}

function headerValue(headers: Readonly<Record<string, string>>, name: string): string | undefined {
  const wanted = name.toLowerCase();
  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() === wanted) return value;
  }
  return undefined;
}

/**
 * `Retry-After` is either delta-seconds or an HTTP-date (RFC 9110). MangaDex sends
 * its own `x-ratelimit-retry-after` as epoch seconds instead; read both and keep
 * the longer horizon. Anything unusable falls back to a full window. The source's
 * horizon is honored in full: shortening it would send requests before the source
 * allows them.
 */
export function parseRetryAfterMs(
  headers: Readonly<Record<string, string>> | undefined,
  nowMs: number,
): number {
  let valueMs: number | undefined;
  const consider = (candidate: number): void => {
    if (Number.isNaN(candidate)) return;
    valueMs = valueMs === undefined ? candidate : Math.max(valueMs, candidate);
  };

  const raw = headers === undefined ? undefined : headerValue(headers, 'retry-after')?.trim();
  if (raw !== undefined && raw.length > 0) {
    if (/^\d+$/.test(raw)) {
      consider(Number(raw) * 1000);
    } else {
      const dateMs = Date.parse(raw);
      if (!Number.isNaN(dateMs)) consider(dateMs - nowMs);
    }
  }

  const epoch =
    headers === undefined ? undefined : headerValue(headers, 'x-ratelimit-retry-after')?.trim();
  if (epoch !== undefined && epoch.length > 0 && /^\d+$/.test(epoch)) {
    consider(Number(epoch) * 1000 - nowMs);
  }

  if (valueMs === undefined) return DEFAULT_RETRY_AFTER_MS;
  // A digit string can overflow (`Number('9'.repeat(400)) * 1000`), and a huge but finite
  // value exceeds the Date range. Keep the horizon; never fall back to a short default.
  if (!Number.isFinite(valueMs)) return Number.MAX_SAFE_INTEGER;
  return Math.max(0, Math.round(Math.min(valueMs, Number.MAX_SAFE_INTEGER)));
}

/**
 * The unit a 429 parks, matching the gateway's endpoint class: host plus the first
 * path segment (`api.mangadex.org/at-home`). The at-home endpoint has its own RPM;
 * parking it must not stop `/manga` or `/chapter`. An unparseable URL is unscoped.
 */
export function requestScope(url: string): string | undefined {
  if (!URL.canParse(url)) return undefined;
  const parsed = new URL(url);
  const segment = parsed.pathname
    .split('/')
    .map((part) => part.toLowerCase())
    .find((part) => part.length > 0);
  return segment === undefined ? parsed.hostname : `${parsed.hostname}/${segment}`;
}

function defaultSleep(delayMs: number, signal?: AbortSignal): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    if (delayMs <= 0) {
      resolve();
      return;
    }
    if (signal?.aborted === true) {
      reject(new Error('aborted'));
      return;
    }
    let settled = false;
    const finish = (): void => {
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
    };
    const onAbort = (): void => {
      if (settled) return;
      finish();
      reject(new Error('aborted'));
    };
    const timer = setTimeout(() => {
      if (settled) return;
      finish();
      resolve();
    }, delayMs);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

interface GateState {
  readonly timestamps: number[];
  /** An unscoped park: every endpoint on this provider. */
  blockedUntil: number | undefined;
  /** Parks per endpoint class; a sibling endpoint stays open. */
  readonly scopedBlocks: Map<string, number>;
}

/**
 * One gate per provider per device: a sliding window over the last `windowMs`, plus
 * a 429 horizon sourced from the source's own `Retry-After`. Callers queue rather
 * than fail, so a burst of searches stays usable while respecting the declared pace.
 */
export function createRequestGate(options: RequestGateOptions): RequestGate {
  const defaultRpm = options.defaultRequestsPerMinute;
  const now = options.now ?? (() => Date.now());
  const sleep = options.sleep ?? defaultSleep;
  const windowMs = options.windowMs ?? DEFAULT_WINDOW_MS;
  const state: GateState = { timestamps: [], blockedUntil: undefined, scopedBlocks: new Map() };

  function prune(t: number): void {
    while (state.timestamps.length > 0 && t - state.timestamps[0]! >= windowMs) {
      state.timestamps.shift();
    }
  }

  /**
   * The park horizon that applies at `t` for a request: an unscoped host-wide park
   * always applies; a scoped park applies only to its own endpoint class. Expired
   * entries are dropped as they are read.
   */
  function activeHorizon(t: number, scope: string | undefined): number | undefined {
    let horizon = state.blockedUntil;
    if (horizon !== undefined && horizon <= t) {
      state.blockedUntil = undefined;
      horizon = undefined;
    }
    if (scope !== undefined) {
      const scoped = state.scopedBlocks.get(scope);
      if (scoped !== undefined) {
        if (scoped <= t) state.scopedBlocks.delete(scope);
        else if (horizon === undefined || scoped > horizon) horizon = scoped;
      }
    }
    return horizon;
  }

  /** The latest future park across every scope, for user-facing wait reporting. */
  function latestHorizon(t: number): number | undefined {
    let horizon = activeHorizon(t, undefined);
    for (const [scope, until] of state.scopedBlocks) {
      if (until <= t) state.scopedBlocks.delete(scope);
      else if (horizon === undefined || until > horizon) horizon = until;
    }
    return horizon;
  }

  function assertNotAborted(signal: AbortSignal | undefined): void {
    if (signal?.aborted === true) {
      throw blockedError('Request was aborted while waiting for a rate-limit slot.', 0, true);
    }
  }

  async function wait(delayMs: number, signal: AbortSignal | undefined): Promise<void> {
    if (delayMs <= 0) return;
    await sleep(delayMs, signal).catch((error: unknown) => {
      if (signal?.aborted === true) {
        throw blockedError('Request was aborted while waiting for a rate-limit slot.', 0, true);
      }
      throw error;
    });
    assertNotAborted(signal);
  }

  return {
    async acquire(input = {}) {
      const rpm = input.requestsPerMinute ?? defaultRpm;
      if (!Number.isFinite(rpm) || rpm <= 0) {
        throw blockedError('Rate limit is zero; request rejected.', 0);
      }
      const maxWaitMs = Math.max(
        0,
        Math.min(input.maxWaitMs ?? MAX_AUTO_WAIT_MS, MAX_AUTO_WAIT_MS),
      );

      for (;;) {
        assertNotAborted(input.signal);
        const t = now();
        const blockedUntil = activeHorizon(t, input.scope);
        if (blockedUntil !== undefined) {
          const remaining = blockedUntil - t;
          if (remaining > maxWaitMs) {
            // Too long to sleep without losing the user's intent: refuse, and keep the
            // horizon so every later call fails fast too.
            const waitText =
              blockedUntil <= 8.64e15
                ? `until ${new Date(blockedUntil).toISOString()}`
                : 'for a long time';
            throw blockedError(
              `The provider asked to wait ${waitText}; requests are paused.`,
              remaining,
            );
          }
          await wait(remaining, input.signal);
          continue;
        }

        prune(t);
        const maxPerSecond = input.maxPerSecond;
        if (maxPerSecond !== undefined && maxPerSecond > 0) {
          const recent = state.timestamps.filter((timestamp) => t - timestamp < 1000);
          if (recent.length >= maxPerSecond) {
            const waitMs = Math.max(1, 1000 - (t - recent[0]!));
            if (waitMs > maxWaitMs) {
              throw blockedError(
                `The provider allows ${maxPerSecond} requests per second; try again in ${Math.ceil(waitMs / 1000)}s.`,
                waitMs,
              );
            }
            await wait(waitMs, input.signal);
            continue;
          }
        }
        if (state.timestamps.length < rpm) {
          state.timestamps.push(t);
          return;
        }
        const waitMs = Math.max(1, windowMs - (t - state.timestamps[0]!));
        if (waitMs > maxWaitMs) {
          throw blockedError(
            `The provider is at its request limit; try again in ${Math.ceil(waitMs / 1000)}s.`,
            waitMs,
          );
        }
        await wait(waitMs, input.signal);
      }
    },
    noteResponse(status, headers, scope) {
      if (status !== 429) return undefined;
      const t = now();
      const retryAfterMs = parseRetryAfterMs(headers, t);
      const until = t + retryAfterMs;
      if (scope === undefined) {
        state.blockedUntil =
          state.blockedUntil === undefined ? until : Math.max(state.blockedUntil, until);
      } else {
        const existing = state.scopedBlocks.get(scope);
        if (existing === undefined || until > existing) state.scopedBlocks.set(scope, until);
      }
      return retryAfterMs;
    },
    blockedUntilMs() {
      return latestHorizon(now());
    },
    remainingWaitMs() {
      const blockedUntil = latestHorizon(now());
      if (blockedUntil === undefined) return 0;
      return Math.max(0, blockedUntil - now());
    },
  };
}

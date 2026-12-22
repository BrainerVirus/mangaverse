import type { AppError, AppResult } from '@app/shared';

/**
 * Shared byte-fetch pacing for cover and page images. Every image byte request
 * (web `network.fetchBytes` and desktop `fetchAndStore`) goes through this gate
 * so one cold screen or an open chapter cannot burst a host faster than the
 * provider tolerates:
 *
 * - at most `maxConcurrentPerHost` requests in flight per host (default 5)
 * - starts spaced at least `minSpacingMs` apart per host (default 60ms)
 * - short transient rate-limit parks (`<= 10s`) pause the host queue and resume
 *   automatically once the horizon passes; longer parks (default 60s) fail
 *   queued and arriving calls fast until the horizon ends
 *
 * FIFO within a priority class; foreground work (the visible page or card) is
 * dispatched before queued background prefetch work. The store-level in-flight
 * dedupe still runs before this gate, so duplicate requests share one call.
 */
export type ByteFetchPriority = 'foreground' | 'background';

export interface ByteFetchSchedulerOptions {
  readonly maxConcurrentPerHost: number;
  readonly minSpacingMs: number;
  readonly defaultParkMs: number;
}

export const DEFAULT_BYTE_FETCH_SCHEDULER_OPTIONS: ByteFetchSchedulerOptions = {
  maxConcurrentPerHost: 5,
  minSpacingMs: 60,
  defaultParkMs: 60_000,
};

/**
 * Parks up to this duration pause queued work and resume on a timer instead of
 * draining and permanently failing every queued cover/page.
 */
const SHORT_PARK_PAUSE_MAX_MS = 10_000;

const MAX_PARK_MS = 60 * 60 * 1000;

let options: ByteFetchSchedulerOptions = { ...DEFAULT_BYTE_FETCH_SCHEDULER_OPTIONS };

interface ScheduleEntry<T> {
  readonly priority: ByteFetchPriority;
  readonly run: () => Promise<AppResult<T>>;
  readonly resolve: (result: AppResult<T>) => void;
  readonly reject: (reason: unknown) => void;
  settled: boolean;
  cleanup: (() => void) | undefined;
}

interface HostState {
  active: number;
  lastStartedAt: number | undefined;
  parkedUntil: number;
  failFastPark: boolean;
  queue: ScheduleEntry<unknown>[];
  timer: ReturnType<typeof setTimeout> | undefined;
  timerAt: number | undefined;
}

const hosts = new Map<string, HostState>();

function nowMs(): number {
  return Date.now();
}

function hostOf(url: string): string {
  if (!URL.canParse(url)) return '(invalid)';
  return new URL(url).host || '(invalid)';
}

function numberDetail(value: unknown): number | undefined {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return undefined;
}

function retryAfterMsFromDetails(
  details: Readonly<Record<string, string | number | boolean | null>> | undefined,
): number | undefined {
  if (details === undefined) return undefined;
  const directMs = numberDetail(details.retryAfterMs) ?? numberDetail(details.retry_after_ms);
  if (directMs !== undefined) return directMs;
  const seconds =
    numberDetail(details.retryAfterSeconds) ??
    numberDetail(details.retry_after_seconds) ??
    numberDetail(details.retryAfter) ??
    numberDetail(details.retry_after);
  return seconds === undefined ? undefined : seconds * 1000;
}

function looksRateLimited(error: AppError): boolean {
  if (error.details !== undefined) {
    if (numberDetail(error.details.status) === 429) return true;
    const gatewayError = error.details.gatewayError;
    if (
      gatewayError === 'rate_limited' ||
      gatewayError === 'rate-limited' ||
      gatewayError === 'too_many_requests'
    ) {
      return true;
    }
  }
  // Robust across the existing `platform.gateway-refused` mapping and any
  // future typed rate-limit code/message; never assume one exact code.
  const text = `${error.code} ${error.message}`;
  return /rate[-\s]?limit|too many requests/i.test(text);
}

/**
 * Reads the retry horizon from a rate-limit failure without assuming a single
 * error code. Returns `undefined` when the failure is not a rate-limit refusal.
 */
export function rateLimitRetryAfterMs(
  error: AppError | undefined,
  defaultParkMs: number = DEFAULT_BYTE_FETCH_SCHEDULER_OPTIONS.defaultParkMs,
): number | undefined {
  if (error === undefined || !looksRateLimited(error)) return undefined;
  const reported = retryAfterMsFromDetails(error.details);
  const ms = reported !== undefined && reported > 0 ? reported : defaultParkMs;
  // A 429 is never retried on the same tick: keep at least 1ms even if the
  // upstream reported an already-expired horizon.
  return Math.min(Math.max(1, Math.ceil(ms)), MAX_PARK_MS);
}

function cancelledResult<T>(): AppResult<T> {
  return {
    ok: false,
    error: { code: 'network.cancelled', message: 'The request was cancelled.' },
  };
}

function rateLimitedResult<T>(retryAfterMs: number): AppResult<T> {
  return {
    ok: false,
    error: {
      code: 'platform.gateway-refused',
      message: 'The source is limiting requests. Wait a moment and try again.',
      retryable: true,
      details: {
        status: 429,
        gatewayError: 'rate_limited',
        retryAfterMs: Math.max(0, Math.ceil(retryAfterMs)),
      },
    },
  };
}

function clearHostTimer(host: HostState): void {
  if (host.timer !== undefined) {
    clearTimeout(host.timer);
    host.timer = undefined;
    host.timerAt = undefined;
  }
}

function wakeHostTimer(hostName: string, host: HostState, at: number): void {
  if (host.timer !== undefined) {
    if (host.timerAt !== undefined && host.timerAt <= at) return;
    clearTimeout(host.timer);
    host.timer = undefined;
    host.timerAt = undefined;
  }
  host.timerAt = at;
  host.timer = setTimeout(
    () => {
      host.timer = undefined;
      host.timerAt = undefined;
      pumpHost(hostName, host);
    },
    Math.max(0, at - nowMs()),
  );
}

function settleCancelled<T>(entry: ScheduleEntry<T>): void {
  if (entry.settled) return;
  entry.settled = true;
  entry.cleanup?.();
  entry.cleanup = undefined;
  entry.resolve(cancelledResult<T>());
}

function settleQueuedAsRateLimited<T>(entry: ScheduleEntry<T>, retryAfterMs: number): void {
  if (entry.settled) return;
  entry.settled = true;
  entry.cleanup?.();
  entry.cleanup = undefined;
  entry.resolve(rateLimitedResult<T>(retryAfterMs));
}

function dropCancelledQueueEntries(host: HostState): void {
  host.queue = host.queue.filter((entry) => !entry.settled);
}

function pickNextEntry(host: HostState): ScheduleEntry<unknown> | undefined {
  const foregroundIndex = host.queue.findIndex((entry) => entry.priority === 'foreground');
  const index = foregroundIndex >= 0 ? foregroundIndex : 0;
  const [entry] = host.queue.splice(index, 1);
  return entry;
}

function parkHost(hostName: string, host: HostState, addedParkMs: number): void {
  const now = nowMs();
  const previousUntil = host.parkedUntil;
  host.parkedUntil = Math.max(previousUntil, now + addedParkMs);
  const remaining = Math.max(0, host.parkedUntil - now);

  if (remaining > SHORT_PARK_PAUSE_MAX_MS) {
    host.failFastPark = true;
    clearHostTimer(host);
    for (const entry of host.queue) {
      settleQueuedAsRateLimited(entry as ScheduleEntry<unknown>, remaining);
    }
    host.queue = [];
    return;
  }

  if (now >= previousUntil) {
    host.failFastPark = false;
  }
  if (host.failFastPark) {
    clearHostTimer(host);
    for (const entry of host.queue) {
      settleQueuedAsRateLimited(entry as ScheduleEntry<unknown>, remaining);
    }
    host.queue = [];
    return;
  }

  clearHostTimer(host);
  if (host.queue.length > 0) {
    wakeHostTimer(hostName, host, host.parkedUntil);
  }
}

function finishEntry<T>(
  hostName: string,
  host: HostState,
  entry: ScheduleEntry<T>,
  result: AppResult<T>,
): void {
  if (entry.settled) return;
  entry.settled = true;
  entry.cleanup?.();
  entry.cleanup = undefined;
  entry.resolve(result);
  host.active = Math.max(0, host.active - 1);
  pumpHost(hostName, host);
}

function runEntry<T>(hostName: string, host: HostState, entry: ScheduleEntry<T>): void {
  host.active += 1;
  host.lastStartedAt = nowMs();
  void entry.run().then(
    (result) => {
      if (!result.ok) {
        const parkMs = rateLimitRetryAfterMs(result.error, options.defaultParkMs);
        if (parkMs !== undefined) parkHost(hostName, host, parkMs);
      }
      finishEntry(hostName, host, entry, result);
    },
    (error: unknown) => {
      if (!entry.settled) {
        entry.settled = true;
        entry.cleanup?.();
        entry.cleanup = undefined;
        entry.reject(error);
      }
      host.active = Math.max(0, host.active - 1);
      pumpHost(hostName, host);
    },
  );
}

function pumpHost(hostName: string, host: HostState): void {
  dropCancelledQueueEntries(host);
  if (host.queue.length === 0) {
    clearHostTimer(host);
    return;
  }

  const now = nowMs();
  if (now < host.parkedUntil) {
    const remaining = host.parkedUntil - now;
    if (!host.failFastPark) {
      if (host.timerAt === undefined || host.timerAt < host.parkedUntil) {
        clearHostTimer(host);
        wakeHostTimer(hostName, host, host.parkedUntil);
      }
      return;
    }
    for (const entry of host.queue) {
      settleQueuedAsRateLimited(entry as ScheduleEntry<unknown>, remaining);
    }
    host.queue = [];
    clearHostTimer(host);
    return;
  }
  host.failFastPark = false;

  while (host.queue.length > 0) {
    if (host.active >= options.maxConcurrentPerHost) return;
    const spacing = Math.max(0, options.minSpacingMs);
    if (spacing > 0 && host.lastStartedAt !== undefined) {
      const nextStart = host.lastStartedAt + spacing;
      if (nowMs() < nextStart) {
        wakeHostTimer(hostName, host, nextStart);
        return;
      }
    }
    const entry = pickNextEntry(host);
    if (entry === undefined) return;
    if (entry.settled) {
      settleCancelled(entry as ScheduleEntry<unknown>);
      continue;
    }
    runEntry(hostName, host, entry);
  }
}

function hostStateFor(hostName: string): HostState {
  let host = hosts.get(hostName);
  if (host === undefined) {
    host = {
      active: 0,
      lastStartedAt: undefined,
      parkedUntil: 0,
      failFastPark: false,
      queue: [],
      timer: undefined,
      timerAt: undefined,
    };
    hosts.set(hostName, host);
  }
  return host;
}

export interface ScheduleByteFetchInput<T> {
  readonly url: string;
  readonly priority?: ByteFetchPriority;
  readonly signal?: AbortSignal | undefined;
  readonly run: () => Promise<AppResult<T>>;
}

/**
 * Runs one byte fetch under the shared per-host pacing gate. The result is
 * returned verbatim (including failures) and slots are released in `finally`;
 * a rate-limit failure never retries automatically.
 */
export function scheduleByteFetch<T>(input: ScheduleByteFetchInput<T>): Promise<AppResult<T>> {
  if (input.signal?.aborted === true) return Promise.resolve(cancelledResult<T>());
  const hostName = hostOf(input.url);
  const host = hostStateFor(hostName);
  const now = nowMs();
  if (now < host.parkedUntil && host.failFastPark) {
    return Promise.resolve(rateLimitedResult<T>(host.parkedUntil - now));
  }

  return new Promise<AppResult<T>>((resolve, reject) => {
    const entry: ScheduleEntry<T> = {
      priority: input.priority ?? 'background',
      run: input.run,
      resolve,
      reject,
      settled: false,
      cleanup: undefined,
    };
    const signal = input.signal;
    if (signal !== undefined) {
      const onAbort = (): void => {
        if (entry.settled) return;
        const index = host.queue.indexOf(entry as ScheduleEntry<unknown>);
        // Already dispatched: the run owns its result and the slot releases in
        // `finishEntry`; the caller checks its own signal after the fetch settles.
        if (index < 0) return;
        host.queue.splice(index, 1);
        settleCancelled(entry);
        pumpHost(hostName, host);
      };
      signal.addEventListener('abort', onAbort, { once: true });
      entry.cleanup = () => signal.removeEventListener('abort', onAbort);
    }
    host.queue.push(entry as ScheduleEntry<unknown>);
    pumpHost(hostName, host);
  });
}

/** Test hook: override pacing for a suite (call `resetByteFetchScheduler` first). */
export function configureByteFetchScheduler(overrides: Partial<ByteFetchSchedulerOptions>): void {
  const next = { ...options };
  if (overrides.maxConcurrentPerHost !== undefined) {
    next.maxConcurrentPerHost = Math.max(1, Math.floor(overrides.maxConcurrentPerHost));
  }
  if (overrides.minSpacingMs !== undefined) {
    next.minSpacingMs = Math.max(0, overrides.minSpacingMs);
  }
  if (overrides.defaultParkMs !== undefined) {
    next.defaultParkMs = Math.max(1, overrides.defaultParkMs);
  }
  options = next;
}

/** Test hook: settle queued calls as cancelled and drop every timer/host state. */
export function resetByteFetchScheduler(): void {
  for (const host of hosts.values()) {
    clearHostTimer(host);
    for (const entry of host.queue) {
      settleCancelled(entry as ScheduleEntry<unknown>);
    }
    host.queue = [];
    host.active = 0;
    host.parkedUntil = 0;
    host.failFastPark = false;
  }
  hosts.clear();
  options = { ...DEFAULT_BYTE_FETCH_SCHEDULER_OPTIONS };
}

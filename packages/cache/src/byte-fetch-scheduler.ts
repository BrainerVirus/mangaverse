import type { AppError, AppResult } from '@app/shared';

/**
 * Shared byte-fetch pacing for cover and page images. Every image byte request
 * (web `network.fetchBytes` and desktop `fetchAndStore`) goes through this gate
 * so one cold screen or an open chapter cannot burst a host faster than the
 * provider tolerates:
 *
 * - at most `maxConcurrentPerHost` requests in flight for tight hosts such as MangaDex
 *   (default 6, 25ms spacing), and `maxConcurrentImageHost` for other image hosts
 *   (default 12, 10ms spacing; steps down to `maxConcurrentPerHost` while rate-limited)
 * - short transient rate-limit parks (`<= 10s`) pause the host queue and resume
 *   automatically once the horizon passes
 * - a longer park (default 60s) fails queued and arriving calls fast until the horizon
 *   ends, except calls whose `maxParkWaitMs` covers it (covers: their placeholder is
 *   already on screen, so waiting is quieter than failing). A refused call that set it
 *   goes back in line for a bounded number of attempts
 *
 * Foreground work (the visible page or card) is dispatched before queued background prefetch
 * work, first come first served within a class. A cover asked for before its card is on screen
 * says so with `onScreen` and lets the ones on screen go first, those still looking in the cache
 * included (`expectByteFetch`). Covers also opt in to
 * `newestFirst`: after a fast scroll the ones asked for last are nearest, so they go before the
 * ones passed. The store-level in-flight dedupe still runs before this gate, so duplicate requests
 * share one call.
 */
export type ByteFetchPriority = 'foreground' | 'background';

export interface ByteFetchSchedulerOptions {
  readonly maxConcurrentPerHost: number;
  readonly maxConcurrentImageHost: number;
  readonly minSpacingMs: number;
  readonly imageHostMinSpacingMs: number;
  readonly defaultParkMs: number;
}

export const DEFAULT_BYTE_FETCH_SCHEDULER_OPTIONS: ByteFetchSchedulerOptions = {
  maxConcurrentPerHost: 6,
  maxConcurrentImageHost: 12,
  minSpacingMs: 25,
  imageHostMinSpacingMs: 10,
  defaultParkMs: 60_000,
};

/** MangaDex stays on the tighter gateway host bucket; other shops use the separate image bucket. */
function isTightHost(hostName: string): boolean {
  return /(^|\.)mangadex\.(org|network)$/i.test(hostName);
}

/**
 * Parks up to this duration pause queued work and resume on a timer instead of
 * draining and permanently failing every queued cover/page.
 */
const SHORT_PARK_PAUSE_MAX_MS = 10_000;

/** Starts one call may use: the first, then a quiet return after each pause. */
const MAX_ATTEMPTS = 3;

/** Adaptive spacing after repeated consecutive 429s on the same host. */
const REPEATED_PARK_SPACING_MS = 300;
/** Short backoff delays for transient 5xx/timeout/reset cover retries. */
const TRANSIENT_RETRY_DELAYS_MS = [500, 1_500] as const;

const MAX_PARK_MS = 60 * 60 * 1000;

/** `newestFirst` calls this close together are one screenful and keep their order, top to bottom. */
const SCREENFUL_MS = 150;

let options: ByteFetchSchedulerOptions = { ...DEFAULT_BYTE_FETCH_SCHEDULER_OPTIONS };

interface ScheduleEntry<T> {
  readonly priority: ByteFetchPriority;
  readonly run: () => Promise<AppResult<T>>;
  readonly resolve: (result: AppResult<T>) => void;
  readonly reject: (reason: unknown) => void;
  readonly maxParkWaitMs: number;
  readonly retryRefused: boolean;
  readonly signal: AbortSignal | undefined;
  /** Later screenfuls have a higher number; a call that waits its turn has the highest. */
  readonly screenful: number;
  readonly onScreen: (() => boolean) | undefined;
  attempts: number;
  notBefore: number;
  settled: boolean;
  cleanup: (() => void) | undefined;
}

interface HostState {
  active: number;
  lastStartedAt: number | undefined;
  parkedUntil: number;
  failFastPark: boolean;
  consecutiveParks: number;
  /** A call used up its quick retries and nothing has loaded since. */
  down: boolean;
  screenful: number;
  screenfulStartedAt: number;
  queue: ScheduleEntry<unknown>[];
  /** Calls that may come in a moment, by their `onScreen`. */
  expected: Set<() => boolean>;
  timer: ReturnType<typeof setTimeout> | undefined;
  timerAt: number | undefined;
}

const hosts = new Map<string, HostState>();

function nowMs(): number {
  return Date.now();
}

export function hostOf(url: string): string {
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

function isTransientByteError(error: AppError | undefined): boolean {
  if (error === undefined || error.retryable !== true) return false;
  if (error.code === 'network.timeout' || error.code === 'network.reset') return true;
  if (error.code === 'network.http-status') {
    const status = numberDetail(error.details?.status);
    return status !== undefined && status >= 500;
  }
  return false;
}

function goesBefore(entry: ScheduleEntry<unknown>, other: ScheduleEntry<unknown>): boolean {
  if (entry.priority !== other.priority) return entry.priority === 'foreground';
  const shown = entry.onScreen?.() ?? true;
  if (shown !== (other.onScreen?.() ?? true)) return shown;
  return entry.screenful > other.screenful;
}

/** Whether a call must leave the free places to ones on screen that are about to ask. */
function yieldsToExpected(host: HostState): (entry: ScheduleEntry<unknown>) => boolean {
  const expecting = [...host.expected].some((onScreen) => onScreen());
  return (entry) => expecting && entry.onScreen?.() === false;
}

function pickNextEntry(host: HostState, now: number): ScheduleEntry<unknown> | undefined {
  const yields = yieldsToExpected(host);
  let index = -1;
  for (const [at, entry] of host.queue.entries()) {
    if (entry.notBefore > now || yields(entry)) continue;
    const best = host.queue[index];
    if (best === undefined || goesBefore(entry, best)) index = at;
  }
  if (index < 0) return undefined;
  const [entry] = host.queue.splice(index, 1);
  return entry;
}

function earliestNotBefore(host: HostState): number | undefined {
  const yields = yieldsToExpected(host);
  let earliest: number | undefined;
  for (const entry of host.queue) {
    // The expected call wakes the host, whether it comes or not.
    if (yields(entry)) continue;
    if (earliest === undefined || entry.notBefore < earliest) earliest = entry.notBefore;
  }
  return earliest;
}

/** Whether a call stays in line through the host's current park. */
function waitsOutPark(maxParkWaitMs: number, host: HostState, remaining: number): boolean {
  return maxParkWaitMs > SHORT_PARK_PAUSE_MAX_MS ? remaining <= maxParkWaitMs : !host.failFastPark;
}

/** Fails the calls that will not wait for a park and wakes the host for those that will. */
function holdQueueForPark(hostName: string, host: HostState, remaining: number): void {
  const waiting: ScheduleEntry<unknown>[] = [];
  for (const entry of host.queue) {
    if (waitsOutPark(entry.maxParkWaitMs, host, remaining)) waiting.push(entry);
    else settleQueuedAsRateLimited(entry, remaining);
  }
  host.queue = waiting;
  clearHostTimer(host);
  if (waiting.length > 0) wakeHostTimer(hostName, host, host.parkedUntil);
}

function parkHost(hostName: string, host: HostState, addedParkMs: number): void {
  const now = nowMs();
  const previousUntil = host.parkedUntil;
  host.parkedUntil = Math.max(previousUntil, now + addedParkMs);
  host.consecutiveParks += 1;
  const remaining = Math.max(0, host.parkedUntil - now);
  if (remaining > SHORT_PARK_PAUSE_MAX_MS) host.failFastPark = true;
  else if (now >= previousUntil) host.failFastPark = false;
  holdQueueForPark(hostName, host, remaining);
}

/** Puts a refused call back at the head of the line when it may still wait and try again. */
function requeueRefused<T>(hostName: string, host: HostState, entry: ScheduleEntry<T>): boolean {
  const remaining = Math.max(0, host.parkedUntil - nowMs());
  if (
    entry.settled ||
    !entry.retryRefused ||
    entry.signal?.aborted === true ||
    entry.attempts >= MAX_ATTEMPTS ||
    !waitsOutPark(entry.maxParkWaitMs, host, remaining)
  ) {
    return false;
  }
  entry.notBefore = 0;
  host.queue.unshift(entry as ScheduleEntry<unknown>);
  host.active = Math.max(0, host.active - 1);
  pumpHost(hostName, host);
  return true;
}

/**
 * Puts a transiently failed cover/page back in line with a short backoff. Not while its host is
 * down: `waitForCoverRecovery` asks such a host on its own thin schedule, once per check.
 */
function requeueTransient<T>(hostName: string, host: HostState, entry: ScheduleEntry<T>): boolean {
  if (
    entry.settled ||
    host.down ||
    !entry.retryRefused ||
    entry.signal?.aborted === true ||
    entry.attempts >= MAX_ATTEMPTS
  ) {
    return false;
  }
  const delayMs =
    TRANSIENT_RETRY_DELAYS_MS[Math.min(entry.attempts - 1, TRANSIENT_RETRY_DELAYS_MS.length - 1)] ??
    TRANSIENT_RETRY_DELAYS_MS[TRANSIENT_RETRY_DELAYS_MS.length - 1]!;
  entry.notBefore = nowMs() + delayMs;
  host.queue.push(entry as ScheduleEntry<unknown>);
  host.active = Math.max(0, host.active - 1);
  pumpHost(hostName, host);
  return true;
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
  entry.attempts += 1;
  host.lastStartedAt = nowMs();
  void entry.run().then(
    (result) => {
      if (result.ok) {
        host.consecutiveParks = 0;
        host.down = false;
      } else {
        const parkMs = rateLimitRetryAfterMs(result.error, options.defaultParkMs);
        if (parkMs !== undefined) {
          parkHost(hostName, host, parkMs);
          if (requeueRefused(hostName, host, entry)) return;
        } else if (isTransientByteError(result.error)) {
          if (requeueTransient(hostName, host, entry)) return;
          if (entry.attempts >= MAX_ATTEMPTS) host.down = true;
        }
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

function effectiveConcurrency(hostName: string, host: HostState): number {
  if (isTightHost(hostName) || host.consecutiveParks > 0) {
    return options.maxConcurrentPerHost;
  }
  return Math.max(options.maxConcurrentPerHost, options.maxConcurrentImageHost);
}

function effectiveSpacingMs(hostName: string, host: HostState): number {
  const base =
    isTightHost(hostName) || host.consecutiveParks > 0
      ? Math.max(0, options.minSpacingMs)
      : Math.max(0, options.imageHostMinSpacingMs);
  if (host.consecutiveParks >= 2) {
    return Math.max(base, REPEATED_PARK_SPACING_MS);
  }
  return base;
}

function pumpHost(hostName: string, host: HostState): void {
  dropCancelledQueueEntries(host);
  if (host.queue.length === 0) {
    clearHostTimer(host);
    return;
  }

  const now = nowMs();
  if (now < host.parkedUntil) {
    holdQueueForPark(hostName, host, host.parkedUntil - now);
    return;
  }
  host.failFastPark = false;

  while (host.queue.length > 0) {
    if (host.active >= effectiveConcurrency(hostName, host)) return;
    const current = nowMs();
    const spacing = effectiveSpacingMs(hostName, host);
    if (spacing > 0 && host.lastStartedAt !== undefined) {
      const nextStart = host.lastStartedAt + spacing;
      if (current < nextStart) {
        wakeHostTimer(hostName, host, nextStart);
        return;
      }
    }
    const entry = pickNextEntry(host, current);
    if (entry === undefined) {
      const nextReady = earliestNotBefore(host);
      if (nextReady !== undefined) wakeHostTimer(hostName, host, nextReady);
      return;
    }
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
      consecutiveParks: 0,
      down: false,
      screenful: 0,
      screenfulStartedAt: 0,
      queue: [],
      expected: new Set(),
      timer: undefined,
      timerAt: undefined,
    };
    hosts.set(hostName, host);
  }
  return host;
}

function screenfulFor(host: HostState, newestFirst: boolean, now: number): number {
  if (!newestFirst) return Number.POSITIVE_INFINITY;
  if (now - host.screenfulStartedAt > SCREENFUL_MS) {
    host.screenful += 1;
    host.screenfulStartedAt = now;
  }
  return host.screenful;
}

export interface ScheduleByteFetchInput<T> {
  readonly url: string;
  readonly priority?: ByteFetchPriority;
  /** Goes before older calls of its kind, and after the ones that wait their turn (pages). */
  readonly newestFirst?: boolean;
  /** Asked each time a place frees up: false lets the calls of its kind that are on screen go first. */
  readonly onScreen?: (() => boolean) | undefined;
  readonly signal?: AbortSignal | undefined;
  /**
   * Longest park this call waits out, whether queued behind it or refused itself. Without it a
   * queued call waits out short parks only and a refusal is returned to the caller.
   */
  readonly maxParkWaitMs?: number;
  readonly run: () => Promise<AppResult<T>>;
}

/**
 * Announces a call that first looks in the cache. While it is on screen, the ones off screen leave
 * the free places to it. The announcement ends when a call with the same `onScreen` joins the line,
 * or with the returned function when none is needed.
 */
export function expectByteFetch(url: string, onScreen: () => boolean): () => void {
  const hostName = hostOf(url);
  const host = hostStateFor(hostName);
  host.expected.add(onScreen);
  return () => {
    if (host.expected.delete(onScreen)) pumpHost(hostName, host);
  };
}

/**
 * Runs one byte fetch under the shared per-host pacing gate. The result is returned
 * verbatim, failures included. With `maxParkWaitMs` a rate-limit refusal is retried after
 * its horizon, never before it; transient 5xx/timeout/reset failures also retry with bounded
 * backoff, all sharing the `MAX_ATTEMPTS` cap.
 */
export function scheduleByteFetch<T>(input: ScheduleByteFetchInput<T>): Promise<AppResult<T>> {
  if (input.signal?.aborted === true) return Promise.resolve(cancelledResult<T>());
  const hostName = hostOf(input.url);
  const host = hostStateFor(hostName);
  const now = nowMs();
  const maxParkWaitMs = input.maxParkWaitMs ?? SHORT_PARK_PAUSE_MAX_MS;
  if (now < host.parkedUntil && !waitsOutPark(maxParkWaitMs, host, host.parkedUntil - now)) {
    return Promise.resolve(rateLimitedResult<T>(host.parkedUntil - now));
  }

  return new Promise<AppResult<T>>((resolve, reject) => {
    const entry: ScheduleEntry<T> = {
      priority: input.priority ?? 'background',
      run: input.run,
      resolve,
      reject,
      maxParkWaitMs,
      retryRefused: input.maxParkWaitMs !== undefined,
      signal: input.signal,
      screenful: screenfulFor(host, input.newestFirst === true, now),
      onScreen: input.onScreen,
      attempts: 0,
      notBefore: 0,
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
    if (input.onScreen !== undefined) host.expected.delete(input.onScreen);
    pumpHost(hostName, host);
  });
}

/** Test hook: override pacing for a suite (call `resetByteFetchScheduler` first). */
export function configureByteFetchScheduler(overrides: Partial<ByteFetchSchedulerOptions>): void {
  const next = { ...options };
  if (overrides.maxConcurrentPerHost !== undefined) {
    next.maxConcurrentPerHost = Math.max(1, Math.floor(overrides.maxConcurrentPerHost));
    if (overrides.maxConcurrentImageHost === undefined) {
      next.maxConcurrentImageHost = next.maxConcurrentPerHost;
    }
  }
  if (overrides.maxConcurrentImageHost !== undefined) {
    next.maxConcurrentImageHost = Math.max(1, Math.floor(overrides.maxConcurrentImageHost));
  }
  if (overrides.minSpacingMs !== undefined) {
    next.minSpacingMs = Math.max(0, overrides.minSpacingMs);
    if (overrides.imageHostMinSpacingMs === undefined) {
      next.imageHostMinSpacingMs = next.minSpacingMs;
    }
  }
  if (overrides.imageHostMinSpacingMs !== undefined) {
    next.imageHostMinSpacingMs = Math.max(0, overrides.imageHostMinSpacingMs);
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
    host.consecutiveParks = 0;
    host.down = false;
  }
  hosts.clear();
  options = { ...DEFAULT_BYTE_FETCH_SCHEDULER_OPTIONS };
}

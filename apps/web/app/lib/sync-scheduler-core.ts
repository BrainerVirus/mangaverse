/**
 * The timer/backoff state machine behind the sync scheduler (FU4/#506).
 *
 * Kept free of React, `fetch` and feature imports so the periodic cadence, the failure
 * backoff, trigger coalescing and sign-out disposal are unit-testable with fake timers.
 * `sync-scheduler.ts` wires the real pass, the DOM events and the session signal.
 */

/** What one scheduler-triggered pass did. Mirrors `SyncRunOutcome['kind']` plus `skipped`. */
export type SyncPassResult = 'synced' | 'stopped' | 'signed-out' | 'failed' | 'skipped';

/** The subset of `navigator.locks` this module uses (Web Locks, when available). */
export interface SyncLockManager {
  request<T>(
    name: string,
    options: { readonly mode: 'exclusive'; readonly ifAvailable?: boolean },
    callback: (lock: unknown) => T | Promise<T>,
  ): Promise<T>;
}

/** The Web Locks manager when the platform has one; `undefined` otherwise. */
export function webLocks(): SyncLockManager | undefined {
  const locks = (globalThis.navigator as (Navigator & { locks?: SyncLockManager }) | undefined)
    ?.locks;
  return typeof locks?.request === 'function' ? locks : undefined;
}

type TimerHandle = ReturnType<typeof globalThis.setTimeout>;

export interface SyncSchedulerOptions {
  /** Runs one pass. Must not reject; a thrown value is treated as `failed`. */
  readonly run: () => Promise<SyncPassResult>;
  readonly now?: () => number;
  readonly setTimeout?: (handler: () => void, ms: number) => TimerHandle;
  readonly clearTimeout?: (handle: TimerHandle) => void;
  /**
   * Cross-tab single-flight (Web Locks). When present, a pass holds the lock for its
   * duration and a tab that cannot take it immediately (`ifAvailable`) skips, so several
   * tabs never run duplicate passes. Absent (no Web Locks, or a fallback browser), the
   * per-scheduler running guard is the only suppression.
   */
  readonly locks?: SyncLockManager;
  /** Successful cadence. */
  readonly intervalMs?: number;
  /** First retry after a failed pass; doubles per consecutive failure. */
  readonly backoffBaseMs?: number;
  /** Backoff ceiling. */
  readonly backoffMaxMs?: number;
  /** Quiet window that collapses a burst of online/visibility events into one pass. */
  readonly coalesceMs?: number;
  /** Minimum gap between the start of two passes, so start+online+focus do not triple-run. */
  readonly minGapMs?: number;
}

export interface SyncScheduler {
  /** Attaches the state machine and runs once immediately (a signed-out pass pauses it). */
  start(): void;
  /** Stops every timer and ignores any in-flight result. */
  dispose(): void;
  /**
   * Sign-out pauses and clears timers; sign-in resumes. `passCompleted` says the sign-in
   * action already ran a pass, so resume at the normal cadence instead of running a
   * second one immediately (and spending another token refresh).
   */
  setSignedIn(signedIn: boolean, options?: { readonly passCompleted?: boolean }): void;
  /** The shell's `online` event. */
  notifyOnline(): void;
  /** A `visibilitychange` that became visible. */
  notifyVisible(): void;
}

/** How often an idle, signed-in device picks up another device's changes. */
export const SYNC_INTERVAL_MS = 5 * 60 * 1000;
/** First retry after a failure: 30 s, doubling to the ceiling below. */
export const SYNC_BACKOFF_BASE_MS = 30 * 1000;
/** A down server is retried at most every 30 minutes. */
export const SYNC_BACKOFF_MAX_MS = 30 * 60 * 1000;
/** A burst of online/visibility events within this window makes one pass. */
const SYNC_TRIGGER_COALESCE_MS = 1_000;
/** Never start two passes closer together than this. */
const SYNC_MIN_GAP_MS = 5_000;
/**
 * A pass that just finished already covers an immediate online/visibility trigger. This
 * also stops a sign-in action's own pass from being repeated by a focus event in the same
 * moment (and spending a second token refresh).
 */
const SYNC_TRIGGER_COOLDOWN_MS = 15_000;

const PASS_LOCK_NAME = 'mangaverse.sync-pass';

/** The delay before the next pass after `failures` consecutive failures. */
export function backoffDelayMs(
  failures: number,
  baseMs = SYNC_BACKOFF_BASE_MS,
  maxMs = SYNC_BACKOFF_MAX_MS,
): number {
  if (failures <= 0) return 0;
  return Math.min(baseMs * 2 ** (failures - 1), maxMs);
}

type PendingKind = 'periodic' | 'trigger' | null;

interface SchedulerState {
  started: boolean;
  disposed: boolean;
  paused: boolean;
  running: boolean;
  rerun: boolean;
  failures: number;
  sessionEpoch: number;
  lastRunStartMs: number | null;
  lastPassCompletedAt: number | null;
  timer: TimerHandle | undefined;
  pendingKind: PendingKind;
}

export function createSyncScheduler(options: SyncSchedulerOptions): SyncScheduler {
  const now = options.now ?? (() => Date.now());
  const setTimer =
    options.setTimeout ?? ((handler: () => void, ms: number) => globalThis.setTimeout(handler, ms));
  const clearTimerFn = options.clearTimeout ?? ((handle: TimerHandle) => clearTimeout(handle));
  const intervalMs = options.intervalMs ?? SYNC_INTERVAL_MS;
  const backoffBaseMs = options.backoffBaseMs ?? SYNC_BACKOFF_BASE_MS;
  const backoffMaxMs = options.backoffMaxMs ?? SYNC_BACKOFF_MAX_MS;
  const coalesceMs = options.coalesceMs ?? SYNC_TRIGGER_COALESCE_MS;
  const minGapMs = options.minGapMs ?? SYNC_MIN_GAP_MS;

  const state: SchedulerState = {
    started: false,
    disposed: false,
    paused: false,
    running: false,
    rerun: false,
    failures: 0,
    sessionEpoch: 0,
    lastRunStartMs: null,
    lastPassCompletedAt: null,
    timer: undefined,
    pendingKind: null,
  };

  const clearPending = (): void => {
    if (state.timer !== undefined) {
      clearTimerFn(state.timer);
      state.timer = undefined;
    }
    state.pendingKind = null;
  };

  const schedule = (delayMs: number, kind: Exclude<PendingKind, null>): void => {
    clearPending();
    state.pendingKind = kind;
    state.timer = setTimer(
      () => {
        state.timer = undefined;
        state.pendingKind = null;
        void runPass();
      },
      Math.max(0, delayMs),
    );
  };

  const execute = async (): Promise<SyncPassResult> => {
    const locks = options.locks;
    if (locks === undefined) return options.run();
    const progress = { ran: false };
    return (
      locks
        .request(PASS_LOCK_NAME, { mode: 'exclusive', ifAvailable: true }, async (lock) => {
          if (lock === null) return 'skipped';
          progress.ran = true;
          return options.run();
        })
        // A throwing locks API must not disable sync: fall back to this tab only.
        .catch((): SyncPassResult | Promise<SyncPassResult> =>
          progress.ran ? 'skipped' : options.run(),
        )
    );
  };

  const runPass = async (): Promise<void> => {
    if (state.disposed || state.paused) return;
    if (state.running) {
      state.rerun = true;
      return;
    }
    state.running = true;
    const epoch = state.sessionEpoch;
    state.lastRunStartMs = now();
    // `run` must resolve; a rejected pass still releases the running guard as `failed`.
    const result = await execute().catch((): SyncPassResult => 'failed');
    state.running = false;
    state.lastPassCompletedAt = now();
    if (state.disposed) return;
    if (epoch !== state.sessionEpoch) {
      // Signed out/in mid-pass: this result belongs to the old session. Start over if the
      // new state is signed in; otherwise stay paused.
      if (state.started && !state.paused) schedule(0, 'trigger');
      return;
    }
    if (state.paused) return;
    if (result === 'signed-out') {
      state.paused = true;
      clearPending();
      return;
    }
    state.failures = result === 'failed' ? state.failures + 1 : 0;
    let delay =
      result === 'failed'
        ? backoffDelayMs(state.failures, backoffBaseMs, backoffMaxMs)
        : intervalMs;
    if (state.rerun) {
      state.rerun = false;
      // A trigger arrived while this pass ran: honour it after the minimum gap, unless
      // the pass failed (then the backoff wins, so a down server is not hammered).
      if (result !== 'failed') delay = Math.min(delay, Math.max(coalesceMs, minGapMs));
    }
    schedule(delay, 'periodic');
  };

  const trigger = (): void => {
    if (state.disposed || state.paused || !state.started) return;
    if (state.running) {
      state.rerun = true;
      return;
    }
    // A pass that just finished (including the sign-in action's own pass) already covers
    // this trigger; a burst of online/visibility events must not buy another refresh.
    if (
      state.lastPassCompletedAt !== null &&
      now() - state.lastPassCompletedAt < SYNC_TRIGGER_COOLDOWN_MS
    ) {
      return;
    }
    // A burst of triggers already queued one pass; do not keep resetting its timer.
    if (state.pendingKind === 'trigger') return;
    let delay = coalesceMs;
    if (state.lastRunStartMs !== null) {
      const remainingGap = minGapMs - (now() - state.lastRunStartMs);
      if (remainingGap > delay) delay = remainingGap;
    }
    schedule(delay, 'trigger');
  };

  return {
    start() {
      if (state.started || state.disposed) return;
      state.started = true;
      if (state.paused) return;
      schedule(0, 'periodic');
    },
    dispose() {
      state.disposed = true;
      state.started = false;
      state.paused = true;
      state.sessionEpoch += 1;
      clearPending();
    },
    setSignedIn(signedIn: boolean, change?: { readonly passCompleted?: boolean }) {
      if (state.disposed) return;
      state.paused = !signedIn;
      state.sessionEpoch += 1;
      state.rerun = false;
      clearPending();
      if (!signedIn) return;
      const passCompleted = change?.passCompleted === true;
      if (passCompleted) state.lastPassCompletedAt = now();
      if (!state.started) return;
      if (state.running) {
        // The external pass already synced this device; do not queue a duplicate.
        if (!passCompleted) state.rerun = true;
        return;
      }
      // The sign-in action's pass just ran; resume at the normal cadence rather than
      // spending a second token refresh immediately.
      schedule(passCompleted ? intervalMs : 0, passCompleted ? 'periodic' : 'trigger');
    },
    notifyOnline: trigger,
    notifyVisible: trigger,
  };
}

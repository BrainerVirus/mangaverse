// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  backoffDelayMs,
  createSyncScheduler,
  SYNC_BACKOFF_BASE_MS,
  SYNC_BACKOFF_MAX_MS,
  SYNC_INTERVAL_MS,
  type SyncLockManager,
  type SyncPassResult,
} from '../sync-scheduler-core.js';

/** Defaults under test: a 5-minute cadence, 30 s → 30 min backoff, 1 s coalesce, 5 s gap. */
const DEFAULTS = {
  intervalMs: SYNC_INTERVAL_MS,
  backoffBaseMs: SYNC_BACKOFF_BASE_MS,
  backoffMaxMs: SYNC_BACKOFF_MAX_MS,
};

function scriptedRun(...results: SyncPassResult[]) {
  let index = 0;
  return vi.fn<() => Promise<SyncPassResult>>(
    async () => results[Math.min(index++, results.length - 1)] ?? 'synced',
  );
}

/** A Web Locks stand-in: `ifAvailable` sees a held lock and gets `null`. */
class FakeLocks implements SyncLockManager {
  held = false;
  async request<T>(
    _name: string,
    options: { readonly mode: 'exclusive'; readonly ifAvailable?: boolean },
    callback: (lock: unknown) => T | Promise<T>,
  ): Promise<T> {
    if (options.ifAvailable === true && this.held) return callback(null);
    this.held = true;
    try {
      return await callback({});
    } finally {
      this.held = false;
    }
  }
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('sync scheduler core', () => {
  it('runs once at start and then on the periodic interval', async () => {
    const run = scriptedRun('synced');
    const scheduler = createSyncScheduler({ run, ...DEFAULTS });
    scheduler.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(run).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(SYNC_INTERVAL_MS - 1);
    expect(run).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(run).toHaveBeenCalledTimes(2);
    scheduler.dispose();
  });

  it('doubles the delay after each failure and caps it', async () => {
    // Pure schedule: 30 s, 60 s, 120 s, ... capped at 30 min.
    expect(backoffDelayMs(1)).toBe(30_000);
    expect(backoffDelayMs(2)).toBe(60_000);
    expect(backoffDelayMs(3)).toBe(120_000);
    expect(backoffDelayMs(10)).toBe(SYNC_BACKOFF_MAX_MS);

    const run = scriptedRun('failed');
    const scheduler = createSyncScheduler({ run, ...DEFAULTS });
    scheduler.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(run).toHaveBeenCalledTimes(1);

    // Failure 1 → 30 s.
    await vi.advanceTimersByTimeAsync(29_999);
    expect(run).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(run).toHaveBeenCalledTimes(2);

    // Failure 2 → 60 s.
    await vi.advanceTimersByTimeAsync(59_999);
    expect(run).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(1);
    expect(run).toHaveBeenCalledTimes(3);

    // Failure 3 → 120 s.
    await vi.advanceTimersByTimeAsync(120_000);
    expect(run).toHaveBeenCalledTimes(4);
    scheduler.dispose();
  });

  it('returns to the normal cadence after a success', async () => {
    const run = scriptedRun('failed', 'failed', 'synced', 'synced');
    const scheduler = createSyncScheduler({ run, ...DEFAULTS });
    scheduler.start();
    await vi.advanceTimersByTimeAsync(0);
    await vi.advanceTimersByTimeAsync(30_000);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(run).toHaveBeenCalledTimes(3);

    await vi.advanceTimersByTimeAsync(SYNC_INTERVAL_MS - 1);
    expect(run).toHaveBeenCalledTimes(3);
    await vi.advanceTimersByTimeAsync(1);
    expect(run).toHaveBeenCalledTimes(4);
    scheduler.dispose();
  });

  it('collapses a burst of visibility triggers into one pass', async () => {
    const run = scriptedRun('synced');
    const scheduler = createSyncScheduler({ run, ...DEFAULTS });
    scheduler.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(run).toHaveBeenCalledTimes(1);

    // Let the post-pass cooldown elapse, then a visible document fires several events;
    // the coalescer queues one pass, after the minimum gap that keeps start + focus +
    // visibility from triple-running.
    await vi.advanceTimersByTimeAsync(16_000);
    scheduler.notifyVisible();
    scheduler.notifyVisible();
    scheduler.notifyVisible();
    await vi.advanceTimersByTimeAsync(5_000);
    expect(run).toHaveBeenCalledTimes(2);
    scheduler.dispose();
  });

  it('stops every timer on dispose', async () => {
    const run = scriptedRun('synced');
    const scheduler = createSyncScheduler({ run, ...DEFAULTS });
    scheduler.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(run).toHaveBeenCalledTimes(1);

    scheduler.dispose();
    await vi.advanceTimersByTimeAsync(SYNC_INTERVAL_MS * 10);
    scheduler.notifyOnline();
    scheduler.notifyVisible();
    await vi.advanceTimersByTimeAsync(SYNC_INTERVAL_MS * 10);
    expect(run).toHaveBeenCalledTimes(1);
  });

  it('stops on sign-out and resumes on sign-in', async () => {
    const run = scriptedRun('synced');
    const scheduler = createSyncScheduler({ run, ...DEFAULTS });
    scheduler.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(run).toHaveBeenCalledTimes(1);

    scheduler.setSignedIn(false);
    await vi.advanceTimersByTimeAsync(SYNC_INTERVAL_MS * 5);
    expect(run).toHaveBeenCalledTimes(1);

    scheduler.setSignedIn(true);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(run).toHaveBeenCalledTimes(2);
    scheduler.dispose();
  });

  it('resumes at the normal cadence when the sign-in action already ran a pass', async () => {
    const run = scriptedRun('synced');
    const scheduler = createSyncScheduler({ run, ...DEFAULTS });
    scheduler.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(run).toHaveBeenCalledTimes(1);

    scheduler.setSignedIn(false);
    scheduler.setSignedIn(true, { passCompleted: true });
    await vi.advanceTimersByTimeAsync(0);
    // No immediate duplicate pass (and therefore no second token refresh).
    expect(run).toHaveBeenCalledTimes(1);

    // A focus/visibility burst right after sign-in is covered by the completed pass.
    scheduler.notifyVisible();
    await vi.advanceTimersByTimeAsync(15_000);
    expect(run).toHaveBeenCalledTimes(1);

    // The periodic cadence still resumes.
    await vi.advanceTimersByTimeAsync(SYNC_INTERVAL_MS);
    expect(run).toHaveBeenCalledTimes(2);
    scheduler.dispose();
  });

  it('pauses when a pass reports the session is gone', async () => {
    const run = scriptedRun('signed-out');
    const scheduler = createSyncScheduler({ run, ...DEFAULTS });
    scheduler.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(run).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(SYNC_INTERVAL_MS * 10);
    expect(run).toHaveBeenCalledTimes(1);
    scheduler.dispose();
  });

  it('single-flights across tabs through the shared pass lock', async () => {
    const locks = new FakeLocks();
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const runA = vi.fn<() => Promise<SyncPassResult>>(async () => {
      await gate;
      return 'synced';
    });
    const runB = vi.fn<() => Promise<SyncPassResult>>(async () => 'synced');
    const a = createSyncScheduler({ run: runA, locks, ...DEFAULTS });
    const b = createSyncScheduler({ run: runB, locks, ...DEFAULTS });
    a.start();
    b.start();
    await vi.advanceTimersByTimeAsync(0);

    // A holds the device pass; B skipped instead of running a duplicate pull/push.
    expect(runA).toHaveBeenCalledTimes(1);
    expect(runB).not.toHaveBeenCalled();
    release();
    await vi.advanceTimersByTimeAsync(0);
    a.dispose();
    b.dispose();
  });

  it('falls back to running when the locks API is unavailable', async () => {
    const run = scriptedRun('synced');
    const scheduler = createSyncScheduler({ run, ...DEFAULTS });
    scheduler.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(run).toHaveBeenCalledTimes(1);
    scheduler.dispose();
  });
});

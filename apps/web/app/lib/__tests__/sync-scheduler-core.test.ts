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

  it('treats a non-positive failure count as no backoff delay', () => {
    expect(backoffDelayMs(0)).toBe(0);
    expect(backoffDelayMs(-3)).toBe(0);
    expect(backoffDelayMs(1, 1000, 10_000)).toBe(1000);
    expect(backoffDelayMs(100, 1000, 10_000)).toBe(10_000);
  });

  it('treats a rejecting pass as failed and backs off instead of dying', async () => {
    const run = vi
      .fn<() => Promise<SyncPassResult>>()
      .mockRejectedValueOnce(new Error('engine exploded'))
      .mockResolvedValue('synced');
    const scheduler = createSyncScheduler({ run, ...DEFAULTS });
    scheduler.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(run).toHaveBeenCalledTimes(1);

    // The rejection became a failure: retry at the 30 s backoff, not the cadence.
    await vi.advanceTimersByTimeAsync(29_999);
    expect(run).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(run).toHaveBeenCalledTimes(2);
    scheduler.dispose();
  });

  it('honours a trigger that arrived mid-pass shortly after the pass, unless the pass failed', async () => {
    let calls = 0;
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const run = vi.fn<() => Promise<SyncPassResult>>(async () => {
      calls += 1;
      if (calls === 1) await gate;
      return 'synced';
    });
    const scheduler = createSyncScheduler({ run, ...DEFAULTS });
    scheduler.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(run).toHaveBeenCalledTimes(1);

    // Trigger while the pass runs: queued as a rerun, not a parallel pass.
    scheduler.notifyOnline();
    expect(run).toHaveBeenCalledTimes(1);
    release();
    await vi.advanceTimersByTimeAsync(0);

    // Rerun is clamped to the min-gap window (5 s), far sooner than the 5 min cadence.
    await vi.advanceTimersByTimeAsync(4_999);
    expect(run).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(run).toHaveBeenCalledTimes(2);
    scheduler.dispose();
  });

  it('keeps the failure backoff when a trigger arrived mid-pass and the pass failed', async () => {
    let calls = 0;
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const run = vi.fn<() => Promise<SyncPassResult>>(async () => {
      calls += 1;
      if (calls === 1) await gate;
      return 'failed';
    });
    const scheduler = createSyncScheduler({ run, ...DEFAULTS });
    scheduler.start();
    await vi.advanceTimersByTimeAsync(0);
    scheduler.notifyOnline();
    release();
    await vi.advanceTimersByTimeAsync(0);

    // Backoff (30 s) wins over the queued rerun: a down server is not hammered.
    await vi.advanceTimersByTimeAsync(29_999);
    expect(run).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(run).toHaveBeenCalledTimes(2);
    scheduler.dispose();
  });

  it('ignores the result of a pass that completes after disposal', async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const run = vi.fn<() => Promise<SyncPassResult>>(async () => {
      await gate;
      return 'synced';
    });
    const scheduler = createSyncScheduler({ run, ...DEFAULTS });
    scheduler.start();
    await vi.advanceTimersByTimeAsync(0);
    scheduler.dispose();
    release();
    await vi.advanceTimersByTimeAsync(SYNC_INTERVAL_MS * 3);
    expect(run).toHaveBeenCalledTimes(1);

    // A disposed scheduler also ignores later session changes and triggers.
    scheduler.setSignedIn(true);
    scheduler.notifyOnline();
    await vi.advanceTimersByTimeAsync(SYNC_INTERVAL_MS);
    expect(run).toHaveBeenCalledTimes(1);
  });

  it('restarts promptly when the session changes mid-pass and the new session is signed in', async () => {
    let calls = 0;
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const run = vi.fn<() => Promise<SyncPassResult>>(async () => {
      calls += 1;
      if (calls === 1) await gate;
      return 'synced';
    });
    const scheduler = createSyncScheduler({ run, ...DEFAULTS });
    scheduler.start();
    await vi.advanceTimersByTimeAsync(0);

    // Account switch mid-pass: the in-flight result belongs to the old session.
    scheduler.setSignedIn(false);
    scheduler.setSignedIn(true);
    release();
    await vi.advanceTimersByTimeAsync(0);

    // The new session restarts immediately instead of waiting out the old pass cadence.
    await vi.advanceTimersByTimeAsync(0);
    expect(run).toHaveBeenCalledTimes(2);
    scheduler.dispose();
  });

  it('stays paused when the session changes mid-pass to signed-out', async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const run = vi.fn<() => Promise<SyncPassResult>>(async () => {
      await gate;
      return 'synced';
    });
    const scheduler = createSyncScheduler({ run, ...DEFAULTS });
    scheduler.start();
    await vi.advanceTimersByTimeAsync(0);
    scheduler.setSignedIn(false);
    release();
    await vi.advanceTimersByTimeAsync(SYNC_INTERVAL_MS * 3);
    expect(run).toHaveBeenCalledTimes(1);
    scheduler.dispose();
  });

  it('ignores triggers before start and does not double-start', async () => {
    const run = scriptedRun('synced');
    const scheduler = createSyncScheduler({ run, ...DEFAULTS });
    scheduler.notifyOnline();
    scheduler.notifyVisible();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(run).not.toHaveBeenCalled();

    scheduler.start();
    scheduler.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(run).toHaveBeenCalledTimes(1);
    scheduler.dispose();
  });

  it('defers the first pass when started while signed out, then resumes on sign-in', async () => {
    const run = scriptedRun('synced');
    const scheduler = createSyncScheduler({ run, ...DEFAULTS });
    scheduler.setSignedIn(false);
    scheduler.start();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(run).not.toHaveBeenCalled();

    scheduler.setSignedIn(true);
    await vi.advanceTimersByTimeAsync(0);
    expect(run).toHaveBeenCalledTimes(1);
    scheduler.dispose();
  });

  it('restarts after a sign-in lands mid-pass, discarding the old session result', async () => {
    let calls = 0;
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const run = vi.fn<() => Promise<SyncPassResult>>(async () => {
      calls += 1;
      if (calls === 1) await gate;
      return 'synced';
    });
    const scheduler = createSyncScheduler({ run, ...DEFAULTS });
    scheduler.start();
    await vi.advanceTimersByTimeAsync(0);

    // No completed pass announced: a rerun is queued for the new session.
    scheduler.setSignedIn(true);
    release();
    await vi.advanceTimersByTimeAsync(0);
    expect(run).toHaveBeenCalledTimes(2);
    scheduler.dispose();
  });

  it('still restarts after a mid-pass sign-in that announced its own completed pass', async () => {
    let calls = 0;
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const run = vi.fn<() => Promise<SyncPassResult>>(async () => {
      calls += 1;
      if (calls === 1) await gate;
      return 'synced';
    });
    const scheduler = createSyncScheduler({ run, ...DEFAULTS });
    scheduler.start();
    await vi.advanceTimersByTimeAsync(0);

    // The session changed mid-pass, so the in-flight result is discarded via the
    // epoch check and the new session starts over immediately.
    scheduler.setSignedIn(true, { passCompleted: true });
    release();
    await vi.advanceTimersByTimeAsync(0);
    expect(run).toHaveBeenCalledTimes(2);
    scheduler.dispose();
  });

  it('falls back to a local pass when the locks API rejects before the pass ran', async () => {
    const locks: SyncLockManager = {
      request: async () => {
        throw new Error('locks unavailable');
      },
    };
    const run = scriptedRun('synced');
    const scheduler = createSyncScheduler({ run, locks, ...DEFAULTS });
    scheduler.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(run).toHaveBeenCalledTimes(1);
    scheduler.dispose();
  });

  it('reports skipped (no backoff) when the locks API rejects after the pass ran', async () => {
    const locks: SyncLockManager = {
      request: async (_name, _options, callback) => {
        await callback({});
        throw new Error('lock lost mid-pass');
      },
    };
    const run = scriptedRun('failed');
    const scheduler = createSyncScheduler({ run, locks, ...DEFAULTS });
    scheduler.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(run).toHaveBeenCalledTimes(1);

    // 'skipped' is not a failure: the next pass is one cadence out, not a backoff retry.
    await vi.advanceTimersByTimeAsync(29_999);
    expect(run).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(SYNC_INTERVAL_MS);
    expect(run).toHaveBeenCalledTimes(2);
    scheduler.dispose();
  });

  it('delays a trigger until the minimum gap from the last pass start has elapsed', async () => {
    const run = scriptedRun('synced');
    const scheduler = createSyncScheduler({
      run,
      ...DEFAULTS,
      coalesceMs: 1_000,
      minGapMs: 20_000,
    });
    scheduler.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(run).toHaveBeenCalledTimes(1);

    // Past the 15 s post-pass cooldown, but still inside the 20 s min gap.
    await vi.advanceTimersByTimeAsync(16_000);
    scheduler.notifyOnline();
    await vi.advanceTimersByTimeAsync(3_999);
    expect(run).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(run).toHaveBeenCalledTimes(2);
    scheduler.dispose();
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

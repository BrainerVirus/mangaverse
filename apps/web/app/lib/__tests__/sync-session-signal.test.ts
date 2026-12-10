import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  createSyncScheduler,
  SYNC_INTERVAL_MS,
  type SyncPassResult,
} from '../sync-scheduler-core.js';

/**
 * A per-module-instance channel bus. `vi.resetModules()` gives each tab its own copy of
 * `sync-session-signal`, and the fake delivers a post to every other instance, like a real
 * `BroadcastChannel`.
 */
class FakeBroadcastChannel {
  static instances: FakeBroadcastChannel[] = [];
  onmessage: ((event: { readonly data: unknown }) => void) | null = null;

  constructor(readonly name: string) {
    FakeBroadcastChannel.instances.push(this);
  }

  postMessage(data: unknown): void {
    for (const instance of FakeBroadcastChannel.instances) {
      if (instance !== this) instance.onmessage?.({ data });
    }
  }

  close(): void {}
}

const originalBroadcastChannel = globalThis.BroadcastChannel;

beforeEach(() => {
  FakeBroadcastChannel.instances = [];
  vi.useFakeTimers();
  Object.defineProperty(globalThis, 'BroadcastChannel', {
    configurable: true,
    writable: true,
    value: FakeBroadcastChannel,
  });
});

afterEach(() => {
  vi.useRealTimers();
  Object.defineProperty(globalThis, 'BroadcastChannel', {
    configurable: true,
    writable: true,
    value: originalBroadcastChannel,
  });
  vi.resetModules();
});

function runSpy() {
  return vi.fn<() => Promise<SyncPassResult>>(async () => 'synced');
}

describe('sync session signal across tabs', () => {
  it('pauses the other tab schedule on sign-out and resumes it with one pass', async () => {
    // Tab A.
    vi.resetModules();
    const signalA = await import('../sync-session-signal.js');
    const runA = runSpy();
    const schedulerA = createSyncScheduler({ run: runA });
    signalA.subscribeSyncSessionChanged(({ signedIn, passCompleted }) =>
      schedulerA.setSignedIn(signedIn, { passCompleted }),
    );
    schedulerA.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(runA).toHaveBeenCalledTimes(1);

    // Tab B, with its own copy of the signal module but the same fake bus.
    vi.resetModules();
    const signalB = await import('../sync-session-signal.js');
    const runB = runSpy();
    const schedulerB = createSyncScheduler({ run: runB });
    signalB.subscribeSyncSessionChanged(({ signedIn, passCompleted }) =>
      schedulerB.setSignedIn(signedIn, { passCompleted }),
    );
    schedulerB.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(runB).toHaveBeenCalledTimes(1);

    // Signing out in A must pause B as well, clearing both timers.
    signalA.notifySyncSessionChanged(false);
    await vi.advanceTimersByTimeAsync(SYNC_INTERVAL_MS * 3);
    expect(runA).toHaveBeenCalledTimes(1);
    expect(runB).toHaveBeenCalledTimes(1);

    // Signing in again in A: A trusts its own completed pass and waits a cadence; B did
    // not run a pass and resumes with one.
    await vi.advanceTimersByTimeAsync(16_000);
    signalA.notifySyncSessionChanged(true, true);
    await vi.advanceTimersByTimeAsync(0);
    expect(runA).toHaveBeenCalledTimes(1);
    expect(runB).toHaveBeenCalledTimes(2);

    schedulerA.dispose();
    schedulerB.dispose();
  });
});

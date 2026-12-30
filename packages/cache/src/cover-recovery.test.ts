// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { waitForCoverRecovery, type CoverRetryResult } from './cover-recovery.js';

const HOST = 'https://covers.test';
let stops: (() => void)[] = [];
let visibility: DocumentVisibilityState = 'visible';

/** Registers `count` failed covers of one host; each retry asks `reply` for its cover. */
function failCovers(count: number, reply: (index: number) => CoverRetryResult, host = HOST) {
  const retries = Array.from({ length: count }, (_, index) =>
    vi.fn<() => Promise<CoverRetryResult>>(async () => reply(index)),
  );
  for (const [index, retry] of retries.entries()) {
    stops.push(
      waitForCoverRecovery({ remoteUrl: `${host}/${index}.jpg`, retryAfterMs: undefined, retry }),
    );
  }
  return { calls: () => retries.reduce((sum, retry) => sum + retry.mock.calls.length, 0), retries };
}

function returnToApp(state: DocumentVisibilityState): void {
  visibility = state;
  document.dispatchEvent(new Event('visibilitychange'));
}

beforeEach(() => {
  vi.useFakeTimers();
  visibility = 'visible';
  vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() => visibility);
});

afterEach(() => {
  for (const stop of stops) stop();
  stops = [];
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe('waitForCoverRecovery', () => {
  it('Given a host that stays down, Then an hour costs few requests however many covers failed', async () => {
    const covers = failCovers(40, () => ({ answered: false }));
    await vi.advanceTimersByTimeAsync(1_900);
    expect(covers.calls()).toBe(0);
    await vi.advanceTimersByTimeAsync(100);
    expect(covers.calls()).toBe(3);
    await vi.advanceTimersByTimeAsync(8_000);
    expect(covers.calls()).toBe(6);
    await vi.advanceTimersByTimeAsync(60 * 60_000);
    expect(covers.calls()).toBeLessThanOrEqual(3 * 20);
  });

  it('Given a host that is down, When more covers keep failing, Then it is not checked more often', async () => {
    const covers = failCovers(3, () => ({ answered: false }));
    await vi.advanceTimersByTimeAsync(2_000);
    for (let second = 0; second < 10; second += 1) {
      failCovers(1, () => ({ answered: false }));
      await vi.advanceTimersByTimeAsync(1_000);
    }
    expect(covers.calls()).toBeLessThanOrEqual(6);
  });

  it('Given a host that works again, Then the next check brings every cover back once', async () => {
    let up = false;
    const covers = failCovers(8, () => ({ answered: up }));
    await vi.advanceTimersByTimeAsync(10_000);
    up = true;
    const before = covers.calls();
    await vi.advanceTimersByTimeAsync(30_000);
    expect(covers.calls() - before).toBe(8);
    await vi.advanceTimersByTimeAsync(60 * 60_000);
    expect(covers.calls() - before).toBe(8);
  });

  it('Given covers that are gone for good, Then they do not keep the others from coming back', async () => {
    const covers = failCovers(6, (index) => ({ answered: index >= 4 }));
    await vi.advanceTimersByTimeAsync(30_000);
    expect(covers.retries[4]).toHaveBeenCalledTimes(1);
    expect(covers.retries[5]).toHaveBeenCalledTimes(1);
  });

  it('Given a rate limit with a horizon, Then nothing is asked before it, not even on return', async () => {
    const retry = vi.fn<() => Promise<CoverRetryResult>>(async () => ({ answered: true }));
    stops.push(waitForCoverRecovery({ remoteUrl: `${HOST}/a.jpg`, retryAfterMs: 90_000, retry }));
    await vi.advanceTimersByTimeAsync(60_000);
    window.dispatchEvent(new Event('online'));
    await vi.advanceTimersByTimeAsync(29_000);
    expect(retry).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1_000);
    expect(retry).toHaveBeenCalledTimes(1);
  });

  it('Given a hidden app, Then it asks nothing until the user returns, and then at once', async () => {
    const covers = failCovers(1, () => ({ answered: false }));
    returnToApp('hidden');
    await vi.advanceTimersByTimeAsync(60 * 60_000);
    expect(covers.calls()).toBe(0);
    returnToApp('visible');
    await vi.advanceTimersByTimeAsync(0);
    expect(covers.calls()).toBe(1);
    // Leaving and returning again and again does not ask more often.
    for (let index = 0; index < 5; index += 1) {
      returnToApp('hidden');
      returnToApp('visible');
      window.dispatchEvent(new Event('focus'));
      await vi.advanceTimersByTimeAsync(1_000);
    }
    expect(covers.calls()).toBe(1);
  });

  it('Given a long outage, When the device is online again, Then the wait is cut short', async () => {
    const covers = failCovers(1, () => ({ answered: false }));
    await vi.advanceTimersByTimeAsync(20 * 60_000);
    // Half a minute after a check, with the next one minutes away.
    const before = covers.calls();
    while (covers.calls() === before) await vi.advanceTimersByTimeAsync(1_000);
    await vi.advanceTimersByTimeAsync(30_000);
    window.dispatchEvent(new Event('online'));
    await vi.advanceTimersByTimeAsync(0);
    expect(covers.calls()).toBe(before + 2);
  });

  it('Given two hosts, Then one being back does not touch the other', async () => {
    failCovers(1, () => ({ answered: true }));
    const other = failCovers(9, () => ({ answered: false }), 'https://other.test');
    await vi.advanceTimersByTimeAsync(2_000);
    expect(other.calls()).toBe(3);
  });

  it('Given a cover that left the screen, Then it is not asked for again', async () => {
    const covers = failCovers(1, () => ({ answered: false }));
    stops.pop()!();
    expect(vi.getTimerCount()).toBe(0);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(covers.calls()).toBe(0);
  });

  it('Given a retry that rejects, Then host recovery keeps scheduling checks instead of wedging', async () => {
    let calls = 0;
    const retry = vi.fn<() => Promise<CoverRetryResult>>(async () => {
      calls += 1;
      if (calls === 1) throw new Error('transient rejection');
      return { answered: true };
    });
    stops.push(
      waitForCoverRecovery({ remoteUrl: `${HOST}/rejects.jpg`, retryAfterMs: undefined, retry }),
    );
    await vi.advanceTimersByTimeAsync(2_000);
    expect(retry).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(8_000);
    expect(retry).toHaveBeenCalledTimes(2);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('Given a retry that gives up (e.g. storage-full), Then it leaves the waiting list without fanning out to other covers', async () => {
    const covers = failCovers(5, (index) =>
      index === 0 ? { answered: false, giveUp: true } : { answered: false },
    );
    await vi.advanceTimersByTimeAsync(2_000);
    // Only the first 3 covers were probed; cover 0 gave up without triggering covers 3 and 4.
    expect(covers.retries[0]).toHaveBeenCalledTimes(1);
    expect(covers.retries[3]).toHaveBeenCalledTimes(0);
    expect(covers.retries[4]).toHaveBeenCalledTimes(0);
    // On subsequent checks, cover 0 is no longer retried.
    await vi.advanceTimersByTimeAsync(60 * 60_000);
    expect(covers.retries[0]).toHaveBeenCalledTimes(1);
    expect(covers.retries[3]!.mock.calls.length).toBeGreaterThan(0);
  });
});

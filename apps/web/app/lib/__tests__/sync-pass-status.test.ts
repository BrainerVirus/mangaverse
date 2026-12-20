import { afterEach, describe, expect, it, vi } from 'vitest';

afterEach(() => {
  vi.useRealTimers();
  vi.resetModules();
});

describe('sync pass status', () => {
  it('resolves a pending wait as soon as a pass settles', async () => {
    const status = await import('../sync-pass-status.js');
    expect(status.hasSyncPassSettled()).toBe(false);
    const wait = status.waitForSyncPassSettled(5_000);
    status.reportSyncPassSettled();
    await expect(wait).resolves.toBeUndefined();
    expect(status.hasSyncPassSettled()).toBe(true);
    await expect(status.waitForSyncPassSettled(1)).resolves.toBeUndefined();
  });

  it('bounds the wait so offline or failed sync never blocks onboarding forever', async () => {
    vi.useFakeTimers();
    const status = await import('../sync-pass-status.js');
    let settled = false;
    const wait = status.waitForSyncPassSettled(1_000).then(() => {
      settled = true;
    });
    await vi.advanceTimersByTimeAsync(999);
    expect(settled).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    await wait;
    expect(settled).toBe(true);
    expect(status.hasSyncPassSettled()).toBe(false);
  });
});

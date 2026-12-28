import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { err, ok, type AppResult } from '@app/shared';

import { createGatewayPacer } from './gateway-pacer.js';

const API = 'https://api.mangadex.org/manga';

function refused(retryAfterMs: number): AppResult<string> {
  return err({
    code: 'platform.gateway-refused',
    message: 'busy',
    details: { status: 429, gatewayError: 'rate_limited', retryAfterMs },
  });
}

describe('gateway pacer', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('Given seven requests at once, Then only four are in flight and the rest follow', async () => {
    const pacer = createGatewayPacer();
    const release: (() => void)[] = [];
    let inFlight = 0;
    let peak = 0;
    const calls = Array.from({ length: 7 }, (_, index) =>
      pacer.run(API, async () => {
        inFlight += 1;
        peak = Math.max(peak, inFlight);
        await new Promise<void>((resolve) => release.push(resolve));
        inFlight -= 1;
        return ok(index);
      }),
    );
    await vi.advanceTimersByTimeAsync(0);
    expect(release).toHaveLength(4);
    while (release.length > 0) {
      release.shift()?.();
      await vi.advanceTimersByTimeAsync(0);
    }
    expect(await Promise.all(calls)).toEqual([0, 1, 2, 3, 4, 5, 6].map((index) => ok(index)));
    expect(peak).toBe(4);
  });

  it('Given a short refusal, Then one shared pause is waited out and the request succeeds', async () => {
    const pacer = createGatewayPacer();
    const send = vi
      .fn<() => Promise<AppResult<string>>>()
      .mockResolvedValueOnce(refused(1_000))
      .mockResolvedValue(ok('titles'));
    const first = pacer.run(API, send);
    await vi.advanceTimersByTimeAsync(0);
    const sibling = pacer.run(API, send);
    await vi.advanceTimersByTimeAsync(999);
    expect(send).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(await Promise.all([first, sibling])).toEqual([ok('titles'), ok('titles')]);
    expect(send).toHaveBeenCalledTimes(3);
  });

  it('Given a long refusal or a failed request, Then it is returned at once and frees its slot', async () => {
    const pacer = createGatewayPacer();
    const send = vi.fn<() => Promise<AppResult<string>>>(async () => refused(60_000));
    expect(await pacer.run(API, send)).toEqual(refused(60_000));
    expect(send).toHaveBeenCalledTimes(1);
    await expect(pacer.run(API, () => Promise.reject(new Error('boom')))).rejects.toThrow('boom');
    expect(await pacer.run(API, async () => ok('next'))).toEqual(ok('next'));
  });

  it('Given sends that reject or throw with requests queued behind them, Then the queue still drains', async () => {
    const pacer = createGatewayPacer();
    const fail: (() => void)[] = [];
    const failing = Array.from({ length: 4 }, (_, index) =>
      pacer.run<string>(
        API,
        () =>
          new Promise((_resolve, reject) => {
            fail.push(() => reject(new Error(`boom ${index}`)));
          }),
      ),
    );
    const throwing = pacer.run<string>(API, () => {
      throw new Error('sync boom');
    });
    const queued = Array.from({ length: 5 }, (_, index) => pacer.run(API, async () => ok(index)));
    const settled = Promise.allSettled([...failing, throwing, ...queued]);
    await vi.advanceTimersByTimeAsync(0);
    expect(fail).toHaveLength(4);
    for (const reject of fail) reject();
    await vi.advanceTimersByTimeAsync(0);
    const results = await settled;
    expect(results.slice(0, 5).every((entry) => entry.status === 'rejected')).toBe(true);
    expect(results.slice(5)).toEqual(
      [0, 1, 2, 3, 4].map((index) => ({ status: 'fulfilled', value: ok(index) })),
    );
  });

  it('Given refusals that never clear, Then the holds are bounded', async () => {
    const pacer = createGatewayPacer();
    const send = vi.fn<() => Promise<AppResult<string>>>(async () => refused(1_000));
    const result = pacer.run(API, send);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(await result).toEqual(refused(1_000));
    expect(send).toHaveBeenCalledTimes(3);
  });

  it('Given an aborted signal while waiting for a slot, Then it cancels immediately without running', async () => {
    const pacer = createGatewayPacer();
    const release: (() => void)[] = [];
    const active = Array.from({ length: 4 }, (_, index) =>
      pacer.run(
        API,
        () =>
          new Promise<AppResult<number>>((resolve) => {
            release.push(() => resolve(ok(index)));
          }),
      ),
    );
    await vi.advanceTimersByTimeAsync(0);
    const controller = new AbortController();
    const send = vi.fn<() => Promise<AppResult<string>>>(async () => ok('should-not-run'));
    const queued = pacer.run(API, send, controller.signal);

    controller.abort();
    await expect(queued).resolves.toMatchObject({
      ok: false,
      error: { code: 'platform.cancelled' },
    });
    expect(send).not.toHaveBeenCalled();

    for (const finish of release) finish();
    await vi.advanceTimersByTimeAsync(0);
    await Promise.all(active);
  });
});

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { err, ok, type AppResult } from '@app/shared';

import {
  configureByteFetchScheduler,
  expectByteFetch,
  rateLimitRetryAfterMs,
  resetByteFetchScheduler,
  scheduleByteFetch,
} from './byte-fetch-scheduler.js';

const SHORT_RETRY_429 = {
  code: 'platform.gateway-refused',
  message: 'The shared gateway is busy or at its limit.',
  details: { status: 429, retryAfterMs: 5_000, gatewayError: 'rate_limited' },
} as const;

const LONG_RETRY_429 = {
  code: 'platform.gateway-refused',
  message: 'The shared gateway is busy or at its limit.',
  details: { status: 429, retryAfterMs: 15_000, gatewayError: 'rate_limited' },
} as const;

function deferred<T>(): {
  readonly promise: Promise<T>;
  readonly resolve: (value: T) => void;
} {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((settle) => {
    resolve = settle;
  });
  return { promise, resolve };
}

describe('byte fetch scheduler', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    resetByteFetchScheduler();
  });

  afterEach(() => {
    resetByteFetchScheduler();
    vi.useRealTimers();
  });

  it('Given a fast scroll, Then the covers of the last screen go first, top to bottom, after the pages', async () => {
    configureByteFetchScheduler({ maxConcurrentPerHost: 1, minSpacingMs: 0 });
    const started: string[] = [];
    const first = deferred<AppResult<string>>();
    const ask = (name: string, newestFirst = true) =>
      scheduleByteFetch({
        url: `https://images.test/${name}.jpg`,
        priority: 'foreground',
        newestFirst,
        run: () => {
          started.push(name);
          return started.length === 1 ? first.promise : Promise.resolve(ok(name));
        },
      });
    const calls = [ask('busy'), ask('passed-1'), ask('passed-2')];
    await vi.advanceTimersByTimeAsync(400);
    calls.push(ask('seen-1'), ask('seen-2'), ask('page', false));
    first.resolve(ok('busy'));
    await vi.advanceTimersByTimeAsync(0);
    await Promise.all(calls);
    expect(started).toEqual(['busy', 'page', 'seen-1', 'seen-2', 'passed-1', 'passed-2']);
  });

  it('Given covers asked for before they are on screen, Then the ones on screen go first, as they are when a place frees up', async () => {
    configureByteFetchScheduler({ maxConcurrentPerHost: 1, minSpacingMs: 0 });
    const started: string[] = [];
    const onScreen = new Set(['seen']);
    const first = deferred<AppResult<string>>();
    const ask = (name: string) =>
      scheduleByteFetch({
        url: `https://images.test/${name}.jpg`,
        priority: 'foreground',
        newestFirst: true,
        onScreen: () => onScreen.has(name),
        run: () => {
          started.push(name);
          return started.length === 1 ? first.promise : Promise.resolve(ok(name));
        },
      });
    const calls = [ask('busy'), ask('seen'), ask('below-1')];
    await vi.advanceTimersByTimeAsync(400);
    calls.push(ask('below-2'), ask('arriving'));
    onScreen.add('arriving');
    first.resolve(ok('busy'));
    await vi.advanceTimersByTimeAsync(0);
    await Promise.all(calls);
    expect(started).toEqual(['busy', 'arriving', 'seen', 'below-2', 'below-1']);
  });

  it('Given a cover on screen still looking in the cache, Then the ones off screen leave the free places to it', async () => {
    configureByteFetchScheduler({ maxConcurrentPerHost: 2, minSpacingMs: 0 });
    const url = (name: string) => `https://images.test/${name}.jpg`;
    const started: string[] = [];
    const ask = (name: string, onScreen: () => boolean) =>
      scheduleByteFetch({
        url: url(name),
        priority: 'foreground',
        newestFirst: true,
        onScreen,
        run: () => {
          started.push(name);
          return Promise.resolve(ok(name));
        },
      });
    const seen = () => true;
    const cached = () => true;
    const endSeen = expectByteFetch(url('seen'), seen);
    const endCached = expectByteFetch(url('cached'), cached);
    const calls = [ask('passed', () => false)];
    await vi.advanceTimersByTimeAsync(1_000);
    expect(started).toEqual([]);

    calls.push(ask('seen', seen));
    await vi.advanceTimersByTimeAsync(0);
    expect(started).toEqual(['seen']);
    // The other was in the cache after all, so nothing on screen needs the place any more.
    endCached();
    await Promise.all(calls);
    expect(started).toEqual(['seen', 'passed']);
    endSeen();
  });

  it('Given an expected cover that is itself off screen, Then nobody waits for it', async () => {
    configureByteFetchScheduler({ minSpacingMs: 0 });
    expectByteFetch('https://images.test/below.jpg', () => false);
    const result = await scheduleByteFetch({
      url: 'https://images.test/passed.jpg',
      onScreen: () => false,
      run: () => Promise.resolve(ok('passed')),
    });
    expect(result).toEqual(ok('passed'));
  });

  it('Given same-host work, Then it starts one call per 25ms up to six concurrent', async () => {
    const started: string[] = [];
    const gates = new Map<string, () => void>();
    const run = (name: string) => (): Promise<AppResult<string>> =>
      new Promise((resolve) => {
        started.push(name);
        gates.set(name, () => resolve(ok(name)));
      });

    const names = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'];
    const calls = names.map((name) =>
      scheduleByteFetch({
        url: `https://uploads.mangadex.org/${name}.jpg`,
        priority: name === 'a' ? 'foreground' : 'background',
        run: run(name),
      }),
    );

    expect(started).toEqual(['a']);
    await vi.advanceTimersByTimeAsync(24);
    expect(started).toEqual(['a']);
    await vi.advanceTimersByTimeAsync(1);
    expect(started).toEqual(['a', 'b']);

    await vi.advanceTimersByTimeAsync(25 * 5);
    // Spacing is satisfied, but all six slots are busy so the rest wait.
    expect(started).toEqual(['a', 'b', 'c', 'd', 'e', 'f']);

    gates.get('a')?.();
    await vi.advanceTimersByTimeAsync(0);
    expect(started).toEqual(['a', 'b', 'c', 'd', 'e', 'f', 'g']);
    gates.get('b')?.();
    await vi.advanceTimersByTimeAsync(25);
    expect(started).toEqual(names);

    for (const name of ['c', 'd', 'e', 'f', 'g', 'h']) gates.get(name)?.();
    await vi.advanceTimersByTimeAsync(0);
    expect(await Promise.all(calls)).toEqual(names.map((name) => ok(name)));
  });

  it('Given different hosts, Then each host keeps its own pacing window', async () => {
    const started: string[] = [];
    const run =
      (name: string): (() => Promise<AppResult<string>>) =>
      async () => {
        started.push(name);
        return ok(name);
      };

    const first = scheduleByteFetch({
      url: 'https://uploads.mangadex.org/a.jpg',
      run: run('uploads'),
    });
    const second = scheduleByteFetch({
      url: 'https://node.mangadex.network/b.jpg',
      run: run('node'),
    });

    expect(started).toEqual(['uploads', 'node']);
    expect(await first).toEqual(ok('uploads'));
    expect(await second).toEqual(ok('node'));
  });

  it('Given queued foreground and background work, Then the foreground card runs first', async () => {
    configureByteFetchScheduler({ maxConcurrentPerHost: 1, minSpacingMs: 0 });
    const blocker = deferred<AppResult<string>>();
    const visibleGate = deferred<AppResult<string>>();
    const prefetchGate = deferred<AppResult<string>>();
    const started: string[] = [];

    const active = scheduleByteFetch({
      url: 'https://images.test/blocker.jpg',
      priority: 'foreground',
      run: () => blocker.promise,
    });
    const background = scheduleByteFetch({
      url: 'https://images.test/prefetch.jpg',
      priority: 'background',
      run: () => {
        started.push('prefetch');
        return prefetchGate.promise;
      },
    });
    const foreground = scheduleByteFetch({
      url: 'https://images.test/visible.jpg',
      priority: 'foreground',
      run: () => {
        started.push('visible');
        return visibleGate.promise;
      },
    });
    expect(started).toEqual([]);

    blocker.resolve(ok('blocker'));
    await vi.advanceTimersByTimeAsync(0);
    expect(started).toEqual(['visible']);

    // Once the foreground call settles, the background prefetch gets its turn.
    visibleGate.resolve(ok('visible'));
    await vi.advanceTimersByTimeAsync(0);
    expect(started).toEqual(['visible', 'prefetch']);
    prefetchGate.resolve(ok('prefetch'));
    await vi.advanceTimersByTimeAsync(0);
    expect(await active).toEqual(ok('blocker'));
    expect(await foreground).toEqual(ok('visible'));
    expect(await background).toEqual(ok('prefetch'));
  });

  it('Given a short transient 429 (<= 10s), Then the refused, queued and arriving calls all resume after the horizon', async () => {
    const calls: string[] = [];
    const first = scheduleByteFetch({
      url: 'https://uploads.mangadex.org/a.jpg',
      priority: 'foreground',
      maxParkWaitMs: 10_000,
      run: async () => {
        calls.push('a');
        return calls.length === 1 ? err(SHORT_RETRY_429) : ok('a');
      },
    });
    const queued = scheduleByteFetch({
      url: 'https://uploads.mangadex.org/b.jpg',
      run: async () => {
        calls.push('b');
        return ok('b');
      },
    });

    await vi.advanceTimersByTimeAsync(0);
    expect(calls).toEqual(['a']);

    // Arriving calls during a short park also wait instead of failing permanently.
    const arrivedDuringPark = scheduleByteFetch({
      url: 'https://uploads.mangadex.org/c.jpg',
      run: async () => {
        calls.push('c');
        return ok('c');
      },
    });

    await vi.advanceTimersByTimeAsync(4_999);
    expect(calls).toEqual(['a']);

    // At 5_000ms the host resumes and dispatches queued calls with pacing.
    await vi.advanceTimersByTimeAsync(1);
    expect(calls).toEqual(['a', 'a']);
    expect(await first).toEqual(ok('a'));

    await vi.advanceTimersByTimeAsync(120);
    expect(calls).toEqual(['a', 'a', 'b', 'c']);
    expect(await queued).toEqual(ok('b'));
    expect(await arrivedDuringPark).toEqual(ok('c'));
  });

  it('Given refusals that never clear, Then a call gives up after three attempts', async () => {
    const run = vi.fn<() => Promise<AppResult<string>>>(async () => err(SHORT_RETRY_429));
    const url = 'https://uploads.mangadex.org/a.jpg';
    const call = scheduleByteFetch({ url, maxParkWaitMs: 10_000, run });
    await vi.advanceTimersByTimeAsync(60_000);
    expect(await call).toEqual(err(SHORT_RETRY_429));
    expect(run).toHaveBeenCalledTimes(3);
  });

  it('Given a long park, Then calls that opted in stay queued while the others fail fast', async () => {
    const url = 'https://uploads.mangadex.org/a.jpg';
    let refusals = 0;
    const cover = scheduleByteFetch<string>({
      url,
      maxParkWaitMs: 60_000,
      run: async () => {
        refusals += 1;
        return refusals === 1 ? err(LONG_RETRY_429) : ok('cover');
      },
    });
    const queuedCover = scheduleByteFetch({
      url,
      maxParkWaitMs: 60_000,
      run: async () => ok('queued cover'),
    });
    const page = scheduleByteFetch({ url, run: async () => ok('page') });

    expect((await page).ok).toBe(false);
    await vi.advanceTimersByTimeAsync(14_999);
    expect(refusals).toBe(1);
    await vi.advanceTimersByTimeAsync(100);
    expect(await cover).toEqual(ok('cover'));
    expect(await queuedCover).toEqual(ok('queued cover'));
  });

  it('Given a park longer than a call will wait, Then that call fails instead of hanging', async () => {
    const call = scheduleByteFetch({
      url: 'https://uploads.mangadex.org/a.jpg',
      maxParkWaitMs: 12_000,
      run: async () => err(LONG_RETRY_429),
    });
    expect(await call).toEqual(err(LONG_RETRY_429));
  });

  it('Given a long 429 (> 10s), Then the host is parked and queued/new calls refuse fast until the horizon', async () => {
    const calls: string[] = [];
    const first = scheduleByteFetch({
      url: 'https://uploads.mangadex.org/a.jpg',
      priority: 'foreground',
      run: async () => {
        calls.push('a');
        return err(LONG_RETRY_429);
      },
    });
    const queued = scheduleByteFetch({
      url: 'https://uploads.mangadex.org/b.jpg',
      run: async () => {
        calls.push('b');
        return ok('b');
      },
    });

    const [firstResult, queuedResult] = await Promise.all([first, queued]);
    expect(calls).toEqual(['a']);
    expect(firstResult.ok).toBe(false);
    expect(queuedResult).toMatchObject({
      ok: false,
      error: { details: { status: 429 } },
    });
    expect(!queuedResult.ok && queuedResult.error.details?.retryAfterMs).toBeGreaterThan(0);

    const duringPark = await scheduleByteFetch({
      url: 'https://uploads.mangadex.org/c.jpg',
      run: async () => {
        calls.push('c');
        return ok('c');
      },
    });
    expect(duringPark.ok).toBe(false);
    expect(calls).toEqual(['a']);

    await vi.advanceTimersByTimeAsync(14_999);
    const stillParked = await scheduleByteFetch({
      url: 'https://uploads.mangadex.org/d.jpg',
      run: async () => {
        calls.push('d');
        return ok('d');
      },
    });
    expect(stillParked.ok).toBe(false);
    expect(calls).toEqual(['a']);

    await vi.advanceTimersByTimeAsync(1);
    const afterPark = await scheduleByteFetch({
      url: 'https://uploads.mangadex.org/e.jpg',
      run: async () => {
        calls.push('e');
        return ok('e');
      },
    });
    expect(afterPark).toEqual(ok('e'));
    expect(calls).toEqual(['a', 'e']);

    // The park belongs to the host: another host is not blocked.
    const otherHost = await scheduleByteFetch({
      url: 'https://node.mangadex.network/a.jpg',
      run: async () => ok('node'),
    });
    expect(otherHost).toEqual(ok('node'));
  });

  it('Given a 429 without Retry-After, Then the park defaults to 60 seconds', async () => {
    const calls: string[] = [];
    const first = await scheduleByteFetch({
      url: 'https://uploads.mangadex.org/a.jpg',
      run: async () => {
        calls.push('a');
        return err({
          code: 'platform.gateway-refused',
          message: 'The shared gateway is busy or at its limit.',
          details: { status: 429 },
        });
      },
    });
    expect(first.ok).toBe(false);

    await vi.advanceTimersByTimeAsync(59_999);
    const early = await scheduleByteFetch({
      url: 'https://uploads.mangadex.org/b.jpg',
      run: async () => {
        calls.push('b');
        return ok('b');
      },
    });
    expect(early.ok).toBe(false);

    await vi.advanceTimersByTimeAsync(1);
    const late = await scheduleByteFetch({
      url: 'https://uploads.mangadex.org/c.jpg',
      run: async () => {
        calls.push('c');
        return ok('c');
      },
    });
    expect(late).toEqual(ok('c'));
    expect(calls).toEqual(['a', 'c']);
  });

  it('Given a reset, Then queued work is cancelled and no timer is left behind', async () => {
    const blocker = deferred<AppResult<string>>();
    const queuedRun = vi.fn<() => Promise<AppResult<string>>>(async () => ok('queued'));
    const active = scheduleByteFetch({
      url: 'https://images.test/a.jpg',
      priority: 'foreground',
      run: () => blocker.promise,
    });
    const queued = scheduleByteFetch({
      url: 'https://images.test/b.jpg',
      priority: 'background',
      run: queuedRun,
    });

    resetByteFetchScheduler();
    const result = await queued;
    expect(result).toMatchObject({ ok: false, error: { code: 'network.cancelled' } });
    expect(queuedRun).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);

    blocker.resolve(ok('a'));
    await vi.advanceTimersByTimeAsync(0);
    expect(await active).toEqual(ok('a'));
  });

  it('extracts the retry horizon from the generic details without assuming one error code', () => {
    expect(
      rateLimitRetryAfterMs({
        code: 'platform.gateway-refused',
        message: 'busy',
        details: { status: 429, retryAfterMs: 7_500 },
      }),
    ).toBe(7_500);
    expect(
      rateLimitRetryAfterMs({
        code: 'anything',
        message: 'Provider refused',
        details: { status: 429, retryAfterSeconds: 12 },
      }),
    ).toBe(12_000);
    expect(
      rateLimitRetryAfterMs({
        code: 'platform.gateway-refused',
        message: 'busy',
        details: { status: '429', retryAfterSeconds: '3' },
      }),
    ).toBe(3_000);
    expect(
      rateLimitRetryAfterMs({
        code: 'rate-limited',
        message: 'The source is limiting requests. Wait a moment and try again.',
      }),
    ).toBe(60_000);
    expect(
      rateLimitRetryAfterMs({
        code: 'platform.gateway-refused',
        message: 'busy',
        details: { status: 429 },
      }),
    ).toBe(60_000);
    expect(
      rateLimitRetryAfterMs({ code: 'network.timeout', message: 'The source took too long.' }),
    ).toBeUndefined();
    expect(rateLimitRetryAfterMs(undefined)).toBeUndefined();
  });

  it('Given a transient 502 cover failure, Then an opted-in cover retries quietly and succeeds', async () => {
    const transient502 = {
      code: 'network.http-status',
      message: 'Image request failed with HTTP 502.',
      retryable: true,
      details: { status: 502 },
    } as const;
    let attempts = 0;
    const call = scheduleByteFetch({
      url: 'https://covers.test/transient.jpg',
      maxParkWaitMs: 60_000,
      run: async () => {
        attempts += 1;
        return attempts === 1 ? err(transient502) : ok('cover-bytes');
      },
    });
    await vi.advanceTimersByTimeAsync(0);
    expect(attempts).toBe(1);
    await vi.advanceTimersByTimeAsync(499);
    expect(attempts).toBe(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(await call).toEqual(ok('cover-bytes'));
    expect(attempts).toBe(2);
  });

  it('Given a host that is down, Then each later call asks once until something loads again', async () => {
    const down = {
      code: 'network.http-status',
      message: 'Image request failed with HTTP 503.',
      retryable: true,
      details: { status: 503 },
    } as const;
    let up = false;
    let asked = 0;
    const cover = (name: string) =>
      scheduleByteFetch({
        url: `https://covers.test/${name}.jpg`,
        maxParkWaitMs: 60_000,
        run: async () => {
          asked += 1;
          return up ? ok(name) : err(down);
        },
      });
    const askedBy = async (name: string) => {
      asked = 0;
      const call = cover(name);
      await vi.advanceTimersByTimeAsync(5_000);
      await call;
      return asked;
    };
    expect(await askedBy('first')).toBe(3);
    expect(await askedBy('second')).toBe(1);

    up = true;
    expect(await askedBy('back')).toBe(1);
    up = false;
    expect(await askedBy('dropped')).toBe(3);
  });

  it('Given repeated consecutive 429 parks on one host, Then spacing widens to avoid thundering-herd retries', async () => {
    const starts: number[] = [];
    const thirdAttempt = deferred<AppResult<string>>();
    let count = 0;
    const short429 = {
      code: 'platform.gateway-refused',
      message: 'busy',
      details: { status: 429, retryAfterMs: 1_000, gatewayError: 'rate_limited' },
    } as const;
    const a = scheduleByteFetch({
      url: 'https://single-host.test/a.jpg',
      maxParkWaitMs: 60_000,
      run: async () => {
        starts.push(Date.now());
        count += 1;
        if (count <= 2) return err(short429);
        return thirdAttempt.promise;
      },
    });
    const b = scheduleByteFetch({
      url: 'https://single-host.test/b.jpg',
      maxParkWaitMs: 60_000,
      run: async () => {
        starts.push(Date.now());
        return ok('b');
      },
    });

    await vi.advanceTimersByTimeAsync(0);
    // First park (1000ms) -> second attempt hits 429 again (consecutiveParks=2) -> second park (1000ms)
    await vi.advanceTimersByTimeAsync(1_000);
    await vi.advanceTimersByTimeAsync(1_000);
    // After 2 consecutive parks, `a` is in flight and `b` waits for widened spacing (300ms).
    await vi.advanceTimersByTimeAsync(299);
    expect(starts).toHaveLength(3);
    await vi.advanceTimersByTimeAsync(1);
    expect(starts).toHaveLength(4);
    thirdAttempt.resolve(ok('a'));
    expect(await Promise.all([a, b])).toEqual([ok('a'), ok('b')]);
  });

  it('Given default pacing, Then non-MangaDex hosts run 12 concurrent at 10ms while MangaDex stays at 6 and 25ms', async () => {
    const startAll = async (host: string, total: number, spacingAdvanceMs: number) => {
      const pending: ReturnType<typeof deferred<AppResult<string>>>[] = [];
      let started = 0;
      const calls = Array.from({ length: total }, (_, index) => {
        const d = deferred<AppResult<string>>();
        pending.push(d);
        return scheduleByteFetch({
          url: `https://${host}/${index}.jpg`,
          run: () => {
            started += 1;
            return d.promise;
          },
        });
      });
      await vi.advanceTimersByTimeAsync(spacingAdvanceMs);
      const count = started;
      for (const d of pending) d.resolve(ok('done'));
      await vi.advanceTimersByTimeAsync(1_000);
      await Promise.all(calls);
      return count;
    };

    // Non-MangaDex: 12 requests spaced 10ms apart all start within 110ms; 13th waits for a slot.
    expect(await startAll('cdn.mangashop.test', 15, 110)).toBe(12);
    // MangaDex hosts stay capped at 6 concurrent (and 25ms spacing -> 5*25 = 125ms).
    expect(await startAll('uploads.mangadex.org', 10, 125)).toBe(6);
    expect(await startAll('node.mangadex.network', 10, 125)).toBe(6);
  });

  it('Given a 429 on a non-MangaDex host, Then concurrency steps down to 6 until a request succeeds', async () => {
    const short429 = {
      code: 'platform.gateway-refused',
      message: 'busy',
      details: { status: 429, retryAfterMs: 1_000, gatewayError: 'rate_limited' },
    } as const;
    const hit = scheduleByteFetch({
      url: 'https://shop-cdn.test/first.jpg',
      run: async () => err(short429),
    });
    expect((await hit).ok).toBe(false);
    await vi.advanceTimersByTimeAsync(1_000);

    // While consecutiveParks > 0, concurrency is stepped down to 6 (and spacing to 25ms).
    const firstWave: ReturnType<typeof deferred<AppResult<string>>>[] = [];
    let activeFirst = 0;
    const firstCalls = Array.from({ length: 10 }, (_, index) => {
      const d = deferred<AppResult<string>>();
      firstWave.push(d);
      return scheduleByteFetch({
        url: `https://shop-cdn.test/a-${index}.jpg`,
        run: () => {
          activeFirst += 1;
          return d.promise;
        },
      });
    });
    await vi.advanceTimersByTimeAsync(300);
    expect(activeFirst).toBe(6);

    for (const d of firstWave) d.resolve(ok('ok'));
    await vi.advanceTimersByTimeAsync(1_000);
    await Promise.all(firstCalls);

    // Once a request succeeded, consecutiveParks resets and 12 concurrent resumes.
    const secondWave: ReturnType<typeof deferred<AppResult<string>>>[] = [];
    let activeSecond = 0;
    const secondCalls = Array.from({ length: 15 }, (_, index) => {
      const d = deferred<AppResult<string>>();
      secondWave.push(d);
      return scheduleByteFetch({
        url: `https://shop-cdn.test/b-${index}.jpg`,
        run: () => {
          activeSecond += 1;
          return d.promise;
        },
      });
    });
    await vi.advanceTimersByTimeAsync(150);
    expect(activeSecond).toBe(12);
    for (const d of secondWave) d.resolve(ok('ok'));
    await vi.advanceTimersByTimeAsync(1_000);
    await Promise.all(secondCalls);
  });
});

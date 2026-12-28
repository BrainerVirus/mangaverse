import { describe, expect, it } from 'vitest';

import {
  retryTransient,
  transientRecoveryInterval,
  transientRecoveryOnResume,
  transientRetryDelay,
} from '../transient-retry.js';

function limited(retryAfterMs: number): Error {
  return Object.assign(new Error('HTTP 429'), {
    code: 'platform.gateway-refused',
    details: { status: 429, gatewayError: 'rate_limited', retryAfterMs },
  });
}
const serverDown = Object.assign(new Error('HTTP 503'), { status: 503 });
const dns = Object.assign(new Error('dns'), { code: 'network.dns-failed' });

function failed(error: unknown, errorUpdateCount = 1, data?: unknown) {
  return { state: { status: 'error', data, error, errorUpdateCount } };
}

describe('transient retry policy', () => {
  it('retries server errors and short rate limits twice, and nothing else', () => {
    expect([0, 1, 2].map((count) => retryTransient(count, serverDown))).toEqual([
      true,
      true,
      false,
    ]);
    expect(retryTransient(0, limited(5_000))).toBe(true);
    expect(retryTransient(0, limited(60_000))).toBe(false);
    expect(retryTransient(0, dns)).toBe(false);
    expect(retryTransient(0, new Error('bad parse'))).toBe(false);
    const recipeTimeout = Object.assign(new Error('Recipe request failed'), {
      code: 'extensions.recipe.transport.failed',
      details: { transport: 'extensions.sdk.request.timeout' },
    });
    const recipeRpcTimeout = Object.assign(new Error('Recipe runtime timed out'), {
      code: 'extensions.recipe.rpc.timeout',
    });
    const gatewayReset = Object.assign(new Error('Connection dropped'), {
      code: 'extensions.recipe.transport.failed',
      details: { transport: 'network.reset' },
    });
    expect(retryTransient(0, recipeTimeout)).toBe(true);
    expect(retryTransient(0, recipeRpcTimeout)).toBe(true);
    expect(retryTransient(0, gatewayReset)).toBe(true);
  });

  it('never retries before the horizon the server named', () => {
    expect(transientRetryDelay(0, limited(5_000))).toBeGreaterThanOrEqual(5_000);
    expect(transientRetryDelay(0, serverDown)).toBeLessThan(2_000);
  });

  it('recovers an empty query on a bounded backoff and leaves loaded data alone', () => {
    expect(transientRecoveryInterval(failed(serverDown))).toBe(15_000);
    expect(transientRecoveryInterval(failed(serverDown, 2))).toBe(30_000);
    expect(transientRecoveryInterval(failed(limited(60_000)))).toBe(61_000);
    expect(transientRecoveryInterval(failed(serverDown, 5))).toBe(false);
    expect(transientRecoveryInterval(failed(serverDown, 1, { results: [] }))).toBe(false);
    expect(transientRecoveryInterval(failed(dns))).toBe(false);
  });

  it('re-checks an empty transiently-failed query on reconnect or focus, and skips loaded or permanent states', () => {
    expect(transientRecoveryOnResume(failed(serverDown))).toBe('always');
    expect(transientRecoveryOnResume(failed(limited(5_000)))).toBe('always');
    expect(transientRecoveryOnResume(failed(dns))).toBe(false);
    expect(transientRecoveryOnResume(failed(serverDown, 1, true))).toBe(false);
    expect(
      transientRecoveryOnResume({
        state: { status: 'success', data: true, error: null },
      }),
    ).toBe(false);
  });
});

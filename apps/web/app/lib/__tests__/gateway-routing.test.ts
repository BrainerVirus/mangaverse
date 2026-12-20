/**
 * @vitest-environment node
 */
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  connectGatewayAccess,
  currentGatewayAccessToken,
  readGatewayConfig,
  resetGatewayAccessToken,
  resolveGatewayConfig,
} from '../gateway-routing.js';

describe('resolveGatewayConfig', () => {
  it('returns null without a gateway URL', () => {
    expect(resolveGatewayConfig({})).toBeNull();
    expect(resolveGatewayConfig({ GATEWAY_URL: '   ' })).toBeNull();
  });

  it('rejects a non-http URL', () => {
    expect(resolveGatewayConfig({ GATEWAY_URL: 'ftp://gateway.test' })).toBeNull();
    expect(resolveGatewayConfig({ GATEWAY_URL: 'gateway.test' })).toBeNull();
  });

  it('strips trailing slashes, keeps the token getter and opts API requests into gateway-first', () => {
    const getAccessToken = () => 'token';
    const config = resolveGatewayConfig({ GATEWAY_URL: 'https://gateway.test//' }, getAccessToken);
    expect(config).not.toBeNull();
    expect(config?.url).toBe('https://gateway.test');
    expect(config?.getAccessToken()).toBe('token');
    expect(config?.preferGatewayApi).toBe(true);
    expect(config?.preferGateway).toBeUndefined();
  });
});

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((settle) => {
    resolve = settle;
  });
  return { promise, resolve };
}

describe('gateway access wiring', () => {
  afterEach(() => {
    connectGatewayAccess(undefined);
  });

  it('answers undefined until the scheduler connects a session holder', async () => {
    expect(await currentGatewayAccessToken()).toBeUndefined();
    connectGatewayAccess(async () => ({ accessToken: 'access-1' }));
    expect(await currentGatewayAccessToken()).toBe('access-1');
  });

  it('picks up both sign-in and sign-out from the session holder without caching tokens', async () => {
    let signedIn = false;
    const load = vi.fn<() => Promise<{ accessToken: string } | null>>(async () =>
      signedIn ? { accessToken: 'access-1' } : null,
    );
    connectGatewayAccess(load);

    expect(await currentGatewayAccessToken()).toBeUndefined();
    signedIn = true;
    expect(await currentGatewayAccessToken()).toBe('access-1');
    signedIn = false;
    expect(await currentGatewayAccessToken()).toBeUndefined();
    // A signed-out answer is read twice (see the rotation case below), a token once.
    expect(load).toHaveBeenCalledTimes(5);
  });

  it('reads once more when a lookup lost a refresh race to another tab', async () => {
    // The holder answers null when another tab rotated the session mid-refresh;
    // the rotated session is stored by then, so the second read has its token.
    const answers = [null, { accessToken: 'rotated' }];
    const load = vi.fn<() => Promise<{ accessToken: string } | null>>(
      async () => answers.shift() ?? null,
    );
    connectGatewayAccess(load);

    expect(await currentGatewayAccessToken()).toBe('rotated');
    expect(load).toHaveBeenCalledTimes(2);
  });

  it('does not re-read after the account changed mid-lookup', async () => {
    const pending = deferred<{ accessToken: string } | null>();
    const load = vi.fn<() => Promise<{ accessToken: string } | null>>(() => pending.promise);
    connectGatewayAccess(load);

    const inFlight = currentGatewayAccessToken();
    await Promise.resolve();
    resetGatewayAccessToken();
    pending.resolve(null);

    expect(await inFlight).toBeUndefined();
    expect(load).toHaveBeenCalledTimes(1);
  });

  it('answers undefined when the session holder fails', async () => {
    connectGatewayAccess(() => Promise.reject(new Error('host unavailable')));
    expect(await currentGatewayAccessToken()).toBeUndefined();
  });

  it('shares one load between concurrent gateway requests', async () => {
    const pending = deferred<{ accessToken: string } | null>();
    const load = vi.fn<() => typeof pending.promise>(() => pending.promise);
    connectGatewayAccess(load);

    const calls = Array.from({ length: 3 }, () => currentGatewayAccessToken());
    pending.resolve({ accessToken: 'access-1' });

    expect(await Promise.all(calls)).toEqual(['access-1', 'access-1', 'access-1']);
    expect(load).toHaveBeenCalledTimes(1);
  });

  it('drops a load that was in flight when the user signed out', async () => {
    const pending = deferred<{ accessToken: string } | null>();
    connectGatewayAccess(() => pending.promise);

    const inFlight = currentGatewayAccessToken();
    await Promise.resolve();
    resetGatewayAccessToken();
    pending.resolve({ accessToken: 'stale' });

    expect(await inFlight).toBeUndefined();
  });

  it('answers the forced replacement for a refused token, exactly once', async () => {
    // The transport refused `access-1`; the holder replaces it without a normal read.
    const load = vi.fn<() => Promise<{ accessToken: string }>>(async () => ({
      accessToken: 'access-1',
    }));
    const refresh = vi.fn<(refused: string) => Promise<{ accessToken: string }>>(
      async (refused) => ({ accessToken: `after-${refused}` }),
    );
    connectGatewayAccess(load, refresh);

    expect(await currentGatewayAccessToken({ refusedToken: 'access-1' })).toBe('after-access-1');
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(refresh).toHaveBeenCalledWith('access-1');
    expect(load).not.toHaveBeenCalled();
  });

  it('answers the same token when the holder cannot force one, so the transport does not retry', async () => {
    const load = vi.fn<() => Promise<{ accessToken: string }>>(async () => ({
      accessToken: 'access-1',
    }));
    connectGatewayAccess(load);

    // No forced loader: one plain read, and the answer equals the refused token.
    expect(await currentGatewayAccessToken({ refusedToken: 'access-1' })).toBe('access-1');
    expect(load).toHaveBeenCalledTimes(1);
  });

  it('drops a forced answer when the account changed mid-refresh', async () => {
    const pending = deferred<{ accessToken: string } | null>();
    const refresh = vi.fn<(refused: string) => Promise<{ accessToken: string } | null>>(
      () => pending.promise,
    );
    connectGatewayAccess(async () => ({ accessToken: 'access-1' }), refresh);

    const forced = currentGatewayAccessToken({ refusedToken: 'access-1' });
    await Promise.resolve();
    resetGatewayAccessToken();
    pending.resolve({ accessToken: 'another-account' });

    expect(await forced).toBeUndefined();
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it('never joins a forced read to a normal in-flight lookup', async () => {
    const normal = deferred<{ accessToken: string } | null>();
    const load = vi.fn<() => Promise<{ accessToken: string } | null>>(() => normal.promise);
    const refresh = vi.fn<() => Promise<{ accessToken: string }>>(async () => ({
      accessToken: 'access-2',
    }));
    connectGatewayAccess(load, refresh);

    const plain = currentGatewayAccessToken();
    await Promise.resolve();
    expect(await currentGatewayAccessToken({ refusedToken: 'access-1' })).toBe('access-2');
    normal.resolve({ accessToken: 'access-1' });

    expect(await plain).toBe('access-1');
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it('keeps a load that was in flight when the same database re-registers its loader', async () => {
    // The early registration (DB-ready) and the deferred scheduler connect
    // loaders for the same handle; replacing one mid-lookup must not void
    // the waiters — provider rails that raced the scheduler start settled
    // direct-only when it did.
    const pending = deferred<{ accessToken: string } | null>();
    connectGatewayAccess(() => pending.promise);

    const inFlight = currentGatewayAccessToken();
    await Promise.resolve();
    connectGatewayAccess(async () => ({ accessToken: 'access-2' }));
    pending.resolve({ accessToken: 'access-1' });

    expect(await inFlight).toBe('access-1');
    expect(await currentGatewayAccessToken()).toBe('access-2');
  });

  it('reads only this build environment', () => {
    // The test build has no GATEWAY_URL unless the harness sets one.
    expect(readGatewayConfig()).toBeNull();
  });
});

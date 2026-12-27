/**
 * @vitest-environment jsdom
 */
import { QueryClient } from '@tanstack/react-query';
import type {
  SourceCatalogRefreshOptions,
  SourceCatalogRefreshOutcome,
} from '@app/extensions/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  refresh: vi.fn<(db: unknown, options: unknown) => Promise<unknown>>(),
  fetchSourceCatalog: vi.fn<(...args: unknown[]) => Promise<unknown>>(),
  readSyncConfig: vi.fn<() => unknown>(),
  flushLocalDb: vi.fn<() => Promise<void>>(),
  syncAllowlist: vi.fn<(db: unknown) => Promise<void>>(),
}));

vi.mock('@app/extensions/core/catalog', () => ({
  refreshSourceCatalog: mocks.refresh,
  loadSourceCatalog: vi.fn<() => void>(),
}));
vi.mock('@/features/sync', () => ({
  fetchSourceCatalog: mocks.fetchSourceCatalog,
  readSyncConfig: mocks.readSyncConfig,
}));
vi.mock('../provider-allowlist-sync.js', () => ({
  syncProviderNetworkAllowlist: mocks.syncAllowlist,
}));
vi.mock('../local-db.js', () => ({ flushLocalDb: mocks.flushLocalDb }));

import {
  refreshSourceCatalogNow,
  refreshSourceCatalogInBackground,
} from '../source-catalog-refresh.js';

const CONFIG = { url: 'https://sync.test', anonKey: 'anon' };
const MINUTE = 60_000;

let db: never;
let client: QueryClient;
let invalidate: ReturnType<typeof vi.fn>;

const answers = (outcome: SourceCatalogRefreshOutcome) => mocks.refresh.mockResolvedValue(outcome);

beforeEach(() => {
  vi.useFakeTimers();
  db = { handle: 'db' } as never;
  client = new QueryClient();
  invalidate = vi.spyOn(client, 'invalidateQueries').mockResolvedValue(undefined);
  mocks.refresh.mockReset();
  mocks.fetchSourceCatalog.mockReset();
  mocks.readSyncConfig.mockReset().mockReturnValue(CONFIG);
  mocks.flushLocalDb.mockReset().mockResolvedValue(undefined);
  mocks.syncAllowlist.mockReset().mockResolvedValue(undefined);
});

afterEach(() => {
  vi.useRealTimers();
  Reflect.deleteProperty(window.navigator, 'locks');
});

describe('refreshing the source catalogue', () => {
  it("asks the account's server for this app's channel", async () => {
    answers({ kind: 'updated', revision: 5 });
    await refreshSourceCatalogInBackground(db, client);
    const options = mocks.refresh.mock.calls[0]?.[1] as SourceCatalogRefreshOptions;
    expect(options).toMatchObject({ channel: 'stable', force: false });
    await options.fetchCatalog(4);
    expect(mocks.fetchSourceCatalog).toHaveBeenCalledWith(db, CONFIG, {
      channel: 'stable',
      knownRevision: 4,
      refreshToken: false,
    });
  });

  it.each<SourceCatalogRefreshOutcome>([
    { kind: 'updated', revision: 5 },
    { kind: 'unchanged' },
    { kind: 'needs-app-update' },
  ])('makes a saved result durable before the query reads it: $kind', async (outcome) => {
    answers(outcome);
    invalidate.mockImplementation(async () => {
      expect(mocks.flushLocalDb).toHaveBeenCalledTimes(1);
    });
    expect(await refreshSourceCatalogNow(db, client)).toBe(outcome);
    expect(mocks.refresh.mock.calls[0]?.[1]).toMatchObject({ force: true });
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['source-catalog'] });
  });

  it.each<SourceCatalogRefreshOutcome>([
    { kind: 'fresh' },
    { kind: 'signed-out' },
    { kind: 'failed', code: 'x' },
  ])('touches nothing when nothing was saved: $kind', async (outcome) => {
    answers(outcome);
    await refreshSourceCatalogNow(db, client);
    expect(mocks.flushLocalDb).not.toHaveBeenCalled();
    expect(invalidate).not.toHaveBeenCalled();
  });

  it('rebuilds what the installed sources may reach after a new catalogue, silently', async () => {
    answers({ kind: 'unchanged' });
    await refreshSourceCatalogNow(db, client);
    expect(mocks.syncAllowlist).not.toHaveBeenCalled();

    answers({ kind: 'updated', revision: 5 });
    mocks.flushLocalDb.mockImplementation(async () => {
      expect(mocks.syncAllowlist).not.toHaveBeenCalled();
    });
    mocks.syncAllowlist.mockRejectedValue(new Error('main is gone'));
    expect(await refreshSourceCatalogNow(db, client)).toEqual({ kind: 'updated', revision: 5 });
    expect(mocks.syncAllowlist).toHaveBeenCalledExactlyOnceWith(db);
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['extensions'] });
    expect(invalidate).toHaveBeenCalledWith({
      queryKey: ['extension-updates'],
      refetchType: 'none',
    });
  });

  it('does nothing in a build without an account service', async () => {
    mocks.readSyncConfig.mockReturnValue(null);
    expect(await refreshSourceCatalogNow(db, client)).toEqual({ kind: 'signed-out' });
    expect(mocks.refresh).not.toHaveBeenCalled();
  });

  it('backs off after failures, up to half an hour, and starts over after a success', async () => {
    answers({ kind: 'failed', code: 'x' });
    await refreshSourceCatalogInBackground(db, client);
    await refreshSourceCatalogInBackground(db, client);
    expect(mocks.refresh).toHaveBeenCalledTimes(1);
    for (let pass = 0; pass < 24; pass += 1) {
      vi.advanceTimersByTime(5 * MINUTE);
      await refreshSourceCatalogInBackground(db, client);
    }
    // Two hours of sync passes at a server that keeps refusing.
    expect(mocks.refresh.mock.calls.length).toBeLessThanOrEqual(9);

    // The reader can always ask.
    const before = mocks.refresh.mock.calls.length;
    answers({ kind: 'unchanged' });
    await refreshSourceCatalogNow(db, client);
    await refreshSourceCatalogInBackground(db, client);
    expect(mocks.refresh).toHaveBeenCalledTimes(before + 2);
  });

  it('asks at once after a sign-in, and only the reader may spend a token refresh', async () => {
    answers({ kind: 'failed', code: 'x' });
    await refreshSourceCatalogInBackground(db, client);
    await refreshSourceCatalogInBackground(db, client, { force: true });
    await refreshSourceCatalogNow(db, client);
    const calls = mocks.refresh.mock.calls.map((call) => call[1] as SourceCatalogRefreshOptions);
    expect(calls.map((options) => options.force)).toEqual([false, true, true]);
    for (const options of calls) await options.fetchCatalog(undefined);
    expect(mocks.fetchSourceCatalog.mock.calls.map((call) => call[2])).toEqual([
      { channel: 'stable', refreshToken: false },
      { channel: 'stable', refreshToken: false },
      { channel: 'stable', refreshToken: true },
    ]);
  });

  it('waits its turn between windows, and goes on when the lock itself fails', async () => {
    const request = vi.fn<(name: string, options: unknown, run: () => unknown) => unknown>(
      async (_name, _options, run) => run(),
    );
    Object.defineProperty(window.navigator, 'locks', { configurable: true, value: { request } });
    answers({ kind: 'fresh' });
    await refreshSourceCatalogNow(db, client);
    expect(request).toHaveBeenCalledWith(
      'mangaverse.source-catalog',
      { mode: 'exclusive' },
      expect.any(Function),
    );
    expect(mocks.refresh).toHaveBeenCalledTimes(1);

    request.mockRejectedValueOnce(new DOMException('blocked', 'SecurityError'));
    expect(await refreshSourceCatalogNow(db, client)).toEqual({ kind: 'fresh' });
    expect(mocks.refresh).toHaveBeenCalledTimes(2);
  });

  it('a pass that waited for the lock sees the failure of the one before it', async () => {
    let last: Promise<unknown> = Promise.resolve();
    const request = (_name: string, _options: unknown, run: () => Promise<unknown>) => {
      last = last.then(run);
      return last;
    };
    Object.defineProperty(window.navigator, 'locks', { configurable: true, value: { request } });
    answers({ kind: 'failed', code: 'x' });
    await Promise.all([
      refreshSourceCatalogInBackground(db, client),
      refreshSourceCatalogInBackground(db, client),
    ]);
    expect(mocks.refresh).toHaveBeenCalledTimes(1);
    // The one that asked nothing must not clear the wait either.
    await refreshSourceCatalogInBackground(db, client);
    expect(mocks.refresh).toHaveBeenCalledTimes(1);
  });
});

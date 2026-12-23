/**
 * @vitest-environment jsdom
 */
import { act, renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type * as ExtensionsModule from '@app/extensions';
import { err, ok } from '@app/shared';

const mocks = vi.hoisted(() => ({
  fetchActivity: vi.fn<(...args: never[]) => Promise<unknown>>(),
  fetchSummary: vi.fn<(...args: never[]) => Promise<unknown>>(),
  clearActivity: vi.fn<(...args: never[]) => Promise<unknown>>(),
  loadSettings: vi.fn<(...args: never[]) => Promise<unknown>>(),
  runHealthCheck: vi.fn<(...args: never[]) => Promise<unknown>>(),
  checkUpdate: vi.fn<(...args: never[]) => Promise<unknown>>(),
  applyUpdate: vi.fn<(...args: never[]) => Promise<unknown>>(),
  flushLocalDb: vi.fn<() => Promise<void>>(),
  createUserInitiatedFetch: vi.fn<() => typeof fetch>(),
  syncAllowlist: vi.fn<(...args: never[]) => Promise<void>>(),
  getBinding: vi.fn<(providerId: string) => unknown>(),
  getRefusal: vi.fn<(...args: unknown[]) => Promise<unknown>>(async () => null),
  recordSourceSuccess: vi.fn<(...args: never[]) => Promise<void>>(),
  recordSourceFailure: vi.fn<(...args: never[]) => Promise<void>>(),
  userFetch: vi.fn<typeof fetch>(),
}));

vi.mock('@app/extensions', async (importOriginal) => {
  const actual = await importOriginal<typeof ExtensionsModule>();
  return {
    ...actual,
    fetchProviderActivity: mocks.fetchActivity,
    fetchProviderActivitySummary: mocks.fetchSummary,
    clearProviderActivity: mocks.clearActivity,
    loadProviderSettings: mocks.loadSettings,
    runProviderHealthCheck: mocks.runHealthCheck,
    checkProviderUpdate: mocks.checkUpdate,
    applyProviderUpdate: mocks.applyUpdate,
    recordSourceSuccess: mocks.recordSourceSuccess,
    recordSourceFailure: mocks.recordSourceFailure,
    extensionsQueryKeys: {
      updates: () => ['extension-updates'],
      all: ['extensions'],
      activity: (providerId: string, level?: string) =>
        level === undefined
          ? ['extensions', 'activity', providerId]
          : ['extensions', 'activity', providerId, level],
    },
  };
});

vi.mock('../local-db.js', () => ({ flushLocalDb: mocks.flushLocalDb }));
vi.mock('../provider-fetch.js', () => ({
  createUserInitiatedFetch: mocks.createUserInitiatedFetch,
}));
vi.mock('../provider-allowlist-sync.js', () => ({
  syncProviderNetworkAllowlist: mocks.syncAllowlist,
}));
vi.mock('../provider-registry.js', () => ({
  getProviderBinding: mocks.getBinding,
  currentProviderRefusal: mocks.getRefusal,
}));

import {
  useProviderActivity,
  useProviderHealth,
  useProviderUpdate,
} from '../provider-operations.js';

const db = { id: 'fake-db' } as never;
const LOG = { id: 'log-1', level: 'error', message: 'boom' } as never;
const COUNTS = { total: 7, info: 3, errors: 2, warnings: 2 };
const MANIFEST = { id: 'mangadex', name: 'MangaDex', version: '0.1.0' } as never;
const REPORT = { providerId: 'mangadex', status: 'ok' } as never;
const LIBRARY_ERROR = "The local library couldn't be read or saved. Try again.";

function setup() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  const invalidate = vi.spyOn(client, 'invalidateQueries').mockResolvedValue(undefined);
  const wrapper = ({ children }: { readonly children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  return { client, invalidate, wrapper };
}

beforeEach(() => {
  mocks.fetchActivity.mockReset().mockResolvedValue([LOG]);
  mocks.fetchSummary
    .mockReset()
    .mockResolvedValue({ counts: COUNTS, lastHealthCheckAt: '2026-12-13T00:00:00Z' });
  mocks.clearActivity.mockReset().mockResolvedValue(undefined);
  mocks.loadSettings.mockReset().mockResolvedValue({ languages: ['en'] });
  mocks.runHealthCheck.mockReset().mockResolvedValue(REPORT);
  mocks.checkUpdate.mockReset();
  mocks.applyUpdate.mockReset();
  mocks.flushLocalDb.mockReset().mockResolvedValue(undefined);
  mocks.createUserInitiatedFetch.mockReset().mockReturnValue(mocks.userFetch);
  mocks.syncAllowlist.mockReset().mockResolvedValue(undefined);
  mocks.getBinding.mockReset().mockReturnValue(null);
  mocks.recordSourceSuccess.mockReset().mockResolvedValue(undefined);
  mocks.recordSourceFailure.mockReset().mockResolvedValue(undefined);
});

describe('useProviderActivity', () => {
  it('Given the panel is disabled or db is null, Then no activity query runs and counts read as zero', async () => {
    const { wrapper } = setup();
    const disabled = renderHook(() => useProviderActivity(db, 'mangadex', false), { wrapper });
    const noDb = renderHook(() => useProviderActivity(null, 'mangadex', true), { wrapper });
    await act(async () => undefined);

    expect(mocks.fetchActivity).not.toHaveBeenCalled();
    expect(mocks.fetchSummary).not.toHaveBeenCalled();
    for (const hook of [disabled, noDb]) {
      expect(hook.result.current.state.logs).toEqual([]);
      expect(hook.result.current.state.counts).toEqual({
        total: 0,
        info: 0,
        errors: 0,
        warnings: 0,
      });
      expect(hook.result.current.state.isLoading).toBe(false);
      expect(hook.result.current.state.error).toBeNull();
      expect(hook.result.current.lastHealthCheckAt).toBeNull();
    }
  });

  it('Given an enabled panel, Then logs, counts and last health check come from the queries', async () => {
    const { wrapper } = setup();
    const { result } = renderHook(() => useProviderActivity(db, 'mangadex', true), { wrapper });

    await waitFor(() => expect(result.current.state.logs).toEqual([LOG]));
    expect(mocks.fetchActivity).toHaveBeenCalledWith(db, 'mangadex', undefined);
    expect(mocks.fetchSummary).toHaveBeenCalledWith(db, 'mangadex');
    expect(result.current.state.counts).toEqual(COUNTS);
    expect(result.current.lastHealthCheckAt).toBe('2026-12-13T00:00:00Z');
    expect(result.current.state.level).toBe('all');
    expect(result.current.state.isClearing).toBe(false);
  });

  it('Given a level change, When filtering, Then the activity query refetches at that level', async () => {
    const { wrapper } = setup();
    const { result } = renderHook(() => useProviderActivity(db, 'mangadex', true), { wrapper });
    await waitFor(() => expect(result.current.state.logs).toEqual([LOG]));

    await act(async () => {
      result.current.state.onLevelChange('errors');
    });

    await waitFor(() => expect(mocks.fetchActivity).toHaveBeenCalledWith(db, 'mangadex', 'errors'));
    expect(result.current.state.level).toBe('errors');
  });

  it('Given the summary fails but the log loads, Then the summary error surfaces and counts read as zero', async () => {
    mocks.fetchSummary.mockRejectedValue({ code: 'activity.summary', message: 'Summary broke.' });
    const { wrapper } = setup();
    const { result } = renderHook(() => useProviderActivity(db, 'mangadex', true), { wrapper });

    await waitFor(() => expect(result.current.state.error).toBe('Summary broke.'));
    expect(result.current.state.logs).toEqual([LOG]);
    expect(result.current.state.counts).toEqual({ total: 0, info: 0, errors: 0, warnings: 0 });
    expect(result.current.lastHealthCheckAt).toBeNull();
  });

  it('Given both queries fail, Then the activity log error wins over the summary error', async () => {
    mocks.fetchActivity.mockRejectedValue({ code: 'activity.log', message: 'Log broke.' });
    mocks.fetchSummary.mockRejectedValue({ code: 'activity.summary', message: 'Summary broke.' });
    const { wrapper } = setup();
    const { result } = renderHook(() => useProviderActivity(db, 'mangadex', true), { wrapper });

    await waitFor(() => expect(result.current.state.error).toBe('Log broke.'));
  });

  it('Given a clear, When it succeeds, Then activity clears, the db flushes and queries invalidate', async () => {
    const { wrapper, invalidate } = setup();
    const { result } = renderHook(() => useProviderActivity(db, 'mangadex', true), { wrapper });
    await waitFor(() => expect(result.current.state.logs).toEqual([LOG]));

    await act(async () => {
      result.current.state.onClear();
    });

    await waitFor(() => expect(mocks.clearActivity).toHaveBeenCalledWith(db, 'mangadex'));
    expect(mocks.flushLocalDb).toHaveBeenCalledTimes(1);
    await waitFor(() =>
      expect(invalidate).toHaveBeenCalledWith({ queryKey: ['extensions', 'activity', 'mangadex'] }),
    );
  });

  it('Given a clear failure, When clearing, Then the flush and invalidation never happen', async () => {
    mocks.clearActivity.mockRejectedValue(new Error('delete failed'));
    const { wrapper, invalidate } = setup();
    const { result } = renderHook(() => useProviderActivity(db, 'mangadex', true), { wrapper });
    await waitFor(() => expect(result.current.state.logs).toEqual([LOG]));

    await act(async () => {
      result.current.state.onClear();
    });

    await waitFor(() => expect(mocks.clearActivity).toHaveBeenCalledTimes(1));
    expect(mocks.flushLocalDb).not.toHaveBeenCalled();
    expect(invalidate).not.toHaveBeenCalled();
  });

  it('Given no db, When clearing, Then the activity store is untouched', async () => {
    const { wrapper } = setup();
    const { result } = renderHook(() => useProviderActivity(null, 'mangadex', true), { wrapper });

    await act(async () => {
      result.current.state.onClear();
    });

    expect(mocks.clearActivity).not.toHaveBeenCalled();
    expect(result.current.state.isClearing).toBe(false);
  });
});

describe('useProviderHealth', () => {
  const options = (overrides: Partial<Parameters<typeof useProviderHealth>[2]> = {}) =>
    ({
      enabled: true,
      manifest: MANIFEST,
      canRunNetworkCheck: true,
      lastCheckedAt: '2026-12-12T00:00:00Z',
      explicitContent: false,
      ...overrides,
    }) as never;

  it('Given no binding, When running without network, Then the report stores with no network probe attached', async () => {
    const { wrapper, invalidate } = setup();
    const { result } = renderHook(() => useProviderHealth(db, 'mangadex', options()), { wrapper });

    expect(result.current.state.includeNetwork).toBe(false);
    expect(result.current.state.canRunNetworkCheck).toBe(true);
    expect(result.current.state.lastCheckedAt).toBe('2026-12-12T00:00:00Z');

    await act(async () => {
      result.current.state.onRun();
    });

    await waitFor(() => expect(result.current.state.report).toEqual(REPORT));
    const call = mocks.runHealthCheck.mock.calls[0] as unknown as [string, Record<string, unknown>];
    expect(call[0]).toBe('mangadex');
    expect(call[1]).toMatchObject({ db, includeNetwork: false });
    expect(call[1]).not.toHaveProperty('networkProbe');
    expect(call[1]['runtimeAvailable']).toBeTypeOf('function');
    expect((call[1]['runtimeAvailable'] as (id: string) => boolean)('mangadex')).toBe(false);
    expect(call[1]['signal']).toBeInstanceOf(AbortSignal);
    expect(mocks.flushLocalDb).toHaveBeenCalledTimes(1);
    expect(result.current.state.error).toBeNull();
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['extensions', 'activity', 'mangadex'] });
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['extensions'] });
  });

  it('Given a held provider (S15), When network checks are requested, Then no runtime is built and no probe is attached', async () => {
    const createProvider = vi.fn<() => unknown>(() => ({
      search: vi.fn<() => Promise<unknown>>(),
    }));
    mocks.getBinding.mockReturnValue({ createProvider });
    mocks.getRefusal.mockResolvedValue({ code: 'extensions.install.held' });
    const { wrapper } = setup();
    const { result } = renderHook(() => useProviderHealth(db, 'mangadex', options()), { wrapper });
    await act(async () => {
      result.current.state.onIncludeNetworkChange(true);
    });
    await act(async () => {
      result.current.state.onRun();
    });
    await waitFor(() => expect(result.current.state.report).toEqual(REPORT));
    const call = mocks.runHealthCheck.mock.calls[0] as unknown as [string, Record<string, unknown>];
    expect(call[1]).not.toHaveProperty('networkProbe');
    expect(createProvider).not.toHaveBeenCalled();
    mocks.getRefusal.mockResolvedValue(null);
  });

  it('Given a searchable binding and network checks on, When running, Then the probe searches with saved settings', async () => {
    const search = vi.fn<() => Promise<unknown>>(async () => []);
    mocks.getBinding.mockImplementation((id: string) =>
      id === 'mangadex' ? { createProvider: () => ({ search }) } : null,
    );
    const { wrapper } = setup();
    const { result } = renderHook(() => useProviderHealth(db, 'mangadex', options()), { wrapper });

    await act(async () => {
      result.current.state.onIncludeNetworkChange(true);
    });
    expect(result.current.state.includeNetwork).toBe(true);

    await act(async () => {
      result.current.state.onRun();
    });
    await waitFor(() => expect(result.current.state.report).toEqual(REPORT));

    const call = mocks.runHealthCheck.mock.calls[0] as unknown as [
      string,
      {
        includeNetwork: boolean;
        networkProbe: (signal: AbortSignal) => Promise<void>;
        runtimeAvailable: (id: string) => boolean;
      },
    ];
    expect(call[1].includeNetwork).toBe(true);
    expect(call[1].runtimeAvailable('mangadex')).toBe(true);
    expect(call[1].runtimeAvailable('other')).toBe(false);

    const signal = new AbortController().signal;
    await call[1].networkProbe(signal);
    expect(mocks.loadSettings).toHaveBeenCalledWith(db, 'mangadex');
    expect(search).toHaveBeenCalledWith(
      {
        manifest: MANIFEST,
        providerId: 'mangadex',
        settings: { languages: ['en'], nsfwAllowed: false },
        contentSelection: { kind: 'all' },
        contentSelectionResolution: {
          selection: { kind: 'all' },
          source: 'app',
          languages: undefined,
          noMatch: false,
          available: [],
        },
        signal,
        onAnswerAge: expect.any(Function),
      },
      { query: 'MangaDex', limit: 1 },
    );
    // "Check" feeds the saved source status like any other call.
    expect(mocks.recordSourceSuccess).toHaveBeenCalledWith(db, 'mangadex');

    // The gateway's old copy says nothing about the source.
    mocks.recordSourceSuccess.mockClear();
    search.mockImplementationOnce(async (ctx: { onAnswerAge: (ageMs: number) => void }) => {
      ctx.onAnswerAge(60_000);
      return { items: [] };
    });
    await call[1].networkProbe(signal);
    await Promise.resolve();
    expect(mocks.recordSourceSuccess).not.toHaveBeenCalled();

    const failure = new Error('HTTP 500.');
    search.mockRejectedValueOnce(failure);
    await expect(call[1].networkProbe(signal)).rejects.toBe(failure);
    expect(mocks.recordSourceFailure).toHaveBeenCalledWith(
      db,
      expect.objectContaining({ providerId: 'mangadex', operation: 'health', error: failure }),
    );
  });

  it('Given explicit content on, When network checks run, Then provider explicit settings pass through', async () => {
    const search = vi.fn<() => Promise<unknown>>(async () => []);
    const stored = {
      languages: ['en'],
      nsfwAllowed: true,
      contentRatingFilters: ['safe', 'explicit'],
    };
    mocks.loadSettings.mockResolvedValue(stored);
    mocks.getBinding.mockImplementation((id: string) =>
      id === 'mangadex' ? { createProvider: () => ({ search }) } : null,
    );
    const { wrapper } = setup();
    const { result } = renderHook(
      () => useProviderHealth(db, 'mangadex', options({ explicitContent: true })),
      { wrapper },
    );
    await act(async () => {
      result.current.state.onIncludeNetworkChange(true);
    });
    await act(async () => {
      result.current.state.onRun();
    });
    await waitFor(() => expect(result.current.state.report).toEqual(REPORT));
    const call = mocks.runHealthCheck.mock.calls[0] as unknown as [
      string,
      { networkProbe: (signal: AbortSignal) => Promise<void> },
    ];
    await call[1].networkProbe(new AbortController().signal);
    expect(search).toHaveBeenCalledWith(expect.objectContaining({ settings: stored }), {
      query: 'MangaDex',
      limit: 1,
    });
  });

  it('Given a binding without search, When network checks are requested, Then no probe is attached', async () => {
    mocks.getBinding.mockReturnValue({ createProvider: () => ({}) });
    const { wrapper } = setup();
    const { result } = renderHook(() => useProviderHealth(db, 'mangadex', options()), { wrapper });
    await act(async () => {
      result.current.state.onIncludeNetworkChange(true);
    });

    await act(async () => {
      result.current.state.onRun();
    });

    await waitFor(() => expect(result.current.state.report).toEqual(REPORT));
    const call = mocks.runHealthCheck.mock.calls[0] as unknown as [string, Record<string, unknown>];
    expect(call[1]).toMatchObject({ includeNetwork: false });
    expect(call[1]).not.toHaveProperty('networkProbe');
  });

  it('Given no manifest, When network checks are requested, Then no probe is attached', async () => {
    mocks.getBinding.mockReturnValue({ createProvider: () => ({ search: async () => [] }) });
    const { wrapper } = setup();
    const { result } = renderHook(
      () => useProviderHealth(db, 'mangadex', options({ manifest: undefined })),
      { wrapper },
    );
    await act(async () => {
      result.current.state.onIncludeNetworkChange(true);
    });

    await act(async () => {
      result.current.state.onRun();
    });

    await waitFor(() => expect(result.current.state.report).toEqual(REPORT));
    const call = mocks.runHealthCheck.mock.calls[0] as unknown as [string, Record<string, unknown>];
    expect(call[1]).toMatchObject({ includeNetwork: false });
    expect(call[1]).not.toHaveProperty('networkProbe');
  });

  it('Given no db, When running, Then the health check never starts and an error is shown', async () => {
    const { wrapper } = setup();
    const { result } = renderHook(() => useProviderHealth(null, 'mangadex', options()), {
      wrapper,
    });

    await act(async () => {
      result.current.state.onRun();
    });

    await waitFor(() => expect(result.current.state.error).toBe(LIBRARY_ERROR));
    expect(mocks.runHealthCheck).not.toHaveBeenCalled();
    expect(result.current.state.report).toBeNull();
  });

  it('Given the check rejects, When running, Then its message is shown and no report is stored', async () => {
    mocks.runHealthCheck.mockRejectedValue({ code: 'health.failed', message: 'Probe exploded.' });
    const { wrapper } = setup();
    const { result } = renderHook(() => useProviderHealth(db, 'mangadex', options()), { wrapper });

    await act(async () => {
      result.current.state.onRun();
    });

    await waitFor(() => expect(result.current.state.error).toBe('Probe exploded.'));
    expect(result.current.state.report).toBeNull();
    expect(mocks.flushLocalDb).not.toHaveBeenCalled();
  });

  it('Given the durability flush fails after a report, When running, Then the failure surfaces instead of the report', async () => {
    mocks.flushLocalDb.mockRejectedValue({ code: 'db.flush', message: 'Flush failed.' });
    const { wrapper } = setup();
    const { result } = renderHook(() => useProviderHealth(db, 'mangadex', options()), { wrapper });

    await act(async () => {
      result.current.state.onRun();
    });

    await waitFor(() => expect(result.current.state.error).toBe('Flush failed.'));
    expect(result.current.state.report).toBeNull();
  });

  it('Given a check in flight, When cancelling, Then its signal aborts', async () => {
    let capturedSignal: AbortSignal | undefined;
    let release!: (value: unknown) => void;
    const gate = new Promise((resolve) => {
      release = resolve;
    });
    mocks.runHealthCheck.mockImplementation((_id: string, opts: { signal: AbortSignal }) => {
      capturedSignal = opts.signal;
      return gate;
    });
    const { wrapper } = setup();
    const { result } = renderHook(() => useProviderHealth(db, 'mangadex', options()), { wrapper });

    expect(() => result.current.state.onCancel()).not.toThrow();

    await act(async () => {
      result.current.state.onRun();
    });
    await waitFor(() => expect(result.current.state.isChecking).toBe(true));
    expect(capturedSignal).toBeInstanceOf(AbortSignal);

    await act(async () => {
      result.current.state.onCancel();
    });
    expect(capturedSignal?.aborted).toBe(true);

    await act(async () => {
      release(REPORT);
    });
    await waitFor(() => expect(result.current.state.report).toEqual(REPORT));
  });

  it('Given enabled and canRunNetworkCheck combinations, Then the network capability reflects both', () => {
    const { wrapper } = setup();
    const render = (opts: never) =>
      renderHook(() => useProviderHealth(db, 'mangadex', opts), { wrapper });

    expect(render(options({ enabled: false })).result.current.state.canRunNetworkCheck).toBe(false);
    expect(
      render(options({ canRunNetworkCheck: false })).result.current.state.canRunNetworkCheck,
    ).toBe(false);
    expect(render(options()).result.current.state.canRunNetworkCheck).toBe(true);
  });
});

describe('useProviderUpdate error paths', () => {
  const available = {
    providerId: 'mangadex',
    status: 'available',
    currentVersion: '0.1.0',
    checkedAt: '2026-12-13T00:00:00Z',
    remoteVersion: '0.2.0',
    remoteManifest: { id: 'mangadex', name: 'MangaDex', version: '0.2.0' },
  } as never;

  it('Given a check failure, When checking, Then the message is shown and no result is stored', async () => {
    mocks.checkUpdate.mockRejectedValue({ code: 'update.check', message: 'Registry unreachable.' });
    const { wrapper } = setup();
    const { result } = renderHook(() => useProviderUpdate(db, 'mangadex', true), { wrapper });

    await act(async () => {
      result.current.state.onCheck();
    });

    await waitFor(() => expect(result.current.state.error).toBe('Registry unreachable.'));
    expect(result.current.state.check).toBeNull();
  });

  it('Given no db, When checking, Then the update check never runs', async () => {
    const { wrapper } = setup();
    const { result } = renderHook(() => useProviderUpdate(null, 'mangadex', true), { wrapper });

    await act(async () => {
      result.current.state.onCheck();
    });

    await waitFor(() => expect(result.current.state.error).toBe(LIBRARY_ERROR));
    expect(mocks.checkUpdate).not.toHaveBeenCalled();
  });

  it('Given an up-to-date result, When applying, Then nothing is applied', async () => {
    mocks.checkUpdate.mockResolvedValue({
      providerId: 'mangadex',
      status: 'up-to-date',
      currentVersion: '0.1.0',
      checkedAt: '2026-12-13T00:00:00Z',
    });
    const { wrapper } = setup();
    const { result } = renderHook(() => useProviderUpdate(db, 'mangadex', true), { wrapper });
    await act(async () => {
      result.current.state.onCheck();
    });
    await waitFor(() => expect(result.current.state.check?.status).toBe('up-to-date'));

    await act(async () => {
      result.current.state.onApply();
    });

    expect(mocks.applyUpdate).not.toHaveBeenCalled();
  });

  it('Given a failed apply, When applying, Then the error shows, nothing flushes, and the check stays', async () => {
    mocks.checkUpdate.mockResolvedValue(available);
    mocks.applyUpdate.mockResolvedValue(
      err({ code: 'update.apply', message: 'Checksum mismatch.' }),
    );
    const { wrapper } = setup();
    const { result } = renderHook(() => useProviderUpdate(db, 'mangadex', true), { wrapper });
    await act(async () => {
      result.current.state.onCheck();
    });
    await waitFor(() => expect(result.current.state.check?.status).toBe('available'));

    await act(async () => {
      result.current.state.onApply();
    });

    await waitFor(() => expect(result.current.state.error).toBe('Checksum mismatch.'));
    expect(mocks.applyUpdate).toHaveBeenCalledWith(
      'mangadex',
      { id: 'mangadex', name: 'MangaDex', version: '0.2.0' },
      { db },
    );
    expect(mocks.flushLocalDb).not.toHaveBeenCalled();
    expect(mocks.syncAllowlist).not.toHaveBeenCalled();
    expect(result.current.state.check?.status).toBe('available');
  });

  it('Given a successful apply, When applying, Then flush and allowlist sync run before invalidating', async () => {
    mocks.checkUpdate.mockResolvedValue(available);
    mocks.applyUpdate.mockResolvedValue(ok(undefined));
    const { wrapper, invalidate } = setup();
    const { result } = renderHook(() => useProviderUpdate(db, 'mangadex', true), { wrapper });
    await act(async () => {
      result.current.state.onCheck();
    });
    await waitFor(() => expect(result.current.state.check?.status).toBe('available'));

    await act(async () => {
      result.current.state.onApply();
    });

    await waitFor(() => expect(result.current.state.check).toBeNull());
    expect(mocks.flushLocalDb).toHaveBeenCalledTimes(1);
    expect(mocks.syncAllowlist).toHaveBeenCalledWith(db);
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['extensions'] });
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['extensions', 'activity', 'mangadex'] });
    expect(result.current.state.error).toBeNull();
  });

  it('Given the panel is disabled, Then isChecking stays false even while a check is pending', async () => {
    let release!: (value: unknown) => void;
    mocks.checkUpdate.mockReturnValue(
      new Promise((resolve) => {
        release = resolve;
      }),
    );
    const { wrapper } = setup();
    const { result, rerender } = renderHook(
      ({ enabled }: { readonly enabled: boolean }) => useProviderUpdate(db, 'mangadex', enabled),
      { wrapper, initialProps: { enabled: false } },
    );

    await act(async () => {
      result.current.state.onCheck();
    });
    expect(result.current.state.isChecking).toBe(false);

    rerender({ enabled: true });
    expect(result.current.state.isChecking).toBe(true);

    await act(async () => {
      release({ providerId: 'mangadex', status: 'up-to-date' });
    });
    await waitFor(() => expect(result.current.state.isChecking).toBe(false));
  });
});

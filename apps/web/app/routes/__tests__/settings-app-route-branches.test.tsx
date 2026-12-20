/**
 * @vitest-environment jsdom
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import '@testing-library/jest-dom/vitest';
import { act, cleanup, render, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { err, getDefaultAppSettings, ok, type AppSettings } from '@app/shared';
import type * as SettingsModule from '@/features/settings';

const mocks = vi.hoisted(() => ({
  db: { id: 'db' } as unknown,
  dbStatus: 'ready' as string,
  retryDb: vi.fn<(...args: any[]) => any>(),
  captured: null as Record<string, unknown> | null,
  syncCaptured: null as Record<string, unknown> | null,
  settingsData: undefined as unknown,
  contentUsage: { totalBytes: 123 } as unknown,
  contentUsageError: null as Error | null,
  fetchAppSettings: vi.fn<(...args: never[]) => Promise<unknown>>(),
  saveAppSettings: vi.fn<(...args: never[]) => Promise<unknown>>(),
  applyDesktopDns: vi.fn<(...args: never[]) => Promise<void>>(),
  applyDesktopClearanceHelper: vi.fn<(...args: never[]) => Promise<void>>(),
  desktopDnsResult: undefined as unknown,
  desktopClearanceHelperResult: undefined as unknown,
  toggleSaveState: vi.fn<(...args: any[]) => any>(),
  schedule: vi.fn<(entry: unknown, merge?: unknown) => void>(),
  flush: vi.fn<(...args: any[]) => any>(),
  cancel: vi.fn<(...args: any[]) => any>(),
  writes: [] as {
    entry: { settings: AppSettings; field?: string; contentLanguagesChanged: boolean };
    write: (entry: unknown) => void;
  }[],
  invalidateProviderContentQueries: vi.fn<(...args: any[]) => any>(),
  getCoverCacheUsage: vi.fn<(...args: never[]) => Promise<unknown>>(),
}));

vi.mock('@tanstack/react-router', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    createLazyFileRoute: () => (options: Record<string, unknown>) => ({ options }),
  };
});

vi.mock('@app/cache', () => ({
  getCoverCacheUsage: (...args: unknown[]) => mocks.getCoverCacheUsage(...(args as never[])),
}));

vi.mock('@/features/sync', () => ({
  SyncSettingsSection: (props: Record<string, unknown>) => {
    mocks.syncCaptured = props;
    return <div data-testid="sync-section" />;
  },
}));

vi.mock('@/features/search', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return { ...actual };
});

vi.mock('@/features/settings/components/AppSettingsPage.js', () => ({
  AppSettingsPage: (props: Record<string, unknown>) => {
    mocks.captured = props;
    return <div data-testid="app-settings-page">{props.syncSection as never}</div>;
  },
}));

vi.mock('@/features/settings', async (importOriginal) => {
  const actual = await importOriginal<typeof SettingsModule>();
  return {
    ...actual,
    applyDesktopDns: (...args: unknown[]) => mocks.applyDesktopDns(...(args as never[])),
    applyDesktopClearanceHelper: (...args: unknown[]) =>
      mocks.applyDesktopClearanceHelper(...(args as never[])),
    desktopDns: () => mocks.desktopDnsResult,
    desktopClearanceHelper: () => mocks.desktopClearanceHelperResult,
    fetchAppSettings: (...args: unknown[]) => mocks.fetchAppSettings(...(args as never[])),
    saveAppSettings: (...args: unknown[]) => mocks.saveAppSettings(...(args as never[])),
    toggleSaveState: (...args: unknown[]) => mocks.toggleSaveState(...(args as never[])),
    DNS_STATE_KEY: ['desktop-dns'],
  };
});

vi.mock('../../queries/settings-query-options.js', () => ({
  appSettingsQueryOptions: () => ({
    queryKey: ['app-settings'],
    queryFn: async () => mocks.settingsData,
  }),
}));

vi.mock('../../providers/local-db-provider.js', () => ({
  useLocalDb: () => mocks.db,
  useLocalDbStatus: () => mocks.dbStatus,
  useLocalDbRetry: () => mocks.retryDb,
}));

vi.mock('../../lib/feedback.js', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    saveFeedback: (message: string) => ({ feedback: { surface: 'toast', message } }),
  };
});

vi.mock('../../lib/provider-content-invalidation.js', () => ({
  invalidateProviderContentQueries: (...args: unknown[]) =>
    mocks.invalidateProviderContentQueries(...(args as never[])),
}));

vi.mock('../../lib/use-coalesced-settings-write.js', () => ({
  useCoalescedSettingsWrite: (write: (entry: unknown) => void) => ({
    schedule: (entry: unknown, merge?: unknown) => {
      mocks.schedule(entry, merge);
      mocks.writes.push({ entry: entry as never, write });
    },
    flush: () => mocks.flush(),
    cancel: () => mocks.cancel(),
  }),
}));

import { settingsQueryKeys } from '@/features/settings';
import { Route } from '../settings.app.lazy.js';

const SettingAppRoute = (Route.options as { component: () => JSX.Element }).component;

function renderRoute(client = new QueryClient({ defaultOptions: { queries: { retry: false } } })) {
  const invalidate = vi.spyOn(client, 'invalidateQueries').mockResolvedValue(undefined);
  const setQueryData = vi.spyOn(client, 'setQueryData');
  const utils = render(
    <QueryClientProvider client={client}>
      <SettingAppRoute />
    </QueryClientProvider>,
  );
  return { ...utils, client, invalidate, setQueryData };
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.db = { id: 'db' };
  mocks.dbStatus = 'ready';
  mocks.retryDb = vi.fn<(...args: any[]) => any>();
  mocks.captured = null;
  mocks.syncCaptured = null;
  mocks.settingsData = { settings: getDefaultAppSettings() };
  mocks.contentUsage = { totalBytes: 123 };
  mocks.contentUsageError = null;
  mocks.fetchAppSettings.mockResolvedValue({ settings: getDefaultAppSettings() });
  mocks.saveAppSettings.mockResolvedValue(ok(undefined));
  mocks.applyDesktopDns.mockResolvedValue(undefined);
  mocks.applyDesktopClearanceHelper.mockResolvedValue(undefined);
  mocks.desktopDnsResult = undefined;
  mocks.desktopClearanceHelperResult = undefined;
  mocks.toggleSaveState.mockImplementation((input: { isError: boolean }) =>
    input.isError ? 'error' : 'idle',
  );
  mocks.invalidateProviderContentQueries.mockReset();
  mocks.writes = [];
  mocks.getCoverCacheUsage.mockImplementation(async () => {
    if (mocks.contentUsageError !== null) throw mocks.contentUsageError;
    return mocks.contentUsage;
  });
});

afterEach(() => {
  cleanup();
});

describe('/settings/app route branches', () => {
  it('passes ready settings, cache usage, sync section and DNS flag', async () => {
    mocks.desktopDnsResult = { state: 'applied' };
    renderRoute();
    await waitFor(() => expect(mocks.captured?.settings).toEqual(getDefaultAppSettings()));
    expect(mocks.captured).toMatchObject({
      isLoading: false,
      isError: false,
      cacheUsageBytes: 123,
      dnsEnabled: true,
      dnsSaveError: false,
    });
    expect(mocks.syncCaptured).toMatchObject({ db: mocks.db, dbReady: true });
    (mocks.captured!.onInteractionEnd as () => void)();
    expect(mocks.flush).toHaveBeenCalled();
  });

  it('ignores invalid edits, schedules valid changes and tracks content-language invalidation', async () => {
    const { setQueryData } = renderRoute();
    await waitFor(() => expect(mocks.captured?.settings).toEqual(getDefaultAppSettings()));
    const onChange = mocks.captured!.onChange as (settings: AppSettings, field?: string) => void;
    const base = getDefaultAppSettings();

    onChange({ ...base, imageCacheLimitBytes: 1 }, 'cache');
    expect(mocks.schedule).not.toHaveBeenCalled();

    const onlyEn = { ...base, contentLanguages: { kind: 'only' as const, tags: ['en'] } };
    onChange(onlyEn);
    expect(setQueryData).toHaveBeenCalledWith(settingsQueryKeys.app(), { settings: onlyEn });
    expect(mocks.schedule).toHaveBeenCalledTimes(1);
    expect(mocks.writes[0]?.entry).toMatchObject({
      settings: onlyEn,
      contentLanguagesChanged: true,
    });

    // Same content selection does not trigger content invalidation.
    onChange({ ...onlyEn, showProviderErrors: false });
    expect(mocks.writes[1]?.entry.contentLanguagesChanged).toBe(false);

    // Initial undefined data still treats the first edit as unchanged until tracked.
    cleanup();
    vi.clearAllMocks();
    mocks.writes = [];
    mocks.settingsData = undefined;
    mocks.dbStatus = 'loading';
    renderRoute(new QueryClient());
    await waitFor(() => expect(mocks.captured).not.toBeNull());
    const onChange2 = mocks.captured!.onChange as (settings: AppSettings, field?: string) => void;
    onChange2(base);
    expect(mocks.writes[0]?.entry.contentLanguagesChanged).toBe(false);
  });

  it('handles loading, error and retry actions for db and query failures', async () => {
    mocks.dbStatus = 'loading';
    mocks.db = null;
    const { unmount } = renderRoute();
    await waitFor(() => expect(mocks.captured).not.toBeNull());
    expect(mocks.captured?.isLoading).toBe(true);
    (mocks.captured!.onRetryLoad as () => void)();
    unmount();

    mocks.db = { id: 'db' };
    mocks.dbStatus = 'error';
    renderRoute();
    await waitFor(() => expect(mocks.captured).not.toBeNull());
    expect(mocks.captured?.isError).toBe(true);
    (mocks.captured!.onRetryLoad as () => void)();
    expect(mocks.retryDb).toHaveBeenCalled();
    cleanup();

    vi.clearAllMocks();
    mocks.dbStatus = 'ready';
    mocks.contentUsageError = new Error('cache usage failed');
    const { invalidate: invalidate2 } = renderRoute();
    await waitFor(() => expect(mocks.captured?.syncSection).toBeDefined());
    (mocks.captured!.onRetryLoad as () => void)();
    expect(invalidate2).toHaveBeenCalledWith({ queryKey: settingsQueryKeys.app() });
  });

  it('saves DNS through applyDesktopDns and merges a concurrent DNS choice into normal saves', async () => {
    mocks.desktopDnsResult = { state: 'trial' };
    const { invalidate } = renderRoute();
    await waitFor(() => expect(mocks.captured?.settings).toEqual(getDefaultAppSettings()));
    const base = getDefaultAppSettings();
    const onChange = mocks.captured!.onChange as (settings: AppSettings, field?: string) => void;

    onChange({ ...base, dnsResolver: 'cloudflare' }, 'dns');
    await act(async () => {
      mocks.writes[0]!.write(mocks.writes[0]!.entry);
    });
    await waitFor(() => expect(mocks.applyDesktopDns).toHaveBeenCalled());
    expect(mocks.saveAppSettings).toHaveBeenCalledWith(mocks.db, {
      ...base,
      dnsResolver: 'cloudflare',
    });

    mocks.saveAppSettings.mockClear();
    mocks.fetchAppSettings.mockResolvedValueOnce({
      settings: { ...base, dnsResolver: 'custom', dnsCustomUrl: 'https://dns.test' },
    });
    const next = { ...base, showProviderErrors: false };
    onChange(next);
    await act(async () => {
      mocks.writes.at(-1)!.write(mocks.writes.at(-1)!.entry);
    });
    await waitFor(() => expect(mocks.saveAppSettings).toHaveBeenCalled());
    expect(mocks.saveAppSettings).toHaveBeenCalledWith(mocks.db, {
      ...next,
      dnsResolver: 'custom',
      dnsCustomUrl: 'https://dns.test',
    });
    await waitFor(() => expect(invalidate).toHaveBeenCalled());
  });

  it('maps save failures to cache and DNS errors and supports both retry paths', async () => {
    const { invalidate } = renderRoute();
    await waitFor(() => expect(mocks.captured?.settings).toEqual(getDefaultAppSettings()));
    const base = getDefaultAppSettings();
    const onChange = mocks.captured!.onChange as (settings: AppSettings, field?: string) => void;

    mocks.saveAppSettings.mockResolvedValueOnce(
      err({ code: 'storage.error', message: 'cache write failed' }),
    );
    onChange(base, 'cache');
    await act(async () => {
      mocks.writes.at(-1)!.write(mocks.writes.at(-1)!.entry);
    });
    await waitFor(() => expect(mocks.captured?.cacheSaveError).toBe(true));
    expect(mocks.captured?.saveState).toBe('error');

    mocks.saveAppSettings.mockRejectedValueOnce(new Error('disk full'));
    await act(async () => {
      (mocks.captured!.onRetrySave as () => void)();
    });
    await waitFor(() => expect(mocks.saveAppSettings).toHaveBeenCalledTimes(2));
    expect(mocks.captured?.cacheSaveError).toBe(true);

    mocks.saveAppSettings.mockResolvedValueOnce(ok(undefined));
    await act(async () => {
      (mocks.captured!.onRetryCacheSave as (settings: AppSettings) => void)({
        ...base,
        imageCacheLimitBytes: 200 * 1024 * 1024,
      });
    });
    await waitFor(() => expect(mocks.saveAppSettings).toHaveBeenCalledTimes(3));

    mocks.saveAppSettings.mockRejectedValueOnce(new Error('dns write failed'));
    onChange(base, 'dns');
    await act(async () => {
      mocks.writes.at(-1)!.write(mocks.writes.at(-1)!.entry);
    });
    await waitFor(() => expect(mocks.captured?.dnsSaveError).toBe(true));
    expect(mocks.captured?.cacheSaveError).toBe(false);
    expect(invalidate).toHaveBeenCalled();
  });

  it('wires the desktop clearance helper setting through save, apply, concurrent-edit preservation and failure feedback', async () => {
    mocks.desktopDnsResult = { state: 'trial' };
    mocks.desktopClearanceHelperResult = { state: 'configured' };
    const { invalidate } = renderRoute();
    await waitFor(() => expect(mocks.captured?.settings).toEqual(getDefaultAppSettings()));
    expect(mocks.captured?.clearanceHelperEnabled).toBe(true);
    expect(mocks.captured?.clearanceHelperSaveError).toBe(false);
    const base = getDefaultAppSettings();
    const onChange = mocks.captured!.onChange as (settings: AppSettings, field?: string) => void;

    mocks.fetchAppSettings.mockResolvedValue({
      settings: { ...base, dnsResolver: 'quad9' },
    });
    const next = { ...base, clearanceHelperUrl: 'http://127.0.0.1:8191' };
    onChange(next, 'clearanceHelper');
    await act(async () => {
      mocks.writes.at(-1)!.write(mocks.writes.at(-1)!.entry);
    });
    await waitFor(() => expect(mocks.applyDesktopClearanceHelper).toHaveBeenCalledWith(next));
    expect(mocks.saveAppSettings).toHaveBeenCalledWith(mocks.db, {
      ...next,
      dnsResolver: 'quad9',
      dnsCustomUrl: '',
    });

    mocks.saveAppSettings.mockClear();
    mocks.fetchAppSettings.mockResolvedValue({
      settings: { ...base, dnsResolver: 'quad9', clearanceHelperUrl: 'https://helper.example' },
    });
    onChange({ ...base, showProviderErrors: false });
    await act(async () => {
      mocks.writes.at(-1)!.write(mocks.writes.at(-1)!.entry);
    });
    await waitFor(() => expect(mocks.saveAppSettings).toHaveBeenCalled());
    expect(mocks.saveAppSettings).toHaveBeenCalledWith(mocks.db, {
      ...base,
      showProviderErrors: false,
      dnsResolver: 'quad9',
      dnsCustomUrl: '',
      clearanceHelperUrl: 'https://helper.example',
    });
    expect(invalidate).toHaveBeenCalled();
  });

  it('skips stale invalidations when a newer edit is already queued', async () => {
    let resolveSave!: (value: unknown) => void;
    mocks.saveAppSettings.mockImplementationOnce(
      () => new Promise((resolve) => (resolveSave = resolve)),
    );
    const { invalidate } = renderRoute();
    await waitFor(() => expect(mocks.captured?.settings).toEqual(getDefaultAppSettings()));
    const base = getDefaultAppSettings();
    const onChange = mocks.captured!.onChange as (settings: AppSettings, field?: string) => void;

    onChange({ ...base, showProviderErrors: false });
    const firstWrite = mocks.writes.at(-1)!;
    onChange({ ...base, showProviderErrors: true });
    await act(async () => {
      firstWrite.write(firstWrite.entry);
    });
    await waitFor(() => expect(mocks.saveAppSettings).toHaveBeenCalledTimes(1));
    await act(async () => {
      resolveSave(ok(undefined));
    });
    await waitFor(() => expect(mocks.captured).not.toBeNull());
    // Only the initial query calls happened (none for settings invalidation from stale edit).
    const settingsInvalidations = invalidate.mock.calls.filter(
      ([arg]) =>
        JSON.stringify((arg as { queryKey?: unknown }).queryKey) ===
        JSON.stringify(settingsQueryKeys.app()),
    );
    expect(settingsInvalidations).toHaveLength(0);
  });

  it('handles save throw with undefined field name and successful content invalidation', async () => {
    const { invalidate } = renderRoute();
    await waitFor(() => expect(mocks.captured?.settings).toEqual(getDefaultAppSettings()));
    const base = getDefaultAppSettings();
    const onChange = mocks.captured!.onChange as (settings: AppSettings, field?: string) => void;

    mocks.saveAppSettings.mockRejectedValueOnce(new Error('generic failure'));
    onChange({ ...base, contentLanguages: { kind: 'only', tags: ['ja'] } });
    await act(async () => {
      mocks.writes.at(-1)!.write(mocks.writes.at(-1)!.entry);
    });
    await waitFor(() => expect(mocks.invalidateProviderContentQueries).toHaveBeenCalled());
    expect(mocks.captured?.cacheSaveError).toBe(false);
    expect(invalidate).toHaveBeenCalled();
  });
});

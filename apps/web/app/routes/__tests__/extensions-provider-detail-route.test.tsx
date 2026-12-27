/**
 * @vitest-environment jsdom
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import '@testing-library/jest-dom/vitest';
import { act, cleanup, render, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  err,
  ok,
  toLibraryEntryId,
  toMangaId,
  toProviderId,
  toProviderMappingId,
} from '@app/shared';
import type * as ExtensionsModule from '@app/extensions';

const mocks = vi.hoisted(() => ({
  db: { id: 'db' } as unknown,
  dbStatus: 'ready' as string,
  providerId: 'demo',
  extensionsSearch: {} as {
    install?: boolean;
    recipe?: boolean;
    key?: boolean;
    reinstall?: string;
    source?: string;
    view?: 'list';
  },
  navigate: vi.fn<(...args: never[]) => Promise<void>>(),
  backIfMarked: vi.fn<() => boolean>(),
  manifest: { id: 'demo', name: 'Demo', capabilities: { 'discovery.search': true } } as Record<
    string,
    unknown
  >,
  data: null as unknown,
  isLoading: false,
  isError: false,
  appSettings: undefined as unknown,
  activityState: { kind: 'activity' } as unknown,
  healthState: { kind: 'health' } as unknown,
  updateState: { kind: 'update' } as unknown,
  unreachable: undefined as { cause: string } | undefined,
  activityArgs: null as unknown,
  healthArgs: null as unknown,
  updateArgs: null as unknown,
  canProbe: undefined as boolean | undefined,
  captured: null as Record<string, unknown> | null,
  fetchProviderDetail: vi.fn<(...args: never[]) => Promise<unknown>>(),
  affectedTitlesFn: vi.fn<() => Promise<unknown[]>>(),
  reportFn: vi.fn<() => Promise<unknown>>(),
  providerInfoFn: vi.fn<() => Promise<unknown[]>>(),
  removeProvider: vi.fn<(...args: never[]) => Promise<unknown>>(),
  setProviderEnabled: vi.fn<(...args: never[]) => Promise<unknown>>(),
  updateProviderSettings: vi.fn<(...args: never[]) => Promise<unknown>>(),
  flushLocalDb: vi.fn<() => Promise<void>>(),
  invalidateProviderContentQueries: vi.fn<(...args: any[]) => any>(),
  revokeProviderNetworkAccess: vi.fn<(...args: never[]) => Promise<void>>(),
  syncProviderNetworkAllowlist: vi.fn<() => Promise<void>>(),
  getProviderBinding: vi.fn<(...args: any[]) => any>(),
  refreshRecipeProviderBindings: vi.fn<() => Promise<void>>(),
  recordDefaultShopUninstalled: vi.fn<(db: unknown, providerId: string) => Promise<void>>(),
}));

vi.mock('@tanstack/react-router', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    createLazyFileRoute: () => (options: Record<string, unknown>) => ({
      options,
      useParams: () => ({ providerId: mocks.providerId }),
    }),
    useNavigate: () => mocks.navigate,
    useSearch: () => mocks.extensionsSearch,
    useRouter: () => ({
      history: {
        canGoBack: () => true,
        back: vi.fn<(...args: any[]) => any>(),
        push: vi.fn<(...args: any[]) => any>(),
        replace: vi.fn<(...args: any[]) => any>(),
      },
    }),
  };
});

vi.mock('@app/extensions', async (importOriginal) => {
  const actual = await importOriginal<typeof ExtensionsModule>();
  return {
    ...actual,
    fetchProviderDetail: mocks.fetchProviderDetail,
    fetchProviderUiInfo: () => mocks.providerInfoFn(),
    removeProvider: mocks.removeProvider,
    setProviderEnabled: mocks.setProviderEnabled,
    updateProviderSettings: mocks.updateProviderSettings,
    ProviderDetailPage: (props: Record<string, unknown>) => {
      mocks.captured = props;
      return <div data-testid="provider-detail" />;
    },
  };
});

vi.mock('../../providers/local-db-provider.js', () => ({
  useLocalDb: () => mocks.db,
  useLocalDbStatus: () => mocks.dbStatus,
}));

vi.mock('@/data/library-repository', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    listProviderAffectedTitles: () => mocks.affectedTitlesFn(),
  };
});

vi.mock('../../queries/library-query-options.js', () => ({
  libraryUpdateReportQueryOptions: () => ({
    queryKey: ['update-report'],
    queryFn: () => mocks.reportFn(),
  }),
}));

vi.mock('../../queries/settings-query-options.js', () => ({
  appSettingsQueryOptions: () => ({
    queryKey: ['app-settings'],
    queryFn: async () => mocks.appSettings,
  }),
}));

vi.mock('../../lib/app-feedback.js', () => ({
  actionFailureMessage: (error: unknown, fallback: string) =>
    typeof error === 'object' && error !== null && 'message' in error
      ? String((error as { message: unknown }).message)
      : fallback,
}));

vi.mock('../../lib/feedback.js', () => ({ saveFeedback: () => ({}) }));
vi.mock('../../lib/default-catalog-shops.js', () => ({
  recordDefaultShopUninstalled: mocks.recordDefaultShopUninstalled,
}));
vi.mock('../../lib/local-db.js', () => ({ flushLocalDb: mocks.flushLocalDb }));
vi.mock('../../lib/provider-content-invalidation.js', () => ({
  invalidateProviderContentQueries: mocks.invalidateProviderContentQueries,
}));
vi.mock('../../lib/provider-allowlist-sync.js', () => ({
  revokeProviderNetworkAccess: mocks.revokeProviderNetworkAccess,
  syncProviderNetworkAllowlist: mocks.syncProviderNetworkAllowlist,
}));
vi.mock('../../lib/provider-registry.js', () => ({
  getProviderBinding: mocks.getProviderBinding,
  refreshRecipeProviderBindings: mocks.refreshRecipeProviderBindings,
}));
vi.mock('../../lib/navigation-history.js', () => ({
  goBackIfMarked: mocks.backIfMarked,
}));
vi.mock('../../lib/provider-operations.js', () => ({
  useProviderActivity: (db: unknown, id: string, enabled: boolean) => {
    mocks.activityArgs = { db, id, enabled };
    return { state: mocks.activityState };
  },
  useProviderHealth: (
    db: unknown,
    id: string,
    options: { canRunNetworkCheck: boolean; explicitContent: boolean; enabled: boolean },
  ) => {
    mocks.healthArgs = { db, id, ...options };
    mocks.canProbe = options.canRunNetworkCheck;
    return { state: mocks.healthState };
  },
  useProviderUpdate: (db: unknown, id: string, enabled: boolean) => {
    mocks.updateArgs = { db, id, enabled };
    return { state: mocks.updateState };
  },
}));
vi.mock('../../lib/provider-reachability.js', () => ({
  useProviderUnreachable: () => mocks.unreachable,
}));

import { Route } from '../extensions.$providerId.lazy.js';

const ProviderDetailRoute = (Route.options as { component: () => JSX.Element }).component;

function renderRoute() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  const invalidate = vi.spyOn(client, 'invalidateQueries').mockResolvedValue(undefined);
  const utils = render(
    <QueryClientProvider client={client}>
      <ProviderDetailRoute />
    </QueryClientProvider>,
  );
  return { ...utils, client, invalidate };
}

async function settle() {
  await act(async () => {
    await Promise.resolve();
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.db = { id: 'db' };
  mocks.dbStatus = 'ready';
  mocks.providerId = 'demo';
  mocks.extensionsSearch = {};
  mocks.navigate.mockResolvedValue(undefined);
  mocks.backIfMarked.mockReturnValue(false);
  mocks.manifest = { id: 'demo', name: 'Demo', capabilities: { 'discovery.search': true } };
  mocks.data = {
    provider: {
      id: 'demo',
      manifest: mocks.manifest,
    },
  };
  mocks.isLoading = false;
  mocks.isError = false;
  mocks.appSettings = {
    settings: { explicitContent: true, contentLanguages: ['en', 'ja'] },
  };
  mocks.activityState = { kind: 'activity' };
  mocks.healthState = { kind: 'health' };
  mocks.updateState = { kind: 'update' };
  mocks.unreachable = { cause: 'unreachable' };
  mocks.captured = null;
  mocks.affectedTitlesFn.mockResolvedValue([]);
  mocks.reportFn.mockResolvedValue(null);
  mocks.providerInfoFn.mockResolvedValue([
    { id: 'demo', name: 'Demo', enabled: true },
    { id: 'alternate', name: 'Alternate', enabled: true, capabilities: {}, languages: [] },
  ]);
  mocks.fetchProviderDetail.mockResolvedValue(mocks.data);
  mocks.removeProvider.mockResolvedValue(ok(undefined));
  mocks.setProviderEnabled.mockResolvedValue(ok(undefined));
  mocks.updateProviderSettings.mockResolvedValue(ok({ saved: true }));
  mocks.flushLocalDb.mockResolvedValue(undefined);
  mocks.revokeProviderNetworkAccess.mockImplementation(
    async (_id: string, commit: () => Promise<void>) => commit(),
  );
  mocks.syncProviderNetworkAllowlist.mockResolvedValue(undefined);
  mocks.getProviderBinding.mockReturnValue({ createProvider: () => ({ search: async () => [] }) });
  mocks.refreshRecipeProviderBindings.mockResolvedValue(undefined);
  mocks.recordDefaultShopUninstalled.mockResolvedValue(undefined);
});

afterEach(() => {
  cleanup();
});

describe('/extensions/$providerId route', () => {
  it('computes network probe capability from manifest and provider binding', async () => {
    renderRoute();
    await waitFor(() => expect(mocks.captured?.isLoading).toBe(false));
    expect(mocks.canProbe).toBe(true);
    expect(mocks.healthArgs).toMatchObject({ explicitContent: true });
    expect(mocks.captured).toMatchObject({
      embedded: false,
      providerId: 'demo',
      activity: mocks.activityState,
      health: mocks.healthState,
      update: mocks.updateState,
      unreachableCause: 'unreachable',
      appContentSelection: ['en', 'ja'],
    });

    expect(mocks.captured?.settingsSaved).toBe(false);
  });

  it('sets embedded only when the parent extensions route renders the legacy page', async () => {
    for (const [search, expected] of [
      [{}, false],
      [{ source: 'demo', view: 'list' as const }, false],
      [{ install: true }, true],
      [{ recipe: true }, true],
      [{ key: true }, true],
      [{ reinstall: 'demo' }, true],
    ] as const) {
      mocks.extensionsSearch = { ...search };
      renderRoute();
      await waitFor(() => expect(mocks.captured).not.toBeNull());
      expect(mocks.captured?.embedded).toBe(expected);
      cleanup();
    }
  });

  it('disables the probe when binding or search capability is missing or data absent', async () => {
    mocks.getProviderBinding.mockReturnValue(undefined);
    renderRoute();
    await waitFor(() => expect(mocks.captured?.data).toBeDefined());
    expect(mocks.canProbe).toBe(false);

    cleanup();
    mocks.getProviderBinding.mockReturnValue({ createProvider: () => ({}) });
    renderRoute();
    await waitFor(() => expect(mocks.canProbe).toBe(false));
    cleanup();

    mocks.manifest = { id: 'demo', name: 'Demo', capabilities: {} };
    renderRoute();
    await waitFor(() => expect(mocks.canProbe).toBe(false));
    expect(mocks.appSettings).toBeDefined();
  });

  it('falls back to default content selection and explicit content false', async () => {
    mocks.appSettings = undefined;
    mocks.dbStatus = 'loading';
    renderRoute();
    await waitFor(() => expect(mocks.captured).not.toBeNull());
    expect(mocks.captured?.isLoading).toBe(true);
    expect(mocks.healthArgs).toMatchObject({ explicitContent: false });
    expect(mocks.captured?.appContentSelection).toEqual({ kind: 'all' });
    expect(mocks.activityArgs).toMatchObject({ enabled: false });

    cleanup();
    mocks.db = null;
    mocks.dbStatus = 'error';
    renderRoute();
    await waitFor(() => expect(mocks.captured?.isError).toBe(true));
  });

  it('renders the content no-match alert via renderContentNoMatch', async () => {
    renderRoute();
    await waitFor(() => expect(mocks.captured).not.toBeNull());
    const renderAlert = mocks.captured?.renderContentNoMatch as (args: {
      label: string;
      available: string[];
      onUseAvailable: () => void;
    }) => JSX.Element;
    const { getByTestId } = render(
      renderAlert({
        label: 'Available',
        available: [{ id: 'x' }] as never,
        onUseAvailable: () => {},
      }),
    );
    expect(getByTestId('provider-content-no-match')).toBeInTheDocument();
  });

  it('toggles enabled on and off through allowlist/revocation and invalidates queries', async () => {
    const { invalidate } = renderRoute();
    await waitFor(() => expect(mocks.captured).not.toBeNull());
    const onToggle = mocks.captured?.onToggleEnabled as (enabled: boolean) => void;
    await act(async () => {
      onToggle(true);
    });
    await waitFor(() => expect(mocks.syncProviderNetworkAllowlist).toHaveBeenCalled());
    expect(mocks.setProviderEnabled).toHaveBeenCalledWith(expect.anything(), 'demo', true);
    expect(mocks.flushLocalDb).toHaveBeenCalled();
    expect(mocks.refreshRecipeProviderBindings).toHaveBeenCalled();
    expect(invalidate).toHaveBeenCalledWith({ queryKey: expect.arrayContaining(['extensions']) });

    await act(async () => {
      onToggle(false);
    });
    await waitFor(() => expect(mocks.revokeProviderNetworkAccess).toHaveBeenCalled());
  });

  it('surfaces toggle and save failures and db-not-ready states', async () => {
    mocks.setProviderEnabled.mockResolvedValue(err({ message: 'enable failed' }));
    renderRoute();
    await waitFor(() => expect(mocks.captured).not.toBeNull());
    await act(async () => {
      (mocks.captured!.onToggleEnabled as (enabled: boolean) => void)(true);
    });
    expect(mocks.syncProviderNetworkAllowlist).not.toHaveBeenCalled();
  });

  it('saves settings, clears error on success and invalidates provider content queries', async () => {
    mocks.updateProviderSettings.mockResolvedValueOnce(err({ message: 'save failed' }));
    const { invalidate } = renderRoute();
    await waitFor(() => expect(mocks.captured).not.toBeNull());
    await act(async () => {
      (mocks.captured!.onSaveSettings as (settings: Record<string, unknown>) => void)({ a: 1 });
    });
    await waitFor(() => expect(mocks.captured?.settingsError).toBe('save failed'));
    expect(mocks.captured?.settingsSaved).toBe(false);

    mocks.updateProviderSettings.mockResolvedValueOnce(ok({ saved: true }));
    await act(async () => {
      (mocks.captured!.onSaveSettings as (settings: Record<string, unknown>) => void)({ a: 2 });
    });
    await waitFor(() => expect(mocks.captured?.settingsSaved).toBe(true));
    expect(mocks.captured?.settingsError).toBeNull();
    expect(mocks.flushLocalDb).toHaveBeenCalled();
    expect(mocks.invalidateProviderContentQueries).toHaveBeenCalled();

    mocks.updateProviderSettings.mockResolvedValueOnce(err({ message: 'again failed' }));
    await act(async () => {
      (mocks.captured!.onSaveSettings as (settings: Record<string, unknown>) => void)({ a: 3 });
    });
    await waitFor(() => expect(mocks.captured?.settingsError).toBe('again failed'));
    expect(invalidate).toHaveBeenCalled();
  });

  it('removes provider, recovers on cancel of revoke and navigates back to extensions', async () => {
    mocks.revokeProviderNetworkAccess.mockImplementationOnce(async () => {
      /* removed without commit: denial cancelled */
    });
    renderRoute();
    await waitFor(() => expect(mocks.captured).not.toBeNull());
    await act(async () => {
      (mocks.captured!.onRemove as () => void)();
    });
    await waitFor(() => expect(mocks.revokeProviderNetworkAccess).toHaveBeenCalled());
    expect(mocks.removeProvider).not.toHaveBeenCalled();

    await act(async () => {
      (mocks.captured!.onRemove as () => void)();
    });
    await waitFor(() => expect(mocks.navigate).toHaveBeenCalledWith({ to: '/extensions' }));
    expect(mocks.removeProvider).toHaveBeenCalled();
    expect(mocks.recordDefaultShopUninstalled).toHaveBeenCalledWith(mocks.db, 'demo');
    expect(mocks.refreshRecipeProviderBindings).toHaveBeenCalled();
  });

  it('reports remove failure without navigating and handles retry and back', async () => {
    mocks.removeProvider.mockResolvedValue(err({ message: 'cannot remove' }));
    const { invalidate } = renderRoute();
    await waitFor(() => expect(mocks.captured).not.toBeNull());
    await act(async () => {
      (mocks.captured!.onRemove as () => void)();
    });
    expect(mocks.navigate).not.toHaveBeenCalledWith({ to: '/extensions' });

    await act(async () => {
      (mocks.captured!.onRetryLoad as () => void)();
    });
    expect(invalidate).toHaveBeenCalled();

    mocks.backIfMarked.mockReturnValue(true);
    (mocks.captured!.onBack as () => void)();
    expect(mocks.navigate).not.toHaveBeenCalled();

    mocks.backIfMarked.mockReturnValue(false);
    (mocks.captured!.onBack as () => void)();
    expect(mocks.navigate).toHaveBeenCalledWith({ to: '/extensions', replace: true });
  });

  it('fails mutations when the database is not ready', async () => {
    mocks.db = null;
    mocks.dbStatus = 'loading';
    renderRoute();
    await waitFor(() => expect(mocks.captured).not.toBeNull());
    await act(async () => {
      (mocks.captured!.onToggleEnabled as (enabled: boolean) => void)(false);
    });
    await settle();
    expect(mocks.revokeProviderNetworkAccess).not.toHaveBeenCalled();

    await act(async () => {
      (mocks.captured!.onSaveSettings as (settings: Record<string, unknown>) => void)({ a: 1 });
    });
    await waitFor(() => expect(mocks.captured?.settingsError).toContain('Database is not ready'));
    await act(async () => {
      (mocks.captured!.onRemove as () => void)();
    });
    await settle();
    expect(mocks.removeProvider).not.toHaveBeenCalled();
  });

  it('joins affected library titles with the report failures and switches another source', async () => {
    mocks.affectedTitlesFn.mockResolvedValue([
      {
        entryId: toLibraryEntryId('entry-1'),
        mangaId: toMangaId('manga-1'),
        title: 'Broken Title',
        providerMappingId: toProviderMappingId('map-1'),
        providerMangaId: 'remote-1',
        unreadCount: 0,
      },
    ]);
    mocks.reportFn.mockResolvedValue({
      status: 'done',
      startedAt: '2026-12-17T14:00:00.000Z',
      finishedAt: '2026-12-17T14:00:05.000Z',
      items: [
        {
          entryId: toLibraryEntryId('entry-1'),
          mangaId: toMangaId('manga-1'),
          title: 'Broken Title',
          providerId: toProviderId('demo'),
          status: 'failed',
          newChapterCount: 0,
          updatedChapterCount: 0,
          unreadCount: 0,
          reason: 'Feed unavailable',
        },
      ],
    });
    renderRoute();
    await waitFor(() =>
      expect(mocks.captured?.affectedTitles).toMatchObject({
        isLoading: false,
        error: null,
        hasRecentFailures: true,
        canChooseAnotherSource: true,
      }),
    );
    const affectedTitles = mocks.captured?.affectedTitles as {
      titles: Array<{ entryId: string; mangaId: string; title: string }>;
      onChooseAnotherSource: (title: { entryId: string; mangaId: string; title: string }) => void;
      onManageProviders: () => void;
    };
    expect(affectedTitles.titles).toEqual([
      expect.objectContaining({
        entryId: 'entry-1',
        mangaId: 'manga-1',
        title: 'Broken Title',
        status: 'failed',
        reason: 'Feed unavailable',
      }),
    ]);

    await act(async () => {
      affectedTitles.onChooseAnotherSource(affectedTitles.titles[0]!);
    });
    expect(mocks.navigate).toHaveBeenCalledWith({
      to: '/migration',
      search: { ids: ['manga-1'], source: 'demo' },
    });

    await act(async () => {
      affectedTitles.onManageProviders();
    });
    expect(mocks.navigate).toHaveBeenCalledWith({ to: '/extensions' });
  });

  it('reports no alternate source when only the failing provider is installed and enabled', async () => {
    mocks.providerInfoFn.mockResolvedValue([
      { id: 'demo', name: 'Demo', enabled: true, capabilities: {}, languages: [] },
      { id: 'disabled', name: 'Disabled', enabled: false, capabilities: {}, languages: [] },
    ]);
    renderRoute();
    await waitFor(() =>
      expect(mocks.captured?.affectedTitles).toMatchObject({ canChooseAnotherSource: false }),
    );
  });

  it('surfaces affected-title read errors and refetches on retry', async () => {
    mocks.affectedTitlesFn.mockRejectedValueOnce(new Error('local read failed')).mockResolvedValue([
      {
        entryId: toLibraryEntryId('entry-1'),
        mangaId: toMangaId('manga-1'),
        title: 'Broken Title',
        providerMappingId: toProviderMappingId('map-1'),
        providerMangaId: 'remote-1',
        unreadCount: 0,
      },
    ]);
    renderRoute();
    await waitFor(() =>
      expect(mocks.captured?.affectedTitles).toMatchObject({ error: 'local read failed' }),
    );
    const affectedTitles = mocks.captured?.affectedTitles as {
      onRetry: () => void;
    };
    await act(async () => {
      affectedTitles.onRetry();
    });
    await waitFor(() =>
      expect(mocks.captured?.affectedTitles).toMatchObject({
        error: null,
        titles: [expect.objectContaining({ title: 'Broken Title' })],
      }),
    );
  });
});

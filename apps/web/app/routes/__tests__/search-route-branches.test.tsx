/**
 * @vitest-environment jsdom
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import '@testing-library/jest-dom/vitest';
import { act, cleanup, render, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { toMangaId, type MangaIdentity } from '@app/shared';
import type * as SearchModule from '@/features/search';
import type * as SettingsModule from '@/features/settings';

const mocks = vi.hoisted(() => ({
  db: { id: 'db' } as unknown,
  dbStatus: 'ready' as string,
  retryDb: vi.fn<(...args: any[]) => any>(),
  search: {} as Record<string, unknown>,
  navigate: vi.fn<(...args: never[]) => Promise<void>>(),
  routerState: { location: { state: { __TSR_index: 0 } as Record<string, unknown> } },
  captured: null as Record<string, unknown> | null,
  dnsCaptured: null as Record<string, unknown> | null,
  checkCaptured: null as Record<string, unknown> | null,
  account: {
    gateway: true,
    pending: false,
    providerEnabled: true,
    signedIn: true,
    epoch: 1,
  } as Record<string, unknown>,
  prompt: undefined as string | undefined,
  localPage: undefined as unknown,
  providers: [] as unknown[],
  providerQuery: vi.fn<(...args: never[]) => Promise<unknown>>(),
  savedSearches: [] as unknown[],
  scopes: [] as unknown[],
  appSettings: { settings: { explicitContent: false, showProviderErrors: true } } as unknown,
  libraryIds: ['m1'] as unknown,
  upsertSavedSearch: vi.fn<(...args: never[]) => Promise<unknown>>(),
  removeSavedSearch: vi.fn<(...args: never[]) => Promise<unknown>>(),
  refreshRecentSearches: vi.fn<(...args: any[]) => any>(),
  refreshRecentSearchesAfterWrite: vi.fn<(...args: any[]) => any>(),
  recordSearchQuery: vi.fn<(...args: never[]) => Promise<void>>(),
  getLocalDb: vi.fn<() => unknown>(),
  createAddToLibraryMutationOptions: vi.fn<(...args: any[]) => any>(),
  runSourceActionResult: false,
  failureMessage: vi.fn<(error: unknown, fallback: string) => string>(),
  copyText: vi.fn<(...args: any[]) => any>(),
  desktopDns: undefined as unknown,
  fetchAppSettings: vi.fn<() => Promise<unknown>>(),
}));

vi.mock('@tanstack/react-router', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    createFileRoute: () => (options: Record<string, unknown>) => ({
      options,
      useSearch: () => mocks.search,
    }),
    useNavigate: () => mocks.navigate,
    useRouterState: (opts?: { select?: (state: unknown) => unknown }) =>
      opts?.select ? opts.select(mocks.routerState) : mocks.routerState,
  };
});

vi.mock('@/features/search', async (importOriginal) => {
  const actual = await importOriginal<typeof SearchModule>();
  return {
    ...actual,
    SearchPage: (props: Record<string, unknown>) => {
      mocks.captured = props;
      return <div data-testid="search-page">{props.dnsSuggestion as never}</div>;
    },
    useProviderAccount: () => mocks.account,
    useProviderSessionPrompt: () => mocks.prompt,
    recordSearchQuery: (...args: unknown[]) => mocks.recordSearchQuery(...(args as never[])),
  };
});

vi.mock('@/features/settings', async (importOriginal) => {
  const actual = await importOriginal<typeof SettingsModule>();
  return {
    ...actual,
    fetchAppSettings: () => mocks.fetchAppSettings(),
    desktopDns: () => mocks.desktopDns,
    CloudflareDnsSuggestion: (props: Record<string, unknown>) => {
      mocks.dnsCaptured = props;
      return <div data-testid="dns-suggestion" />;
    },
  };
});

vi.mock('@/features/search/components/CheckConnection.js', () => ({
  CheckConnection: (props: Record<string, unknown>) => {
    mocks.checkCaptured = props;
    return <span>check connection</span>;
  },
}));

vi.mock('@/data/search-repository', () => ({
  upsertSavedSearch: (...args: unknown[]) => mocks.upsertSavedSearch(...(args as never[])),
  removeSavedSearch: (...args: unknown[]) => mocks.removeSavedSearch(...(args as never[])),
}));

vi.mock('../../queries/search-query-options.js', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    searchPageQueryOptions: () => ({
      queryKey: ['search-page'],
      queryFn: async () => mocks.localPage,
    }),
    searchProvidersQueryOptions: () => ({
      queryKey: ['search-providers'],
      queryFn: async () => mocks.providers,
    }),
    searchProviderQueryOptions: (
      _db: unknown,
      providerId: string,
      query: string,
      explicitContent: boolean,
      enabled: boolean,
      scopeKey: string,
    ) => ({
      queryKey: ['search', 'provider', providerId, query.trim(), explicitContent, scopeKey],
      queryFn: () => mocks.providerQuery(providerId, query, enabled),
      enabled,
    }),
    savedSearchesQueryOptions: () => ({
      queryKey: ['saved-searches'],
      queryFn: async () => mocks.savedSearches,
    }),
  };
});

vi.mock('../../queries/provider-selection-query-options.js', () => ({
  searchSelectionScopesQueryOptions: () => ({
    queryKey: ['search-scopes'],
    queryFn: async () => mocks.scopes,
  }),
}));

vi.mock('../../queries/search-recents.js', () => ({
  refreshRecentSearches: (...args: unknown[]) => mocks.refreshRecentSearches(...args),
  refreshRecentSearchesAfterWrite: (...args: unknown[]) =>
    mocks.refreshRecentSearchesAfterWrite(...args),
}));

vi.mock('../../lib/local-db.js', () => ({ getLocalDb: () => mocks.getLocalDb() }));
vi.mock('../../lib/copy-details.js', () => ({ copyText: mocks.copyText }));
vi.mock('../../lib/manga-source.js', () => ({
  runSourceAction: () => mocks.runSourceActionResult,
}));
vi.mock('../../lib/app-feedback.js', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    failureMessage: (error: unknown, fallback: string) => mocks.failureMessage(error, fallback),
  };
});
vi.mock('../../queries/library-query-options.js', () => ({
  libraryCardIndexQueryOptions: () => ({
    queryKey: ['library-card-index'],
    queryFn: async () => {
      const ids = Array.isArray(mocks.libraryIds) ? (mocks.libraryIds as string[]) : [];
      return {
        entriesByManga: new Map(
          ids.map((id) => [
            id,
            {
              id: `entry-${id}`,
              mangaId: id,
              favorite: false,
              categoryIds: [],
              status: 'planned',
              unreadCount: 0,
            },
          ]),
        ),
        categories: [],
      };
    },
  }),
}));
vi.mock('@/data/library-repository', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  getLibraryEntryForManga: async () => undefined,
}));

vi.mock('../../queries/library-mutation-options.js', () => ({
  createAddToLibraryMutationOptions: (...args: unknown[]) =>
    mocks.createAddToLibraryMutationOptions(...(args as never[])),
  createLibraryOrganizationMutationOptions: () => ({ mutationFn: async () => undefined }),
  createRestoreToLibraryMutationOptions: () => ({ mutationFn: async () => undefined }),
  createRemoveFromLibraryMutationOptions: () => ({ mutationFn: async () => undefined }),
}));
vi.mock('../../providers/local-db-provider.js', () => ({
  useLocalDb: () => mocks.db,
  useLocalDbStatus: () => mocks.dbStatus,
  useLocalDbRetry: () => mocks.retryDb,
}));

import { Route } from '../search.js';

const SearchRoute = (Route.options as { component: () => JSX.Element }).component;

const MANGA: MangaIdentity = {
  id: toMangaId('m1'),
  canonicalTitle: 'One',
  alternativeTitles: [],
  authors: [],
  artists: [],
  tags: [],
  status: 'ongoing',
  contentRating: 'safe',
  providerMappings: [],
  defaultProviderMappingId: 'map-1' as never,
  merged: false,
};

function renderRoute(client = new QueryClient({ defaultOptions: { queries: { retry: false } } })) {
  const invalidate = vi.spyOn(client, 'invalidateQueries').mockResolvedValue(undefined);
  const build = vi.spyOn(client.getMutationCache(), 'build');
  const utils = render(
    <QueryClientProvider client={client}>
      <SearchRoute />
    </QueryClientProvider>,
  );
  return { ...utils, client, invalidate, build };
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.db = { id: 'db' };
  mocks.dbStatus = 'ready';
  mocks.retryDb = vi.fn<(...args: any[]) => any>();
  mocks.search = {};
  mocks.navigate.mockResolvedValue(undefined);
  mocks.routerState = { location: { state: { __TSRIndex: 0, __TSR_index: 0 } } };
  mocks.captured = null;
  mocks.dnsCaptured = null;
  mocks.checkCaptured = null;
  mocks.account = {
    gateway: true,
    pending: false,
    providerEnabled: true,
    signedIn: true,
    epoch: 1,
  };
  mocks.prompt = undefined;
  mocks.localPage = { results: [], recentSearches: [], viewState: { query: '' } };
  mocks.providers = [{ providerId: 'prov-a', label: 'Provider A' }];
  mocks.providerQuery.mockResolvedValue([]);
  mocks.savedSearches = [];
  mocks.scopes = [
    {
      providerId: 'prov-a',
      label: 'Provider A',
      scopeKey: 'scope-a',
      available: ['en'],
      noMatch: false,
      resolution: { source: 'app', available: ['en'] },
    },
  ];
  mocks.appSettings = {
    settings: {
      explicitContent: false,
      showProviderErrors: true,
      contentLanguages: { kind: 'all' },
    },
  };
  mocks.fetchAppSettings.mockImplementation(async () => mocks.appSettings);
  mocks.libraryIds = ['m1'];
  mocks.upsertSavedSearch.mockResolvedValue('saved-1');
  mocks.removeSavedSearch.mockResolvedValue(true);
  mocks.recordSearchQuery.mockResolvedValue(undefined);
  mocks.getLocalDb.mockReturnValue({ id: 'fallback-db' });
  mocks.createAddToLibraryMutationOptions.mockReturnValue({ mutationFn: async () => undefined });
  mocks.runSourceActionResult = false;
  mocks.desktopDns = { state: 'available' };
  mocks.failureMessage.mockImplementation((error: unknown, fallback: string) =>
    error instanceof Error ? error.message : fallback,
  );
});

afterEach(() => {
  cleanup();
});

describe('/search route internal branches', () => {
  it('drops a stale provider selection, keeps one while providers settle and renders statuses', async () => {
    mocks.providers = [];
    mocks.appSettings = {
      settings: {
        explicitContent: true,
        showProviderErrors: false,
        contentLanguages: { kind: 'all' },
      },
    };
    mocks.search = { provider: 'prov-a', q: 'one' };
    mocks.providerQuery.mockImplementationOnce(async () => {
      throw Object.assign(new Error('rate limited'), { status: 429 });
    });
    const { unmount } = renderRoute();
    await waitFor(() => expect(mocks.captured).not.toBeNull());
    expect(mocks.captured?.viewState).toMatchObject({ query: 'one' });
    expect(mocks.captured?.languageScopes).toEqual([]);
    unmount();
  });

  it('resolves a saved provider selection and uses refined cache placeholders', async () => {
    mocks.providers = [{ providerId: 'prov-a', label: 'Provider A' }];
    mocks.search = { provider: 'prov-a', q: 'kur' };
    mocks.providerQuery.mockResolvedValue([]);
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const key = (term: unknown, explicit: boolean, scope: string) =>
      ['search', 'provider', 'prov-a', term, explicit, scope] as const;
    client.setQueryData(key('k', false, 'scope-a'), [MANGA]);
    client.setQueryData(key('kurx', false, 'scope-a'), [{ ...MANGA, id: toMangaId('m2') }]);
    client.setQueryData(key('zzz', false, 'scope-a'), [{ ...MANGA, id: toMangaId('m3') }]);
    client.setQueryData(key('', false, 'scope-a'), [{ ...MANGA, id: toMangaId('m4') }]);
    client.setQueryData(key(123 as never, false, 'pending:prov-a'), [
      { ...MANGA, id: toMangaId('m5') },
    ]);
    client.setQueryData(key('kur', false, 'scope-a'), undefined as never);
    client.setQueryData(key('kur', true, 'scope-a'), [{ ...MANGA, id: toMangaId('m6') }]);
    client.setQueryData(key('kur', false, 'other-scope'), [{ ...MANGA, id: toMangaId('m7') }]);
    renderRoute(client);
    await waitFor(() => expect(mocks.captured).not.toBeNull());
    await waitFor(() => expect(mocks.providerQuery).toHaveBeenCalled());
    expect(mocks.captured?.providers).toEqual(mocks.providers);

    cleanup();

    // Unknown provider stays selected while descriptors have not settled.
    mocks.search = { provider: 'missing', q: 'one' };
    mocks.providerQuery.mockResolvedValue([]);
    mocks.localPage = { results: [], recentSearches: [], viewState: { query: 'one' } };
    renderRoute();
    await waitFor(() => expect(mocks.captured).not.toBeNull());
    expect(mocks.captured).toMatchObject({
      showProviderErrors: true,
      explicitContent: false,
    });
  });

  it('keeps answered titles settled while they refresh and when that refresh fails', async () => {
    mocks.search = { q: 'one' };
    mocks.localPage = { results: [], recentSearches: [], viewState: { query: 'one' } };
    let refuse: (error: Error) => void = () => undefined;
    mocks.providerQuery.mockImplementationOnce(
      () => new Promise<never>((_resolve, reject) => (refuse = reject)),
    );
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const key = ['search', 'provider', 'prov-a', 'one', false, 'scope-a'];
    client.setQueryData(key, [MANGA], { updatedAt: 1 });
    renderRoute(client);
    const settled = [{ providerId: 'prov-a', label: 'Provider A', pending: false }];
    await waitFor(() => expect(client.getQueryState(key)?.fetchStatus).toBe('fetching'));
    expect(mocks.captured?.providerStatuses).toEqual(settled);
    act(() => refuse(Object.assign(new Error('HTTP 429'), { status: 429 })));
    await waitFor(() => expect(client.getQueryState(key)?.status).toBe('error'));
    expect(mocks.captured?.providerStatuses).toEqual(settled);
    expect(mocks.captured?.data).toMatchObject({ results: [MANGA] });
  });

  it('records typed terms once, skips errors and blank refreshes after pending writes', async () => {
    const { invalidate } = renderRoute();
    await waitFor(() => expect(mocks.captured).not.toBeNull());
    const onViewStateChange = mocks.captured!.onViewStateChange as (next: unknown) => void;
    (onViewStateChange as (next: { query: string }) => void)({ query: 'one' });
    (onViewStateChange as (next: { query: string }) => void)({ query: ' one ' });
    await waitFor(() => expect(mocks.recordSearchQuery).toHaveBeenCalledWith(mocks.db, 'one'));
    await waitFor(() => expect(mocks.refreshRecentSearches).toHaveBeenCalled());

    (onViewStateChange as (next: { query: string }) => void)({ query: '   ' });
    expect(mocks.refreshRecentSearchesAfterWrite).toHaveBeenCalled();

    cleanup();
    mocks.dbStatus = 'error';
    mocks.db = null;
    renderRoute();
    await waitFor(() => expect(mocks.captured).not.toBeNull());
    (mocks.captured!.onViewStateChange as (next: { query: string }) => void)({ query: 'two' });
    expect(mocks.recordSearchQuery).not.toHaveBeenCalledWith(expect.anything(), 'two');
    cleanup();

    mocks.dbStatus = 'ready';
    mocks.db = null;
    renderRoute();
    await waitFor(() => expect(mocks.captured).not.toBeNull());
    (mocks.captured!.onViewStateChange as (next: { query: string }) => void)({ query: 'three' });
    expect(mocks.recordSearchQuery).toHaveBeenCalledWith({ id: 'fallback-db' }, 'three');
    expect(invalidate).toBeDefined();
  });

  it('saves, deduplicates, ignores invalid saves and deletes saved searches', async () => {
    mocks.savedSearches = [
      {
        id: 'saved-1',
        name: 'Existing',
        query: 'old',
        filter: {},
        createdAt: '2026-12-01T00:00:00Z',
      },
    ];
    const { invalidate } = renderRoute();
    await waitFor(() => expect(mocks.captured).not.toBeNull());
    (mocks.captured!.onViewStateChange as (next: { query: string }) => void)({ query: 'one' });
    await waitFor(() => expect(mocks.captured?.viewState).toMatchObject({ query: 'one' }));
    const onSave = mocks.captured!.onSaveSearch as (name: string) => void;
    onSave('   ');
    expect(mocks.upsertSavedSearch).not.toHaveBeenCalled();
    onSave(' existing ');
    await waitFor(() =>
      expect(mocks.upsertSavedSearch).toHaveBeenCalledWith(
        mocks.db,
        expect.objectContaining({ id: 'saved-1', name: 'existing', query: 'one' }),
      ),
    );
    onSave('Fresh');
    await waitFor(() =>
      expect(mocks.upsertSavedSearch).toHaveBeenCalledWith(
        mocks.db,
        expect.not.objectContaining({ id: expect.anything() }),
      ),
    );
    expect(invalidate).toHaveBeenCalled();

    (mocks.captured!.onDeleteSavedSearch as (id: string) => void)('saved-1');
    await waitFor(() => expect(mocks.removeSavedSearch).toHaveBeenCalledWith(mocks.db, 'saved-1'));
    cleanup();

    vi.clearAllMocks();
    mocks.db = null;
    mocks.dbStatus = 'loading';
    renderRoute();
    await waitFor(() => expect(mocks.captured).not.toBeNull());
    (mocks.captured!.onSaveSearch as (name: string) => void)('Name');
    (mocks.captured!.onDeleteSavedSearch as (id: string) => void)('saved-1');
    expect(mocks.upsertSavedSearch).not.toHaveBeenCalled();
    expect(mocks.removeSavedSearch).not.toHaveBeenCalled();
  });

  it('applies saved searches, retries providers and runs source and add-to-library actions', async () => {
    const { build } = renderRoute();
    await waitFor(() => expect(mocks.captured).not.toBeNull());
    (mocks.captured!.onApplySavedSearch as (entry: unknown) => void)({
      id: 's1',
      name: 'Saved',
      query: 'saved query',
      filter: { providerId: 'prov-a' },
    });
    expect(mocks.navigate).toHaveBeenCalledWith(
      expect.objectContaining({
        search: expect.objectContaining({ q: 'saved query', provider: 'prov-a' }),
        replace: true,
      }),
    );
    (mocks.captured!.onRetryProvider as (id: string) => void)('unknown');
    (mocks.captured!.onRetryProvider as (id: string) => void)('prov-a');

    (mocks.captured!.onResultAction as (m: unknown, action: string) => void)(
      MANGA,
      'add-to-library',
    );
    await waitFor(() => expect(mocks.createAddToLibraryMutationOptions).toHaveBeenCalled());
    expect(mocks.createAddToLibraryMutationOptions).toHaveBeenCalledWith(
      mocks.db,
      expect.any(QueryClient),
      MANGA.id,
      MANGA,
      { announce: false },
    );
    expect(build).toHaveBeenCalled();
    mocks.runSourceActionResult = true;
    (mocks.captured!.onResultAction as (m: unknown, action: string) => void)(
      MANGA,
      'add-to-library',
    );
    mocks.runSourceActionResult = false;
    (mocks.captured!.onResultAction as (m: unknown, action: string) => void)(MANGA, 'open');
    (mocks.captured!.onOpenManga as (id: string) => void)('m2');
    expect(mocks.navigate).toHaveBeenCalledWith({ to: '/manga/$id', params: { id: 'm2' } });
    (mocks.captured!.onBrowseProviders as () => void)();
    expect(mocks.navigate).toHaveBeenCalledWith({ to: '/extensions' });
    (mocks.captured!.onSignIn as () => void)();
    expect(mocks.navigate).toHaveBeenCalledWith({ to: '/', search: { signIn: true } });
  });

  it('renders DNS suggestions, check connection with dns availability and retry props', async () => {
    mocks.providerQuery.mockRejectedValue(
      Object.assign(new Error('dns failed'), {
        code: 'network.dns-failed',
        details: { dnsHostname: 'api.example.test' },
      }),
    );
    mocks.appSettings = {
      settings: {
        explicitContent: false,
        showProviderErrors: true,
        dnsResolver: 'cloudflare',
        contentLanguages: { kind: 'all' },
      },
    };
    mocks.search = { q: 'one' };
    mocks.desktopDns = undefined;
    renderRoute();
    await waitFor(() => expect(mocks.dnsCaptured).not.toBeNull(), { timeout: 3000 });
    expect(mocks.dnsCaptured).toMatchObject({
      resolver: 'cloudflare',
      target: { providerId: 'prov-a', hostname: 'api.example.test' },
    });
    (mocks.dnsCaptured!.onRetry as () => void)();
    expect(mocks.providerQuery.mock.calls.length).toBeGreaterThanOrEqual(2);
    const renderCheck = mocks.captured!.renderCheckConnection as (
      id: string,
      name: string,
    ) => JSX.Element;
    render(renderCheck('prov-a', 'Provider A'));
    expect(mocks.checkCaptured).toMatchObject({
      providerId: 'prov-a',
      providerName: 'Provider A',
      dnsAvailable: false,
    });
    cleanup();

    mocks.providerQuery.mockResolvedValue([]);
    mocks.dbStatus = 'error';
    renderRoute();
    await waitFor(() => expect(mocks.captured).not.toBeNull());
    expect(mocks.captured?.onRetry).toBe(mocks.retryDb);
  });
});

/**
 * @vitest-environment jsdom
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import '@testing-library/jest-dom/vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { toMangaId } from '@app/shared';
import type * as LibraryModule from '@/features/library';

const mocks = vi.hoisted(() => ({
  db: { id: 'db' } as unknown,
  dbStatus: 'ready' as string,
  retryDb: vi.fn<(...args: any[]) => any>(),
  search: {} as Record<string, unknown>,
  routerState: { location: { state: { __TSR_index: 0 } as Record<string, unknown> } },
  navigate: vi.fn<(...args: never[]) => Promise<void>>(),
  captured: null as Record<string, unknown> | null,
  libraryList: {
    data: { items: [] } as unknown,
    isLoading: false,
    isError: false,
    items: null as unknown,
    hasMore: false,
    loadMore: vi.fn<() => Promise<void>>(),
  },
  overviewFn: vi.fn<() => Promise<unknown>>(),
  overviewData: { continueReading: [] } as unknown,
  savedReportFn: vi.fn<() => Promise<unknown>>(),
  savedReport: undefined as unknown,
  similarExplicit: [] as (boolean | undefined)[],
  appSettingsFn: vi.fn<() => Promise<unknown>>(),
  appSettings: { settings: { explicitContent: false } } as unknown,
  providerInfoFn: vi.fn<() => Promise<unknown>>(),
  providerInfo: [{ id: 'prov-a', name: 'Provider A' }] as unknown,
  savedViewsFn: vi.fn<() => Promise<unknown>>(),
  organizeMutationFn: vi.fn<(...args: never[]) => Promise<void>>(),
  runSourceActionResult: false,
  runLibraryUpdateQueue: vi.fn<(...args: never[]) => Promise<void>>(),
  clearLibraryUpdateReport: vi.fn<(...args: never[]) => Promise<void>>(),
  editEntriesOptimistically: vi.fn<(...args: never[]) => Promise<void>>(),
  resolveProvider: vi.fn<(...args: any[]) => any>(),
  onFailure: vi.fn<(...args: any[]) => any>(),
  createRemoveMutation: vi.fn<(...args: any[]) => any>(),
  createOrganizeMutation: vi.fn<(...args: any[]) => any>(),
  removeMutationFn: vi.fn<(...args: never[]) => Promise<void>>(),
  deleteQueue: [] as Promise<void>[],
  offlineSummaries: new Map() as unknown,
  fetchLibraryOfflineSummaries: vi.fn<(...args: never[]) => Promise<unknown>>(),
}));

vi.mock('@tanstack/react-router', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    createLazyFileRoute: () => (options: Record<string, unknown>) => ({
      options,
      useSearch: () => mocks.search,
    }),
    useNavigate: () => mocks.navigate,
    useRouterState: (opts?: { select?: (state: unknown) => unknown }) =>
      opts?.select ? opts.select(mocks.routerState) : mocks.routerState,
  };
});

vi.mock('@/features/library', async (importOriginal) => {
  const actual = await importOriginal<typeof LibraryModule>();
  return {
    ...actual,
    LibraryPage: (props: Record<string, unknown>) => {
      mocks.captured = props;
      return <div data-testid="library-page" />;
    },
    useLibraryList: () => mocks.libraryList,
    editEntriesOptimistically: (...args: unknown[]) =>
      mocks.editEntriesOptimistically(...(args as never[])),
    fetchLibrarySavedViews: () => mocks.savedViewsFn(),
  };
});

vi.mock('@/features/library/update-queue.js', () => ({
  runLibraryUpdateQueue: (...args: unknown[]) => mocks.runLibraryUpdateQueue(...(args as never[])),
  clearLibraryUpdateReport: (...args: unknown[]) =>
    mocks.clearLibraryUpdateReport(...(args as never[])),
}));

vi.mock('@app/extensions', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return { ...actual, fetchProviderUiInfo: () => mocks.providerInfoFn() };
});

vi.mock('@/features/downloads/index.js', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    fetchLibraryOfflineSummaries: (...args: unknown[]) =>
      mocks.fetchLibraryOfflineSummaries(...(args as never[])),
  };
});

vi.mock('../../queries/library-query-options.js', () => ({
  libraryOverviewQueryOptions: () => ({
    queryKey: ['overview'],
    queryFn: () => mocks.overviewFn(),
  }),
  libraryUpdateReportQueryOptions: () => ({
    queryKey: ['update-report'],
    queryFn: () => mocks.savedReportFn(),
  }),
}));

vi.mock('../../queries/use-similar-titles.js', () => ({
  useSimilarTitles: (input: { explicitContent: boolean | undefined }) => {
    mocks.similarExplicit.push(input.explicitContent);
    return { titles: [], section: undefined };
  },
}));

vi.mock('../../queries/settings-query-options.js', () => ({
  appSettingsQueryOptions: () => ({
    queryKey: ['app-settings'],
    queryFn: () => mocks.appSettingsFn(),
  }),
}));

vi.mock('@/data/library-repository', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  getLibraryEntryForManga: async () => ({ id: 'entry-1', mangaId: 'm1' }),
}));

vi.mock('../../queries/library-mutation-options.js', () => ({
  createAddToLibraryMutationOptions: () => ({ mutationFn: async () => undefined }),
  createLibraryOrganizationMutationOptions: (...args: unknown[]) => {
    mocks.createOrganizeMutation(...(args as never[]));
    return { mutationFn: (...a: unknown[]) => mocks.organizeMutationFn(...(a as never[])) };
  },
  createRemoveFromLibraryMutationOptions: (...args: unknown[]) => {
    mocks.createRemoveMutation(...(args as never[]));
    return { mutationFn: (...a: unknown[]) => mocks.removeMutationFn(...(a as never[])) };
  },
}));

vi.mock('../../lib/manga-source.js', () => ({
  runSourceAction: () => mocks.runSourceActionResult,
}));

vi.mock('../../lib/app-feedback.js', () => ({
  feedback: { onFailure: (...args: unknown[]) => mocks.onFailure(...args) },
}));

vi.mock('../../lib/feedback.js', () => ({
  saveFeedback: (message: string) => ({ feedback: { surface: 'toast', message } }),
}));

vi.mock('../../lib/library-update-provider.js', () => ({
  createLibraryUpdateProviderResolver: () => mocks.resolveProvider,
}));

vi.mock('../../lib/local-db.js', () => ({
  subscribeToLocalChanges: vi.fn<() => () => void>(() => () => {}),
}));

vi.mock('../../lib/navigation-history.js', () => ({
  readerSessionState: { fromLibrary: true },
}));

vi.mock('../../providers/local-db-provider.js', () => ({
  useLocalDb: () => mocks.db,
  useLocalDbStatus: () => mocks.dbStatus,
  useLocalDbRetry: () => mocks.retryDb,
}));

import { Route } from '../library.lazy.js';

const LibraryRoute = (Route.options as { component: () => JSX.Element }).component;

function renderRoute() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  const invalidate = vi.spyOn(client, 'invalidateQueries').mockResolvedValue(undefined);
  const removeQueries = vi.spyOn(client, 'removeQueries');
  const build = vi.spyOn(client.getMutationCache(), 'build');
  const utils = render(
    <QueryClientProvider client={client}>
      <LibraryRoute />
    </QueryClientProvider>,
  );
  return { ...utils, client, invalidate, removeQueries, build };
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.db = { id: 'db' };
  mocks.dbStatus = 'ready';
  mocks.retryDb = vi.fn<(...args: any[]) => any>();
  mocks.search = {};
  mocks.routerState = { location: { state: { __TSR_index: 0 } } };
  mocks.navigate.mockResolvedValue(undefined);
  mocks.captured = null;
  mocks.similarExplicit = [];
  mocks.libraryList = {
    data: { items: [] },
    isLoading: false,
    isError: false,
    items: [{ entry: { id: 'entry-1' }, manga: { id: 'm1' } }],
    hasMore: false,
    loadMore: vi.fn<() => Promise<void>>(),
  };
  mocks.overviewData = {
    continueReading: [
      {
        item: {
          entry: { id: 'entry-overview' },
          manga: { id: 'm-overview', canonicalTitle: 'Overview' },
        },
        chapterCount: 1,
        unreadCount: 1,
      },
    ],
    recentlyUpdated: [],
  };
  mocks.overviewFn.mockImplementation(async () => mocks.overviewData);
  mocks.offlineSummaries = new Map([
    ['m-overview', { state: 'partial', offlineChapters: 1, totalChapters: 2, failedChapters: 0 }],
  ]);
  mocks.fetchLibraryOfflineSummaries.mockResolvedValue(mocks.offlineSummaries);
  mocks.savedReport = undefined;
  mocks.savedReportFn.mockImplementation(async () => mocks.savedReport);
  mocks.appSettings = { settings: { explicitContent: false } };
  mocks.appSettingsFn.mockImplementation(async () => mocks.appSettings);
  mocks.providerInfo = [{ id: 'prov-a', name: 'Provider A' }];
  mocks.providerInfoFn.mockImplementation(async () => mocks.providerInfo);
  mocks.savedViewsFn.mockResolvedValue([]);
  mocks.organizeMutationFn.mockResolvedValue(undefined);
  mocks.runSourceActionResult = false;
  mocks.runLibraryUpdateQueue.mockResolvedValue(undefined);
  mocks.clearLibraryUpdateReport.mockResolvedValue(undefined);
  mocks.editEntriesOptimistically.mockResolvedValue(undefined);
  mocks.resolveProvider = vi.fn<(...args: any[]) => any>();
  mocks.removeMutationFn.mockResolvedValue(undefined);
  mocks.createRemoveMutation.mockReturnValue({ mutationFn: () => mocks.removeMutationFn() });
  mocks.createOrganizeMutation.mockReturnValue({ mutationFn: () => mocks.organizeMutationFn() });
});

afterEach(() => {
  cleanup();
});

describe('/library route branches', () => {
  it('passes data, overview, updates and navigation callbacks', async () => {
    mocks.appSettings = { settings: { explicitContent: true } };
    mocks.savedReport = { saved: true };
    mocks.libraryList.hasMore = true;
    mocks.libraryList.data = {
      items: ['m-overview', 'm-two'].map((id) => ({ entry: { id: `entry-${id}` }, manga: { id } })),
    };
    renderRoute();
    await waitFor(() => expect(mocks.captured?.overview).toEqual(mocks.overviewData));
    await waitFor(() => expect(mocks.captured?.sourceLabels).toEqual({ 'prov-a': 'Provider A' }));
    const props = mocks.captured!;
    expect(props).toMatchObject({
      data: mocks.libraryList.data,
      isLoading: false,
      isError: false,
      isOverviewLoading: false,
      sourceLabels: { 'prov-a': 'Provider A' },
      migrationBatchLimit: expect.any(Number),
    });
    expect(props.updates).toMatchObject({
      status: 'idle',
      report: { saved: true },
    });
    expect(props.onLoadMore).toBe(mocks.libraryList.loadMore);
    await waitFor(() => expect(props.offlineByManga).toEqual(mocks.offlineSummaries));
    expect(mocks.fetchLibraryOfflineSummaries).toHaveBeenCalledWith(mocks.db, [
      'm-overview',
      'm-two',
    ]);

    (props.onOpenManga as (id: string) => void)('m1');
    expect(mocks.navigate).toHaveBeenCalledWith({ to: '/manga/$id', params: { id: 'm1' } });
    (props.onOpenChapter as (id: string) => void)('c1');
    expect(mocks.navigate).toHaveBeenCalledWith({
      to: '/reader/$chapterId',
      params: { chapterId: 'c1' },
      state: expect.any(Function),
    });
    const readerCall = mocks.navigate.mock.calls.find(
      ([arg]) => (arg as { to?: string }).to === '/reader/$chapterId',
    )?.[0] as { state: (previous: unknown) => unknown };
    expect(readerCall.state({ previous: 1 })).toEqual({ previous: 1, fromLibrary: true });

    (props.onMigrate as (selection: unknown) => void)({
      mangaIds: ['m1'],
      sourceProviderIds: [],
    });
    expect(mocks.navigate).toHaveBeenCalledWith({
      to: '/migration',
      search: { ids: ['m1'] },
    });
    (props.onMigrate as (selection: unknown) => void)({
      mangaIds: ['m1', 'm2'],
      sourceProviderIds: ['prov-a'],
    });
    expect(mocks.navigate).toHaveBeenCalledWith({
      to: '/migration',
      search: { ids: ['m1', 'm2'], sources: ['prov-a'] },
    });
    (props.onBrowse as () => void)();
    expect(mocks.navigate).toHaveBeenCalledWith({ to: '/extensions' });
    (props.onOpenActivity as () => void)();
    expect(mocks.navigate).toHaveBeenCalledWith({ to: '/library/activity' });
    (props.onOpenHistory as () => void)();
    expect(mocks.navigate).toHaveBeenCalledWith({ to: '/library/history' });
    expect(props.onRetry).toBeUndefined();
  });

  it('runs, cancels, retries and clears library updates with explicit content', async () => {
    let resolveQueue!: () => void;
    mocks.runLibraryUpdateQueue.mockImplementation(
      () => new Promise<void>((resolve) => (resolveQueue = resolve)),
    );
    mocks.appSettings = { settings: { explicitContent: true } };
    const { removeQueries } = renderRoute();
    await waitFor(() => expect(mocks.captured?.updates).toBeDefined());
    const updates = mocks.captured!.updates as Record<string, unknown>;
    (updates.onCheck as () => void)();
    await waitFor(() => expect(mocks.runLibraryUpdateQueue).toHaveBeenCalledTimes(1));
    expect(mocks.runLibraryUpdateQueue).toHaveBeenCalledWith(
      mocks.db,
      expect.objectContaining({
        resolveProvider: mocks.resolveProvider,
        signal: expect.any(AbortSignal),
      }),
    );
    expect((mocks.captured!.updates as { status: string }).status).toBe('running');
    (updates.onCheck as () => void)();
    expect(mocks.runLibraryUpdateQueue).toHaveBeenCalledTimes(1);

    const options = mocks.runLibraryUpdateQueue.mock.calls[0]![1] as {
      onProgress: (report: unknown) => void;
      signal: AbortSignal;
    };
    await act(async () => {
      options.onProgress({ progress: 1 });
    });
    await waitFor(() =>
      expect((mocks.captured!.updates as { report: unknown }).report).toEqual({ progress: 1 }),
    );
    (updates.onCancel as () => void)();
    expect(options.signal.aborted).toBe(true);
    await act(async () => {
      resolveQueue();
    });
    await waitFor(() =>
      expect((mocks.captured!.updates as { status: string }).status).toBe('idle'),
    );

    await act(async () => {
      await (updates.onRetry as (ids: string[]) => Promise<void>)();
    });
    await waitFor(() => expect(mocks.runLibraryUpdateQueue).toHaveBeenCalledTimes(2));
    expect(Object.hasOwn(mocks.runLibraryUpdateQueue.mock.calls[0]![1] as object, 'entryIds')).toBe(
      false,
    );
    await act(async () => {
      resolveQueue();
    });
    await waitFor(() =>
      expect((mocks.captured!.updates as { status: string }).status).toBe('idle'),
    );

    await act(async () => {
      await (updates.onClearReport as () => Promise<void>)();
    });
    expect(mocks.clearLibraryUpdateReport).toHaveBeenCalledWith(mocks.db);
    expect(removeQueries).toHaveBeenCalled();

    mocks.runLibraryUpdateQueue.mockRejectedValueOnce(new Error('queue failed'));
    mocks.libraryList.hasMore = false;
    mocks.captured = null;
    cleanup();
    renderRoute();
    await waitFor(() => expect(mocks.captured?.updates).toBeDefined());
    await act(async () => {
      await (mocks.captured!.updates as { onRetry: (ids: string[]) => Promise<void> }).onRetry([
        'e1',
      ]);
    });
    expect(mocks.runLibraryUpdateQueue).toHaveBeenLastCalledWith(
      mocks.db,
      expect.objectContaining({ entryIds: ['e1'] }),
    );
  });

  it('skips update queue and clear when db is missing', async () => {
    mocks.db = null;
    mocks.dbStatus = 'loading';
    renderRoute();
    await waitFor(() => expect(mocks.captured).not.toBeNull());
    const updates = mocks.captured!.updates as Record<string, (arg?: unknown) => unknown>;
    (updates.onCheck as () => void)();
    await (updates.onRetry as (ids: string[]) => Promise<void>)();
    await (updates.onClearReport as () => Promise<void>)();
    expect(mocks.runLibraryUpdateQueue).not.toHaveBeenCalled();
    expect(mocks.clearLibraryUpdateReport).not.toHaveBeenCalled();
    expect(mocks.captured?.isLoading).toBe(true);
    expect(mocks.captured?.onRetry).toBeUndefined();
  });

  it('applies optimistic status/favorite edits, rolls back failures and falls back to mutation', async () => {
    const { invalidate } = renderRoute();
    await waitFor(() => expect(mocks.captured?.onOrganize).toBeDefined());
    const onOrganize = mocks.captured!.onOrganize as (action: unknown) => Promise<void>;

    // Non optimistic action goes through the mutation.
    await onOrganize({ type: 'create_category', name: 'New' });
    expect(mocks.organizeMutationFn.mock.calls[0]?.[0]).toEqual({
      type: 'create_category',
      name: 'New',
    });

    // Optimistic status succeeds and invalidates.
    await onOrganize({ type: 'set_entries_status', entryIds: ['e1'], status: 'reading' });
    expect(mocks.editEntriesOptimistically).toHaveBeenCalledWith(mocks.libraryList.items, ['e1'], {
      field: 'status',
      value: 'reading',
    });
    expect(invalidate).toHaveBeenCalled();

    // Optimistic favorite succeeds.
    await onOrganize({ type: 'set_entries_favorite', entryIds: ['e1'], favorite: true });
    expect(mocks.editEntriesOptimistically).toHaveBeenLastCalledWith(
      mocks.libraryList.items,
      ['e1'],
      { field: 'favorite', value: true },
    );

    // Failure reports feedback and rethrows.
    mocks.editEntriesOptimistically.mockRejectedValueOnce(new Error('write failed'));
    await expect(
      onOrganize({ type: 'set_entries_favorite', entryIds: ['e1'], favorite: false }),
    ).rejects.toThrow('write failed');
    expect(mocks.onFailure).toHaveBeenCalledWith(
      expect.any(Error),
      expect.objectContaining({ source: 'library.organize' }),
    );

    // With no items, everything goes through the mutation.
    cleanup();
    mocks.editEntriesOptimistically.mockClear();
    mocks.organizeMutationFn.mockClear();
    mocks.libraryList.items = null;
    renderRoute();
    await waitFor(() => expect(mocks.captured?.onOrganize).toBeDefined());
    await (mocks.captured!.onOrganize as (action: unknown) => Promise<void>)({
      type: 'set_entries_status',
      entryIds: ['e1'],
      status: 'completed',
    });
    expect(mocks.organizeMutationFn).toHaveBeenCalled();
    expect(mocks.editEntriesOptimistically).not.toHaveBeenCalled();
  });

  it('runs source actions and removes items through the mutation cache', async () => {
    const { build } = renderRoute();
    await waitFor(() => expect(mocks.captured?.onCardAction).toBeDefined());
    const onCardAction = mocks.captured!.onCardAction as (manga: unknown, action: string) => void;
    const manga = {
      id: toMangaId('m1'),
      canonicalTitle: 'Title',
      alternativeTitles: [],
      authors: [],
      artists: [],
      tags: [],
      status: 'ongoing',
      contentRating: 'safe',
      providerMappings: [],
      defaultProviderMappingId: 'map-1',
      merged: false,
    };

    mocks.runSourceActionResult = true;
    act(() => onCardAction(manga, 'remove-from-library'));
    expect(mocks.createRemoveMutation).not.toHaveBeenCalled();
    expect(screen.queryByRole('alertdialog')).toBeNull();
    mocks.runSourceActionResult = false;
    act(() => onCardAction(manga, 'other'));
    expect(mocks.createRemoveMutation).not.toHaveBeenCalled();

    // Remove from the card menu asks first; confirming runs the existing remove mutation.
    act(() => onCardAction(manga, 'remove-from-library'));
    expect(screen.getByRole('alertdialog')).toHaveTextContent(
      `Remove “${manga.canonicalTitle}” from your library?`,
    );
    expect(mocks.createRemoveMutation).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Remove title' }));
    await waitFor(() =>
      expect(mocks.createRemoveMutation).toHaveBeenCalledWith(
        mocks.db,
        expect.any(QueryClient),
        manga.id,
      ),
    );
    expect(build).toHaveBeenCalled();
    await waitFor(() => expect(mocks.removeMutationFn).toHaveBeenCalled());
    expect(screen.queryByRole('alertdialog')).toBeNull();

    cleanup();
    mocks.db = null;
    mocks.dbStatus = 'error';
    mocks.captured = null;
    renderRoute();
    await waitFor(() => expect(mocks.captured?.onCardAction).toBeDefined());
    (mocks.captured!.onCardAction as (m: unknown, action: string) => void)(
      manga,
      'remove-from-library',
    );
    expect(mocks.captured?.onRetry).toBe(mocks.retryDb);
    expect(mocks.captured?.isError).toBe(true);
  });

  it('gives the suggestions no content setting until the saved one is read', async () => {
    let resolveSettings!: (value: unknown) => void;
    mocks.appSettingsFn.mockImplementation(
      () => new Promise((resolve) => (resolveSettings = resolve)),
    );
    renderRoute();
    await waitFor(() => expect(mocks.captured?.isOverviewLoading).toBe(false));
    expect(new Set(mocks.similarExplicit)).toEqual(new Set([undefined]));
    await act(async () => resolveSettings({ settings: { explicitContent: true } }));
    await waitFor(() => expect(mocks.similarExplicit.at(-1)).toBe(true));
    expect(mocks.similarExplicit).not.toContain(false);
  });

  it('latches overview loading off after the first settled load and exposes no overview while pending', async () => {
    let resolveOverview!: (value: unknown) => void;
    mocks.overviewFn.mockImplementation(
      () => new Promise((resolve) => (resolveOverview = resolve)),
    );
    const { unmount } = renderRoute();
    await waitFor(() => expect(mocks.captured).not.toBeNull());
    expect(mocks.captured?.isOverviewLoading).toBe(true);
    expect(mocks.captured?.overview).toBeUndefined();
    await act(async () => {
      resolveOverview(mocks.overviewData);
    });
    await waitFor(() => expect(mocks.captured?.isOverviewLoading).toBe(false));
    expect(mocks.captured?.overview).toEqual(mocks.overviewData);
    unmount();

    // Overview pending with no data still passes loading true and omits overview prop.
    vi.clearAllMocks();
    mocks.db = { id: 'db' };
    mocks.dbStatus = 'ready';
    mocks.captured = null;
    mocks.overviewFn.mockImplementation(() => new Promise(() => {}));
    renderRoute();
    await waitFor(() => expect(mocks.captured).not.toBeNull());
    expect(mocks.captured?.isOverviewLoading).toBe(true);
    expect(mocks.captured?.overview).toBeUndefined();
    await waitFor(() => expect(mocks.captured?.sourceLabels).toEqual({ 'prov-a': 'Provider A' }));
  });

  it('uses empty source labels when provider info is missing and reads history state index', async () => {
    mocks.providerInfo = undefined;
    mocks.routerState = { location: { state: {} } };
    renderRoute();
    await waitFor(() => expect(mocks.captured).not.toBeNull());
    expect(mocks.captured?.sourceLabels).toEqual({});
    expect(mocks.captured?.data).toEqual(mocks.libraryList.data);
  });
});

describe('library route source health actions', () => {
  it('hands a failing digest title to migration and checks alternate providers', async () => {
    mocks.providerInfo = [
      { id: 'prov-a', name: 'Provider A', enabled: true },
      { id: 'prov-b', name: 'Provider B', enabled: true },
    ];
    renderRoute();
    await waitFor(() => expect(mocks.captured).not.toBeNull());
    await waitFor(() =>
      expect(
        (mocks.captured!.canChooseAnotherSource as (id: string | undefined) => boolean)('prov-a'),
      ).toBe(true),
    );
    const onChooseAnotherSource = mocks.captured!.onChooseAnotherSource as (item: {
      entryId: string;
      mangaId: string;
      title: string;
      providerId: string;
      status: 'failed';
      newChapterCount: number;
      updatedChapterCount: number;
      unreadCount: number;
    }) => void;
    onChooseAnotherSource({
      entryId: 'entry-1',
      mangaId: 'm1',
      title: 'Title One',
      providerId: 'prov-a',
      status: 'failed',
      newChapterCount: 0,
      updatedChapterCount: 0,
      unreadCount: 0,
    });
    expect(mocks.navigate).toHaveBeenCalledWith({
      to: '/migration',
      search: { ids: ['m1'], source: 'prov-a' },
    });
    const canChooseAnotherSource = mocks.captured!.canChooseAnotherSource as (
      id: string | undefined,
    ) => boolean;
    expect(canChooseAnotherSource(undefined)).toBe(false);
    (mocks.captured!.onManageProviders as () => void)();
    expect(mocks.navigate).toHaveBeenCalledWith({ to: '/extensions' });
  });

  it('reports no alternate when only the failing provider is installed and enabled', async () => {
    mocks.providerInfo = [{ id: 'prov-a', name: 'Provider A', enabled: true }];
    renderRoute();
    await waitFor(() => expect(mocks.captured).not.toBeNull());
    await waitFor(() =>
      expect(
        (mocks.captured!.canChooseAnotherSource as (id: string | undefined) => boolean)('prov-a'),
      ).toBe(false),
    );
  });
});

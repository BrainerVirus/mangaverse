/**
 * @vitest-environment jsdom
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import '@testing-library/jest-dom/vitest';
import { act, cleanup, render, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  err,
  toChapterId,
  toLibraryEntryId,
  toMangaId,
  toProviderId,
  toProviderMappingId,
} from '@app/shared';
import type { ContentSelection } from '@app/shared';
import type * as LibraryModule from '@/features/library';
import type { ChapterLanguageChoice } from '@/features/library';
import type * as HelpersModule from '../../queries/manga-detail-route-helpers.js';
import type * as ExtensionsModule from '@app/extensions';

const mocks = vi.hoisted(() => ({
  db: { id: 'db' } as unknown,
  dbStatus: 'ready' as string,
  retryDb: vi.fn<(...args: any[]) => any>(),
  paramsId: 'manga-1',
  navigate: vi.fn<(...args: never[]) => Promise<void>>(),
  canGoBack: true,
  back: vi.fn<(...args: any[]) => any>(),
  captured: null as Record<string, unknown> | null,
  detail: null as unknown,
  canRefresh: false,
  refreshResult: undefined as unknown,
  refreshError: null as Error | null,
  retryRefreshBehavior: 'ok' as 'ok' | 'fail',
  appSettings: null as unknown,
  providerInfo: undefined as unknown,
  providerSettings: {} as unknown,
  chapterWindow: {
    rows: [] as unknown[],
    isLoading: false,
    isError: false,
  },
  duplicates: undefined as unknown,
  duplicatesError: null as Error | null,
  downloads: undefined as unknown,
  downloadEngine: null as null | Record<string, ReturnType<typeof vi.fn>>,
  downloadProgress: { active: [] },
  mergeResult: { ok: true, value: { merged: true } } as unknown,
  unmergeResult: { ok: true, value: { unmerged: true } } as unknown,
  mergePreview: { preview: 'merge' } as unknown,
  unmergePreview: { preview: 'unmerge' } as unknown,
  calls: [] as [string, unknown][],
  fetchProviderUiInfo: vi.fn<() => Promise<unknown>>(),
  loadProviderSettings: vi.fn<(db: unknown, id: string) => Promise<unknown>>(),
  fetchMangaDownloads: vi.fn<() => Promise<unknown>>(),
  fetchProviderRelatedTitles: vi.fn<(...args: never[]) => Promise<unknown>>(),
  hydrateProviderChaptersForMapping: vi.fn<() => Promise<number>>(),
  findDuplicateCandidates: vi.fn<() => Promise<unknown>>(),
  mergeMangaIdentities: vi.fn<(...args: never[]) => Promise<unknown>>(),
  unmergeProviderMapping: vi.fn<(...args: never[]) => Promise<unknown>>(),
  previewMergeMangaIdentities: vi.fn<(...args: never[]) => Promise<unknown>>(),
  previewUnmergeProviderMapping: vi.fn<(...args: never[]) => Promise<unknown>>(),
  retryMangaDetailRefresh: vi.fn<(...args: never[]) => Promise<unknown>>(),
  runProviderAction: vi.fn<(...args: never[]) => Promise<void>>(),
  runCoverAction: vi.fn<(...args: never[]) => Promise<void>>(),
  runChapterAction: vi.fn<(...args: never[]) => Promise<void>>(),
  runChapterLanguageAction: vi.fn<(...args: any[]) => Promise<void>>(),
  notifyFailure: vi.fn<(...args: any[]) => any>(),
  failureMessage: vi.fn<(error: unknown, fallback: string) => string>(),
  addLibraryEntry: vi.fn<(...args: never[]) => Promise<void>>(),
  removeLibraryEntry: vi.fn<(...args: never[]) => Promise<void>>(),
  toggleFavorite: vi.fn<(...args: never[]) => Promise<void>>(),
  organize: vi.fn<(...args: never[]) => Promise<void>>(),
}));

vi.mock('@tanstack/react-router', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    createLazyFileRoute: () => (options: Record<string, unknown>) => ({
      options,
      useParams: () => ({ id: mocks.paramsId }),
    }),
    useNavigate: () => mocks.navigate,
    useRouter: () => ({
      history: {
        canGoBack: () => mocks.canGoBack,
        back: mocks.back,
      },
    }),
  };
});

vi.mock('@/features/library', async (importOriginal) => {
  const actual = await importOriginal<typeof LibraryModule>();
  return {
    ...actual,
    MangaDetailPage: (props: Record<string, unknown>) => {
      mocks.captured = props;
      return <div data-testid="manga-detail" />;
    },
    findDuplicateCandidates: mocks.findDuplicateCandidates,
    useChapterWindow: () => mocks.chapterWindow,
    chapterRowToChapter: (row: unknown) => row,
  };
});

vi.mock('@/features/downloads', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    fetchMangaDownloads: mocks.fetchMangaDownloads,
    useDownloadEngine: () => mocks.downloadEngine,
    useDownloadProgress: () => mocks.downloadProgress,
  };
});

vi.mock('@app/extensions', async (importOriginal) => {
  const actual = await importOriginal<typeof ExtensionsModule>();
  return {
    ...actual,
    fetchProviderUiInfo: mocks.fetchProviderUiInfo,
    loadProviderSettings: mocks.loadProviderSettings,
  };
});

vi.mock('@/data/manga-detail-repository', () => ({
  mergeMangaIdentities: mocks.mergeMangaIdentities,
  previewMergeMangaIdentities: mocks.previewMergeMangaIdentities,
  previewUnmergeProviderMapping: mocks.previewUnmergeProviderMapping,
  unmergeProviderMapping: mocks.unmergeProviderMapping,
}));

vi.mock('../../queries/library-mutation-options.js', () => ({
  createAddToLibraryMutationOptions: () => ({
    mutationFn: async (arg: unknown) => {
      mocks.calls.push(['add', arg]);
      return mocks.addLibraryEntry(arg as never);
    },
  }),
  createRemoveFromLibraryMutationOptions: () => ({
    mutationFn: async (arg: unknown) => {
      mocks.calls.push(['remove', arg]);
      return mocks.removeLibraryEntry(arg as never);
    },
  }),
  createToggleFavoriteMutationOptions: () => ({
    mutationFn: async (arg: unknown) => {
      mocks.calls.push(['favorite', arg]);
      return mocks.toggleFavorite(arg as never);
    },
  }),
  createLibraryOrganizationMutationOptions: () => ({
    mutationFn: async (arg: unknown) => {
      mocks.calls.push(['organize', arg]);
      return mocks.organize(arg as never);
    },
  }),
}));

vi.mock('../../queries/provider-query-options.js', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    fetchProviderRelatedTitles: mocks.fetchProviderRelatedTitles,
    hydrateProviderChaptersForMapping: mocks.hydrateProviderChaptersForMapping,
  };
});

vi.mock('../../queries/manga-detail-refresh.js', () => ({
  canRefreshMangaDetail: () => mocks.canRefresh,
  localMangaDetailQueryOptions: (db: unknown, mangaId: string) => ({
    queryKey: ['local-detail', mangaId],
    queryFn: async () => (mocks.detail === undefined ? new Promise(() => {}) : mocks.detail),
  }),
  mangaDetailRefreshQueryOptions: () => ({
    queryKey: ['detail-refresh'],
    queryFn: async () => {
      if (mocks.refreshError !== null) throw mocks.refreshError;
      return mocks.refreshResult;
    },
  }),
  retryMangaDetailRefresh: mocks.retryMangaDetailRefresh,
}));

vi.mock('../../queries/manga-detail-route-helpers.js', async (importOriginal) => {
  const actual = await importOriginal<typeof HelpersModule>();
  return {
    ...actual,
    runProviderAction: mocks.runProviderAction,
    runCoverAction: mocks.runCoverAction,
    runChapterAction: mocks.runChapterAction,
    runChapterLanguageAction: mocks.runChapterLanguageAction,
  };
});

vi.mock('../../queries/settings-query-options.js', () => ({
  appSettingsQueryOptions: () => ({
    queryKey: ['app-settings'],
    queryFn: async () => mocks.appSettings,
  }),
}));

vi.mock('../../providers/local-db-provider.js', () => ({
  useLocalDb: () => mocks.db,
  useLocalDbStatus: () => mocks.dbStatus,
  useLocalDbRetry: () => mocks.retryDb,
}));

vi.mock('@app/design-system', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  notify: { failure: (args: unknown) => mocks.notifyFailure(args) },
}));

vi.mock('../../lib/feedback.js', () => ({ saveFeedback: () => ({}) }));
vi.mock('../../lib/navigation-history.js', () => ({
  readerSessionState: { fromReader: true },
}));
vi.mock('../../lib/app-feedback.js', () => ({
  failureMessage: (error: unknown, fallback: string) => mocks.failureMessage(error, fallback),
}));

import { Route } from '../manga.$id.lazy.js';

const MangaRoute = (Route.options as { component: () => JSX.Element }).component;
const MANGA_ID = toMangaId('manga-1');
const MAPPING_A = toProviderMappingId('map-a');
const MAPPING_B = toProviderMappingId('map-b');

function makeData(overrides: Record<string, unknown> = {}) {
  return {
    manga: {
      id: MANGA_ID,
      canonicalTitle: 'Title',
      alternativeTitles: [],
      authors: [],
      artists: [],
      tags: [],
      status: 'ongoing',
      contentRating: 'safe',
      providerMappings: [
        {
          id: MAPPING_A,
          providerId: toProviderId('prov-a'),
          providerMangaId: 'remote-a',
        },
        {
          id: MAPPING_B,
          providerId: toProviderId('prov-b'),
          providerMangaId: 'remote-b',
        },
      ],
      defaultProviderMappingId: MAPPING_B,
      preferredChapterSourceId: undefined,
      merged: false,
    },
    chapters: [
      {
        id: toChapterId('ch-1'),
        mangaId: MANGA_ID,
        providerMappingId: MAPPING_A,
        title: 'Ch 1',
        index: 1,
        pages: [],
        language: 'en',
      },
    ],
    libraryEntry: {
      id: toLibraryEntryId('entry-1'),
      mangaId: MANGA_ID,
      favorite: false,
      categoryIds: [],
      status: 'planned',
      unreadCount: 1,
      activeProviderMappingId: MAPPING_A,
    },
    ...overrides,
  };
}

const PROVIDER_INFO = [
  {
    id: 'prov-a',
    name: 'Provider A',
    enabled: true,
    languages: ['en'],
    capabilities: {
      'metadata.chapters': true,
      'metadata.recommendations': true,
      'metadata.relatedTitles': true,
    },
    approvalRevision: 'rev',
  },
  {
    id: 'prov-b',
    name: 'Provider B',
    enabled: false,
    languages: ['ja'],
    capabilities: {},
    approvalRevision: 'rev-b',
  },
];

function renderRoute() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, retryDelay: 0 }, mutations: { retry: false } },
  });
  const invalidate = vi.spyOn(client, 'invalidateQueries').mockResolvedValue(undefined);
  const utils = render(
    <QueryClientProvider client={client}>
      <MangaRoute />
    </QueryClientProvider>,
  );
  return { ...utils, client, invalidate };
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.db = { id: 'db' };
  mocks.dbStatus = 'ready';
  mocks.paramsId = 'manga-1';
  mocks.navigate.mockResolvedValue(undefined);
  mocks.canGoBack = true;
  mocks.captured = null;
  mocks.detail = makeData();
  mocks.canRefresh = false;
  mocks.refreshResult = undefined;
  mocks.refreshError = null;
  mocks.retryRefreshBehavior = 'ok';
  mocks.appSettings = { settings: { contentLanguages: { kind: 'all' } } };
  mocks.providerInfo = PROVIDER_INFO;
  mocks.providerSettings = {};
  mocks.chapterWindow = { rows: [], isLoading: false, isError: false };
  mocks.duplicates = [];
  mocks.duplicatesError = null;
  mocks.downloads = undefined;
  mocks.downloadEngine = null;
  mocks.downloadProgress = { active: [] };
  mocks.mergeResult = { ok: true, value: { merged: true } };
  mocks.unmergeResult = { ok: true, value: { unmerged: true } };
  mocks.calls = [];
  mocks.fetchProviderUiInfo.mockImplementation(async () => mocks.providerInfo);
  mocks.loadProviderSettings.mockImplementation(async () => mocks.providerSettings);
  mocks.fetchMangaDownloads.mockImplementation(async () => mocks.downloads);
  mocks.fetchProviderRelatedTitles.mockResolvedValue([
    { id: 'related', canonicalTitle: 'Related' },
  ]);
  mocks.hydrateProviderChaptersForMapping.mockResolvedValue(3);
  mocks.findDuplicateCandidates.mockImplementation(async () => mocks.duplicates);
  mocks.mergeMangaIdentities.mockImplementation(async () => mocks.mergeResult);
  mocks.unmergeProviderMapping.mockImplementation(async () => mocks.unmergeResult);
  mocks.previewMergeMangaIdentities.mockResolvedValue(mocks.mergePreview);
  mocks.previewUnmergeProviderMapping.mockResolvedValue(mocks.unmergePreview);
  mocks.retryMangaDetailRefresh.mockResolvedValue(undefined);
  mocks.runProviderAction.mockResolvedValue(undefined);
  mocks.runCoverAction.mockResolvedValue(undefined);
  mocks.runChapterAction.mockResolvedValue(undefined);
  mocks.runChapterLanguageAction.mockResolvedValue(undefined);
  mocks.failureMessage.mockImplementation((error: unknown, fallback: string) =>
    error instanceof Error ? error.message : fallback,
  );
  mocks.addLibraryEntry.mockResolvedValue(undefined);
  mocks.removeLibraryEntry.mockResolvedValue(undefined);
  mocks.toggleFavorite.mockResolvedValue(undefined);
  mocks.organize.mockResolvedValue(undefined);
});

afterEach(() => {
  cleanup();
});

describe('/manga/$id route', () => {
  it('resolves the active mapping from library active, preferred, default and first', async () => {
    renderRoute();
    await waitFor(() => expect(mocks.captured?.data).not.toBeNull());
    expect(mocks.captured).toMatchObject({
      mangaId: MANGA_ID,
      providerLabels: { 'prov-a': 'Provider A', 'prov-b': 'Provider B' },
      isProviderActionPending: false,
    });

    // preferred source wins over default when no library entry
    cleanup();
    mocks.detail = makeData({
      libraryEntry: undefined,
      manga: {
        ...makeData().manga,
        preferredChapterSourceId: MAPPING_B,
        defaultProviderMappingId: MAPPING_A,
      },
    });
    renderRoute();
    await waitFor(() =>
      expect(mocks.loadProviderSettings).toHaveBeenCalledWith(mocks.db, 'prov-b'),
    );
    expect(mocks.captured).toBeTruthy();

    // falls back to default when preferred does not match, then first mapping
    cleanup();
    mocks.detail = makeData({
      libraryEntry: undefined,
      manga: {
        ...makeData().manga,
        preferredChapterSourceId: toProviderMappingId('missing'),
        defaultProviderMappingId: MAPPING_B,
      },
    });
    renderRoute();
    await waitFor(() =>
      expect(mocks.loadProviderSettings).toHaveBeenCalledWith(mocks.db, 'prov-b'),
    );

    cleanup();
    mocks.detail = makeData({
      libraryEntry: undefined,
      manga: {
        ...makeData().manga,
        preferredChapterSourceId: undefined,
        defaultProviderMappingId: toProviderMappingId('missing'),
      },
    });
    renderRoute();
    await waitFor(() =>
      expect(mocks.loadProviderSettings).toHaveBeenCalledWith(mocks.db, 'prov-a'),
    );

    cleanup();
    mocks.detail = makeData({
      libraryEntry: undefined,
      manga: { ...makeData().manga, providerMappings: [], defaultProviderMappingId: MAPPING_A },
    });
    const { client } = renderRoute();
    await waitFor(() => expect(mocks.captured?.data).not.toBeNull());
    expect(client.getQueryData(['local-detail', 'manga-1'])).toBeDefined();
  });

  it('handles loading, error and source refresh states with retries', async () => {
    mocks.detail = undefined;
    mocks.canRefresh = true;
    mocks.refreshError = new Error('source offline');
    const { unmount } = renderRoute();
    await waitFor(() =>
      expect(mocks.captured?.sourceError).toBe(
        'This title could not be loaded from its source. Try again.',
      ),
    );
    expect(mocks.captured).toMatchObject({ data: null, isError: false });

    await act(async () => {
      (mocks.captured!.onRetrySource as () => void)();
    });
    await waitFor(() => expect(mocks.retryMangaDetailRefresh).toHaveBeenCalled());
    unmount();

    mocks.retryMangaDetailRefresh.mockRejectedValueOnce(new Error('reset failed'));
    mocks.dbStatus = 'error';
    renderRoute();
    await waitFor(() => expect(mocks.captured?.isError).toBe(true));
    await act(async () => {
      (mocks.captured!.onRetry as () => void)();
    });
    expect(mocks.retryDb).toHaveBeenCalled();
    await act(async () => {
      (mocks.captured!.onRetrySource as () => void)();
    });
    await waitFor(() => expect(mocks.retryMangaDetailRefresh).toHaveBeenCalled());
    cleanup();

    mocks.db = null;
    mocks.dbStatus = 'loading';
    renderRoute();
    await waitFor(() => expect(mocks.captured?.isLoading).toBe(true));
    await act(async () => {
      (mocks.captured!.onRetrySource as () => void)();
    });
    expect(mocks.retryMangaDetailRefresh).toHaveBeenCalledTimes(2);
  });

  it('hides source errors for not-found failures and shows loading while refresh runs', async () => {
    mocks.detail = undefined;
    mocks.canRefresh = true;
    mocks.refreshError = Object.assign(new Error('missing'), { status: 404 }) as never;
    const { unmount } = renderRoute();
    await waitFor(() => expect(mocks.captured).not.toBeNull());
    await waitFor(() => expect(mocks.captured?.data).toBeNull());
    expect(mocks.captured?.sourceError).toBeUndefined();
    unmount();

    mocks.refreshError = null;
    mocks.refreshResult = new Promise(() => {});
    renderRoute();
    await waitFor(() => expect(mocks.captured?.isLoading).toBe(true));
    expect(mocks.captured?.isError).toBe(false);
  });

  it('maps chapter window loading, error and no-match states', async () => {
    mocks.chapterWindow = { rows: [], isLoading: true, isError: false };
    const { unmount } = renderRoute();
    await waitFor(() => expect(mocks.captured?.data).not.toBeNull());
    // The saved snapshot stands in until the window has rows.
    await waitFor(() =>
      expect(mocks.captured?.chapterWindow).toMatchObject({ chapters: [{ id: 'ch-1' }] }),
    );
    expect(mocks.captured?.chapterWindow).not.toHaveProperty('isLoading');
    unmount();

    mocks.chapterWindow = { rows: [{ id: 'ch-1' }], isLoading: true, isError: false };
    renderRoute();
    await waitFor(() => expect(mocks.captured?.chapterWindow).toMatchObject({ isLoading: true }));
    cleanup();

    mocks.chapterWindow = { rows: [{ id: 'ch-1' }], isLoading: false, isError: true };
    renderRoute();
    await waitFor(() =>
      expect(mocks.captured?.chapterWindow).toMatchObject({
        error: 'Could not load chapters.',
      }),
    );
    cleanup();

    mocks.chapterWindow = { rows: [], isLoading: false, isError: false };
    mocks.providerInfo = [{ ...PROVIDER_INFO[0], languages: ['en'] }];
    mocks.appSettings = { settings: { contentLanguages: { kind: 'only', tags: ['ja'] } } };
    mocks.detail = makeData({ chapters: [] });
    renderRoute();
    await waitFor(() => expect(mocks.captured?.data).not.toBeNull());
    await waitFor(() =>
      expect(mocks.captured?.chapterWindow).toMatchObject({
        chapters: [],
        noMatch: { available: ['en'] },
        filteredByLanguage: true,
      }),
    );
  });

  it('Given All languages, Then chapters prefer the app language, and a chosen list keeps its order (#880)', async () => {
    renderRoute();
    await waitFor(() =>
      expect(mocks.captured?.chapterWindow).toMatchObject({
        languageOrder: ['en'],
        filteredByLanguage: false,
      }),
    );
    cleanup();
    mocks.providerInfo = [{ ...PROVIDER_INFO[0], languages: ['en', 'es', 'ja'] }];
    mocks.appSettings = { settings: { contentLanguages: { kind: 'only', tags: ['ja', 'es'] } } };
    renderRoute();
    await waitFor(() =>
      expect(mocks.captured?.chapterWindow).toMatchObject({ languageOrder: ['ja', 'es'] }),
    );
  });

  describe('chapter language', () => {
    const language = () =>
      (mocks.captured?.chapterWindow as { language?: ChapterLanguageChoice } | undefined)?.language;
    /** The active source publishes in three languages; the title has two, and English is saved. */
    function mixedSource(chapterSelection?: ContentSelection, available?: readonly string[]) {
      mocks.providerInfo = [{ ...PROVIDER_INFO[0], languages: ['en', 'es', 'fr'] }];
      const data = makeData();
      mocks.detail = {
        ...data,
        manga: {
          ...data.manga,
          providerMappings: data.manga.providerMappings.map((mapping: object) => ({
            ...mapping,
            ...(available === undefined ? {} : { availableLanguages: available }),
          })),
          ...(chapterSelection === undefined ? {} : { chapterSelection }),
        },
      };
    }

    it('Given a source with one language, Then there is no language choice', async () => {
      renderRoute();
      await waitFor(() => expect(mocks.captured?.chapterWindow).toBeDefined());
      expect(language()).toBeUndefined();
    });

    it('Given cached und chapters from a single-language source and an active English filter, Then chapters list as English without showing Unknown (#912)', async () => {
      mocks.appSettings = { settings: { contentLanguages: { kind: 'only', tags: ['en'] } } };
      const base = makeData();
      mocks.detail = {
        ...base,
        chapters: base.chapters.map((chapter) => ({ ...chapter, language: 'und' })),
      };
      mocks.chapterWindow = {
        rows: [
          {
            id: toChapterId('ch-1'),
            mangaId: MANGA_ID,
            providerMappingId: MAPPING_A,
            index: 1,
            title: 'Chapter 1',
            language: 'und',
          },
        ],
        isLoading: false,
        isError: false,
      };

      renderRoute();
      await waitFor(() => expect(mocks.captured?.chapterWindow).toBeDefined());
      expect(language()).toBeUndefined();
      const capturedData = mocks.captured?.data as MangaDetailData | null | undefined;
      expect(capturedData?.chapters.map((ch) => ch.language)).toEqual(['en']);
      const capturedWindow = mocks.captured?.chapterWindow as
        | { chapters: readonly { language?: string }[]; availableLanguages?: readonly string[] }
        | undefined;
      expect(capturedWindow?.chapters.map((ch) => ch.language)).toEqual(['en']);
      expect(capturedWindow?.availableLanguages).toEqual(['en']);
    });

    it('Given a title in one language of a source with three, Then there is no language choice', async () => {
      mixedSource(undefined, ['en']);
      renderRoute();
      await waitFor(() => expect(mocks.captured?.chapterWindow).toBeDefined());
      expect(language()).toBeUndefined();
    });

    it('Given a source that does not say what the title has, Then only saved languages are listed', async () => {
      mixedSource();
      renderRoute();
      await waitFor(() => expect(language()).toBeDefined());
      expect(language()?.options).toEqual([{ tag: 'en', count: 1 }]);
    });

    it('Given saved and never-fetched languages, Then only the saved one has a count', async () => {
      mixedSource(undefined, ['en', 'es']);
      renderRoute();
      await waitFor(() => expect(language()).toBeDefined());
      expect(language()).toMatchObject({ settings: { kind: 'all' }, offline: false });
      expect(language()?.title).toBeUndefined();
      expect(language()?.options).toEqual([{ tag: 'en', count: 1 }, { tag: 'es' }]);
      expect(mocks.hydrateProviderChaptersForMapping).not.toHaveBeenCalled();
    });

    it('Given a never-fetched language, When it is chosen, Then it is saved first, fetched next and shown as loading throughout', async () => {
      mixedSource();
      let saved!: () => void;
      let fetched!: (count: number) => void;
      mocks.runChapterLanguageAction.mockReturnValue(new Promise<void>((done) => (saved = done)));
      mocks.hydrateProviderChaptersForMapping.mockReturnValue(
        new Promise<number>((done) => (fetched = done)),
      );
      const { client } = renderRoute();
      await waitFor(() => expect(language()).toBeDefined());

      const spanish = { kind: 'only', tags: ['es'] } as const;
      act(() => {
        language()!.onChoose(spanish);
      });
      await waitFor(() => expect(language()?.selection).toEqual(spanish));
      expect(language()?.loading).toBe(true);
      expect(mocks.captured?.isChaptersLoading).toBe(true);
      expect(mocks.hydrateProviderChaptersForMapping).not.toHaveBeenCalled();

      const data = makeData();
      client.setQueryData(['local-detail', 'manga-1'], {
        ...data,
        manga: { ...data.manga, chapterSelection: spanish },
      });
      await act(async () => saved());
      await waitFor(() => expect(mocks.hydrateProviderChaptersForMapping).toHaveBeenCalledOnce());
      expect(language()?.loading).toBe(true);

      await act(async () => fetched(2));
      await waitFor(() => expect(language()?.loading).toBe(false));
    });

    it('Given one saved language, When All is chosen, Then the source is asked for the rest', async () => {
      mixedSource({ kind: 'only', tags: ['en'] });
      renderRoute();
      await waitFor(() => expect(language()?.title).toBeDefined());
      expect(mocks.hydrateProviderChaptersForMapping).not.toHaveBeenCalled();
      act(() => {
        language()!.onChoose({ kind: 'all' });
      });
      mixedSource({ kind: 'all' });
      cleanup();
      // A reload with All saved reads locally: it does not ask the source on every visit.
      renderRoute();
      await waitFor(() => expect(language()?.title).toEqual({ kind: 'all' }));
      expect(mocks.hydrateProviderChaptersForMapping).not.toHaveBeenCalled();
      act(() => {
        language()!.onChoose({ kind: 'all' });
      });
      await waitFor(() => expect(mocks.hydrateProviderChaptersForMapping).toHaveBeenCalledOnce());
    });

    it('Given the device is offline, Then only saved languages can be chosen and nothing is fetched', async () => {
      const online = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
      mixedSource({ kind: 'only', tags: ['en'] });
      renderRoute();
      await waitFor(() => expect(language()).toBeDefined());
      expect(language()).toMatchObject({ offline: true, options: [{ tag: 'en', count: 1 }] });
      act(() => {
        language()!.onChoose({ kind: 'all' });
      });
      await waitFor(() => expect(mocks.runChapterLanguageAction).toHaveBeenCalled());
      expect(mocks.hydrateProviderChaptersForMapping).not.toHaveBeenCalled();
      online.mockRestore();
    });
  });

  it('runs all download commands and reports rejected actions', async () => {
    mocks.downloadEngine = {
      enqueue: vi.fn<(...args: any[]) => any>(async () => undefined),
      cancel: vi.fn<(...args: any[]) => any>(async () => undefined),
      retry: vi.fn<(...args: any[]) => any>(async () => undefined),
      remove: vi.fn<(...args: any[]) => any>(async () => undefined),
    };
    renderRoute();
    await waitFor(() => expect(mocks.captured?.data).not.toBeNull());
    const command = mocks.captured?.onDownloadCommand as (id: string, cmd: string) => void;
    for (const cmd of ['download', 'cancel', 'retry', 'remove']) {
      await act(async () => {
        command('ch-1', cmd);
      });
    }
    expect(mocks.downloadEngine.enqueue).toHaveBeenCalledWith('ch-1');
    expect(mocks.downloadEngine.cancel).toHaveBeenCalledWith('ch-1');
    expect(mocks.downloadEngine.retry).toHaveBeenCalledWith('ch-1');
    expect(mocks.downloadEngine.remove).toHaveBeenCalledWith('ch-1');

    mocks.downloadEngine.enqueue.mockRejectedValueOnce(new Error('disk full'));
    await act(async () => {
      command('ch-1', 'download');
    });
    await waitFor(() =>
      expect(mocks.notifyFailure).toHaveBeenCalledWith({
        key: 'download-action',
        message: 'disk full',
      }),
    );
    cleanup();

    mocks.downloadEngine = null;
    renderRoute();
    await waitFor(() => expect(mocks.captured?.data).not.toBeNull());
    expect(mocks.captured?.isDownloadPending).toBe(true);
    await act(async () => {
      (mocks.captured!.onDownloadCommand as (id: string, cmd: string) => void)('ch-1', 'download');
    });
  });

  it('wires provider, cover, chapter, favorite, library and organization mutations', async () => {
    renderRoute();
    await waitFor(() => expect(mocks.captured?.data).not.toBeNull());
    await act(async () => {
      await (mocks.captured!.onSelectProvider as (id: string) => Promise<void>)('map-b');
    });
    expect(mocks.runProviderAction).toHaveBeenCalledWith(mocks.db, MANGA_ID, mocks.detail, {
      type: 'select',
      mappingId: 'map-b',
    });
    await act(async () => {
      await (mocks.captured!.onSetDefaultProvider as (id: string) => Promise<void>)('map-b');
      await (mocks.captured!.onSetPreferredChapterSource as (id: string) => Promise<void>)('map-a');
    });
    expect(mocks.runProviderAction).toHaveBeenCalledTimes(3);

    await act(async () => {
      await (mocks.captured!.onSetCoverImageUrl as (url: string) => Promise<void>)('https://img');
    });
    expect(mocks.runCoverAction).toHaveBeenCalledWith(mocks.db, MANGA_ID, 'https://img');

    await act(async () => {
      await (mocks.captured!.onSetChapterRead as (id: string, read: boolean) => Promise<void>)(
        'ch-1',
        true,
      );
      await (mocks.captured!.onMarkPreviousChaptersRead as (id: string) => Promise<void>)('ch-2');
    });
    expect(mocks.runChapterAction).toHaveBeenCalledWith(mocks.db, MANGA_ID, {
      type: 'set',
      chapterId: 'ch-1',
      read: true,
    });
    expect(mocks.runChapterAction).toHaveBeenCalledWith(mocks.db, MANGA_ID, {
      type: 'previous',
      chapterId: 'ch-2',
    });

    await act(async () => {
      (mocks.captured!.onAddToLibrary as () => void)();
    });
    await waitFor(() => expect(mocks.calls.some(([name]) => name === 'add')).toBe(true));
    await act(async () => {
      (mocks.captured!.onRemoveFromLibrary as () => void)();
      (mocks.captured!.onToggleFavorite as () => void)();
    });
    await waitFor(() => expect(mocks.calls.some(([name]) => name === 'favorite')).toBe(true));
    expect(mocks.calls.find(([name]) => name === 'favorite')?.[1]).toBe(true);

    await act(async () => {
      await (mocks.captured!.onCategoriesChange as (ids: string[]) => Promise<void> | undefined)([
        'cat-1',
      ]);
      (mocks.captured!.onStatusChange as (status: string) => void)('reading');
    });
    await waitFor(() =>
      expect(mocks.organize).toHaveBeenCalledWith({
        type: 'set_entry_categories',
        entryIds: ['entry-1'],
        categoryIds: ['cat-1'],
      }),
    );
    expect(mocks.organize).toHaveBeenCalledWith({
      type: 'set_entries_status',
      entryIds: ['entry-1'],
      status: 'reading',
    });
  });

  it('skips library-only writes when title is not in the library', async () => {
    mocks.detail = makeData({ libraryEntry: undefined });
    renderRoute();
    await waitFor(() => expect(mocks.captured?.data).not.toBeNull());
    await act(async () => {
      (mocks.captured!.onToggleFavorite as () => void)();
    });
    await waitFor(() => expect(mocks.calls.some(([name]) => name === 'favorite')).toBe(true));
    expect(mocks.calls.find(([name]) => name === 'favorite')?.[1]).toBe(true);
    expect(
      await (mocks.captured!.onCategoriesChange as (ids: string[]) => Promise<void> | undefined)([
        'x',
      ]),
    ).toBeUndefined();
    (mocks.captured!.onStatusChange as (status: string) => void)('reading');
    expect(mocks.organize).not.toHaveBeenCalled();
  });

  it('covers provider capability, hydration, related and duplicates query branches', async () => {
    mocks.detail = makeData({ chapters: [] });
    const { invalidate } = renderRoute();
    await waitFor(() => expect(mocks.captured?.data).not.toBeNull());
    await waitFor(() => expect(mocks.hydrateProviderChaptersForMapping).toHaveBeenCalled());
    mocks.hydrateProviderChaptersForMapping.mockRejectedValueOnce(new Error('hydrate failed'));
    await act(async () => {
      (mocks.captured!.onRetryChapters as () => void)();
    });
    await waitFor(() => expect(mocks.captured?.chaptersError).toBe('hydrate failed'));
    expect(mocks.hydrateProviderChaptersForMapping.mock.calls.length).toBeGreaterThanOrEqual(2);
    await waitFor(() => expect(mocks.captured?.recommendations).toBeDefined());
    expect(mocks.captured?.relatedTitles).toBeDefined();
    await waitFor(() =>
      expect(mocks.fetchProviderRelatedTitles).toHaveBeenCalledWith(
        mocks.db,
        expect.objectContaining({ id: MAPPING_A }),
        'recommendations',
        expect.any(AbortSignal),
      ),
    );
    await act(async () => {
      (mocks.captured!.recommendations as { onRetry: () => void }).onRetry();
    });
    expect(invalidate).toHaveBeenCalled();
  });

  it('reports duplicates errors, retries and exposes download data', async () => {
    mocks.duplicatesError = new Error('dupes failed');
    mocks.downloads = [{ chapterId: 'ch-1' }];
    mocks.findDuplicateCandidates.mockRejectedValueOnce(new Error('dupes failed'));
    renderRoute();
    await waitFor(() => expect(mocks.captured?.duplicates?.error).toBe('dupes failed'));
    expect(mocks.captured?.downloads).toEqual([{ chapterId: 'ch-1' }]);
    await act(async () => {
      (mocks.captured!.duplicates as { onRetry: () => void }).onRetry();
    });
    expect(mocks.findDuplicateCandidates).toHaveBeenCalledTimes(2);
  });

  it('handles merge/unmerge mutations, previews and failure wrapping', async () => {
    renderRoute();
    await waitFor(() => expect(mocks.captured?.data).not.toBeNull());
    const loadMerge = mocks.captured?.loadMergePreview as (
      a: string,
      b: string,
    ) => Promise<unknown>;
    expect(await loadMerge('a', 'b')).toEqual({ preview: 'merge' });
    expect(mocks.previewMergeMangaIdentities).toHaveBeenCalledWith(mocks.db, 'a', 'b');

    const loadUnmerge = mocks.captured?.loadUnmergePreview as (id: string) => Promise<unknown>;
    expect(await loadUnmerge('map-a')).toEqual({ preview: 'unmerge' });
    expect(mocks.previewUnmergeProviderMapping).toHaveBeenCalledWith(mocks.db, MANGA_ID, 'map-a');

    await act(async () => {
      await (mocks.captured!.onMerge as (input: unknown) => Promise<void>)({ targetId: 'x' });
    });
    expect(mocks.mergeMangaIdentities).toHaveBeenCalledWith(mocks.db, { targetId: 'x' });

    await act(async () => {
      await (mocks.captured!.onUnmerge as (id: string) => Promise<void>)('map-a');
    });
    expect(mocks.unmergeProviderMapping).toHaveBeenCalledWith(mocks.db, {
      mangaId: MANGA_ID,
      mappingId: 'map-a',
    });

    mocks.mergeResult = err({ message: 'merge refused' });
    await expect(
      (mocks.captured!.onMerge as (input: unknown) => Promise<void>)({ targetId: 'x' }),
    ).rejects.toThrow('merge refused');

    mocks.unmergeResult = err({ message: 'unmerge refused' });
    await expect(
      (mocks.captured!.onUnmerge as (id: string) => Promise<void>)('map-a'),
    ).rejects.toThrow('unmerge refused');
  });

  it('navigates on merged ids and covers the unavailable database guards', async () => {
    const { unmount } = renderRoute();
    await waitFor(() => expect(mocks.captured?.data).not.toBeNull());
    (mocks.captured!.onMerged as (id: string) => void)(MANGA_ID);
    expect(mocks.navigate).not.toHaveBeenCalled();
    (mocks.captured!.onMerged as (id: string) => void)('other-id');
    expect(mocks.navigate).toHaveBeenCalledWith({
      to: '/manga/$id',
      params: { id: 'other-id' },
      replace: true,
    });
    unmount();

    vi.clearAllMocks();
    mocks.captured = null;
    mocks.db = null;
    mocks.dbStatus = 'loading';
    mocks.detail = undefined;
    renderRoute();
    await waitFor(() => expect(mocks.captured).not.toBeNull());
    expect(() =>
      (mocks.captured!.loadMergePreview as (a: string, b: string) => unknown)('a', 'b'),
    ).toThrow('Local database is not ready.');
    expect(() => (mocks.captured!.loadUnmergePreview as (id: string) => unknown)('x')).toThrow(
      'Local database is not ready.',
    );
    await expect(
      (mocks.captured!.onMerge as (input: unknown) => Promise<void>)({}),
    ).rejects.toThrow('Local database is not ready.');
    await expect((mocks.captured!.onUnmerge as (id: string) => Promise<void>)('x')).rejects.toThrow(
      'Local database is not ready.',
    );
  });

  it('wires navigation actions and back behavior', async () => {
    renderRoute();
    await waitFor(() => expect(mocks.captured?.data).not.toBeNull());

    (mocks.captured!.onBack as () => void)();
    expect(mocks.back).toHaveBeenCalledTimes(1);

    mocks.canGoBack = false;
    (mocks.captured!.onBack as () => void)();
    expect(mocks.navigate).toHaveBeenCalledWith({ to: '/library', replace: true });

    (mocks.captured!.onOpenChapter as (id: string) => void)('ch-9');
    expect(mocks.navigate).toHaveBeenCalledWith({
      to: '/reader/$chapterId',
      params: { chapterId: 'ch-9' },
      state: expect.any(Function),
    });
    const stateFn = mocks.navigate.mock.calls.find(([arg]) => {
      const options = arg as { to?: string; state?: unknown };
      return options.to === '/reader/$chapterId';
    })?.[0] as { state: (previous: unknown) => unknown };
    expect(stateFn.state({ previous: 1 })).toEqual({ previous: 1, fromReader: true });

    (mocks.captured!.onOpenMigration as (id: string) => void)('prov-a');
    expect(mocks.navigate).toHaveBeenCalledWith({
      to: '/migration',
      search: { ids: [String(MANGA_ID)], source: 'prov-a' },
    });
    (mocks.captured!.onOpenProviderSettings as (id: string) => void)('prov-a');
    expect(mocks.navigate).toHaveBeenCalledWith({
      to: '/extensions/$providerId',
      params: { providerId: 'prov-a' },
    });
    (mocks.captured!.onOpenReaderSettings as () => void)();
    expect(mocks.navigate).toHaveBeenCalledWith({
      to: '/settings/reader',
      search: { title: String(MANGA_ID) },
    });
    (mocks.captured!.onOpenRelatedManga as (id: string) => void)('related-1');
    expect(mocks.navigate).toHaveBeenCalledWith({
      to: '/manga/$id',
      params: { id: 'related-1' },
    });
  });

  it('covers empty providers and disabled capability branches', async () => {
    mocks.providerInfo = undefined;
    mocks.providerSettings = undefined;
    mocks.detail = makeData({ chapters: [] });
    mocks.downloads = undefined;
    renderRoute();
    await waitFor(() => expect(mocks.captured?.data).not.toBeNull());
    expect(mocks.captured?.providerLabels).toEqual({});
    expect(mocks.captured?.chaptersError).toBeUndefined();
    expect(mocks.captured?.recommendations).toBeUndefined();
    expect(mocks.captured?.relatedTitles).toBeUndefined();
    expect(mocks.captured?.downloads).toBeUndefined();
  });
});

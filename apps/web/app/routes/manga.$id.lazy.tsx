import { useLingui } from '@lingui/react/macro';
import { useMemo } from 'react';
import type { LocalDataHandle } from '@/data/local-data-handle';
import {
  createLazyFileRoute,
  useNavigate,
  useRouter,
  type RouterHistory,
} from '@tanstack/react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  chapterRowToChapter,
  chaptersForMapping,
  chaptersInLanguages,
  findDuplicateCandidates,
  libraryQueryKeys,
  MangaDetailPage,
  useChapterWindow,
  type ChapterLanguageChoice,
  type ChapterWindowProps,
  type ChapterWindowState,
  type DuplicateCandidatesState,
  type MangaDetailData,
  type MergeDuplicateInput,
} from '@/features/library';
import {
  fetchMangaDownloads,
  downloadsQueryKeys,
  useDownloadEngine,
  useDownloadProgress,
  type DownloadCommand,
} from '@/features/downloads';
import {
  extensionsQueryKeys,
  fetchProviderUiInfo,
  loadProviderSettings,
  type ProviderUiInfo,
} from '@app/extensions';
import {
  mergeMangaIdentities,
  previewMergeMangaIdentities,
  previewUnmergeProviderMapping,
  unmergeProviderMapping,
} from '@/data/manga-detail-repository';
import {
  chapterLanguageAllowed,
  contentSelectionLanguages,
  releaseLanguageOrder,
  toLibraryEntryId,
  toMangaId,
  type Chapter,
  type ChapterId,
  type ContentSelection,
  type ContentSelectionResolution,
  type MangaId,
  type MangaProviderMapping,
  type MangaTag,
  type ProviderMappingId,
} from '@app/shared';
import { notify, useStateReducer } from '@app/design-system';
import { LibraryEntriesProvider } from '@/features/card-actions/library-entries-context.js';
import { CARD_ACTION } from '@/features/card-actions/card-menu.js';
import { largeCoverUrl } from '@/lib/large-cover-url.js';
import { useMangaCardActions } from '@/features/card-actions/use-manga-card-actions.js';
import { libraryCardIndexQueryOptions } from '../queries/library-query-options.js';
import {
  createAddToLibraryMutationOptions,
  createLibraryOrganizationMutationOptions,
  createRemoveFromLibraryMutationOptions,
  createToggleFavoriteMutationOptions,
} from '../queries/library-mutation-options.js';
import {
  fetchProviderRelatedTitles,
  hydrateProviderChaptersForMapping,
} from '../queries/provider-query-options.js';
import {
  canRefreshMangaDetail,
  localMangaDetailQueryOptions,
  mangaDetailRefreshQueryOptions,
  retryMangaDetailRefresh,
} from '../queries/manga-detail-refresh.js';
import {
  retryTransient,
  transientRecoveryInterval,
  transientRecoveryOnResume,
  transientRetryDelay,
} from '../queries/transient-retry.js';
import {
  anyActionPending,
  canHydrateChapters,
  canLoadRelated,
  categoriesChangeHandler,
  chapterHydrationQueryKey,
  chapterLanguageOptions,
  detailOrNull,
  detailSelectionFor,
  goBackOrLibrary,
  invalidateIdentityMergeCaches,
  invalidateMangaCaches,
  isDbReady,
  isPageError,
  isPageLoading,
  localChapterLanguagesFor,
  buildMigrationHandoff,
  pickRelatedProps,
  providerCapability,
  queryErrorMessage,
  relatedQueryKey,
  runChapterAction,
  runChapterLanguageAction,
  runCoverAction,
  runProviderAction,
  sourceLoadError,
  withProviderChapterLanguages,
} from '../queries/manga-detail-route-helpers.js';
import { saveFeedback } from '../lib/feedback.js';
import { readerSessionState } from '../lib/navigation-history.js';
import { openedTitle } from '../lib/opened-title.js';
import { failureMessage } from '../lib/app-feedback.js';
import { useCommunityNumbers } from '../queries/source-numbers.js';
import { appSettingsQueryOptions } from '../queries/settings-query-options.js';
import { getProviderBinding } from '../lib/provider-registry.js';
import { providerQueryScopeKey } from '../lib/provider-query-scope.js';
import { useOnlineStatus } from '../lib/use-online-status.js';
import { useLocalDb, useLocalDbRetry, useLocalDbStatus } from '../providers/local-db-provider.js';
import { LocaleScope } from '@/i18n/LocaleScope';

export const Route = createLazyFileRoute('/manga/$id')({
  component: MangaDetailRoute,
});

function resolveActiveMapping(
  data: MangaDetailData | null | undefined,
): MangaProviderMapping | undefined {
  if (data === null || data === undefined) return undefined;
  const { manga, libraryEntry } = data;
  const preferredId =
    libraryEntry?.activeProviderMappingId ??
    manga.preferredChapterSourceId ??
    manga.defaultProviderMappingId;
  return (
    manga.providerMappings.find((mapping) => mapping.id === preferredId) ??
    manga.providerMappings.find((mapping) => mapping.id === manga.defaultProviderMappingId) ??
    manga.providerMappings[0]
  );
}

/** Retry for the local read, and for a source load that failed with nothing saved locally. */
function detailLoadRetryProps(input: {
  readonly sourceError: string | undefined;
  readonly retryLocal: () => void;
  readonly retrySource: () => void;
}) {
  return {
    onRetry: input.retryLocal,
    onRetrySource: input.retrySource,
    ...(input.sourceError === undefined ? {} : { sourceError: input.sourceError }),
  };
}

function readerLocation(chapterId: string) {
  return {
    to: '/reader/$chapterId' as const,
    params: { chapterId },
    state: (previous: RouterHistory['location']['state']) => ({
      ...previous,
      ...readerSessionState,
    }),
  };
}

function chapterWindowPropsFor(
  selection: ContentSelectionResolution | undefined,
  window: ChapterWindowState,
  chaptersLoadMessage: string,
  localChapters: readonly Chapter[],
  language: ChapterLanguageChoice | undefined,
  appLanguage: string,
  mappings: readonly MangaProviderMapping[] | undefined,
  providerInfo: readonly ProviderUiInfo[] | undefined,
): ChapterWindowProps | undefined {
  if (selection === undefined) return undefined;
  const filteredByLanguage = selection.selection.kind === 'only';
  const languageProps = {
    languageOrder: releaseLanguageOrder(selection.languages, appLanguage),
    ...(language === undefined ? {} : { language }),
  };
  if (selection.noMatch) {
    return {
      chapters: [],
      noMatch: { available: selection.available },
      availableLanguages: selection.available,
      filteredByLanguage,
      ...languageProps,
    };
  }
  // Keep the local detail snapshot visible until the live window has rows:
  // a transient empty override unmounts the hero Continue action and remounts
  // it under the sticky observer. It is filtered like the window, so changing
  // language never flashes the other ones.
  const chapters =
    window.isLoading && window.rows.length === 0
      ? chaptersInLanguages(localChapters, selection.languages)
      : withProviderChapterLanguages(window.rows.map(chapterRowToChapter), mappings, providerInfo);
  const isLoading = window.isLoading && (window.rows.length > 0 || chapters.length === 0);
  return {
    chapters,
    availableLanguages: selection.available,
    filteredByLanguage,
    ...languageProps,
    ...(isLoading ? { isLoading: true } : {}),
    ...(window.isError ? { error: chaptersLoadMessage } : {}),
  };
}

function useDetailChapterWindow(input: {
  readonly db: LocalDataHandle | null;
  readonly ready: boolean;
  readonly mangaId: MangaId;
  readonly mappings: readonly MangaProviderMapping[] | undefined;
  readonly activeMapping: MangaProviderMapping | undefined;
  readonly activeProvider: ProviderUiInfo | undefined;
  readonly providerInfo: readonly ProviderUiInfo[] | undefined;
  readonly localLanguages: readonly string[];
  /** The title's own chapter languages, including one still being saved. */
  readonly title: ContentSelection | undefined;
}) {
  const { t, i18n } = useLingui();
  const activeProviderId =
    input.activeMapping === undefined ? undefined : String(input.activeMapping.providerId);
  const appSettingsQuery = useQuery({
    ...appSettingsQueryOptions(input.db!),
    enabled: input.ready && input.db !== null,
  });
  const providerSettingsQuery = useQuery({
    queryKey: extensionsQueryKeys.providerSettings(activeProviderId ?? 'none'),
    queryFn: () => loadProviderSettings(input.db!, activeProviderId!),
    enabled: input.ready && input.db !== null && activeProviderId !== undefined,
  });
  const settingsInput = {
    appSettings: appSettingsQuery.data?.settings,
    providerInfo: input.providerInfo,
    providerSettings: providerSettingsQuery.data,
    mapping: input.activeMapping,
    provider: input.activeProvider,
    localLanguages: input.localLanguages,
  };
  const settingsSelection = detailSelectionFor(settingsInput);
  const selection = detailSelectionFor({ ...settingsInput, title: input.title });
  const noMatch = selection?.noMatch === true;
  const window = useChapterWindow({
    db: input.ready ? input.db : null,
    mangaId: input.mangaId,
    // The page's viewed mapping can switch optimistically before the active
    // row lands; keep the window across the title and let the view filter it.
    mappingId: undefined,
    languages: selection !== undefined && !noMatch ? selection.languages : undefined,
    enabled: input.ready && selection !== undefined && !noMatch,
  });
  const scopeKeyFor = (resolution: ContentSelectionResolution | undefined) =>
    resolution === undefined
      ? 'unresolved'
      : providerQueryScopeKey({
          approvalRevision: input.activeProvider?.approvalRevision ?? 'missing',
          resolution,
        });
  return {
    selection,
    settingsSelection,
    selectionScopeKey: scopeKeyFor(selection),
    /** Related titles follow the settings: a title's chapter language does not change them. */
    settingsScopeKey: scopeKeyFor(settingsSelection),
    windowPropsWith: (
      localChapters: readonly Chapter[],
      language: ChapterLanguageChoice | undefined,
    ) =>
      chapterWindowPropsFor(
        selection,
        window,
        t({ id: 'chapters.loadFailedMessage', message: 'Could not load chapters.' }),
        localChapters,
        language,
        i18n.locale,
        input.mappings,
        input.providerInfo,
      ),
  };
}

function MangaDetailRoute() {
  return (
    <LocaleScope>
      <LocalizedMangaDetailRoute />
    </LocaleScope>
  );
}

function LocalizedMangaDetailRoute() {
  return useMangaDetailRouteElement();
}

/** The title's saved chapter language; a pick shows at once, while it is being saved. */
function useTitleLanguage(
  db: ReturnType<typeof useLocalDb>,
  mangaId: MangaId,
  data: MangaDetailData | null | undefined,
) {
  const { t } = useLingui();
  const queryClient = useQueryClient();
  const languageMutation = useMutation({
    meta: saveFeedback(
      t({
        id: 'chapters.language.saveError',
        message: 'Could not save the chapter language.',
      }),
    ),
    mutationFn: (next: ContentSelection | undefined) => runChapterLanguageAction(db, mangaId, next),
    onMutate: () => queryClient.cancelQueries({ queryKey: libraryQueryKeys.all }),
    onSettled: async () => {
      // Awaited: the pick stays on screen until the saved row replaces it.
      await queryClient.invalidateQueries({
        queryKey: libraryQueryKeys.detail(mangaId),
        exact: true,
      });
      invalidateMangaCaches(queryClient);
    },
  });
  const titleSelection = languageMutation.isPending
    ? languageMutation.variables
    : data?.manga.chapterSelection;
  return { titleSelection, isSaving: languageMutation.isPending, save: languageMutation.mutate };
}

/**
 * No choice before the settings load, or when the title's one language is already the one shown:
 * its name stands there as plain text.
 */
function languageChoiceFor({
  selection,
  settings,
  mayHaveMore,
  ...choice
}: Omit<ChapterLanguageChoice, 'selection' | 'settings'> & {
  /** The source has not said which languages this title has, and it publishes in several. */
  readonly mayHaveMore: boolean;
  readonly selection: ContentSelection | undefined;
  readonly settings: ContentSelection | undefined;
}): ChapterLanguageChoice | undefined {
  if (selection === undefined || settings === undefined) return undefined;
  const [only, ...rest] = choice.options;
  const shown =
    only === undefined || chapterLanguageAllowed(contentSelectionLanguages(selection), only.tag);
  if (rest.length === 0 && shown && !mayHaveMore && choice.title === undefined) return undefined;
  return { ...choice, selection, settings };
}

/** The languages this title can be read in, and whether the source may have more. */
function titleLanguagesFor(
  chapters: MangaDetailData['chapters'],
  mapping: MangaProviderMapping | undefined,
  provider: ProviderUiInfo | undefined,
  canFetch: boolean,
) {
  const available = mapping?.availableLanguages;
  return {
    options: chapterLanguageOptions({
      chapters,
      mappingId: mapping?.id,
      available,
      canFetch,
      providerLanguages: provider?.languages,
    }),
    mayHaveMore: canFetch && available === undefined && (provider?.languages.length ?? 0) > 1,
  };
}

/** The title's chapters in its own language: the saved choice, the visible rows and their fetch. */
function useTitleChapters({
  db,
  ready,
  mangaId,
  data,
  activeMapping,
  activeProvider,
  providerInfo,
  isDetailRefreshing,
}: {
  readonly db: ReturnType<typeof useLocalDb>;
  readonly ready: boolean;
  readonly mangaId: MangaId;
  readonly data: MangaDetailData | null | undefined;
  readonly activeMapping: MangaProviderMapping | undefined;
  readonly activeProvider: ProviderUiInfo | undefined;
  readonly providerInfo: readonly ProviderUiInfo[] | undefined;
  readonly isDetailRefreshing: boolean;
}) {
  const chapters = data?.chapters ?? [];
  const queryClient = useQueryClient();
  const localChapterLanguages = localChapterLanguagesFor(
    chapters,
    activeMapping?.id,
    activeProvider?.languages,
  );

  const { titleSelection, isSaving, save } = useTitleLanguage(db, mangaId, data);
  const online = useOnlineStatus();
  const canFetchLanguages = online && providerCapability(activeProvider, 'metadata.chapters');
  // Saved rows cannot say whether every language was ever fetched, so picking All asks the source.
  const [allRequestedFor, setAllRequestedFor] = useStateReducer<string | null, string | null>(
    (_, next) => next,
    null,
  );

  const { selection, settingsSelection, selectionScopeKey, settingsScopeKey, windowPropsWith } =
    useDetailChapterWindow({
      db,
      ready,
      mangaId,
      mappings: data?.manga.providerMappings,
      activeMapping,
      activeProvider,
      providerInfo,
      localLanguages: localChapterLanguages,
      title: titleSelection,
    });
  const allScope = `${mangaId}:${activeMapping?.id ?? 'none'}`;
  const savedInSelection = chaptersInLanguages(
    chaptersForMapping(chapters, activeMapping?.id),
    titleSelection === undefined ? undefined : selection?.languages,
  ).length;
  const hasSelectedChapters =
    savedInSelection > 0 && !(titleSelection?.kind === 'all' && allRequestedFor === allScope);

  const chapterHydrationKey = chapterHydrationQueryKey(mangaId, activeMapping, selectionScopeKey);
  const chapterHydrationQuery = useQuery({
    queryKey: chapterHydrationKey,
    queryFn: async ({ signal }) => {
      const written = await hydrateProviderChaptersForMapping(db!, mangaId, activeMapping!, signal);
      // The badge, not only the detail list, changed with the hydrated rows.
      await queryClient.invalidateQueries({ queryKey: libraryQueryKeys.all });
      return written;
    },
    meta: { feedback: { surface: 'inline' }, providerNetwork: true },
    enabled:
      canHydrateChapters(activeProvider, activeMapping, ready, hasSelectedChapters) &&
      // The source is asked with the saved choice, so the save lands first.
      !isSaving &&
      !isDetailRefreshing,
    retry: retryTransient,
    retryDelay: transientRetryDelay,
    refetchInterval: transientRecoveryInterval,
    refetchOnReconnect: transientRecoveryOnResume,
    refetchOnWindowFocus: transientRecoveryOnResume,
    staleTime: Infinity,
    gcTime: 0,
  });

  const loadsLanguage =
    titleSelection !== undefined &&
    canFetchLanguages &&
    !hasSelectedChapters &&
    (isSaving || isDetailRefreshing);
  // Keep silent background recovery refetches calm while errored; manual Retry resets the query.
  const isLanguageLoading =
    (!chapterHydrationQuery.isError && chapterHydrationQuery.isFetching) || loadsLanguage;
  const retryChapters = () => {
    if (chapterHydrationQuery.isError) {
      void queryClient.resetQueries({ queryKey: chapterHydrationKey, exact: true });
      return;
    }
    void chapterHydrationQuery.refetch();
  };
  const languageChoice = languageChoiceFor({
    selection: selection?.selection,
    settings: settingsSelection?.selection,
    title: titleSelection,
    ...titleLanguagesFor(chapters, activeMapping, activeProvider, canFetchLanguages),
    offline: !online,
    loading: isLanguageLoading,
    onChoose: (next) => {
      setAllRequestedFor(next?.kind === 'all' && canFetchLanguages ? allScope : null);
      save(next);
    },
  });

  return {
    chapterHydrationQuery,
    chapterWindowProp: windowPropsWith(chapters, languageChoice),
    isLanguageLoading,
    retryChapters,
    settingsScopeKey,
  };
}

/** What the title's shop adds: late numbers, and the Discover page of a tag it has a genre for. */
function shopExtras(mapping: MangaProviderMapping | undefined) {
  const binding = mapping === undefined ? null : getProviderBinding(String(mapping.providerId));
  const genres = new Map(
    (binding?.genres ?? []).map((genre) => [genre.title.toLowerCase(), genre.id] as const),
  );
  return {
    lateNumbers: binding?.lateNumbers === true,
    sectionOf: (tag: MangaTag) => {
      const section = genres.get(tag.label.toLowerCase());
      return binding === null || section === undefined
        ? undefined
        : { provider: binding.providerId, section };
    },
  };
}

/** Behind the title's own refresh (`ready`): the score is an extra, silent when it cannot load. */
function useTitleScore(
  db: ReturnType<typeof useLocalDb>,
  data: MangaDetailData | null | undefined,
  ready: boolean,
): void {
  useCommunityNumbers(db, data ? [data.manga] : undefined, ready);
}

/** Route model + element; the component above only publishes the result. */
function useMangaDetailRouteElement() {
  const { t } = useLingui();
  const navigate = useNavigate();
  const router = useRouter();
  const queryClient = useQueryClient();
  const { id } = Route.useParams();
  const mangaId = toMangaId(id);
  const db = useLocalDb();
  const dbStatus = useLocalDbStatus();
  const retryDb = useLocalDbRetry();
  const ready = isDbReady(db, dbStatus);

  const localDetailQuery = useQuery({
    ...localMangaDetailQueryOptions(db!, mangaId),
    // Local-first: the surface resolves from SQLite and never waits for a provider.
    enabled: ready,
  });

  const detailRefreshQuery = useQuery({
    ...mangaDetailRefreshQueryOptions(db!, queryClient, mangaId),
    // The provider refresh runs beside the surface, never in front of it.
    enabled: ready && canRefreshMangaDetail(mangaId),
  });

  const data = localDetailQuery.data;
  const hasLocalDetail = data !== undefined && data !== null;
  useTitleScore(db, data, ready && !detailRefreshQuery.isFetching);
  // Stay on the calm detail skeleton during initial fetch and silent transient retries; once
  // recovery exhausts, keep the calm status surface steady while background recovery checks run.
  const awaitingFirstDetail =
    ready &&
    canRefreshMangaDetail(mangaId) &&
    !hasLocalDetail &&
    !detailRefreshQuery.isError &&
    detailRefreshQuery.isFetching;
  const detailFailed = !hasLocalDetail && detailRefreshQuery.isError;
  const providerRequestFailed = t({
    id: 'detail.providerRequestFailed',
    message: 'The shop request failed.',
  });
  const loadRetry = detailLoadRetryProps({
    sourceError: sourceLoadError(
      detailFailed,
      detailRefreshQuery.error,
      t({
        id: 'detail.sourceLoadError',
        message: 'This title could not be loaded from its shop. Try again.',
      }),
    ),
    retryLocal: () => (dbStatus === 'error' ? retryDb() : void localDetailQuery.refetch()),
    retrySource: () => {
      if (db === null) return;
      // A failed reset still re-reads: the page then shows the source's state again.
      void retryMangaDetailRefresh(db, queryClient, mangaId).catch(
        () => void detailRefreshQuery.refetch(),
      );
    },
  });

  const providerInfoQuery = useQuery({
    queryKey: extensionsQueryKeys.ui(),
    queryFn: () => fetchProviderUiInfo(db!),
    enabled: ready,
  });

  const duplicatesQuery = useQuery({
    queryKey: libraryQueryKeys.duplicates(mangaId),
    queryFn: () => findDuplicateCandidates(db!, mangaId),
    enabled: ready,
  });

  const downloadsQuery = useQuery({
    queryKey: downloadsQueryKeys.forManga(mangaId),
    queryFn: () => fetchMangaDownloads(db!, mangaId),
    enabled: ready,
  });
  const downloadEngine = useDownloadEngine();
  const downloadProgress = useDownloadProgress();

  function runDownloadCommand(chapterId: ChapterId, command: DownloadCommand): void {
    if (downloadEngine === null) return;
    const action = (() => {
      switch (command) {
        case 'download':
          return downloadEngine.enqueue(chapterId);
        case 'cancel':
          return downloadEngine.cancel(chapterId);
        case 'retry':
          return downloadEngine.retry(chapterId);
        case 'remove':
          return downloadEngine.remove(chapterId);
      }
    })();
    void action.catch((error: unknown) => {
      notify.failure({
        key: 'download-action',
        message: failureMessage(
          error,
          t({ id: 'detail.downloadError', message: 'Could not update the download.' }),
        ),
      });
    });
  }

  const providerLabels = useMemo(() => {
    const labels: Record<string, string> = {};
    for (const provider of providerInfoQuery.data ?? []) labels[provider.id] = provider.name;
    return labels;
  }, [providerInfoQuery.data]);

  const normalizedData = useMemo(() => {
    if (data === null || data === undefined) return data;
    const chapters = withProviderChapterLanguages(
      data.chapters,
      data.manga.providerMappings,
      providerInfoQuery.data,
    );
    return chapters === data.chapters ? data : { ...data, chapters };
  }, [data, providerInfoQuery.data]);

  const activeMapping = resolveActiveMapping(normalizedData);
  const shop = shopExtras(activeMapping);
  const activeProvider = providerInfoQuery.data?.find(
    (provider) => provider.id === activeMapping?.providerId,
  );
  const {
    chapterHydrationQuery,
    chapterWindowProp,
    isLanguageLoading,
    retryChapters,
    settingsScopeKey,
  } = useTitleChapters({
    db,
    ready,
    mangaId,
    data: normalizedData,
    activeMapping,
    activeProvider,
    providerInfo: providerInfoQuery.data,
    isDetailRefreshing: detailRefreshQuery.isFetching,
  });

  const recommendationsQuery = useQuery({
    queryKey: relatedQueryKey(mangaId, 'recommendations', activeMapping, settingsScopeKey),
    queryFn: ({ signal }) =>
      fetchProviderRelatedTitles(db!, activeMapping!, 'recommendations', signal),
    enabled: canLoadRelated(activeProvider, activeMapping, 'recommendations', ready),
    retry: false,
    meta: { providerNetwork: true },
  });

  const relatedTitlesQuery = useQuery({
    queryKey: relatedQueryKey(mangaId, 'related', activeMapping, settingsScopeKey),
    queryFn: ({ signal }) =>
      fetchProviderRelatedTitles(db!, activeMapping!, 'relatedTitles', signal),
    enabled: canLoadRelated(activeProvider, activeMapping, 'relatedTitles', ready),
    retry: false,
    meta: { providerNetwork: true },
  });

  const addMutation = useMutation(createAddToLibraryMutationOptions(db, queryClient, mangaId));
  const removeMutation = useMutation(
    createRemoveFromLibraryMutationOptions(db, queryClient, mangaId),
  );
  const favoriteMutation = useMutation(
    createToggleFavoriteMutationOptions(db, queryClient, mangaId),
  );
  const organizeMutation = useMutation(createLibraryOrganizationMutationOptions(db, queryClient));

  // Related covers carry the same heart and menu as every other cover.
  const libraryIndexQuery = useQuery({
    ...libraryCardIndexQueryOptions(db!),
    enabled: db !== null,
  });
  const libraryEntries = libraryIndexQuery.data?.entriesByManga;
  const cardActions = useMangaCardActions({
    db,
    queryClient,
    categories: libraryIndexQuery.data?.categories ?? [],
  });

  const providerMutation = useMutation({
    meta: saveFeedback(
      t({ id: 'detail.sourceUpdateError', message: 'Could not update the shop.' }),
    ),
    mutationFn: (action: Parameters<typeof runProviderAction>[3]) =>
      runProviderAction(db, mangaId, data, action),
    // A detail/card refetch started before the write would otherwise land after
    // it and repaint the previous mapping.
    onMutate: () => queryClient.cancelQueries({ queryKey: libraryQueryKeys.all }),
    onSettled: () => invalidateMangaCaches(queryClient),
  });

  const coverMutation = useMutation({
    meta: saveFeedback(
      t({ id: 'detail.coverUpdateError', message: 'Could not update the cover.' }),
    ),
    mutationFn: (coverImageUrl: string | undefined) => runCoverAction(db, mangaId, coverImageUrl),
    onSettled: () => invalidateMangaCaches(queryClient),
  });

  const chapterMutation = useMutation({
    meta: {
      feedback: {
        surface: 'inline',
        message: t({
          id: 'detail.readProgressError',
          message: 'Could not update read progress.',
        }),
        saving: true,
      },
    },
    mutationFn: (action: Parameters<typeof runChapterAction>[2]) =>
      runChapterAction(db, mangaId, action),
    onSettled: () => invalidateMangaCaches(queryClient),
  });

  const mergeMutation = useMutation({
    mutationFn: async (input: MergeDuplicateInput) => {
      if (db === null) {
        throw new Error(t({ id: 'detail.dbNotReady', message: 'Local database is not ready.' }));
      }
      const result = await mergeMangaIdentities(db, input);
      if (!result.ok) throw new Error(result.error.message);
      return result.value;
    },
    onMutate: () => queryClient.cancelQueries({ queryKey: libraryQueryKeys.all }),
    onSettled: () => {
      invalidateIdentityMergeCaches(queryClient);
    },
  });

  const unmergeMutation = useMutation({
    mutationFn: async (mappingId: ProviderMappingId) => {
      if (db === null) {
        throw new Error(t({ id: 'detail.dbNotReady', message: 'Local database is not ready.' }));
      }
      const result = await unmergeProviderMapping(db, { mangaId, mappingId });
      if (!result.ok) throw new Error(result.error.message);
      return result.value;
    },
    onMutate: () => queryClient.cancelQueries({ queryKey: libraryQueryKeys.all }),
    onSettled: () => {
      invalidateIdentityMergeCaches(queryClient);
    },
  });

  const duplicatesError = queryErrorMessage(duplicatesQuery.error, providerRequestFailed);
  const duplicatesState: DuplicateCandidatesState = {
    ...(duplicatesQuery.data === undefined ? {} : { items: duplicatesQuery.data }),
    isLoading: duplicatesQuery.isLoading,
    ...(duplicatesError === undefined ? {} : { error: duplicatesError }),
    onRetry: () => void duplicatesQuery.refetch(),
  };

  const chaptersError = queryErrorMessage(chapterHydrationQuery.error, providerRequestFailed);
  const isLibraryActionPending = anyActionPending([
    addMutation.isPending,
    removeMutation.isPending,
    favoriteMutation.isPending,
    organizeMutation.isPending,
  ]);

  return (
    <LibraryEntriesProvider entries={libraryEntries}>
      <MangaDetailPage
        mangaId={mangaId}
        data={detailOrNull(normalizedData)}
        opening={openedTitle(mangaId)}
        isLoading={isPageLoading(dbStatus, localDetailQuery.isLoading) || awaitingFirstDetail}
        isError={isPageError(dbStatus, localDetailQuery.isError)}
        {...loadRetry}
        onBack={() =>
          goBackOrLibrary({
            canGoBack: () => router.history.canGoBack(),
            back: () => router.history.back(),
            openLibrary: () => void navigate({ to: '/library', replace: true }),
          })
        }
        onOpenChapter={(chapterId) => void navigate(readerLocation(chapterId))}
        onAddToLibrary={() => addMutation.mutate(toLibraryEntryId(globalThis.crypto.randomUUID()))}
        onRemoveFromLibrary={() => removeMutation.mutate()}
        onToggleFavorite={() => favoriteMutation.mutate(!(data?.libraryEntry?.favorite ?? false))}
        onUnheart={() => {
          if (data !== null && data !== undefined) {
            cardActions.runAction(data.manga, CARD_ACTION.unheart, data.libraryEntry);
          }
        }}
        onCategoriesChange={categoriesChangeHandler(data, organizeMutation.mutateAsync)}
        onStatusChange={(status) => {
          const entryId = data?.libraryEntry?.id;
          if (entryId === undefined) return;
          organizeMutation.mutate({
            type: 'set_entries_status',
            entryIds: [entryId],
            status,
          });
        }}
        isLibraryActionPending={isLibraryActionPending}
        providerLabels={providerLabels}
        isProviderActionPending={providerMutation.isPending}
        onSelectProvider={(mappingId) =>
          providerMutation.mutateAsync({ type: 'select', mappingId })
        }
        onSetDefaultProvider={(mappingId) =>
          providerMutation.mutateAsync({ type: 'default', mappingId })
        }
        onSetPreferredChapterSource={(mappingId) =>
          providerMutation.mutateAsync({ type: 'preferred', mappingId })
        }
        isChapterActionPending={chapterMutation.isPending}
        isChaptersLoading={isLanguageLoading}
        chapterWindow={chapterWindowProp}
        {...(chaptersError === undefined ? {} : { chaptersError })}
        onRetryChapters={retryChapters}
        onSetChapterRead={(chapterId, read) =>
          chapterMutation.mutateAsync({ type: 'set', chapterId, read })
        }
        onMarkPreviousChaptersRead={(chapterId) =>
          chapterMutation.mutateAsync({ type: 'previous', chapterId })
        }
        {...(downloadsQuery.data === undefined ? {} : { downloads: downloadsQuery.data })}
        downloadProgress={downloadProgress}
        isDownloadPending={downloadEngine === null}
        onDownloadCommand={runDownloadCommand}
        isCoverActionPending={coverMutation.isPending}
        largeCoverUrl={largeCoverUrl}
        onSetCoverImageUrl={(url) => coverMutation.mutateAsync(url)}
        onOpenMigration={(providerId) =>
          void navigate({
            to: '/migration',
            search: buildMigrationHandoff(mangaId, providerId),
          })
        }
        onOpenProviderSettings={(providerId) =>
          void navigate({ to: '/extensions/$providerId', params: { providerId } })
        }
        onOpenReaderSettings={() =>
          void navigate({ to: '/settings/reader', search: { title: String(mangaId) } } as never)
        }
        lateNumbers={shop.lateNumbers}
        canOpenTag={(tag) => shop.sectionOf(tag) !== undefined}
        onOpenTag={(tag) => {
          const section = shop.sectionOf(tag);
          if (section !== undefined) void navigate({ to: '/discover', search: section });
        }}
        {...pickRelatedProps({
          canRecommend: providerCapability(activeProvider, 'metadata.recommendations'),
          canRelate: providerCapability(activeProvider, 'metadata.relatedTitles'),
          recommendations: recommendationsQuery,
          relatedTitles: relatedTitlesQuery,
          fallbackMessage: providerRequestFailed,
        })}
        onOpenRelatedManga={(relatedMangaId) =>
          void navigate({ to: '/manga/$id', params: { id: relatedMangaId } })
        }
        onRelatedCardAction={(manga, action) =>
          cardActions.runAction(manga, action, libraryEntries?.get(manga.id))
        }
        duplicates={duplicatesState}
        isMergePending={mergeMutation.isPending}
        loadMergePreview={(targetId, sourceId) => {
          if (db === null) {
            throw new Error(
              t({ id: 'detail.dbNotReady', message: 'Local database is not ready.' }),
            );
          }
          return previewMergeMangaIdentities(db, targetId, sourceId);
        }}
        onMerge={(input) => mergeMutation.mutateAsync(input).then(() => undefined)}
        onMerged={(targetId) => {
          if (targetId !== mangaId) {
            void navigate({ to: '/manga/$id', params: { id: targetId }, replace: true });
          }
        }}
        isUnmergePending={unmergeMutation.isPending}
        loadUnmergePreview={(mappingId) => {
          if (db === null) {
            throw new Error(
              t({ id: 'detail.dbNotReady', message: 'Local database is not ready.' }),
            );
          }
          return previewUnmergeProviderMapping(db, mangaId, mappingId);
        }}
        onUnmerge={(mappingId) => unmergeMutation.mutateAsync(mappingId).then(() => undefined)}
      />
      {cardActions.dialogs}
    </LibraryEntriesProvider>
  );
}

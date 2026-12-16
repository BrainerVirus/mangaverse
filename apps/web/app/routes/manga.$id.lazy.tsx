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
  findDuplicateCandidates,
  libraryQueryKeys,
  MangaDetailPage,
  useChapterWindow,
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
  toLibraryEntryId,
  toMangaId,
  type ChapterId,
  type ContentSelectionResolution,
  type MangaId,
  type MangaProviderMapping,
  type ProviderMappingId,
} from '@app/shared';
import { notify } from '@app/design-system';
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
  anyActionPending,
  canHydrateChapters,
  canLoadRelated,
  categoriesChangeHandler,
  chapterHydrationQueryKey,
  countChaptersForMapping,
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
  runCoverAction,
  runProviderAction,
  sourceLoadError,
} from '../queries/manga-detail-route-helpers.js';
import { saveFeedback } from '../lib/feedback.js';
import { readerSessionState } from '../lib/navigation-history.js';
import { failureMessage } from '../lib/app-feedback.js';
import { appSettingsQueryOptions } from '../queries/settings-query-options.js';
import { providerQueryScopeKey } from '../lib/provider-query-scope.js';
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
): ChapterWindowProps | undefined {
  if (selection === undefined) return undefined;
  const filteredByLanguage = selection.selection.kind === 'only';
  if (selection.noMatch) {
    return {
      chapters: [],
      noMatch: { available: selection.available },
      availableLanguages: selection.available,
      filteredByLanguage,
    };
  }
  // Keep the local detail snapshot visible until the live window has rows:
  // a transient empty override unmounts the hero Continue action and remounts
  // it under the sticky observer.
  if (window.isLoading && window.rows.length === 0) return undefined;
  return {
    chapters: window.rows.map(chapterRowToChapter),
    availableLanguages: selection.available,
    filteredByLanguage,
    ...(window.isLoading ? { isLoading: true } : {}),
    ...(window.isError ? { error: chaptersLoadMessage } : {}),
  };
}

function useDetailChapterWindow(input: {
  readonly db: LocalDataHandle | null;
  readonly ready: boolean;
  readonly mangaId: MangaId;
  readonly activeMapping: MangaProviderMapping | undefined;
  readonly activeProvider: ProviderUiInfo | undefined;
  readonly providerInfo: readonly ProviderUiInfo[] | undefined;
  readonly localLanguages: readonly string[];
}): {
  readonly chapterWindowProps: ChapterWindowProps | undefined;
  readonly selectionScopeKey: string;
} {
  const { t } = useLingui();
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
  const selection = detailSelectionFor({
    appSettings: appSettingsQuery.data?.settings,
    providerInfo: input.providerInfo,
    providerSettings: providerSettingsQuery.data,
    mapping: input.activeMapping,
    provider: input.activeProvider,
    localLanguages: input.localLanguages,
  });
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
  const selectionScopeKey =
    selection === undefined
      ? 'unresolved'
      : providerQueryScopeKey({
          approvalRevision: input.activeProvider?.approvalRevision ?? 'missing',
          resolution: selection,
        });
  return {
    chapterWindowProps: chapterWindowPropsFor(
      selection,
      window,
      t({ id: 'chapters.loadFailedMessage', message: 'Could not load chapters.' }),
    ),
    selectionScopeKey,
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
  const awaitingFirstDetail =
    ready && canRefreshMangaDetail(mangaId) && !hasLocalDetail && detailRefreshQuery.isFetching;
  const detailFailed =
    !hasLocalDetail && detailRefreshQuery.isError && !detailRefreshQuery.isFetching;
  const providerRequestFailed = t({
    id: 'detail.providerRequestFailed',
    message: 'The provider request failed.',
  });
  const loadRetry = detailLoadRetryProps({
    sourceError: sourceLoadError(
      detailFailed,
      detailRefreshQuery.error,
      t({
        id: 'detail.sourceLoadError',
        message: 'This title could not be loaded from its source. Try again.',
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

  const activeMapping = resolveActiveMapping(data);
  const activeProvider = providerInfoQuery.data?.find(
    (provider) => provider.id === activeMapping?.providerId,
  );
  const localChapterLanguages = localChapterLanguagesFor(data?.chapters ?? [], activeMapping?.id);

  const { chapterWindowProps: chapterWindowProp, selectionScopeKey } = useDetailChapterWindow({
    db,
    ready,
    mangaId,
    activeMapping,
    activeProvider,
    providerInfo: providerInfoQuery.data,
    localLanguages: localChapterLanguages,
  });

  const recommendationsQuery = useQuery({
    queryKey: relatedQueryKey(mangaId, 'recommendations', activeMapping, selectionScopeKey),
    queryFn: ({ signal }) =>
      fetchProviderRelatedTitles(db!, activeMapping!, 'recommendations', signal),
    enabled: canLoadRelated(activeProvider, activeMapping, 'recommendations', ready),
    retry: false,
    meta: { providerNetwork: true },
  });

  const relatedTitlesQuery = useQuery({
    queryKey: relatedQueryKey(mangaId, 'related', activeMapping, selectionScopeKey),
    queryFn: ({ signal }) =>
      fetchProviderRelatedTitles(db!, activeMapping!, 'relatedTitles', signal),
    enabled: canLoadRelated(activeProvider, activeMapping, 'relatedTitles', ready),
    retry: false,
    meta: { providerNetwork: true },
  });

  const chapterHydrationQuery = useQuery({
    queryKey: chapterHydrationQueryKey(mangaId, activeMapping, selectionScopeKey),
    queryFn: async ({ signal }) => {
      const written = await hydrateProviderChaptersForMapping(db!, mangaId, activeMapping!, signal);
      // The badge, not only the detail list, changed with the hydrated rows.
      await queryClient.invalidateQueries({ queryKey: libraryQueryKeys.all });
      return written;
    },
    meta: { feedback: { surface: 'inline' }, providerNetwork: true },
    enabled:
      canHydrateChapters(
        activeProvider,
        activeMapping,
        ready,
        countChaptersForMapping(data, activeMapping) > 0,
      ) && !detailRefreshQuery.isFetching,
    retry: false,
    staleTime: Infinity,
    gcTime: 0,
  });

  const addMutation = useMutation(createAddToLibraryMutationOptions(db, queryClient, mangaId));
  const removeMutation = useMutation(
    createRemoveFromLibraryMutationOptions(db, queryClient, mangaId),
  );
  const favoriteMutation = useMutation(
    createToggleFavoriteMutationOptions(db, queryClient, mangaId),
  );
  const organizeMutation = useMutation(createLibraryOrganizationMutationOptions(db, queryClient));

  const providerMutation = useMutation({
    meta: saveFeedback(
      t({ id: 'detail.sourceUpdateError', message: 'Could not update the source.' }),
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
    <MangaDetailPage
      mangaId={mangaId}
      data={detailOrNull(data)}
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
      onSelectProvider={(mappingId) => providerMutation.mutateAsync({ type: 'select', mappingId })}
      onSetDefaultProvider={(mappingId) =>
        providerMutation.mutateAsync({ type: 'default', mappingId })
      }
      onSetPreferredChapterSource={(mappingId) =>
        providerMutation.mutateAsync({ type: 'preferred', mappingId })
      }
      isChapterActionPending={chapterMutation.isPending}
      isChaptersLoading={chapterHydrationQuery.isFetching}
      chapterWindow={chapterWindowProp}
      {...(chaptersError === undefined ? {} : { chaptersError })}
      onRetryChapters={() => void chapterHydrationQuery.refetch()}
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
      duplicates={duplicatesState}
      isMergePending={mergeMutation.isPending}
      loadMergePreview={(targetId, sourceId) => {
        if (db === null) {
          throw new Error(t({ id: 'detail.dbNotReady', message: 'Local database is not ready.' }));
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
          throw new Error(t({ id: 'detail.dbNotReady', message: 'Local database is not ready.' }));
        }
        return previewUnmergeProviderMapping(db, mangaId, mappingId);
      }}
      onUnmerge={(mappingId) => unmergeMutation.mutateAsync(mappingId).then(() => undefined)}
    />
  );
}

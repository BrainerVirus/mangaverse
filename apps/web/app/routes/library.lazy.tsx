import { createLazyFileRoute, useNavigate } from '@tanstack/react-router';
import { useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { useLingui } from '@lingui/react/macro';
import { useCallback, useMemo, useState } from 'react';
import { useStateReducer } from '@app/design-system';
import type { LocalDataHandle } from '@/data/local-data-handle';
import { extensionsQueryKeys, fetchProviderUiInfo } from '@app/extensions';
import {
  announceUpdateResult,
  chooseAnotherSourceSearch,
  createSavedLibraryView,
  deleteSavedLibraryView,
  editEntriesOptimistically,
  fetchLibrarySavedViews,
  fetchNextUnreadChapter,
  hasLibraryFilters,
  LibraryPage,
  libraryQueryKeys,
  providerHasAlternateSource,
  renameSavedLibraryView,
  useLibraryList,
  type LibraryMigrationSelection,
  type LibraryOrganizationAction,
} from '@/features/library';
import {
  libraryShelfIdFromSearch,
  librarySearchFromViewState,
  libraryViewStateFromSearch,
} from '../lib/library-route-search.js';
import { MIGRATION_BATCH_LIMIT } from '@/features/migration/index.js';
import { toLibraryViewId } from '@app/shared';
import type {
  ChapterId,
  LibraryFilter,
  LibrarySavedView,
  LibraryShelfPredicate,
  LibraryViewId,
  LibraryViewState,
  MangaId,
  ProviderId,
} from '@app/shared';
import type { LibraryItem, LibraryPageData } from '@/features/library/types.js';
import type { LibraryUpdateItem } from '@/features/library/update-queue.js';
import type { LibraryOverviewData } from '@/features/library/fetch-library-overview.js';
import {
  libraryOverviewQueryOptions,
  libraryUpdateReportQueryOptions,
} from '../queries/library-query-options.js';
import { useSimilarTitles } from '../queries/use-similar-titles.js';
import { useCommunityNumbers } from '../queries/source-numbers.js';
import { appSettingsQueryOptions } from '../queries/settings-query-options.js';
import { createLibraryOrganizationMutationOptions } from '../queries/library-mutation-options.js';
import { useMangaCardActions } from '@/features/card-actions/use-manga-card-actions.js';
import { fetchLibraryOfflineSummaries } from '@/features/downloads/index.js';
import { feedback } from '../lib/app-feedback.js';
import { saveFeedback } from '../lib/feedback.js';
import { useLibraryUpdateCheck } from '../lib/library-update-check.js';
import { subscribeToLocalChanges } from '../lib/local-db.js';
import { readerSessionState } from '../lib/navigation-history.js';
import { useOwnHistoryIndex } from '../lib/use-own-history-index.js';
import { useLocalDb, useLocalDbStatus, useLocalDbRetry } from '../providers/local-db-provider.js';
import { LocaleScope } from '@/i18n/LocaleScope';
import { QuickLookHost } from '@/features/quick-look/components/QuickLookHost.js';

export const Route = createLazyFileRoute('/library')({
  component: LibraryRoute,
});

type SavedViewCommand =
  | {
      readonly type: 'create';
      readonly input: { readonly name: string; readonly filter: LibraryFilter };
    }
  | { readonly type: 'rename'; readonly id: LibraryViewId; readonly name: string }
  | { readonly type: 'delete'; readonly id: LibraryViewId };

async function runSavedViewCommand(
  db: LocalDataHandle | null,
  queryClient: QueryClient,
  command: SavedViewCommand,
): Promise<void> {
  if (db === null) throw new Error('Local database is not ready.');
  if (command.type === 'create') await createSavedLibraryView(db, command.input);
  else if (command.type === 'rename') await renameSavedLibraryView(db, command.id, command.name);
  else await deleteSavedLibraryView(db, command.id);
  await queryClient.invalidateQueries({ queryKey: libraryQueryKeys.savedViews() });
}

/** Every title the visible grid needs an offline summary for, in one bulk read. */
function libraryOfflineMangaIds(items: readonly LibraryItem[] | undefined): MangaId[] {
  const ids = new Set<MangaId>();
  for (const item of items ?? []) ids.add(item.manga.id);
  return [...ids].sort((left, right) => (left < right ? -1 : left > right ? 1 : 0));
}

/** The library's one title, when it has just one and nothing narrows the list. */
function onlyTitle(data: LibraryPageData | undefined, narrowed: boolean): LibraryItem | undefined {
  return !narrowed && data?.items.length === 1 ? data.items[0] : undefined;
}

function canLoadOfflineSummaries(dbReady: boolean, mangaIds: readonly MangaId[]): boolean {
  return dbReady && mangaIds.length > 0;
}

/**
 * True only while the first load of what sits above the grid runs: the shelves, the saved-view
 * chips and the last update report, each its own read that would push the rows down. A later filter change refetches them without
 * swapping the rows for placeholders, so the flag latches off once they have settled.
 */
function useOverviewFirstLoad(isPending: boolean): boolean {
  const [settled, settle] = useStateReducer((_settled: boolean, next: true) => next, false);
  if (!settled && !isPending) settle(true);
  return !settled && isPending;
}

/**
 * The restorable view (filter, sort, category, layout) lives in the URL so Back
 * from a title and a reload reopen the same list. A fresh history entry re-seeds
 * it; replacing the URL while the toolbar changes leaves this entry in place.
 */
function resolveActiveShelf(
  savedViews:
    | readonly {
        readonly id: LibraryViewId;
        readonly predicate: LibraryShelfPredicate;
      }[]
    | undefined,
  isPending: boolean,
  shelfId: LibraryViewId | undefined,
) {
  const active = savedViews?.find((view) => view.id === shelfId);
  return {
    activeShelfId: active?.id,
    shelfPending: shelfId !== undefined && isPending,
    shelfPredicate: active?.predicate,
  };
}

function libraryCategories(data: LibraryPageData | undefined) {
  return data?.categories ?? [];
}

function libraryExplicitContent(
  settings: { readonly settings: { readonly explicitContent: boolean } } | undefined,
): boolean {
  return settings?.settings.explicitContent ?? false;
}

function librarySavedViewList(
  views: readonly LibrarySavedView[] | undefined,
): readonly LibrarySavedView[] {
  return views ?? [];
}

function libraryLoading(dbStatus: string, isLoading: boolean, shelfPending: boolean): boolean {
  return dbStatus === 'loading' || isLoading || shelfPending;
}

function libraryErrored(dbStatus: string, isError: boolean): boolean {
  return dbStatus === 'error' || isError;
}

function overviewProp(overview: LibraryOverviewData | undefined) {
  return overview === undefined ? {} : { overview };
}

function loadMoreProp(hasMore: boolean, loadMore: () => Promise<void>) {
  return hasMore ? { onLoadMore: loadMore } : {};
}

function retryProp(dbStatus: string, retry: () => void) {
  return dbStatus === 'error' ? { onRetry: retry } : {};
}

function migrateSelectionSearch(selection: LibraryMigrationSelection) {
  const { sourceProviderIds } = selection;
  return {
    ids: [...selection.mangaIds],
    ...(sourceProviderIds.length === 0 ? {} : { sources: [...sourceProviderIds] }),
  };
}

function organizeLibraryAction(input: {
  readonly items: Parameters<typeof editEntriesOptimistically>[0] | null;
  readonly action: LibraryOrganizationAction;
  readonly mutateAsync: (action: LibraryOrganizationAction) => Promise<void>;
  readonly queryClient: QueryClient;
  readonly failureFeedback: Parameters<typeof feedback.onFailure>[1]['feedback'];
}): Promise<void> {
  const { items, action, queryClient } = input;
  if (
    items === null ||
    (action.type !== 'set_entries_status' && action.type !== 'set_entries_favorite')
  ) {
    return input.mutateAsync(action);
  }
  const edit =
    action.type === 'set_entries_status'
      ? ({ field: 'status', value: action.status } as const)
      : ({ field: 'favorite', value: action.favorite } as const);
  return editEntriesOptimistically(items, action.entryIds, edit).then(
    () => void queryClient.invalidateQueries({ queryKey: libraryQueryKeys.all }),
    (error: unknown) => {
      feedback.onFailure(error, {
        source: 'library.organize',
        feedback: input.failureFeedback,
      });
      throw error;
    },
  );
}

function buildSourceLabels(
  providers: readonly { readonly id: string; readonly name: string }[] | undefined,
): Record<string, string> {
  const labels: Record<string, string> = {};
  for (const provider of providers ?? []) labels[provider.id] = provider.name;
  return labels;
}

function chooseAnotherSource(
  item: LibraryUpdateItem,
  open: (search: ReturnType<typeof chooseAnotherSourceSearch>) => void,
): void {
  if (item.providerId === undefined) return;
  open(
    chooseAnotherSourceSearch({
      mangaId: String(item.mangaId),
      providerId: String(item.providerId),
    }),
  );
}

function providerAlternateSource(
  providers: Parameters<typeof providerHasAlternateSource>[0] | undefined,
  providerId: ProviderId | undefined,
): boolean {
  return providerHasAlternateSource(
    providers ?? [],
    providerId === undefined ? undefined : String(providerId),
  );
}

function LibraryRoute() {
  const search = Route.useSearch();
  const historyIndex = useOwnHistoryIndex('/library');
  return (
    <LocaleScope>
      <LibraryRouteContent
        key={historyIndex}
        initialViewState={libraryViewStateFromSearch(search)}
        shelfId={libraryShelfIdFromSearch(search)}
      />
    </LocaleScope>
  );
}

function LibraryRouteContent({
  initialViewState,
  shelfId,
}: {
  readonly initialViewState: LibraryViewState;
  readonly shelfId: LibraryViewId | undefined;
}) {
  const { t, i18n } = useLingui();
  const navigate = useNavigate({ from: '/library' });
  const queryClient = useQueryClient();
  const db = useLocalDb();
  const dbStatus = useLocalDbStatus();
  const retryDb = useLocalDbRetry();
  const [viewState, setViewState] = useState<LibraryViewState>(initialViewState);
  const updateRouteState = useCallback(
    (next: LibraryViewState, nextShelfId: LibraryViewId | undefined) => {
      setViewState(next);
      // One history entry: Back restores the list instead of each filter step.
      void navigate({
        search: librarySearchFromViewState(next, nextShelfId),
        replace: true,
        resetScroll: false,
      });
    },
    [navigate],
  );
  const updateViewState = useCallback(
    (next: LibraryViewState) => updateRouteState(next, shelfId),
    [shelfId, updateRouteState],
  );
  const organizeMutation = useMutation(createLibraryOrganizationMutationOptions(db, queryClient));

  const openManga = useCallback(
    (mangaId: MangaId) => {
      void navigate({ to: '/manga/$id', params: { id: mangaId } });
    },
    [navigate],
  );
  const openChapter = useCallback(
    (chapterId: ChapterId) => {
      void navigate({
        to: '/reader/$chapterId',
        params: { chapterId },
        state: (previous) => ({ ...previous, ...readerSessionState }),
      });
    },
    [navigate],
  );
  /** The first unread chapter by the title's own order; a title with none opens its page. */
  const startReading = useCallback(
    (mangaId: MangaId) => {
      if (db === null) return;
      void fetchNextUnreadChapter(db, mangaId).then(
        (chapter) => (chapter === undefined ? openManga(mangaId) : openChapter(chapter.id)),
        () => openManga(mangaId),
      );
    },
    [db, openChapter, openManga],
  );
  const migrateSelection = useCallback(
    (selection: LibraryMigrationSelection) => {
      void navigate({ to: '/migration', search: migrateSelectionSearch(selection) });
    },
    [navigate],
  );

  const dbReady = dbStatus === 'ready' && db !== null;
  const savedViews = useQuery({
    queryKey: libraryQueryKeys.savedViews(),
    queryFn: () => fetchLibrarySavedViews(db!),
    enabled: dbReady,
    staleTime: 0,
  });
  const { activeShelfId, shelfPending, shelfPredicate } = resolveActiveShelf(
    savedViews.data,
    savedViews.isPending,
    shelfId,
  );
  const { data, isLoading, isError, items, hasMore, loadMore } = useLibraryList(
    dbReady ? db : null,
    viewState,
    subscribeToLocalChanges,
    shelfPredicate,
  );
  const overview = useQuery({
    ...libraryOverviewQueryOptions(db!, viewState.filter, shelfPredicate),
    enabled: dbReady,
  });
  const offlineMangaIds = useMemo(() => libraryOfflineMangaIds(data?.items), [data]);
  const offlineQuery = useQuery({
    queryKey: libraryQueryKeys.offlineSummaries(offlineMangaIds),
    queryFn: () => fetchLibraryOfflineSummaries(db!, offlineMangaIds),
    enabled: canLoadOfflineSummaries(dbReady, offlineMangaIds),
  });
  const savedReport = useQuery({
    ...libraryUpdateReportQueryOptions(db!),
    enabled: dbReady,
  });
  const isOverviewLoading = useOverviewFirstLoad(
    overview.isPending || savedReport.isPending || savedViews.isPending,
  );
  const appSettings = useQuery({
    ...appSettingsQueryOptions(db!),
    enabled: dbReady,
  });
  const explicitContent = libraryExplicitContent(appSettings.data);
  const providerInfo = useQuery({
    queryKey: extensionsQueryKeys.ui(),
    queryFn: () => fetchProviderUiInfo(db!),
    enabled: dbReady,
  });
  const sourceLabels = useMemo(() => buildSourceLabels(providerInfo.data), [providerInfo.data]);

  const similar = useSimilarTitles({
    db: dbReady ? db : null,
    only: onlyTitle(data, activeShelfId !== undefined || hasLibraryFilters(viewState.filter)),
    explicitContent: appSettings.data?.settings.explicitContent,
  });
  useCommunityNumbers(db, similar.titles.length > 0 ? similar.titles : undefined, dbReady);

  const runSavedView = (command: SavedViewCommand): Promise<void> =>
    runSavedViewCommand(db, queryClient, command);
  const updateCheck = useLibraryUpdateCheck({
    db: dbReady ? db : null,
    queryClient,
    explicitContent,
  });

  /**
   * Status and favorite edits apply to the list at once and roll back if the host refuses them;
   * every other action still runs through its Query mutation.
   */
  const organize = (action: LibraryOrganizationAction): Promise<void> =>
    organizeLibraryAction({
      items,
      action,
      mutateAsync: organizeMutation.mutateAsync,
      queryClient,
      failureFeedback: saveFeedback(
        t({ id: 'library.updateError', message: 'Could not update your library.' }),
      ).feedback,
    });

  const cardActions = useMangaCardActions({
    db,
    queryClient,
    categories: libraryCategories(data),
    onOrganize: (action) => organize(action),
    onContinueReading: (manga, entry) => {
      if (entry.lastReadChapterId !== undefined) openChapter(entry.lastReadChapterId);
      else startReading(manga.id);
    },
  });

  return (
    <>
      <LibraryPage
        data={data}
        isLoading={libraryLoading(dbStatus, isLoading, shelfPending)}
        isError={libraryErrored(dbStatus, isError)}
        viewState={viewState}
        onViewStateChange={updateViewState}
        onOpenManga={openManga}
        onOpenUpdates={() => void navigate({ to: '/library/updates' })}
        onOpenHistory={() => void navigate({ to: '/library/history' })}
        onOpenActivity={() => void navigate({ to: '/library/activity' })}
        onCardAction={(manga, action, entry) => cardActions.runAction(manga, action, entry)}
        onOpenChapter={openChapter}
        onStartReading={startReading}
        similar={similar.titles}
        onSeeAllSimilar={() => void navigate({ to: '/discover', search: similar.section ?? {} })}
        {...overviewProp(overview.data)}
        offlineByManga={offlineQuery.data}
        isOverviewLoading={isOverviewLoading}
        updates={{
          status: updateCheck.running ? 'running' : 'idle',
          report: updateCheck.report ?? savedReport.data ?? undefined,
          onCheck: () =>
            void updateCheck
              .check()
              .then((report) =>
                announceUpdateResult(report, i18n, () => void navigate({ to: '/library/updates' })),
              ),
          onCancel: updateCheck.cancel,
          onRetry: (entryIds) => void updateCheck.retry(entryIds),
          onClearReport: () => void updateCheck.clearReport(),
          onOpenUpdates: () => void navigate({ to: '/library/updates' }),
        }}
        onChooseAnotherSource={(item) =>
          chooseAnotherSource(item, (search) => void navigate({ to: '/migration', search }))
        }
        canChooseAnotherSource={(providerId: ProviderId | undefined) =>
          providerAlternateSource(providerInfo.data, providerId)
        }
        onManageProviders={() => void navigate({ to: '/extensions' })}
        {...loadMoreProp(hasMore, loadMore)}
        onOrganize={(action) => organize(action)}
        onMigrate={migrateSelection}
        migrationBatchLimit={MIGRATION_BATCH_LIMIT}
        sourceLabels={sourceLabels}
        quickLookHost={
          <QuickLookHost
            onOpenManga={openManga}
            onOpenChapter={openChapter}
            sourceLabels={sourceLabels}
          />
        }
        savedViews={librarySavedViewList(savedViews.data)}
        activeShelfId={activeShelfId}
        onSelectShelf={(view) =>
          updateRouteState({ ...viewState, filter: {} }, toLibraryViewId(view.id))
        }
        onClearShelf={() => updateRouteState(viewState, undefined)}
        onCreateSavedView={(input) => runSavedView({ type: 'create', input })}
        onRenameSavedView={(id, name) => runSavedView({ type: 'rename', id, name })}
        onDeleteSavedView={(id) => runSavedView({ type: 'delete', id })}
        onBrowse={() => void navigate({ to: '/extensions' })}
        onGoDiscover={() => void navigate({ to: '/discover' })}
        onRestoreBackup={() => void navigate({ to: '/backup' })}
        {...retryProp(dbStatus, retryDb)}
      />
      {cardActions.dialogs}
    </>
  );
}

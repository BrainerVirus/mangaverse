import { createLazyFileRoute, useNavigate, useRouterState } from '@tanstack/react-router';
import { useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { useLingui } from '@lingui/react/macro';
import { useCallback, useMemo, useState } from 'react';
import { useStateReducer } from '@app/design-system';
import type { LocalDataHandle } from '@/data/local-data-handle';
import { extensionsQueryKeys, fetchProviderUiInfo } from '@app/extensions';
import {
  chooseAnotherSourceSearch,
  createSavedLibraryView,
  deleteSavedLibraryView,
  editEntriesOptimistically,
  fetchLibrarySavedViews,
  LibraryPage,
  libraryQueryKeys,
  providerHasAlternateSource,
  renameSavedLibraryView,
  useLibraryList,
  type LibraryMigrationSelection,
  type LibraryOrganizationAction,
} from '@/features/library';
import {
  librarySearchFromViewState,
  libraryViewStateFromSearch,
} from '../lib/library-route-search.js';
import { MIGRATION_BATCH_LIMIT } from '@/features/migration/index.js';
import type {
  ChapterId,
  LibraryFilter,
  LibraryViewId,
  LibraryViewState,
  MangaId,
  ProviderId,
} from '@app/shared';
import type { LibraryItem } from '@/features/library/types.js';
import type { LibraryOverviewData } from '@/features/library/fetch-library-overview.js';
import {
  libraryOverviewQueryOptions,
  libraryUpdateReportQueryOptions,
} from '../queries/library-query-options.js';
import { appSettingsQueryOptions } from '../queries/settings-query-options.js';
import { createLibraryOrganizationMutationOptions } from '../queries/library-mutation-options.js';
import { useMangaCardActions } from '@/features/card-actions/use-manga-card-actions.js';
import { fetchLibraryOfflineSummaries } from '@/features/downloads/index.js';
import { feedback } from '../lib/app-feedback.js';
import { saveFeedback } from '../lib/feedback.js';
import { useLibraryUpdateCheck } from '../lib/library-update-check.js';
import { subscribeToLocalChanges } from '../lib/local-db.js';
import { readerSessionState } from '../lib/navigation-history.js';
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

/** Every title the visible grid and shelves need an offline summary for, in one bulk read. */
function libraryOfflineMangaIds(
  items: readonly LibraryItem[] | undefined,
  overview: LibraryOverviewData | undefined,
): MangaId[] {
  const ids = new Set<MangaId>();
  for (const item of items ?? []) ids.add(item.manga.id);
  for (const item of overview?.continueReading ?? []) ids.add(item.item.manga.id);
  for (const item of overview?.recentlyUpdated ?? []) ids.add(item.item.manga.id);
  return [...ids].sort((left, right) => (left < right ? -1 : left > right ? 1 : 0));
}

function canLoadOfflineSummaries(dbReady: boolean, mangaIds: readonly MangaId[]): boolean {
  return dbReady && mangaIds.length > 0;
}

/**
 * True only while the shelves' first load runs. A later filter change refetches them without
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
function LibraryRoute() {
  const search = Route.useSearch();
  const historyIndex = useRouterState({
    select: (state) => state.location.state.__TSR_index ?? 0,
  });
  return (
    <LocaleScope>
      <LibraryRouteContent
        key={historyIndex}
        initialViewState={libraryViewStateFromSearch(search)}
      />
    </LocaleScope>
  );
}

function LibraryRouteContent({
  initialViewState,
}: {
  readonly initialViewState: LibraryViewState;
}) {
  const { t } = useLingui();
  const navigate = useNavigate({ from: '/library' });
  const queryClient = useQueryClient();
  const db = useLocalDb();
  const dbStatus = useLocalDbStatus();
  const retryDb = useLocalDbRetry();
  const [viewState, setViewState] = useState<LibraryViewState>(initialViewState);
  const updateViewState = useCallback(
    (next: LibraryViewState) => {
      setViewState(next);
      // One history entry: Back restores the list instead of each filter step.
      void navigate({
        search: librarySearchFromViewState(next),
        replace: true,
        resetScroll: false,
      });
    },
    [navigate],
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
  const migrateSelection = useCallback(
    (selection: LibraryMigrationSelection) => {
      void navigate({
        to: '/migration',
        search: {
          ids: [...selection.mangaIds],
          ...(selection.sourceProviderIds.length === 0
            ? {}
            : { sources: [...selection.sourceProviderIds] }),
        },
      });
    },
    [navigate],
  );

  const dbReady = dbStatus === 'ready' && db !== null;
  const { data, isLoading, isError, items, hasMore, loadMore } = useLibraryList(
    dbReady ? db : null,
    viewState,
    subscribeToLocalChanges,
  );
  const overview = useQuery({
    ...libraryOverviewQueryOptions(db!, viewState.filter),
    enabled: dbReady,
  });
  const isOverviewLoading = useOverviewFirstLoad(overview.isPending);
  const offlineMangaIds = useMemo(
    () => libraryOfflineMangaIds(data?.items, overview.data),
    [data?.items, overview.data],
  );
  const offlineQuery = useQuery({
    queryKey: libraryQueryKeys.offlineSummaries(offlineMangaIds),
    queryFn: () => fetchLibraryOfflineSummaries(db!, offlineMangaIds),
    enabled: canLoadOfflineSummaries(dbReady, offlineMangaIds),
  });
  const savedReport = useQuery({
    ...libraryUpdateReportQueryOptions(db!),
    enabled: dbReady,
  });
  const appSettings = useQuery({
    ...appSettingsQueryOptions(db!),
    enabled: dbReady,
  });
  const explicitContent = appSettings.data?.settings.explicitContent ?? false;
  const providerInfo = useQuery({
    queryKey: extensionsQueryKeys.ui(),
    queryFn: () => fetchProviderUiInfo(db!),
    enabled: dbReady,
  });
  const sourceLabels = useMemo(() => {
    const labels: Record<string, string> = {};
    for (const provider of providerInfo.data ?? []) labels[provider.id] = provider.name;
    return labels;
  }, [providerInfo.data]);

  const savedViews = useQuery({
    queryKey: libraryQueryKeys.savedViews(),
    queryFn: () => fetchLibrarySavedViews(db!),
    enabled: dbReady,
    staleTime: 0,
  });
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
  const organize = (action: LibraryOrganizationAction): Promise<void> => {
    if (
      items === null ||
      (action.type !== 'set_entries_status' && action.type !== 'set_entries_favorite')
    ) {
      return organizeMutation.mutateAsync(action);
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
          feedback: saveFeedback(
            t({ id: 'library.updateError', message: 'Could not update your library.' }),
          ).feedback,
        });
        throw error;
      },
    );
  };

  const cardActions = useMangaCardActions({
    db,
    queryClient,
    categories: data?.categories ?? [],
    onOrganize: (action) => organize(action),
  });

  return (
    <>
      <LibraryPage
        data={data}
        isLoading={dbStatus === 'loading' || isLoading}
        isError={dbStatus === 'error' || isError}
        viewState={viewState}
        onViewStateChange={updateViewState}
        onOpenManga={openManga}
        onOpenUpdates={() => void navigate({ to: '/library/updates' })}
        onOpenActivity={() => void navigate({ to: '/library/activity' })}
        onCardAction={(manga, action, entry) => cardActions.runAction(manga, action, entry)}
        onOpenChapter={openChapter}
        {...(overview.data === undefined ? {} : { overview: overview.data })}
        offlineByManga={offlineQuery.data}
        isOverviewLoading={isOverviewLoading}
        updates={{
          status: updateCheck.running ? 'running' : 'idle',
          report: updateCheck.report ?? savedReport.data ?? undefined,
          onCheck: () => void updateCheck.check(),
          onCancel: updateCheck.cancel,
          onRetry: (entryIds) => void updateCheck.retry(entryIds),
          onClearReport: () => void updateCheck.clearReport(),
          onOpenUpdates: () => void navigate({ to: '/library/updates' }),
        }}
        onChooseAnotherSource={(item) => {
          if (item.providerId === undefined) return;
          void navigate({
            to: '/migration',
            search: chooseAnotherSourceSearch({
              mangaId: String(item.mangaId),
              providerId: String(item.providerId),
            }),
          });
        }}
        canChooseAnotherSource={(providerId: ProviderId | undefined) =>
          providerHasAlternateSource(
            providerInfo.data ?? [],
            providerId === undefined ? undefined : String(providerId),
          )
        }
        onManageProviders={() => void navigate({ to: '/extensions' })}
        {...(hasMore ? { onLoadMore: loadMore } : {})}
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
        savedViews={savedViews.data ?? []}
        onCreateSavedView={(input) => runSavedView({ type: 'create', input })}
        onRenameSavedView={(id, name) => runSavedView({ type: 'rename', id, name })}
        onDeleteSavedView={(id) => runSavedView({ type: 'delete', id })}
        onBrowse={() => void navigate({ to: '/extensions' })}
        {...(dbStatus === 'error' ? { onRetry: retryDb } : {})}
      />
      {cardActions.dialogs}
    </>
  );
}

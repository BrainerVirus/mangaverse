import { createLazyFileRoute, useNavigate, useRouterState } from '@tanstack/react-router';
import { useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { useLingui } from '@lingui/react/macro';
import { useCallback, useMemo, useRef, useState } from 'react';
import { useStateReducer } from '@app/design-system';
import type { LocalDataHandle } from '@/data/local-data-handle';
import { extensionsQueryKeys, fetchProviderUiInfo } from '@app/extensions';
import {
  clearLibraryUpdateReport,
  createSavedLibraryView,
  deleteSavedLibraryView,
  editEntriesOptimistically,
  fetchLibrarySavedViews,
  LibraryPage,
  libraryQueryKeys,
  renameSavedLibraryView,
  runLibraryUpdateQueue,
  useLibraryList,
  type LibraryMigrationSelection,
  type LibraryOrganizationAction,
  type LibraryUpdateReport,
} from '@/features/library';
import {
  librarySearchFromViewState,
  libraryViewStateFromSearch,
} from '../lib/library-route-search.js';
import { MIGRATION_BATCH_LIMIT } from '@/features/migration/index.js';
import type {
  ChapterId,
  LibraryEntryId,
  LibraryFilter,
  LibraryViewId,
  LibraryViewState,
  MangaId,
} from '@app/shared';
import {
  libraryOverviewQueryOptions,
  libraryUpdateReportQueryOptions,
} from '../queries/library-query-options.js';
import { appSettingsQueryOptions } from '../queries/settings-query-options.js';
import {
  createLibraryOrganizationMutationOptions,
  createRemoveFromLibraryMutationOptions,
} from '../queries/library-mutation-options.js';
import { runSourceAction } from '../lib/manga-source.js';
import { feedback } from '../lib/app-feedback.js';
import { saveFeedback } from '../lib/feedback.js';
import { createLibraryUpdateProviderResolver } from '../lib/library-update-provider.js';
import { subscribeToLocalChanges } from '../lib/local-db.js';
import { readerSessionState } from '../lib/navigation-history.js';
import { useLocalDb, useLocalDbStatus, useLocalDbRetry } from '../providers/local-db-provider.js';
import { LocaleScope } from '@/i18n/LocaleScope';

export const Route = createLazyFileRoute('/library')({
  component: LibraryRoute,
});

async function runLibraryUpdates(
  db: LocalDataHandle,
  queryClient: QueryClient,
  controller: AbortController,
  entryIds: readonly LibraryEntryId[] | undefined,
  onProgress: (report: LibraryUpdateReport) => void,
  explicitContent: boolean,
): Promise<void> {
  try {
    await runLibraryUpdateQueue(db, {
      resolveProvider: createLibraryUpdateProviderResolver(db, explicitContent),
      signal: controller.signal,
      onProgress,
      ...(entryIds === undefined ? {} : { entryIds }),
    });
  } catch {
    // A storage failure also fails the library query; keep the last report.
  } finally {
    void queryClient.invalidateQueries({ queryKey: libraryQueryKeys.all });
  }
}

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
  const [progress, setProgress] = useState<LibraryUpdateReport | undefined>(undefined);
  const [isChecking, setIsChecking] = useState(false);
  const abortRef = useRef<AbortController | null>(null);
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

  const runCheck = useCallback(
    async (entryIds?: readonly LibraryEntryId[]) => {
      if (db === null || abortRef.current !== null) return;
      const controller = new AbortController();
      abortRef.current = controller;
      setIsChecking(true);
      await runLibraryUpdates(db, queryClient, controller, entryIds, setProgress, explicitContent);
      abortRef.current = null;
      setIsChecking(false);
    },
    [db, queryClient, explicitContent],
  );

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

  const clearReport = useCallback(async () => {
    if (db === null) return;
    setProgress(undefined);
    await clearLibraryUpdateReport(db);
    queryClient.removeQueries({ queryKey: libraryQueryKeys.updateReport() });
  }, [db, queryClient]);

  return (
    <LibraryPage
      data={data}
      isLoading={dbStatus === 'loading' || isLoading}
      isError={dbStatus === 'error' || isError}
      viewState={viewState}
      onViewStateChange={updateViewState}
      onOpenManga={openManga}
      onCardAction={(manga, action) => {
        if (runSourceAction(manga, action)) return;
        if (action === 'remove-from-library' && db !== null) {
          const mutation = queryClient
            .getMutationCache()
            .build(queryClient, createRemoveFromLibraryMutationOptions(db, queryClient, manga.id));
          void mutation.execute(undefined);
        }
      }}
      onOpenChapter={openChapter}
      {...(overview.data === undefined ? {} : { overview: overview.data })}
      isOverviewLoading={isOverviewLoading}
      updates={{
        status: isChecking ? 'running' : 'idle',
        report: progress ?? savedReport.data ?? undefined,
        onCheck: () => void runCheck(),
        onCancel: () => abortRef.current?.abort(),
        onRetry: (entryIds) => void runCheck(entryIds),
        onClearReport: () => void clearReport(),
      }}
      {...(hasMore ? { onLoadMore: loadMore } : {})}
      onOrganize={(action) => organize(action)}
      onMigrate={migrateSelection}
      migrationBatchLimit={MIGRATION_BATCH_LIMIT}
      sourceLabels={sourceLabels}
      savedViews={savedViews.data ?? []}
      onCreateSavedView={(input) => runSavedView({ type: 'create', input })}
      onRenameSavedView={(id, name) => runSavedView({ type: 'rename', id, name })}
      onDeleteSavedView={(id) => runSavedView({ type: 'delete', id })}
      onBrowse={() => void navigate({ to: '/extensions' })}
      {...(dbStatus === 'error' ? { onRetry: retryDb } : {})}
    />
  );
}

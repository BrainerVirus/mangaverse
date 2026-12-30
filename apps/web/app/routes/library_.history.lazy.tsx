import {
  type InfiniteData,
  useInfiniteQuery,
  useMutation,
  useQueryClient,
} from '@tanstack/react-query';
import { createLazyFileRoute, useNavigate } from '@tanstack/react-router';
import { plural } from '@lingui/core/macro';
import { useLingui } from '@lingui/react/macro';
import { useMemo } from 'react';
import { notify } from '@app/design-system';
import { resolveReadingRecapTimeZone, type ReadingHistoryClearPeriod } from '@app/shared';
import {
  clearReadingHistoryRange,
  fetchReadingHistory,
  libraryQueryKeys,
  READING_HISTORY_PAGE_SIZE,
  ReadingHistoryPage,
  removeReadingHistoryEntries,
  restoreRemovedReadingHistory,
  type ReadingHistoryEntry,
  type ReadingHistoryListItem,
  type ReadingHistoryQueryResult,
} from '@/features/library';
import { LocaleScope } from '@/i18n/LocaleScope';
import { useIncognitoStore } from '@/stores/useIncognitoStore';
import { feedback } from '../lib/app-feedback.js';
import { saveFeedback } from '../lib/feedback.js';
import { historyQueryFromSearch, historySearchFromQuery } from '../lib/history-route-search.js';
import { readerSessionState } from '../lib/navigation-history.js';
import { useLocalDb, useLocalDbRetry, useLocalDbStatus } from '../providers/local-db-provider.js';

/**
 * The undo offers still open. Clearing everything withdraws them: one row would come back alone.
 * An offer outlives the page (it is a toast), so the list does too.
 */
const undoKeys = new Set<string>();

export const Route = createLazyFileRoute('/library_/history')({
  component: HistoryRoute,
});

const DELETE_KEY = ['reading-history', 'delete'] as const;

type HistoryPages = InfiniteData<ReadingHistoryQueryResult, number>;

function withoutEntries(
  data: HistoryPages | undefined,
  rowIds: ReadonlySet<string>,
): HistoryPages | undefined {
  if (data === undefined) return undefined;
  const pages = data.pages.map((page) => ({
    ...page,
    items: page.items.filter((item) => !item.rowIds.some((id) => rowIds.has(id))),
  }));
  const count = (list: readonly ReadingHistoryQueryResult[]) =>
    list.reduce((sum, page) => sum + page.items.length, 0);
  const removed = count(data.pages) - count(pages);
  return { ...data, pages: pages.map((page) => ({ ...page, total: page.total - removed })) };
}

function HistoryRoute() {
  return (
    <LocaleScope>
      <LocalizedHistoryRoute />
    </LocaleScope>
  );
}

function LocalizedHistoryRoute() {
  const { t } = useLingui();
  const search = Route.useSearch();
  const query = historyQueryFromSearch(search);
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const db = useLocalDb();
  const dbStatus = useLocalDbStatus();
  const retryDb = useLocalDbRetry();
  const dbReady = dbStatus === 'ready' && db !== null;
  const timeZone = resolveReadingRecapTimeZone();
  const incognito = useIncognitoStore((s) => s.enabled);
  const setIncognito = useIncognitoStore((s) => s.setEnabled);

  const historyQuery = useInfiniteQuery({
    queryKey: libraryQueryKeys.history(query, timeZone),
    initialPageParam: 0,
    queryFn: ({ pageParam }) =>
      fetchReadingHistory(db!, {
        query,
        timeZone,
        limit: READING_HISTORY_PAGE_SIZE,
        offset: pageParam,
      }),
    getNextPageParam: (lastPage, allPages) => {
      if (!lastPage.hasMore) return undefined;
      return allPages.reduce((sum, page) => sum + page.items.length, 0);
    },
    enabled: dbReady,
    staleTime: 0,
  });

  const invalidateHistory = () => {
    void queryClient.invalidateQueries({ queryKey: libraryQueryKeys.historyAll() });
    void queryClient.invalidateQueries({ queryKey: libraryQueryKeys.recapAll() });
  };

  const undoMutation = useMutation({
    meta: saveFeedback(
      t({ id: 'history.undoError', message: 'Could not bring the entries back.' }),
    ),
    mutationFn: async (rows: readonly ReadingHistoryEntry[]) => {
      if (db === null) throw new Error('Local database is not ready.');
      return restoreRemovedReadingHistory(db, rows);
    },
    onSettled: invalidateHistory,
  });

  /** Says what went and offers it back for eight seconds. */
  const offerUndo = (removed: {
    readonly rows: readonly ReadingHistoryEntry[];
    readonly count: number;
  }) => {
    const [first] = removed.rows;
    if (first === undefined) return;
    const key = `history:${first.id}`;
    undoKeys.add(key);
    notify.undoable({
      key,
      message: t({
        id: 'history.deletedSuccess',
        message: plural(removed.count, {
          one: 'Removed # history entry.',
          other: 'Removed # history entries.',
        }),
      }),
      undoLabel: t({ id: 'feedback.undo', message: 'Undo' }),
      onUndo: () => undoMutation.mutate(removed.rows),
    });
  };

  const deleteMutation = useMutation({
    mutationKey: DELETE_KEY,
    meta: saveFeedback(
      t({ id: 'history.deleteError', message: 'Could not remove reading history.' }),
    ),
    mutationFn: async (rowIds: readonly string[]) => {
      if (db === null) throw new Error('Local database is not ready.');
      return removeReadingHistoryEntries(db, rowIds);
    },
    // The row has left under the finger, so the list closes up before the database answers.
    onMutate: async (rowIds) => {
      await queryClient.cancelQueries({ queryKey: libraryQueryKeys.historyAll() });
      queryClient.setQueriesData<HistoryPages>(
        { queryKey: libraryQueryKeys.historyAll() },
        (data) => withoutEntries(data, new Set(rowIds)),
      );
    },
    onSuccess: ({ rows }) =>
      offerUndo({
        rows,
        // Saves of one chapter are one entry on the page.
        count: new Set(rows.map((row) => `${row.mangaId}|${row.chapterId}`)).size,
      }),
    // While another delete is on its way, a refetch would bring its row back for a moment.
    onSettled: () => {
      if (queryClient.isMutating({ mutationKey: DELETE_KEY }) === 1) invalidateHistory();
    },
  });

  const clearMutation = useMutation({
    meta: saveFeedback(
      t({ id: 'history.clearError', message: 'Could not clear reading history.' }),
    ),
    mutationFn: async (period: ReadingHistoryClearPeriod) => {
      if (db === null) throw new Error('Local database is not ready.');
      return clearReadingHistoryRange(db, { period, timeZone });
    },
    onSuccess: (result, period) => {
      if (period === 'all') {
        for (const key of undoKeys) notify.dismissUndoable(key);
        undoKeys.clear();
        feedback.onSuccess(
          t({ id: 'history.clearedAllSuccess', message: 'Reading history cleared.' }),
        );
        return;
      }
      if (result.deleted === 0) {
        feedback.onSuccess(
          t({
            id: 'history.clearedNoneSuccess',
            message: 'No history entries matched that time range.',
          }),
        );
        return;
      }
      offerUndo({ rows: result.rows, count: result.deleted });
    },
    onSettled: invalidateHistory,
  });

  const historyPages = historyQuery.data?.pages;
  const items: readonly ReadingHistoryListItem[] = useMemo(
    () => (historyPages ?? []).flatMap((page) => page.items),
    [historyPages],
  );
  const total = historyPages?.[0]?.total ?? 0;

  const status: 'loading' | 'error' | 'ready' =
    dbStatus === 'loading'
      ? 'loading'
      : dbStatus === 'error' || historyQuery.isError
        ? 'error'
        : dbReady && historyQuery.isPending
          ? 'loading'
          : 'ready';

  const handleQueryChange = (nextQuery: string) => {
    void navigate({
      to: '/library/history',
      search: historySearchFromQuery(nextQuery),
      replace: true,
      resetScroll: false,
    });
  };

  const handleResumeChapter = (item: ReadingHistoryListItem) => {
    void navigate({
      to: '/reader/$chapterId',
      params: { chapterId: item.chapterId },
      state: (previous) => ({ ...previous, ...readerSessionState }),
    });
  };

  const handleOpenManga = (item: ReadingHistoryListItem) => {
    void navigate({
      to: '/manga/$id',
      params: { id: item.mangaId },
    });
  };

  const handleRetry = () => {
    if (dbStatus === 'error') retryDb();
    else void historyQuery.refetch();
  };

  return (
    <ReadingHistoryPage
      status={status}
      items={items}
      total={total}
      hasMore={historyQuery.hasNextPage}
      isLoadingMore={historyQuery.isFetchingNextPage}
      query={query}
      onQueryChange={handleQueryChange}
      incognito={incognito}
      onIncognitoChange={setIncognito}
      timeZone={timeZone}
      busy={clearMutation.isPending}
      clearingAll={clearMutation.isPending && clearMutation.variables === 'all'}
      onResumeChapter={handleResumeChapter}
      onOpenManga={handleOpenManga}
      onDeleteEntries={(rowIds) => deleteMutation.mutateAsync(rowIds).then(() => undefined)}
      onClearPeriod={(period) => clearMutation.mutateAsync(period).then(() => undefined)}
      onLoadMore={() => void historyQuery.fetchNextPage()}
      onOpenActivity={() => void navigate({ to: '/library/activity' })}
      onRetry={handleRetry}
    />
  );
}

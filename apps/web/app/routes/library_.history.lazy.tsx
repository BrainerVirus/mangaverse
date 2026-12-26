import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { createLazyFileRoute, useNavigate } from '@tanstack/react-router';
import { plural } from '@lingui/core/macro';
import { useLingui } from '@lingui/react/macro';
import { useMemo } from 'react';
import { extensionsQueryKeys, fetchProviderUiInfo } from '@app/extensions';
import { resolveReadingRecapTimeZone, type ReadingHistoryClearPeriod } from '@app/shared';
import {
  clearReadingHistoryRange,
  fetchReadingHistory,
  libraryQueryKeys,
  READING_HISTORY_PAGE_SIZE,
  ReadingHistoryPage,
  removeReadingHistoryEntries,
  type ReadingHistoryListItem,
} from '@/features/library';
import { LocaleScope } from '@/i18n/LocaleScope';
import { useIncognitoStore } from '@/stores/useIncognitoStore';
import { feedback } from '../lib/app-feedback.js';
import { saveFeedback } from '../lib/feedback.js';
import { historyQueryFromSearch, historySearchFromQuery } from '../lib/history-route-search.js';
import { readerSessionState } from '../lib/navigation-history.js';
import { useLocalDb, useLocalDbRetry, useLocalDbStatus } from '../providers/local-db-provider.js';

export const Route = createLazyFileRoute('/library_/history')({
  component: HistoryRoute,
});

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

  const providerInfo = useQuery({
    queryKey: extensionsQueryKeys.ui(),
    queryFn: () => fetchProviderUiInfo(db!),
    enabled: dbReady,
  });

  const providerLabels = useMemo(() => {
    const next: Record<string, string> = {};
    for (const provider of providerInfo.data ?? []) next[provider.id] = provider.name;
    return next;
  }, [providerInfo.data]);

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

  const deleteMutation = useMutation({
    meta: saveFeedback(
      t({ id: 'history.deleteError', message: 'Could not remove reading history.' }),
    ),
    mutationFn: async (rowIds: readonly string[]) => {
      if (db === null) throw new Error('Local database is not ready.');
      return removeReadingHistoryEntries(db, rowIds);
    },
    onSuccess: (result) => {
      if (result.deleted > 0) {
        feedback.onSuccess(
          t({
            id: 'history.deletedSuccess',
            message: plural(result.deleted, {
              one: 'Removed # history entry.',
              other: 'Removed # history entries.',
            }),
          }),
        );
      }
    },
    onSettled: invalidateHistory,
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
      feedback.onSuccess(
        t({
          id: 'history.clearedPeriodSuccess',
          message: plural(result.deleted, {
            one: 'Cleared # history entry.',
            other: 'Cleared # history entries.',
          }),
        }),
      );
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
      providerLabels={providerLabels}
      timeZone={timeZone}
      busy={deleteMutation.isPending || clearMutation.isPending}
      clearingAll={clearMutation.isPending && clearMutation.variables === 'all'}
      onResumeChapter={handleResumeChapter}
      onOpenManga={handleOpenManga}
      onDeleteEntries={(rowIds) => deleteMutation.mutateAsync(rowIds).then(() => undefined)}
      onClearPeriod={(period) => clearMutation.mutateAsync(period).then(() => undefined)}
      onLoadMore={() => void historyQuery.fetchNextPage()}
      onOpenActivity={() => void navigate({ to: '/library/activity' })}
      onBack={() => void navigate({ to: '/library' })}
      onRetry={handleRetry}
    />
  );
}

import { createLazyFileRoute } from '@tanstack/react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import type { I18n } from '@lingui/core';
import { msg, plural } from '@lingui/core/macro';
import { useLingui } from '@lingui/react/macro';
import { toChapterId } from '@app/shared';
import { LocaleScope } from '@/i18n/LocaleScope';
import { createAppPlatformAdapter } from '@/features/diagnostics/index.js';
import { useDownloadEngine } from '@/features/downloads/index.js';
import {
  StoragePage,
  clearStorageData,
  fetchStorageSummary,
  requestPersistentStorage,
  storageQueryKeys,
  type StorageClearTarget,
  type ClearStorageResult,
} from '@/features/storage/index.js';

import { failureMessage } from '../lib/app-feedback.js';
import { saveFeedback } from '../lib/feedback.js';
import { useLocalDb, useLocalDbStatus } from '../providers/local-db-provider.js';
import { usePlatform } from '../providers/platform-provider.js';

export const Route = createLazyFileRoute('/storage')({
  component: StorageRoute,
});

function clearSuccessMessage(result: ClearStorageResult, translate: I18n): string {
  const lead =
    result.target === 'provider_cache'
      ? translate._(
          msg({
            id: 'storage.clear.providerCacheSuccess',
            message: plural(result.clearedCount, {
              one: 'Cleared # cache entries.',
              other: 'Cleared # cache entries.',
            }),
          }),
        )
      : translate._(
          msg({
            id: 'storage.clear.searchHistorySuccess',
            message: plural(result.clearedCount, {
              one: 'Cleared # search history entries.',
              other: 'Cleared # search history entries.',
            }),
          }),
        );
  if (result.reclaimedBlobs === 0) return lead;
  return (
    lead +
    translate._(
      msg({
        id: 'storage.clear.reclaimed',
        message: plural(result.reclaimedBlobs, {
          one: ' Reclaimed # orphaned cached images.',
          other: ' Reclaimed # orphaned cached images.',
        }),
      }),
    )
  );
}

function clearFailureMessage(result: ClearStorageResult, translate: I18n): string {
  const lead =
    result.target === 'provider_cache'
      ? translate._(
          msg({
            id: 'storage.clear.providerCacheFailureLead',
            message: plural(result.clearedCount, {
              one: 'Cleared # cache entries',
              other: 'Cleared # cache entries',
            }),
          }),
        )
      : translate._(
          msg({
            id: 'storage.clear.searchHistoryFailureLead',
            message: plural(result.clearedCount, {
              one: 'Cleared # search history entries',
              other: 'Cleared # search history entries',
            }),
          }),
        );
  const clause = translate._(
    msg({
      id: 'storage.clear.failureClause',
      message: plural(result.failedCount, {
        one: ', but # could not be cleared because their cached images could not be deleted. They were kept so you can retry.',
        other:
          ', but # could not be cleared because their cached images could not be deleted. They were kept so you can retry.',
      }),
    }),
  );
  return lead + clause;
}

function StorageRoute() {
  return (
    <LocaleScope>
      <LocalizedStorageRoute />
    </LocaleScope>
  );
}

function LocalizedStorageRoute() {
  const { t, i18n } = useLingui();
  const queryClient = useQueryClient();
  const db = useLocalDb();
  const dbStatus = useLocalDbStatus();
  const { capabilities } = usePlatform();
  const adapter = createAppPlatformAdapter();
  const downloadEngine = useDownloadEngine();
  const [lastActionMessage, setLastActionMessage] = useState<string | null>(null);
  const [lastActionError, setLastActionError] = useState<string | null>(null);

  const summaryQuery = useQuery({
    queryKey: storageQueryKeys.summary(),
    queryFn: () =>
      fetchStorageSummary({
        db: db!,
        adapter,
        capabilities,
      }),
    enabled: dbStatus === 'ready' && db !== null,
  });

  const clearMutation = useMutation({
    mutationFn: async (target: StorageClearTarget) =>
      clearStorageData({ db: db!, adapter, target }),
    onSuccess: (result) => {
      if (result.failedCount > 0) {
        setLastActionMessage(null);
        setLastActionError(clearFailureMessage(result, i18n));
      } else {
        setLastActionError(null);
        setLastActionMessage(clearSuccessMessage(result, i18n));
      }
      void queryClient.invalidateQueries({ queryKey: storageQueryKeys.summary() });
    },
    onError: (error) => {
      setLastActionMessage(null);
      setLastActionError(
        failureMessage(
          error,
          t({ id: 'storage.clearFailed', message: 'Could not clear storage data.' }),
        ),
      );
    },
  });

  const persistMutation = useMutation({
    meta: saveFeedback(
      t({
        id: 'storage.persistRequestFailed',
        message: 'Could not request persistent storage.',
      }),
    ),
    mutationFn: async () => {
      const result = await requestPersistentStorage(adapter, capabilities);
      if (!result.ok) {
        throw new Error(result.error.message);
      }
      return result.value;
    },
    onSuccess: (granted) => {
      setLastActionError(null);
      setLastActionMessage(
        granted
          ? t({ id: 'storage.persistGranted', message: 'Persistent storage granted.' })
          : t({ id: 'storage.persistNotGranted', message: 'Persistent storage was not granted.' }),
      );
      void queryClient.invalidateQueries({ queryKey: storageQueryKeys.summary() });
    },
    onError: () => {
      setLastActionMessage(null);
    },
  });

  const removeDownloadMutation = useMutation({
    mutationFn: async (chapterId: string) => {
      if (downloadEngine === null) {
        throw new Error(
          t({ id: 'storage.downloadsNotReady', message: 'Downloads are not ready.' }),
        );
      }
      return downloadEngine.remove(toChapterId(chapterId));
    },
    onSuccess: (result) => {
      setLastActionError(null);
      setLastActionMessage(
        i18n._(
          msg({
            id: 'storage.downloadRemoved',
            message: plural(result.removedPages, {
              one: 'Removed the download: # page freed.',
              other: 'Removed the download: # pages freed.',
            }),
          }),
        ),
      );
    },
    onError: (error) => {
      setLastActionMessage(null);
      setLastActionError(
        failureMessage(
          error,
          t({ id: 'storage.removeDownloadFailed', message: 'Could not remove the download.' }),
        ),
      );
    },
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: storageQueryKeys.summary() });
    },
  });

  const retryMissingMutation = useMutation({
    mutationFn: async (chapterIds: readonly string[]) => {
      if (downloadEngine === null) {
        throw new Error(
          t({ id: 'storage.downloadsNotReady', message: 'Downloads are not ready.' }),
        );
      }
      await Promise.all(
        chapterIds.map((chapterId) => downloadEngine.retry(toChapterId(chapterId))),
      );
    },
    onSuccess: () => {
      setLastActionError(null);
      setLastActionMessage(
        t({ id: 'storage.retryMissingStarted', message: 'Retrying missing pages.' }),
      );
    },
    onError: (error) => {
      setLastActionMessage(null);
      setLastActionError(
        failureMessage(
          error,
          t({ id: 'storage.retryMissingFailed', message: 'Could not retry missing pages.' }),
        ),
      );
    },
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: storageQueryKeys.summary() });
    },
  });

  async function retryDownload(chapterId: string): Promise<void> {
    if (downloadEngine === null) return;
    await downloadEngine
      .retry(toChapterId(chapterId))
      .then(
        () => {
          setLastActionError(null);
          setLastActionMessage(
            t({ id: 'storage.downloadResumed', message: 'Resuming the download.' }),
          );
        },
        (error: unknown) => {
          setLastActionMessage(null);
          setLastActionError(
            failureMessage(
              error,
              t({
                id: 'storage.resumeDownloadFailed',
                message: 'Could not resume the download.',
              }),
            ),
          );
        },
      )
      .finally(() => {
        void queryClient.invalidateQueries({ queryKey: storageQueryKeys.summary() });
      });
  }

  return (
    <StoragePage
      isLoading={dbStatus === 'loading' || summaryQuery.isLoading}
      isError={dbStatus === 'error' || summaryQuery.isError}
      isRefreshing={summaryQuery.isFetching && !summaryQuery.isLoading}
      isClearing={clearMutation.isPending}
      isRequestingPersist={persistMutation.isPending}
      isDownloadActionPending={removeDownloadMutation.isPending}
      isRetryMissingPending={retryMissingMutation.isPending}
      summary={summaryQuery.data ?? null}
      capabilities={capabilities}
      lastActionMessage={lastActionMessage}
      lastActionError={lastActionError}
      onRefresh={() => {
        void summaryQuery.refetch();
      }}
      onClear={(target) => clearMutation.mutate(target)}
      onRequestPersistentStorage={() => persistMutation.mutate()}
      onRetryDownload={(chapterId) => void retryDownload(chapterId)}
      onRemoveDownload={(chapterId) => removeDownloadMutation.mutate(chapterId)}
      onRetryMissingPages={(chapterIds) => retryMissingMutation.mutate(chapterIds)}
      onDismissActionStatus={() => {
        setLastActionMessage(null);
        setLastActionError(null);
      }}
    />
  );
}

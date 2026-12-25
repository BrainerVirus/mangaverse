import type { I18n, MessageDescriptor } from '@lingui/core';
import { msg, plural } from '@lingui/core/macro';
import { useLingui } from '@lingui/react/macro';
import {
  Alert,
  AlertDescription,
  AlertTitle,
  Badge,
  Button,
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DividedList,
  DividedRow,
  LoadingState,
  SettingsSection,
  PageColumn,
  PageColumns,
  PageContainer,
  PageHeader,
} from '@app/design-system';
import { DialogContent } from '@/components/LocalizedChrome';
import { ErrorState } from '@/components/LocalizedStates';
import { formatCacheBytes } from '@app/cache';
import { DownloadSelectionNotice } from '@/components/DownloadSelectionNotice.js';
import { LocaleScope } from '@/i18n/LocaleScope';
import type { DownloadStatus } from '@/data/downloads-repository';
import type { PlatformCapabilities } from '@app/platform';
import { useState } from 'react';

import { formatStorageBytes } from '../format-storage-bytes.js';
import type { StorageClearTarget, StorageSummary } from '../types.js';

export interface StoragePageProps {
  readonly isLoading: boolean;
  readonly isError: boolean;
  readonly isRefreshing?: boolean;
  readonly isClearing?: boolean;
  readonly isRequestingPersist?: boolean;
  readonly isDownloadActionPending?: boolean;
  readonly isRetryMissingPending?: boolean;
  readonly summary: StorageSummary | null;
  readonly capabilities: PlatformCapabilities;
  readonly lastActionMessage?: string | null;
  readonly lastActionError?: string | null;
  onRefresh: () => void;
  onClear: (target: StorageClearTarget) => void;
  onRequestPersistentStorage: () => void;
  onRetryDownload: (chapterId: string) => void;
  onRemoveDownload: (chapterId: string) => void;
  onRetryMissingPages?: (chapterIds: readonly string[]) => void;
  onDismissActionStatus: () => void;
}

const DOWNLOAD_STATUS_LABEL_DESCRIPTORS: Record<DownloadStatus, MessageDescriptor> = {
  queued: msg({ id: 'storage.downloadStatus.queued', message: 'Queued' }),
  downloading: msg({ id: 'storage.downloadStatus.downloading', message: 'Downloading' }),
  complete: msg({ id: 'storage.downloadStatus.complete', message: 'Downloaded' }),
  failed: msg({ id: 'storage.downloadStatus.failed', message: 'Failed' }),
  partial: msg({ id: 'storage.downloadStatus.partial', message: 'Partial' }),
  cancelled: msg({ id: 'storage.downloadStatus.cancelled', message: 'Paused' }),
};

function downloadStatusText(
  item: StorageSummary['downloads']['items'][number],
  i18n: I18n,
): string {
  const label = i18n._(DOWNLOAD_STATUS_LABEL_DESCRIPTORS[item.status]);
  if (item.status === 'downloading' || item.status === 'partial') {
    return `${label} ${item.completedPages}/${item.pageCount}`;
  }
  if (item.status === 'failed' && item.failedPages > 0) {
    const missing = i18n._(
      msg({
        id: 'storage.downloadStatus.failedPages',
        message: plural(item.failedPages, {
          one: '# page missing',
          other: '# pages missing',
        }),
      }),
    );
    return `${label} · ${missing}`;
  }
  return label;
}

function InfoRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex flex-wrap items-baseline justify-between gap-2 py-1 text-sm">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="font-mono text-foreground">{value}</dd>
    </div>
  );
}

function ActionStatus({
  lastActionMessage,
  lastActionError,
  onDismissActionStatus,
}: {
  lastActionMessage: string | null;
  lastActionError: string | null;
  onDismissActionStatus: () => void;
}) {
  const { t } = useLingui();
  return (
    <>
      {lastActionMessage ? (
        <Alert>
          <AlertTitle>{t({ id: 'storage.updatedTitle', message: `Storage updated` })}</AlertTitle>
          <AlertDescription className="flex flex-wrap items-center justify-between gap-3">
            <span>{lastActionMessage}</span>
            <Button variant="ghost" size="sm" onClick={onDismissActionStatus}>
              {t({ id: 'storage.dismiss', message: `Dismiss` })}
            </Button>
          </AlertDescription>
        </Alert>
      ) : null}

      {lastActionError ? (
        <Alert variant="destructive">
          <AlertTitle>
            {t({ id: 'storage.actionFailedTitle', message: `Action failed` })}
          </AlertTitle>
          <AlertDescription className="flex flex-wrap items-center justify-between gap-3">
            <span>{lastActionError}</span>
            <Button variant="ghost" size="sm" onClick={onDismissActionStatus}>
              {t({ id: 'storage.dismiss', message: `Dismiss` })}
            </Button>
          </AlertDescription>
        </Alert>
      ) : null}
    </>
  );
}

const CLEAR_COPY: Record<
  StorageClearTarget,
  { label: MessageDescriptor; description: MessageDescriptor }
> = {
  provider_cache: {
    label: msg({ id: 'storage.clear.providerCache.label', message: `Clear provider cache` }),
    description: msg({
      id: 'storage.clear.providerCache.description',
      message: `Removes cached chapter metadata and cached image data from local storage. Downloads are kept, along with your library, reading progress, and installed providers.`,
    }),
  },
  search_history: {
    label: msg({ id: 'storage.clear.searchHistory.label', message: `Clear search history` }),
    description: msg({
      id: 'storage.clear.searchHistory.description',
      message: `Removes recent search queries from local history. Saved searches are kept.`,
    }),
  },
};

function ClearDialog({
  target,
  isClearing,
  onCancel,
  onConfirm,
}: {
  target: StorageClearTarget | null;
  isClearing: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const { t, i18n } = useLingui();
  return (
    <Dialog
      open={target !== null}
      onOpenChange={(open) => {
        // DESIGN.md §7.4: the decision stays open while the clear runs.
        if (!open && !isClearing) onCancel();
      }}
    >
      <DialogContent role="alertdialog" size="sm">
        {target !== null ? (
          <>
            <DialogHeader>
              <DialogTitle>{i18n._(CLEAR_COPY[target].label)}</DialogTitle>
              <DialogDescription>{i18n._(CLEAR_COPY[target].description)}</DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <Button variant="outline" disabled={isClearing} onClick={onCancel}>
                {t({ id: 'sync.cancel', message: `Cancel` })}
              </Button>
              <Button variant="destructive" disabled={isClearing} onClick={onConfirm}>
                {isClearing
                  ? t({ id: 'storage.clear.clearing', message: `Clearing…` })
                  : i18n._(CLEAR_COPY[target].label)}
              </Button>
            </DialogFooter>
          </>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

interface ReadyOfflineRowProps {
  readonly offline: StorageSummary['offline'];
  readonly isRetrying: boolean;
  readonly onRetryMissingPages: ((chapterIds: readonly string[]) => void) | undefined;
}

/** "Ready offline: 14 titles · 2 partial · Retry missing pages" (proposal Q2). */
function ReadyOfflineRow({ offline, isRetrying, onRetryMissingPages }: ReadyOfflineRowProps) {
  const { t } = useLingui();
  const readyTitles = offline.readyTitles;
  const partialTitles = offline.partialTitles;
  const parts = [
    t({
      id: 'storage.readyOffline.titles',
      comment: 'Titles whose every local chapter is readable offline.',
      message: plural(readyTitles, { one: '# title', other: '# titles' }),
    }),
  ];
  if (partialTitles > 0) {
    parts.push(
      t({
        id: 'storage.readyOffline.partial',
        comment: 'Titles with some, but not all, chapters readable offline.',
        message: plural(partialTitles, { one: '# partial', other: '# partial' }),
      }),
    );
  }
  const canRetry = offline.retryChapterIds.length > 0 && onRetryMissingPages !== undefined;
  return (
    <div
      data-testid="storage-ready-offline"
      className="flex flex-wrap items-center justify-between gap-2 py-1 text-sm"
    >
      <dt className="text-muted-foreground">
        {t({ id: 'storage.readyOffline.label', message: `Ready offline` })}
      </dt>
      <dd className="flex flex-wrap items-center justify-end gap-2">
        <span className="font-mono tabular-nums text-foreground">{parts.join(' · ')}</span>
        {canRetry ? (
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={isRetrying}
            onClick={() => onRetryMissingPages(offline.retryChapterIds)}
          >
            {isRetrying
              ? t({ id: 'storage.readyOffline.retrying', message: `Retrying…` })
              : t({ id: 'storage.readyOffline.retry', message: `Retry missing pages` })}
          </Button>
        ) : null}
      </dd>
    </div>
  );
}

function DownloadsSection({
  summary,
  isPending,
  isRetryMissingPending,
  onRetryDownload,
  onRemoveDownload,
  onRetryMissingPages,
}: {
  readonly summary: StorageSummary;
  readonly isPending: boolean;
  readonly isRetryMissingPending: boolean;
  onRetryDownload: (chapterId: string) => void;
  onRemoveDownload: (chapterId: string) => void;
  onRetryMissingPages: ((chapterIds: readonly string[]) => void) | undefined;
}) {
  const { t, i18n } = useLingui();
  const { downloads } = summary;

  return (
    <SettingsSection
      title={t({ id: 'storage.downloads.title', message: `Downloads` })}
      description={t({
        id: 'storage.downloads.description',
        message: `Chapters saved for offline reading. Downloads are never removed automatically, even when the cache limit is reached.`,
      })}
    >
      <dl className="divide-y divide-border">
        <ReadyOfflineRow
          offline={summary.offline}
          isRetrying={isRetryMissingPending}
          onRetryMissingPages={onRetryMissingPages}
        />
        <InfoRow
          label={t({ id: 'storage.downloads.chapters', message: `Downloaded chapters` })}
          value={String(downloads.count)}
        />
        <InfoRow
          label={t({ id: 'storage.downloads.size', message: `Download size` })}
          value={formatCacheBytes(downloads.bytes)}
        />
      </dl>

      {downloads.excludedBySelectionCount > 0 ? (
        <div className="mt-4">
          <DownloadSelectionNotice count={downloads.excludedBySelectionCount} />
        </div>
      ) : null}

      {downloads.items.length > 0 ? (
        <DividedList
          className="mt-4"
          aria-label={t({ id: 'storage.downloads.chapters', message: `Downloaded chapters` })}
        >
          {downloads.items.map((item) => (
            <DividedRow key={item.chapterId}>
              <div className="min-w-0">
                <p className="truncate font-medium text-foreground">{item.title}</p>
                <p className="truncate text-xs text-muted-foreground">
                  {item.mangaTitle === undefined ? null : `${item.mangaTitle} · `}
                  {downloadStatusText(item, i18n)} · {formatCacheBytes(item.bytes)}
                </p>
              </div>
              <div className="flex shrink-0 items-center gap-1">
                {item.status === 'failed' ||
                item.status === 'partial' ||
                item.status === 'cancelled' ? (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={isPending}
                    aria-label={t({
                      id: 'storage.downloads.retryAria',
                      message: `Retry download: ${item.title}`,
                    })}
                    onClick={() => onRetryDownload(item.chapterId)}
                  >
                    {t({ id: 'sync.retry', message: `Retry` })}
                  </Button>
                ) : null}
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  disabled={isPending}
                  aria-label={t({
                    id: 'storage.downloads.removeAria',
                    message: `Remove download: ${item.title}`,
                  })}
                  onClick={() => onRemoveDownload(item.chapterId)}
                >
                  {t({ id: 'chapters.download.remove', message: `Remove` })}
                </Button>
              </div>
            </DividedRow>
          ))}
        </DividedList>
      ) : (
        <p className="mt-4 text-sm text-muted-foreground">
          {t({
            id: 'storage.downloads.empty',
            message: `No downloads yet. Download a chapter from its title to read it offline.`,
          })}
        </p>
      )}
    </SettingsSection>
  );
}

export function StoragePage(props: StoragePageProps) {
  return (
    <LocaleScope>
      <LocalizedStoragePage {...props} />
    </LocaleScope>
  );
}

function LocalizedStoragePage({
  isLoading,
  isError,
  isRefreshing = false,
  isClearing = false,
  isRequestingPersist = false,
  isDownloadActionPending = false,
  isRetryMissingPending = false,
  summary,
  capabilities,
  lastActionMessage = null,
  lastActionError = null,
  onRefresh,
  onClear,
  onRequestPersistentStorage,
  onRetryDownload,
  onRemoveDownload,
  onRetryMissingPages,
  onDismissActionStatus,
}: StoragePageProps) {
  const { t, i18n } = useLingui();
  const [pendingClear, setPendingClear] = useState<StorageClearTarget | null>(null);
  const pageLabel = t({ id: 'storage.title', message: `Storage` });
  const description = t({
    id: 'storage.description',
    message: `Review local storage usage and clear safe cache data without touching your library or reading progress.`,
  });

  if (isLoading) {
    return (
      <PageContainer variant="read" columns={3}>
        <section aria-label={pageLabel} className="flex flex-col gap-6">
          <PageHeader
            title={pageLabel}
            description={description}
            actions={
              <Button disabled>{t({ id: 'storage.refresh', message: `Refresh storage` })}</Button>
            }
          />
          <LoadingState type="sections" count={3} />
        </section>
      </PageContainer>
    );
  }

  if (isError) {
    return (
      <PageContainer variant="read">
        <section aria-label={pageLabel}>
          <ErrorState
            title={t({ id: 'storage.loadErrorTitle', message: `Could not load storage details` })}
            message={t({
              id: 'storage.loadErrorHelp',
              message: `Local database or platform storage information is unavailable. Try reloading the page.`,
            })}
          />
        </section>
      </PageContainer>
    );
  }

  if (summary === null) {
    return (
      <PageContainer variant="read">
        <section aria-label={pageLabel}>
          <ErrorState
            title={t({ id: 'storage.unavailableTitle', message: `Storage unavailable` })}
            message={t({
              id: 'storage.unavailableHelp',
              message: `No storage summary was generated.`,
            })}
          />
        </section>
      </PageContainer>
    );
  }

  return (
    <PageContainer variant="read" columns={3}>
      <section aria-label={pageLabel} className="flex flex-col gap-6">
        <PageHeader
          title={pageLabel}
          description={description}
          actions={
            <Button onClick={onRefresh} disabled={isRefreshing}>
              {isRefreshing
                ? t({ id: 'storage.refreshing', message: `Refreshing…` })
                : t({ id: 'storage.refresh', message: `Refresh storage` })}
            </Button>
          }
        />

        <ActionStatus
          lastActionMessage={lastActionMessage}
          lastActionError={lastActionError}
          onDismissActionStatus={onDismissActionStatus}
        />

        <PageColumns gap="loose">
          <PageColumn>
            <SettingsSection
              title={t({ id: 'storage.browser.title', message: `Browser storage` })}
              description={t({
                id: 'storage.browser.description',
                message: `Quota and usage reported by the active platform adapter.`,
              })}
            >
              {summary.platformEstimate === null ? (
                <p className="text-sm text-muted-foreground">
                  {t({
                    id: 'storage.estimatesUnavailable',
                    message: `Storage estimates are not available on this runtime.`,
                  })}
                </p>
              ) : (
                <dl className="divide-y divide-border">
                  <InfoRow
                    label={t({ id: 'storage.quota', message: `Quota` })}
                    value={formatStorageBytes(summary.platformEstimate.quota)}
                  />
                  <InfoRow
                    label={t({ id: 'storage.usage', message: `Usage` })}
                    value={formatStorageBytes(summary.platformEstimate.usage)}
                  />
                  <InfoRow
                    label={t({ id: 'storage.persisted', message: `Persisted` })}
                    value={
                      summary.platformEstimate.persisted === true
                        ? t({ id: 'storage.yes', message: `yes` })
                        : t({ id: 'storage.no', message: `no` })
                    }
                  />
                </dl>
              )}

              {capabilities.storageEstimate ? (
                <div className="mt-4">
                  <Button
                    variant="outline"
                    onClick={onRequestPersistentStorage}
                    disabled={isRequestingPersist}
                  >
                    {isRequestingPersist
                      ? t({ id: 'storage.requestingPersist', message: `Requesting…` })
                      : t({
                          id: 'storage.requestPersist',
                          message: `Request persistent storage`,
                        })}
                  </Button>
                </div>
              ) : null}
            </SettingsSection>
          </PageColumn>
          <PageColumn>
            <SettingsSection
              title={t({ id: 'storage.cache.title', message: `Provider cache` })}
              description={t({
                id: 'storage.cache.description',
                message: `Local records of cached chapters and images. Clearing this does not remove library entries or downloads.`,
              })}
            >
              <dl className="divide-y divide-border">
                <InfoRow
                  label={t({ id: 'storage.cache.entries', message: `Cache entries` })}
                  value={String(summary.cacheEntryCount)}
                />
                <InfoRow
                  label={t({ id: 'storage.cache.imageData', message: `Cached image data` })}
                  value={formatCacheBytes(summary.cacheTotalBytes)}
                />
                <InfoRow
                  label={t({ id: 'storage.cache.reclaimable', message: `Reclaimable cache` })}
                  value={formatCacheBytes(summary.cacheEvictableBytes)}
                />
                <InfoRow
                  label={t({
                    id: 'storage.cache.protectedDownloads',
                    message: `Protected downloads`,
                  })}
                  value={formatCacheBytes(summary.downloads.bytes)}
                />
              </dl>

              {summary.cacheByProvider.length > 0 ? (
                <DividedList
                  className="mt-4"
                  aria-label={t({
                    id: 'storage.cache.byProvider',
                    message: `Cache entries by provider`,
                  })}
                >
                  {summary.cacheByProvider.map((entry) => (
                    <DividedRow key={entry.providerId}>
                      <span className="font-mono text-foreground">{entry.providerId}</span>
                      <Badge variant="secondary">{entry.count}</Badge>
                    </DividedRow>
                  ))}
                </DividedList>
              ) : (
                <p className="mt-4 text-sm text-muted-foreground">
                  {t({
                    id: 'storage.cache.empty',
                    message: `No provider cache metadata stored yet.`,
                  })}
                </p>
              )}

              <div className="mt-4">
                <Button
                  variant="destructive"
                  onClick={() => setPendingClear('provider_cache')}
                  disabled={summary.cacheEntryCount === 0 || isClearing}
                >
                  {i18n._(CLEAR_COPY.provider_cache.label)}
                </Button>
              </div>
            </SettingsSection>
          </PageColumn>
          <PageColumn>
            <DownloadsSection
              summary={summary}
              isPending={isDownloadActionPending}
              isRetryMissingPending={isRetryMissingPending}
              onRetryDownload={onRetryDownload}
              onRemoveDownload={onRemoveDownload}
              onRetryMissingPages={onRetryMissingPages}
            />

            <SettingsSection
              title={t({ id: 'storage.search.title', message: `Search data` })}
              description={t({
                id: 'storage.search.description',
                message: `Recent queries and saved searches stored locally.`,
              })}
            >
              <dl className="divide-y divide-border">
                <InfoRow
                  label={t({ id: 'storage.search.history', message: `Search history` })}
                  value={String(summary.searchHistoryCount)}
                />
                <InfoRow
                  label={t({ id: 'storage.search.saved', message: `Saved searches` })}
                  value={String(summary.savedSearchCount)}
                />
              </dl>

              <div className="mt-4">
                <Button
                  variant="destructive"
                  onClick={() => setPendingClear('search_history')}
                  disabled={summary.searchHistoryCount === 0 || isClearing}
                >
                  {i18n._(CLEAR_COPY.search_history.label)}
                </Button>
              </div>
            </SettingsSection>
          </PageColumn>
        </PageColumns>
        <ClearDialog
          target={pendingClear}
          isClearing={isClearing}
          onCancel={() => setPendingClear(null)}
          onConfirm={() => {
            if (pendingClear === null) return;
            onClear(pendingClear);
            setPendingClear(null);
          }}
        />
      </section>
    </PageContainer>
  );
}

import type { LocalDataHandle } from '@/data/local-data-handle';
import { summarizeDownloadCache } from '@app/cache';
import type { PlatformAdapter, PlatformCapabilities } from '@app/platform';
import {
  chapterLanguageAllowed,
  normalizeChapterLanguage,
  type ContentSelectionResolution,
} from '@app/shared';
import { fetchProviderQueryScopes } from '@/lib/provider-query-scope.js';

import type { StorageDownloadItem, StorageSummary } from './types.js';

const ALL_LANGUAGES_RESOLUTION: ContentSelectionResolution = {
  selection: { kind: 'all' },
  source: 'app',
  languages: undefined,
  noMatch: false,
  available: [],
};

export interface FetchStorageSummaryInput {
  readonly db: LocalDataHandle;
  readonly adapter: PlatformAdapter;
  readonly capabilities: PlatformCapabilities;
}

export async function fetchStorageSummary(
  input: FetchStorageSummaryInput,
): Promise<StorageSummary> {
  const { db, adapter, capabilities } = input;
  const { countSavedSearches, countSearchHistory, listDownloadDetails, summarizeCacheStorage } =
    await import('@/data/storage-repository');

  const [
    cacheSummary,
    downloadUsage,
    downloadRows,
    searchHistoryCount,
    savedSearchCount,
    storageResult,
  ] = await Promise.all([
    summarizeCacheStorage(db),
    summarizeDownloadCache(db),
    listDownloadDetails(db),
    countSearchHistory(db),
    countSavedSearches(db),
    capabilities.storageEstimate ? adapter.storage.estimate() : Promise.resolve(null),
  ]);

  const platformEstimate = storageResult !== null && storageResult.ok ? storageResult.value : null;
  const providerIds = [
    ...new Set(downloadRows.map((row) => row.providerId).filter((id) => id.length > 0)),
  ];
  const scopes =
    providerIds.length === 0
      ? []
      : await fetchProviderQueryScopes(
          db,
          providerIds.map((providerId) => ({ providerId })),
        );
  const resolutionByProvider = new Map(scopes.map((scope) => [scope.providerId, scope.resolution]));
  const usageByChapter = new Map(
    downloadUsage.byChapter.map((chapter) => [chapter.chapterId, chapter]),
  );
  let excludedBySelectionCount = 0;
  const items: StorageDownloadItem[] = downloadRows.map((row) => {
    const usage = usageByChapter.get(row.chapterId);
    const resolution = resolutionByProvider.get(row.providerId) ?? ALL_LANGUAGES_RESOLUTION;
    const chapterLanguage = normalizeChapterLanguage(row.chapterLanguage);
    const outsideSelection =
      !resolution.noMatch && !chapterLanguageAllowed(resolution.languages, chapterLanguage);
    if (outsideSelection) excludedBySelectionCount += 1;
    return {
      chapterId: row.chapterId,
      mangaId: row.mangaId,
      providerId: row.providerId,
      status: row.status,
      pageCount: row.pageCount,
      completedPages: row.completedPages,
      failedPages: row.failedPageIndexes.length,
      bytes: usage?.bytes ?? 0,
      title: row.chapterTitle ?? row.chapterId,
      ...(row.chapterIndex === undefined ? {} : { chapterIndex: row.chapterIndex }),
      ...(row.mangaTitle === undefined ? {} : { mangaTitle: row.mangaTitle }),
      outsideSelection,
    };
  });

  return {
    generatedAt: new Date().toISOString(),
    platformEstimate,
    cacheEntryCount: cacheSummary.totalCount,
    cacheTotalBytes: cacheSummary.totalBytes,
    cacheEvictableBytes: Math.max(0, cacheSummary.totalBytes - downloadUsage.bytes),
    cacheByProvider: cacheSummary.byProvider,
    downloads: {
      count: downloadRows.length,
      pageCount: downloadUsage.pages,
      bytes: downloadUsage.bytes,
      excludedBySelectionCount,
      items,
    },
    searchHistoryCount,
    savedSearchCount,
  };
}

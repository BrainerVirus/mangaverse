// @app/cache/core: the headless cache engine. No React, no DOM import; browser
// APIs (Web Locks, createImageBitmap, object URLs) are feature-detected at call time.
export {
  COVER_CACHE_KIND,
  PAGE_CACHE_KIND,
  CACHE_RETENTION_READ,
  CACHE_RETENTION_NORMAL,
  CACHE_RETENTION_DOWNLOAD,
  buildCoverBlobKey,
  buildCoverCacheEntryId,
  largeCoverCacheId,
  buildPageBlobKey,
  buildPageCacheEntryId,
  formatCacheBytes,
  megabytesToBytes,
  bytesToMegabytes,
  type CacheRetention,
} from '../constants.js';

export {
  getCachedCoverObjectUrl,
  getCachedCoverObjectUrlOutcome,
  storeCoverInCache,
  resolveCoverObjectUrl,
  resolveCoverObjectUrlOutcome,
  resolveCoverUrl,
  getCoverCacheUsage,
  type CoverCacheLookupInput,
  type CoverCacheLookupOutcome,
  type CoverCacheStoreResult,
  type CoverCacheUsageSummary,
} from '../cover-cache-store.js';

export { clearCoverMemoryCache, hasCachedCoverMemoryUrl } from '../cover-memory-cache.js';

export {
  imageDecodeCapabilities,
  isImageFormatFailureCode,
  gateCachedImageBytes,
  gateCachedImageMetadata,
  type ImageCacheFailure,
  type ImageCacheFailureCode,
  type CoverCacheFailure,
} from '../image-codec.js';

export { evictCacheToLimit, runCacheMaintenance } from '../cache-maintenance.js';
export { deleteBlobKeys } from '../blob-deletes.js';
export { reclaimOrphanBlobs } from '../orphan-blobs.js';
export { holdReaderLocks } from '../reader-locks.js';
export {
  configureByteFetchScheduler,
  rateLimitRetryAfterMs,
  resetByteFetchScheduler,
  scheduleByteFetch,
  DEFAULT_BYTE_FETCH_SCHEDULER_OPTIONS,
  type ByteFetchPriority,
  type ByteFetchSchedulerOptions,
  type ScheduleByteFetchInput,
} from '../byte-fetch-scheduler.js';

export {
  getCachedPageObjectUrl,
  getCachedPageObjectUrlOutcome,
  storePageInCache,
  resolvePageObjectUrl,
  resolvePageObjectUrlOutcome,
  resolvePageUrl,
  listCachedChapterPageIndexes,
  markChapterPagesAsRead,
  markChapterPagesDownloaded,
  prefetchChapterPages,
  removeChapterPageEntries,
  summarizeDownloadCache,
  type PageCacheLookupInput,
  type PageCacheLookupOutcome,
  type PageCacheStoreResult,
  type PageCacheFailure,
  type PageCacheFailureCode,
  type PrefetchPage,
  type PrefetchPageOutcome,
  type PrefetchQueueOutcome,
  type DownloadCacheUsage,
  type RemoveChapterCacheOutcome,
} from '../page-cache-store.js';

export { getDefaultProviderId } from '../cover-provider.js';

export {
  createPageDecodePool,
  type DecodedPage,
  type PageDecodePlanItem,
  type PageDecodePool,
  type PageDecodePoolInput,
  type PageDecodePoolSnapshot,
} from '../page-decode-pool.js';

export {
  acquirePageObjectUrl,
  acquirePageObjectUrlOutcome,
  pageObjectUrlKey,
  releasePageObjectUrl,
  type AcquirePageObjectUrlOptions,
  type PageObjectUrlInput,
  type PageObjectUrlOutcome,
} from '../page-object-url-registry.js';

export {
  createPageLocatorRefreshSession,
  type PageLocatorRefreshHandler,
  type PageLocatorRefreshInput,
  type PageLocatorRefreshResolver,
  type RefreshedPageLocator,
} from '../page-locator-refresh.js';

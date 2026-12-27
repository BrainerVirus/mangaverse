import { describe, expect, it } from 'vitest';

import * as core from './core/index.js';
import * as root from './index.js';
import * as react from './react/index.js';

const REACT_EXPORTS = [
  'CoverCacheProvider',
  'PageLocatorRefreshProvider',
  'useCoverCacheContext',
  'useCoverObjectUrl',
  'usePageObjectUrl',
];

describe('@app/cache entries', () => {
  it('keeps the root runtime API: every core and React export, nothing else', () => {
    expect(Object.keys(root).sort()).toEqual([
      'CACHE_RETENTION_DOWNLOAD',
      'CACHE_RETENTION_NORMAL',
      'CACHE_RETENTION_READ',
      'COVER_CACHE_KIND',
      'CoverCacheProvider',
      'DEFAULT_BYTE_FETCH_SCHEDULER_OPTIONS',
      'PAGE_CACHE_KIND',
      'PageLocatorRefreshProvider',
      'acquirePageObjectUrl',
      'acquirePageObjectUrlOutcome',
      'buildCoverBlobKey',
      'buildCoverCacheEntryId',
      'buildPageBlobKey',
      'buildPageCacheEntryId',
      'bytesToMegabytes',
      'clearCoverMemoryCache',
      'configureByteFetchScheduler',
      'createPageDecodePool',
      'createPageLocatorRefreshSession',
      'deleteBlobKeys',
      'evictCacheToLimit',
      'formatCacheBytes',
      'gateCachedImageBytes',
      'gateCachedImageMetadata',
      'getCachedCoverObjectUrl',
      'getCachedCoverObjectUrlOutcome',
      'getCachedPageObjectUrl',
      'getCachedPageObjectUrlOutcome',
      'getCoverCacheUsage',
      'getDefaultProviderId',
      'hasCachedCoverMemoryUrl',
      'holdReaderLocks',
      'imageDecodeCapabilities',
      'isImageFormatFailureCode',
      'largeCoverCacheId',
      'listCachedChapterPageIndexes',
      'markChapterPagesAsRead',
      'markChapterPagesDownloaded',
      'megabytesToBytes',
      'pageObjectUrlKey',
      'prefetchChapterPages',
      'rateLimitRetryAfterMs',
      'reclaimOrphanBlobs',
      'releasePageObjectUrl',
      'removeChapterPageEntries',
      'resetByteFetchScheduler',
      'resolveCoverObjectUrl',
      'resolveCoverObjectUrlOutcome',
      'resolveCoverUrl',
      'resolvePageObjectUrl',
      'resolvePageObjectUrlOutcome',
      'resolvePageUrl',
      'runCacheMaintenance',
      'scheduleByteFetch',
      'storeCoverInCache',
      'storePageInCache',
      'summarizeDownloadCache',
      'useCoverCacheContext',
      'useCoverObjectUrl',
      'usePageObjectUrl',
    ]);
  });

  it('puts the provider and hooks in react only', () => {
    expect(Object.keys(react).sort()).toEqual(REACT_EXPORTS);
    for (const name of REACT_EXPORTS) expect(core).not.toHaveProperty(name);
  });
});

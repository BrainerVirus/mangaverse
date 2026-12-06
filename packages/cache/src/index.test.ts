import { describe, expect, it } from 'vitest';

import * as core from './core/index.js';
import * as root from './index.js';
import * as react from './react/index.js';

const REACT_EXPORTS = [
  'CoverCacheProvider',
  'useCoverCacheContext',
  'useCoverObjectUrl',
  'usePageObjectUrl',
];

describe('@app/cache entries', () => {
  it('keeps the root runtime API: every core and React export, nothing else', () => {
    expect(Object.keys(root).toSorted()).toEqual([
      'CACHE_RETENTION_DOWNLOAD',
      'CACHE_RETENTION_NORMAL',
      'CACHE_RETENTION_READ',
      'COVER_CACHE_KIND',
      'CoverCacheProvider',
      'PAGE_CACHE_KIND',
      'acquirePageObjectUrl',
      'buildCoverBlobKey',
      'buildCoverCacheEntryId',
      'buildPageBlobKey',
      'buildPageCacheEntryId',
      'bytesToMegabytes',
      'createPageDecodePool',
      'deleteBlobKeys',
      'evictCacheToLimit',
      'formatCacheBytes',
      'getCachedCoverObjectUrl',
      'getCachedPageObjectUrl',
      'getCoverCacheUsage',
      'getDefaultProviderId',
      'holdReaderLocks',
      'listCachedChapterPageIndexes',
      'markChapterPagesAsRead',
      'markChapterPagesDownloaded',
      'megabytesToBytes',
      'pageObjectUrlKey',
      'prefetchChapterPages',
      'reclaimOrphanBlobs',
      'releasePageObjectUrl',
      'removeChapterPageEntries',
      'resolveCoverObjectUrl',
      'resolveCoverUrl',
      'resolvePageObjectUrl',
      'resolvePageUrl',
      'runCacheMaintenance',
      'storeCoverInCache',
      'storePageInCache',
      'summarizeDownloadCache',
      'useCoverCacheContext',
      'useCoverObjectUrl',
      'usePageObjectUrl',
    ]);
  });

  it('puts the provider and hooks in react only', () => {
    expect(Object.keys(react).toSorted()).toEqual(REACT_EXPORTS);
    for (const name of REACT_EXPORTS) expect(core).not.toHaveProperty(name);
  });
});

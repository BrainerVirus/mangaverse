import { msg } from '@lingui/core/macro';
import {
  clearCoverMemoryCache,
  deleteBlobKeys,
  reclaimOrphanBlobs,
  CACHE_RETENTION_DOWNLOAD,
  PAGE_CACHE_KIND,
} from '@app/cache';
import { i18n } from '@/i18n/runtime';
import { clearSavedResults } from '@/lib/saved-results';
import type { LocalDataHandle } from '@/data/local-data-handle';
import type { PlatformAdapter, PlatformCapabilities } from '@app/platform';
import type { AppResult } from '@app/shared';
import { createAppError, err } from '@app/shared';

import type { ClearStorageResult, StorageClearTarget } from './types.js';

export async function clearStorageData(input: {
  readonly db: LocalDataHandle;
  readonly adapter: PlatformAdapter;
  readonly target: StorageClearTarget;
}): Promise<ClearStorageResult> {
  const { adapter, db, target } = input;

  if (target === 'provider_cache') {
    await clearSavedResults();
    const { deleteCacheEntries, listAllCacheEntries } = await import('@/data/storage-repository');
    // A download is the user's offline copy, not cache: clearing provider cache keeps it.
    const entries = (await listAllCacheEntries(db)).filter(
      (entry) =>
        !(
          entry.cacheKind === PAGE_CACHE_KIND &&
          entry.metadata?.retention === CACHE_RETENTION_DOWNLOAD
        ),
    );

    // Blobs first, then rows: a failed blob delete keeps its row so a retry can
    // find this blob again. Deletes are batched (blobs bounded-concurrent, rows in
    // one statement) because one round trip per entry made clearing a big cache
    // crawl. Cross-store limit: rows (SQLite) and blobs (IndexedDB) cannot be
    // deleted atomically. A write another tab makes during the clear survives it;
    // if the batched row delete fails after blobs went, the clear throws and the
    // kept rows read as cache misses until the next clear removes them.
    const blobKeys = entries.flatMap((entry) =>
      entry.blobKey === undefined ? [] : [entry.blobKey],
    );
    const blobs = await deleteBlobKeys(adapter, blobKeys, { allowUnlocked: true });
    const failedKeys = new Set(blobs.failedKeys);
    const clearedIds = entries
      .filter((entry) => entry.blobKey === undefined || !failedKeys.has(entry.blobKey))
      .map((entry) => entry.id);
    await deleteCacheEntries(db, clearedIds);

    // Reclaim blobs an earlier eviction detached from its row; row accounting
    // cannot see them, so clearing cache is the last place that can free them.
    const orphans = await reclaimOrphanBlobs(db, adapter);
    clearCoverMemoryCache(adapter);

    return {
      target,
      clearedCount: clearedIds.length,
      failedCount: entries.length - clearedIds.length,
      reclaimedBlobs: orphans.reclaimedKeys.length,
    };
  }

  // Saved answers are filed under the words that were searched for.
  await clearSavedResults('search');
  const { clearSearchHistory } = await import('@/data/storage-repository');
  const clearedCount = await clearSearchHistory(db);
  return { target, clearedCount, failedCount: 0, reclaimedBlobs: 0 };
}

export async function requestPersistentStorage(
  adapter: PlatformAdapter,
  capabilities: PlatformCapabilities,
): Promise<AppResult<boolean>> {
  if (!capabilities.storageEstimate) {
    return err(
      createAppError({
        code: 'storage.unsupported',
        message: i18n._(
          msg({
            id: 'storage.persistUnsupported',
            message: 'Persistent storage is not available on this runtime.',
          }),
        ),
      }),
    );
  }

  return adapter.storage.persist();
}

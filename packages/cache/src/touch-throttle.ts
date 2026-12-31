import type { AppDrizzleDb } from '@app/db';
import { touchCacheEntry } from '@app/db';

/** Minimum interval between `last_access_at` writes for the same cache row. */
const TOUCH_THROTTLE_MS = 5 * 60_000;
const TOUCH_MAP_LIMIT = 4_096;

const lastTouchedByDb = new WeakMap<AppDrizzleDb, Map<string, number>>();

function touchedMapFor(db: AppDrizzleDb): Map<string, number> {
  let map = lastTouchedByDb.get(db);
  if (map === undefined) {
    map = new Map<string, number>();
    lastTouchedByDb.set(db, map);
  }
  return map;
}

/**
 * Throttles `touchCacheEntry` SQLite writes per database handle so repeated
 * cache hits within 5 minutes do not trigger redundant OPFS/SQLite flushes.
 */
async function touchCacheEntryThrottled(db: AppDrizzleDb, entryId: string): Promise<void> {
  const map = touchedMapFor(db);
  const now = Date.now();
  const previous = map.get(entryId);
  if (previous !== undefined && now >= previous && now - previous < TOUCH_THROTTLE_MS) {
    return;
  }

  map.delete(entryId);
  map.set(entryId, now);
  while (map.size > TOUCH_MAP_LIMIT) {
    const oldest = map.keys().next().value;
    if (oldest === undefined) break;
    map.delete(oldest);
  }

  await touchCacheEntry(db, entryId).catch((error: unknown) => {
    if (map.get(entryId) === now) {
      map.delete(entryId);
    }
    throw error;
  });
}

/**
 * Notes that an image was shown without making it wait: the time of its last use only orders
 * eviction, so a write that is slow or fails costs nothing on screen.
 */
export function noteCacheUse(db: AppDrizzleDb, entryId: string): void {
  void touchCacheEntryThrottled(db, entryId).catch(() => undefined);
}

import type { PlatformAdapter } from '@app/platform';
import type { MangaId, ProviderId } from '@app/shared';

/**
 * Bounded LRU cache of live cover `blob:` URLs scoped per platform adapter.
 * Keeping recently displayed covers alive across unmounts avoids SQLite +
 * IndexedDB round-trips and placeholder flashes when switching tabs, navigating
 * back from details, or scrolling virtualized grids.
 *
 * Entries are ref-counted by mounted hooks: only unreferenced entries are
 * evicted (and revoked) beyond the active cap. Clearing or disk eviction marks
 * live entries as detached so mounted cards never break mid-frame and revoke
 * immediately on unmount. Desktop `page://` slot URLs are never stored here.
 */
export const COVER_MEMORY_CACHE_LIMIT = 250;
export const COVER_MEMORY_LOW_MEMORY_LIMIT = 64;

export interface CoverMemoryEntry {
  readonly url: string;
  refs: number;
  detached: boolean;
}

interface AdapterCoverMemory {
  readonly entries: Map<string, CoverMemoryEntry>;
  limit: number;
}

const coverMemoryByAdapter = new WeakMap<PlatformAdapter, AdapterCoverMemory>();

function stateFor(adapter: PlatformAdapter): AdapterCoverMemory {
  let state = coverMemoryByAdapter.get(adapter);
  if (state === undefined) {
    state = {
      entries: new Map<string, CoverMemoryEntry>(),
      limit: COVER_MEMORY_CACHE_LIMIT,
    };
    coverMemoryByAdapter.set(adapter, state);
  }
  return state;
}

export function coverMemoryKey(
  providerId: ProviderId | string,
  mangaId: MangaId | string,
  remoteUrl: string,
): string {
  return `${String(providerId)}\u0000${String(mangaId)}\u0000${remoteUrl}`;
}

function touchEntry(
  entries: Map<string, CoverMemoryEntry>,
  key: string,
  entry: CoverMemoryEntry,
): void {
  entries.delete(key);
  entries.set(key, entry);
}

function trimCoverMemory(adapter: PlatformAdapter, state: AdapterCoverMemory): void {
  for (const [key, entry] of state.entries) {
    if (state.entries.size <= state.limit) return;
    if (entry.refs > 0) continue;
    state.entries.delete(key);
    entry.detached = true;
    void adapter.blobStorage.revokeObjectUrl(entry.url);
  }
}

/**
 * Synchronous read-only check for whether a cover `blob:` URL is already hot
 * in memory, so cards returning to view can paint on Frame 1 without waiting
 * on an IntersectionObserver tick.
 */
export function hasCachedCoverMemoryUrl(
  adapter: PlatformAdapter,
  providerId: ProviderId | string,
  mangaId: MangaId | string,
  remoteUrl: string,
): boolean {
  const state = coverMemoryByAdapter.get(adapter);
  if (state === undefined) return false;
  return state.entries.has(coverMemoryKey(providerId, mangaId, remoteUrl));
}

export function getCachedCoverMemoryEntry(
  adapter: PlatformAdapter,
  key: string,
): CoverMemoryEntry | undefined {
  const state = coverMemoryByAdapter.get(adapter);
  const entry = state?.entries.get(key);
  if (state === undefined || entry === undefined) return undefined;
  touchEntry(state.entries, key, entry);
  return entry;
}

/**
 * Takes a reference on the entry for a freshly resolved `blob:` URL. When
 * another consumer stored one first, its URL wins and the duplicate is revoked.
 */
export function retainCoverMemoryUrl(
  adapter: PlatformAdapter,
  key: string,
  url: string,
): CoverMemoryEntry {
  const state = stateFor(adapter);
  const existing = state.entries.get(key);
  const entry = existing ?? { url, refs: 0, detached: false };
  if (entry.url !== url) {
    void adapter.blobStorage.revokeObjectUrl(url);
  }
  entry.refs += 1;
  touchEntry(state.entries, key, entry);
  trimCoverMemory(adapter, state);
  return entry;
}

export function releaseCoverMemoryEntry(
  adapter: PlatformAdapter,
  key: string,
  entry: CoverMemoryEntry,
  deferTrim = false,
): void {
  if (deferTrim) {
    setTimeout(() => releaseCoverMemoryEntry(adapter, key, entry, false), 0);
    return;
  }
  entry.refs = Math.max(0, entry.refs - 1);
  const state = coverMemoryByAdapter.get(adapter);
  if (entry.detached) {
    if (entry.refs === 0 && state?.entries.get(key)?.url !== entry.url) {
      void adapter.blobStorage.revokeObjectUrl(entry.url);
    }
    return;
  }
  if (state?.entries.get(key) !== entry) return;
  touchEntry(state.entries, key, entry);
  trimCoverMemory(adapter, state);
}

/**
 * Bounds the adapter's in-memory cover LRU for low-memory mode and immediately
 * revokes excess unreferenced `blob:` URLs.
 */
export function setCoverMemoryLowMemoryMode(
  adapter: PlatformAdapter,
  lowMemoryMode: boolean,
): void {
  const state = stateFor(adapter);
  const nextLimit = lowMemoryMode ? COVER_MEMORY_LOW_MEMORY_LIMIT : COVER_MEMORY_CACHE_LIMIT;
  if (state.limit === nextLimit) return;
  state.limit = nextLimit;
  trimCoverMemory(adapter, state);
}

/**
 * Clears all hot in-memory cover URLs for an adapter (for example when the
 * user clears the shop cache). Unreferenced URLs are revoked immediately;
 * mounted URLs are detached and revoked as soon as their last consumer unmounts.
 */
export function clearCoverMemoryCache(adapter: PlatformAdapter): void {
  const state = coverMemoryByAdapter.get(adapter);
  if (state === undefined || state.entries.size === 0) return;
  const existing = [...state.entries.values()];
  state.entries.clear();
  for (const entry of existing) {
    entry.detached = true;
    if (entry.refs === 0) {
      void adapter.blobStorage.revokeObjectUrl(entry.url);
    }
  }
}

/**
 * Drops hot in-memory cover URLs whose `(providerId, mangaId)` disk rows were
 * evicted so memory stays aligned with the persistent cache.
 */
export function evictCoverMemoryByPrefix(
  adapter: PlatformAdapter,
  prefixes: ReadonlySet<string>,
): void {
  if (prefixes.size === 0) return;
  const state = coverMemoryByAdapter.get(adapter);
  if (state === undefined || state.entries.size === 0) return;
  for (const [key, entry] of state.entries) {
    const secondNull = key.indexOf('\u0000', key.indexOf('\u0000') + 1);
    const prefix = secondNull >= 0 ? key.slice(0, secondNull + 1) : '';
    if (!prefixes.has(prefix)) continue;
    state.entries.delete(key);
    entry.detached = true;
    if (entry.refs === 0) {
      void adapter.blobStorage.revokeObjectUrl(entry.url);
    }
  }
}

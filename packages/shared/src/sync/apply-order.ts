/**
 * Pull application order (docs/overhaul/08-sync.md, identity "Order"): identities first,
 * then provider mappings, then dependents. A dependent whose parent is not present is
 * held until the parent arrives rather than dropped. Pure so the ordering can be tested
 * without a database.
 */

import type { SyncCollection } from '../sync-contract.js';
import { providerMappingKey } from './keys.js';

/** Lower rank applies first. Ties keep the pull's `server_seq` order. */
const COLLECTION_RANK: Readonly<Record<SyncCollection, number>> = {
  manga_identities: 10,
  manga_provider_mappings: 20,
  // Independent metadata that only references an identity; safe right after mappings.
  manga_titles: 30,
  categories: 30,
  themes: 30,
  saved_searches: 30,
  extension_registries: 30,
  installed_extensions: 30,
  tracking_links: 30,
  reader_preferences: 30,
  theme_preferences: 30,
  library_entries: 40,
  library_category_memberships: 50,
  chapter_read_state: 60,
};

export function collectionRank(collection: SyncCollection): number {
  // A newer app may sync a collection this one does not know. It goes last and is held.
  return COLLECTION_RANK[collection] ?? 100;
}

export interface OrderedRecord {
  readonly collection: SyncCollection;
  readonly record_key: string;
  readonly server_seq: number;
}

/**
 * A parent key the record waits for, or `undefined` when it has no parent. The caller
 * checks whether the parent already exists locally (or earlier in this batch).
 */
export interface Dependency {
  readonly collection: SyncCollection;
  readonly recordKey: string;
}

/**
 * Returns the parent a record depends on. Identity, mapping and categories are roots.
 * A dependent's payload carries the identity UUID or mapping key it points at.
 */
export function dependencyOf(record: {
  readonly collection: SyncCollection;
  readonly payload: Readonly<Record<string, unknown>> | null;
}): Dependency | undefined {
  const payload = record.payload;
  if (payload === null) return undefined;
  switch (record.collection) {
    case 'manga_provider_mappings': {
      const identity = payload.mangaId;
      return typeof identity === 'string'
        ? { collection: 'manga_identities', recordKey: identity }
        : undefined;
    }
    case 'manga_titles':
    case 'library_entries':
    case 'tracking_links': {
      const identity = payload.mangaId;
      return typeof identity === 'string'
        ? { collection: 'manga_identities', recordKey: identity }
        : undefined;
    }
    case 'library_category_memberships': {
      const identity = payload.mangaId ?? payload.identityId;
      return typeof identity === 'string'
        ? { collection: 'manga_identities', recordKey: identity }
        : undefined;
    }
    case 'chapter_read_state': {
      const providerId = payload.providerId;
      const providerMangaId = payload.providerMangaId;
      if (typeof providerId !== 'string' || typeof providerMangaId !== 'string') return undefined;
      return {
        collection: 'manga_provider_mappings',
        recordKey: providerMappingKey(providerId, providerMangaId),
      };
    }
    case 'reader_preferences': {
      // A per-title row (`title:<mangaId>`) waits for its identity; the global row does not.
      const rowId = payload.id ?? payload.rowId;
      if (typeof rowId === 'string' && rowId.startsWith('title:')) {
        return { collection: 'manga_identities', recordKey: rowId.slice('title:'.length) };
      }
      return undefined;
    }
    default:
      return undefined;
  }
}

/**
 * Orders records for application: by collection rank, then `server_seq` so repeated
 * pulls still converge. A stable sort keeps the input order for equal keys.
 */
export function orderForApply<T extends OrderedRecord>(records: readonly T[]): T[] {
  return [...records].sort((left, right) => {
    const rank = collectionRank(left.collection) - collectionRank(right.collection);
    if (rank !== 0) return rank;
    return left.server_seq - right.server_seq;
  });
}

/** Stable identity of a parent dependency for membership tests. */
export function dependencyKey(dependency: Dependency): string {
  return `${dependency.collection}\u0000${dependency.recordKey}`;
}

/** The key a record provides as a parent. */
export function providedDependencyKey(record: {
  readonly collection: SyncCollection;
  readonly record_key: string;
}): string {
  return `${record.collection}\u0000${record.record_key}`;
}

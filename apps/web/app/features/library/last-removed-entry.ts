import type { LocalDataHandle } from '@/data/local-data-handle';
import type { LibraryEntry, MangaId } from '@app/shared';

/** Per database, so an entry is never put into a library it did not come from. */
const removedEntries = new WeakMap<LocalDataHandle, Map<MangaId, LibraryEntry>>();

/**
 * Keeps what a removal takes out until the page closes, so adding the title again by any route
 * (Undo, the heart, the title page) brings the reader's own entry back instead of a blank one.
 */
export function rememberRemovedEntry(db: LocalDataHandle, entry: LibraryEntry): void {
  const entries = removedEntries.get(db) ?? new Map<MangaId, LibraryEntry>();
  entries.set(entry.mangaId, entry);
  removedEntries.set(db, entries);
}

export function lastRemovedEntry(
  db: LocalDataHandle | null,
  mangaId: MangaId,
): LibraryEntry | undefined {
  return db === null ? undefined : removedEntries.get(db)?.get(mangaId);
}

/** The title is saved again, so the kept entry is out of date. */
export function forgetRemovedEntry(db: LocalDataHandle, mangaId: MangaId): void {
  removedEntries.get(db)?.delete(mangaId);
}

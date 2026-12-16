import type { LocalDataHandle } from '@/data/local-data-handle';
import type { LibraryChapterRef } from './fetch-library-overview.js';
import type { LibraryItem } from './types.js';

/** The command palette shows a short resume list, not a second library. */
export const RECENT_LIBRARY_LIMIT = 5;

/** A recently read title plus the chapter context the palette's Resume group shows. */
export interface RecentLibraryItem extends LibraryItem {
  /** Absent when the stored last-read chapter row no longer exists. */
  readonly lastReadChapter?: LibraryChapterRef;
}

/**
 * Recently read titles, newest reading progress first. Titles never opened
 * carry no `lastReadChapterId`; leaving them out keeps the palette's Resume
 * group about resuming rather than duplicating the library. Chapter stats are
 * read only for the bounded selection, never for the whole library.
 */
export async function fetchRecentLibrary(
  db: LocalDataHandle,
  limit: number = RECENT_LIBRARY_LIMIT,
): Promise<RecentLibraryItem[]> {
  const { getLibraryChapterStats, getMangaIdentities, listRecentlyReadLibraryEntries } =
    await import('@/data/library-repository');
  const entries = await listRecentlyReadLibraryEntries(db, limit);

  const [identities, stats] = await Promise.all([
    getMangaIdentities(
      db,
      entries.map((entry) => entry.mangaId),
    ),
    getLibraryChapterStats(db, entries),
  ]);
  const identityById = new Map(identities.map((identity) => [identity.id, identity]));

  return entries.flatMap((entry): RecentLibraryItem[] => {
    const manga = identityById.get(entry.mangaId);
    if (manga === undefined) return [];
    const chapter = stats.get(entry.id)?.lastReadChapter;
    return [
      {
        entry,
        manga,
        ...(chapter === undefined ? {} : { lastReadChapter: chapter }),
      },
    ];
  });
}

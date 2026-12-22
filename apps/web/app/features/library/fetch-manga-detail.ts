import {
  getLibraryEntryForManga,
  getLibraryEntryUnreadCount,
  listLibraryCategories,
} from '@/data/library-repository';
import type { LocalDataHandle } from '@/data/local-data-handle';
import {
  getMangaIdentity,
  listChapterReadStatesForManga,
  listChaptersForManga,
} from '@/data/manga-detail-repository';
import { contentSelectionLanguages, type Chapter, type ChapterId, type MangaId } from '@app/shared';
import { nextUnreadChapter } from './chapter-list.js';
import type { MangaDetailData } from './types.js';

export async function fetchMangaDetail(
  db: LocalDataHandle,
  mangaId: MangaId,
): Promise<MangaDetailData | null> {
  const manga = await getMangaIdentity(db, mangaId);
  if (manga === undefined) {
    return null;
  }

  const [chapters, storedEntry, categories, readStates] = await Promise.all([
    listChaptersForManga(db, mangaId),
    getLibraryEntryForManga(db, mangaId),
    listLibraryCategories(db),
    listChapterReadStatesForManga(db, mangaId),
  ]);

  // Read state changes in the reader; the stored count would otherwise go
  // stale until the next library update check.
  const libraryEntry =
    storedEntry === undefined
      ? undefined
      : {
          ...storedEntry,
          unreadCount: await getLibraryEntryUnreadCount(db, storedEntry),
        };

  const continueChapterId: ChapterId | undefined =
    libraryEntry?.lastReadChapterId ?? chapters[0]?.id;

  return {
    manga,
    chapters,
    libraryEntry,
    continueChapterId,
    categories,
    readStates,
  };
}

/**
 * The next unread chapter for a title's card quick action, using local reads only.
 * Follows the active (then preferred/default) provider mapping and the detail list's
 * reading order; undefined when the title has no unread chapter.
 */
export async function fetchNextUnreadChapter(
  db: LocalDataHandle,
  mangaId: MangaId,
): Promise<Chapter | undefined> {
  const [manga, entry, chapters, readStates] = await Promise.all([
    getMangaIdentity(db, mangaId),
    getLibraryEntryForManga(db, mangaId),
    listChaptersForManga(db, mangaId),
    listChapterReadStatesForManga(db, mangaId),
  ]);
  if (manga === undefined) return undefined;
  const mappingId =
    entry?.activeProviderMappingId ??
    manga.preferredChapterSourceId ??
    manga.defaultProviderMappingId;
  const languages =
    manga.chapterSelection === undefined
      ? undefined
      : contentSelectionLanguages(manga.chapterSelection);
  return nextUnreadChapter(chapters, readStates, {
    languages,
    mappingId,
    lastReadChapterId: entry?.lastReadChapterId,
  });
}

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
import type { ChapterId, MangaId } from '@app/shared';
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

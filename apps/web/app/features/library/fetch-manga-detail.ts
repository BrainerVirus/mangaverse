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
import { chaptersForMapping, nextUnreadChapter } from './chapter-list.js';
import { chapterRowCounter } from './chapter-rows.js';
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

/** A title's chapters as its page reads them: which source, in which languages, read or not. */
async function fetchReadingState(db: LocalDataHandle, mangaId: MangaId) {
  const [manga, entry, chapters, readStates] = await Promise.all([
    getMangaIdentity(db, mangaId),
    getLibraryEntryForManga(db, mangaId),
    listChaptersForManga(db, mangaId),
    listChapterReadStatesForManga(db, mangaId),
  ]);
  if (manga === undefined) return undefined;
  return {
    entry,
    chapters,
    readStates,
    mappingId:
      entry?.activeProviderMappingId ??
      manga.preferredChapterSourceId ??
      manga.defaultProviderMappingId,
    languages:
      manga.chapterSelection === undefined
        ? undefined
        : contentSelectionLanguages(manga.chapterSelection),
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
  const state = await fetchReadingState(db, mangaId);
  if (state === undefined) return undefined;
  const { entry, chapters, readStates, mappingId, languages } = state;
  return nextUnreadChapter(chapters, readStates, {
    languages,
    mappingId,
    lastReadChapterId: entry?.lastReadChapterId,
  });
}

/**
 * Where a title starts, using local reads only: the chapter last open in the reader, else the
 * first one in reading order. Undefined when nothing is saved yet.
 */
export async function fetchStartChapter(
  db: LocalDataHandle,
  mangaId: MangaId,
): Promise<Chapter | undefined> {
  const state = await fetchReadingState(db, mangaId);
  if (state === undefined) return undefined;
  const { entry, chapters, mappingId, languages } = state;
  return (
    chapters.find((chapter) => chapter.id === entry?.lastReadChapterId) ??
    // With nothing read, the next unread chapter is the first one.
    nextUnreadChapter(chapters, undefined, { languages, mappingId, lastReadChapterId: undefined })
  );
}

/** How many chapters are saved for a title, counted as its own page lists them. */
export async function countLoadedChapters(db: LocalDataHandle, mangaId: MangaId): Promise<number> {
  const state = await fetchReadingState(db, mangaId);
  if (state === undefined) return 0;
  const onSource = chaptersForMapping(state.chapters, state.mappingId);
  const count = chapterRowCounter(onSource.length > 0 ? onSource : state.chapters);
  // With nothing saved in the chosen languages, what is saved still counts as loaded.
  return count(state.languages) || count();
}

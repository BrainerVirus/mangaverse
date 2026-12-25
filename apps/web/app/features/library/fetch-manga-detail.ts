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
import { getAppSettings } from '@/data/settings-repository';
import { activeLocale } from '@/i18n/runtime';
import { loadProviderSettings } from '@app/extensions';
import {
  contentSelectionLanguages,
  getDefaultAppSettings,
  normalizeChapterLanguage,
  releaseLanguageOrder,
  resolveContentSelection,
  type Chapter,
  type MangaId,
  type MangaIdentity,
  type ProviderMappingId,
} from '@app/shared';
import { chaptersForMapping, nextUnreadChapter } from './chapter-list.js';
import { chapterRowCounter } from './chapter-rows.js';
import type { MangaDetailData } from './types.js';

/** The chapter languages chosen for a title, its source or the app; undefined when all show. */
async function fetchChosenLanguages(
  db: LocalDataHandle,
  manga: MangaIdentity,
  mappingId: ProviderMappingId | undefined,
): Promise<readonly string[] | undefined> {
  const source = manga.providerMappings.find((mapping) => mapping.id === mappingId)?.providerId;
  // They only order the releases: a failed read must not keep the title from opening.
  const [app, override] = await Promise.all([
    getAppSettings(db).catch(() => getDefaultAppSettings()),
    source === undefined
      ? undefined
      : loadProviderSettings(db, String(source)).then(
          (settings) => settings.contentSelection,
          () => undefined,
        ),
  ]);
  return resolveContentSelection({
    app: app.contentLanguages,
    override,
    title: manga.chapterSelection,
  }).languages;
}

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

  const chosenLanguages = await fetchChosenLanguages(
    db,
    manga,
    libraryEntry?.activeProviderMappingId ??
      manga.preferredChapterSourceId ??
      manga.defaultProviderMappingId,
  );

  return {
    manga,
    chapters,
    libraryEntry,
    categories,
    readStates,
    chosenLanguages,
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
  const mappingId =
    entry?.activeProviderMappingId ??
    manga.preferredChapterSourceId ??
    manga.defaultProviderMappingId;
  return {
    manga,
    entry,
    chapters,
    readStates,
    mappingId,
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
  const lastRead = chapters.find((chapter) => chapter.id === entry?.lastReadChapterId);
  const chosen = await fetchChosenLanguages(db, state.manga, mappingId);
  const order = releaseLanguageOrder(chosen, activeLocale());
  return nextUnreadChapter(chapters, readStates, {
    languages,
    // As Next does in the reader: with every language showing, go on in the one being read.
    languageOrder:
      chosen === undefined && lastRead !== undefined
        ? [normalizeChapterLanguage(lastRead.language), ...order]
        : order,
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
  const lastRead = chapters.find((chapter) => chapter.id === entry?.lastReadChapterId);
  if (lastRead !== undefined) return lastRead;
  // With nothing read, the next unread chapter is the first one.
  return nextUnreadChapter(chapters, undefined, {
    languages,
    languageOrder: releaseLanguageOrder(
      await fetchChosenLanguages(db, state.manga, mappingId),
      activeLocale(),
    ),
    mappingId,
    lastReadChapterId: undefined,
  });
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

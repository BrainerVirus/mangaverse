import type { LocalDataHandle } from '@/data/local-data-handle';
import {
  getChapter,
  getChapterReadState,
  getMangaIdentity,
  listChaptersForManga,
  listInstalledExtensions,
  listMangaTagLabels,
} from '@/data/reader-repository';
import { getAppSettings, getTitleReaderSettingsLayers } from '@/data/settings-repository';
import { loadProviderSettings } from '@app/extensions';
import {
  chapterLanguageAllowed,
  getDefaultAppSettings,
  normalizeChapterLanguage,
  resolveContentSelection,
  selectNextChapter,
  selectPreviousChapter,
  type ChapterId,
  type ProviderSettingsValues,
} from '@app/shared';
import {
  mapChapterToReaderChapter,
  toReaderEngineSettings,
  type ReaderPageData,
} from '@app/reader/core';

export async function fetchReaderPage(
  db: LocalDataHandle,
  chapterId: ChapterId,
): Promise<ReaderPageData | undefined> {
  const chapter = await getChapter(db, chapterId);
  if (chapter === undefined) {
    return undefined;
  }

  const [readState, layers, chapters, installed, titleTags, identity] = await Promise.all([
    getChapterReadState(db, chapterId),
    getTitleReaderSettingsLayers(db, chapter.mangaId),
    listChaptersForManga(db, chapter.mangaId),
    listInstalledExtensions(db),
    listMangaTagLabels(db, chapter.mangaId),
    getMangaIdentity(db, chapter.mangaId),
  ]);
  const { settings, overrides: titleOverrides, global: globalSettings } = layers;

  const initialPageIndex =
    readState?.progress.lastPageIndex !== undefined
      ? Math.max(
          0,
          Math.min(readState.progress.lastPageIndex, Math.max(chapter.pages.length - 1, 0)),
        )
      : 0;

  const readerChapter = mapChapterToReaderChapter(chapter);
  const engineSettings = toReaderEngineSettings(settings, {
    globalSettings,
    titleOverrides,
    tags: titleTags,
    pages: readerChapter.pages,
  });
  const sourceChapters = chapters.filter((item) => item.providerId === chapter.providerId);
  const sourceProviderId = String(chapter.providerId ?? '');
  const sourceExtension = installed.find(
    (extension) => String(extension.manifest.id) === sourceProviderId,
  );
  const appSettings = await getAppSettings(db).catch(() => getDefaultAppSettings());
  const providerSettings: ProviderSettingsValues =
    sourceProviderId.length > 0 ? await loadProviderSettings(db, sourceProviderId) : {};
  const resolution = resolveContentSelection({
    app: appSettings.contentLanguages,
    override: providerSettings.contentSelection,
    title: identity?.chapterSelection,
    // Saved languages count as offered, as on the title page: the choice came from that list.
    declaredLanguages: [
      ...(sourceExtension?.manifest.languages ?? []),
      ...(identity?.chapterSelection === undefined
        ? []
        : sourceChapters.map((item) => normalizeChapterLanguage(item.language))),
    ],
  });
  const eligibleChapters = resolution.noMatch
    ? []
    : sourceChapters.filter((item) =>
        chapterLanguageAllowed(resolution.languages, item.language ?? 'und'),
      );
  const nextChapter = selectNextChapter(chapter, eligibleChapters);
  const previousChapter = selectPreviousChapter(chapter, eligibleChapters);
  const sourceName = sourceExtension?.manifest.name;

  return {
    chapter: readerChapter,
    mangaId: chapter.mangaId,
    chapterId: chapter.id,
    providerId: String(chapter.providerId ?? 'unknown'),
    ...(sourceName !== undefined && sourceName !== '' ? { sourceName } : {}),
    ...(identity?.canonicalTitle ? { seriesTitle: identity.canonicalTitle } : {}),
    initialPageIndex,
    initialCompleted: readState?.progress.completed === true,
    settings,
    globalSettings,
    titleOverrides,
    titleTags,
    engineSettings,
    ...(previousChapter !== undefined ? { previousChapterId: previousChapter.id } : {}),
    ...(nextChapter !== undefined
      ? {
          nextChapterId: nextChapter.id,
          nextChapter: {
            id: nextChapter.id,
            title: nextChapter.title,
            pageCount: nextChapter.pages.length,
          },
        }
      : {}),
  };
}

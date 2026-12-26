import type { LocalDataHandle } from '@/data/local-data-handle';
import { listChapterReadStatesForManga } from '@/data/manga-detail-repository';
import { readChapterIdsInAnyRelease } from '@/features/library';
import {
  getChapter,
  getChapterReadState,
  getMangaIdentity,
  listChaptersForManga,
  listInstalledExtensions,
  listMangaTagLabels,
} from '@/data/reader-repository';
import { getAppSettings, getTitleReaderSettingsLayers } from '@/data/settings-repository';
import { activeLocale } from '@/i18n/runtime';
import { loadProviderSettings } from '@app/extensions';
import {
  chapterLanguageAllowed,
  getDefaultAppSettings,
  normalizeChapterLanguage,
  releaseLanguageOrder,
  resolveChapterLanguage,
  resolveContentSelection,
  selectNextChapter,
  selectPreviousChapter,
  singleDeclaredLanguage,
  toProviderId,
  UNKNOWN_LANGUAGE_TAG,
  type Chapter,
  type ChapterId,
  type ContentSelection,
  type MangaId,
  type MangaProviderMapping,
  type ProviderContentSelection,
} from '@app/shared';
import {
  mapChapterToReaderChapter,
  toReaderEngineSettings,
  type ReaderPageData,
} from '@app/reader/core';

type InstalledExtensions = Awaited<ReturnType<typeof listInstalledExtensions>>;

async function loadSourceSelection(
  db: LocalDataHandle,
  providerId: Chapter['providerId'],
): Promise<ProviderContentSelection | undefined> {
  const source = String(providerId ?? '');
  return source.length > 0 ? (await loadProviderSettings(db, source)).contentSelection : undefined;
}

/** One source's chapters and the ones its languages let through: what Next, Previous and the list use. */
function resolveSourceChapters(input: {
  readonly chapters: readonly Chapter[];
  readonly providerId: string;
  readonly installed: InstalledExtensions;
  readonly app: ContentSelection;
  readonly override: ProviderContentSelection | undefined;
  readonly title: ContentSelection | undefined;
}) {
  const sourceExtension = input.installed.find(
    (extension) => String(extension.manifest.id) === input.providerId,
  );
  const singleLanguage = singleDeclaredLanguage(sourceExtension?.manifest.languages);
  const sourceChapters = input.chapters
    .filter((item) => String(item.providerId ?? '') === input.providerId)
    .map((item) =>
      singleLanguage !== undefined &&
      normalizeChapterLanguage(item.language) === UNKNOWN_LANGUAGE_TAG
        ? { ...item, language: singleLanguage }
        : item,
    );
  const resolution = resolveContentSelection({
    app: input.app,
    override: input.override,
    title: input.title,
    // Saved languages count as offered, as on the title page: the choice came from that list.
    declaredLanguages: [
      ...(sourceExtension?.manifest.languages ?? []),
      ...(input.title === undefined
        ? []
        : sourceChapters.map((item) => normalizeChapterLanguage(item.language))),
    ],
  });
  const eligibleChapters = resolution.noMatch
    ? []
    : sourceChapters.filter((item) =>
        chapterLanguageAllowed(resolution.languages, item.language ?? 'und'),
      );
  return { sourceChapters, sourceExtension, resolution, eligibleChapters };
}

export interface ReaderChapterList {
  readonly readIds: ReadonlySet<ChapterId>;
  /** The chapters in the title's language, in reading order. */
  readonly chapters: readonly Chapter[];
  /** Every chapter this source has saved, in any language. */
  readonly saved: readonly Chapter[];
  readonly mapping: MangaProviderMapping | undefined;
  /** The title's own language choice; absent while it follows the settings. */
  readonly title: ContentSelection | undefined;
  /** The languages in effect, wherever they come from. */
  readonly selection: ContentSelection;
  /** The source is on and can list chapters, so an unsaved language can be asked for. */
  readonly canFetch: boolean;
}

/** What the reader's chapter picker lists: the open chapter's source, in the title's languages. */
export async function fetchReaderChapters(
  db: LocalDataHandle,
  input: { readonly mangaId: MangaId; readonly providerId: string },
): Promise<ReaderChapterList> {
  const [chapters, installed, identity, appSettings, override, readStates] = await Promise.all([
    listChaptersForManga(db, input.mangaId),
    listInstalledExtensions(db),
    getMangaIdentity(db, input.mangaId),
    getAppSettings(db),
    loadSourceSelection(db, toProviderId(input.providerId)),
    listChapterReadStatesForManga(db, input.mangaId),
  ]);
  const title = identity?.chapterSelection;
  const { sourceChapters, sourceExtension, resolution, eligibleChapters } = resolveSourceChapters({
    chapters,
    providerId: input.providerId,
    installed,
    app: appSettings.contentLanguages,
    override,
    title,
  });
  return {
    chapters: [...eligibleChapters].sort(
      (left, right) => left.index - right.index || left.id.localeCompare(right.id),
    ),
    saved: sourceChapters,
    readIds: readChapterIdsInAnyRelease(chapters, readStates),
    mapping: identity?.providerMappings.find(
      (mapping) => String(mapping.providerId) === input.providerId,
    ),
    title,
    selection: resolution.selection,
    canFetch:
      sourceExtension?.enabled === true &&
      sourceExtension.manifest.capabilities['metadata.chapters'] === true,
  };
}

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
  const appSettings = await getAppSettings(db).catch(() => getDefaultAppSettings());
  const { sourceExtension, resolution, eligibleChapters } = resolveSourceChapters({
    chapters,
    providerId: String(chapter.providerId ?? ''),
    installed,
    app: appSettings.contentLanguages,
    override: await loadSourceSelection(db, chapter.providerId),
    title: identity?.chapterSelection,
  });
  const languageOrder = releaseLanguageOrder(resolution.languages, activeLocale());
  const language = resolveChapterLanguage(chapter.language, {
    declaredLanguages: sourceExtension?.manifest.languages,
  });
  const effectiveChapter =
    language === normalizeChapterLanguage(chapter.language) ? chapter : { ...chapter, language };
  const nextChapter = selectNextChapter(effectiveChapter, eligibleChapters, { languageOrder });
  const previousChapter = selectPreviousChapter(effectiveChapter, eligibleChapters, {
    languageOrder,
  });
  const sourceName = sourceExtension?.manifest.name;

  return {
    chapter: readerChapter,
    mangaId: chapter.mangaId,
    chapterId: chapter.id,
    providerId: String(chapter.providerId ?? 'unknown'),
    ...(sourceName !== undefined && sourceName !== '' ? { sourceName } : {}),
    ...(identity?.canonicalTitle ? { seriesTitle: identity.canonicalTitle } : {}),
    ...(language === UNKNOWN_LANGUAGE_TAG ? {} : { chapterLanguage: language }),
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

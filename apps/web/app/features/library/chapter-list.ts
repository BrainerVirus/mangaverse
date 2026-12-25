import {
  chapterLanguageAllowed,
  chapterRowKeyer,
  languageRank,
  normalizeChapterLanguage,
  type Chapter,
  type ChapterId,
  type ChapterReadState,
  type ProviderMappingId,
} from '@app/shared';

/** `newest` is the highest number first; `number` is reading order. */
export type ChapterSort = 'newest' | 'number' | 'latest' | 'unread';
export type ChapterFilter = 'all' | 'unread' | 'read';

export function readChapterIds(
  readStates: readonly ChapterReadState[] | undefined,
): Set<ChapterId> {
  return new Set(
    (readStates ?? []).filter((state) => state.progress.completed).map((state) => state.chapterId),
  );
}

/** Every saved release of the chapters read in some release: a chapter read in English is read. */
export function readChapterIdsInAnyRelease(
  chapters: readonly Chapter[],
  readStates: readonly ChapterReadState[] | undefined,
): Set<ChapterId> {
  const readIds = readChapterIds(readStates);
  const keyOf = chapterRowKeyer(chapters);
  const readKeys = new Set(chapters.filter(({ id }) => readIds.has(id)).map(keyOf));
  return new Set(
    chapters.filter((chapter) => readKeys.has(keyOf(chapter))).map((chapter) => chapter.id),
  );
}

export function chaptersForMapping(
  chapters: readonly Chapter[],
  mappingId: ProviderMappingId | undefined,
): readonly Chapter[] {
  if (mappingId === undefined) return chapters;
  return chapters.filter((chapter) => chapter.providerMappingId === mappingId);
}

/** The chapters a language filter lets through; `undefined` is every language. */
export function chaptersInLanguages(
  chapters: readonly Chapter[],
  languages: readonly string[] | undefined,
): readonly Chapter[] {
  if (languages === undefined) return chapters;
  return chapters.filter((chapter) =>
    chapterLanguageAllowed(languages, normalizeChapterLanguage(chapter.language)),
  );
}

/**
 * Where to go on reading after the title moved to another language: the same number when it was
 * left unfinished, else the next one. A translation that stops earlier gives its last chapter,
 * never its first.
 */
export function continueInOtherLanguage(
  chapters: readonly Chapter[],
  lastRead: Chapter,
  readIds: ReadonlySet<ChapterId>,
): Chapter | undefined {
  const ordered = sortChapters(chapters, 'number', readIds);
  const finished = readIds.has(lastRead.id);
  return (
    ordered.find(
      (chapter) =>
        !readIds.has(chapter.id) &&
        (finished ? chapter.index > lastRead.index : chapter.index >= lastRead.index),
    ) ?? ordered.at(-1)
  );
}

function chapterTimestamp(chapter: Chapter): string | undefined {
  return chapter.publishedAt ?? chapter.updatedAt ?? chapter.createdAt;
}

function compareNumber(a: Chapter, b: Chapter): number {
  return a.index - b.index || a.id.localeCompare(b.id);
}

/**
 * Sorts a chapter list the way the detail toolbar promises. Missing dates rank
 * last in "latest" either way, and unread-first keeps numeric order inside each band.
 */
export function sortChapters(
  chapters: readonly Chapter[],
  sort: ChapterSort,
  readIds: ReadonlySet<ChapterId>,
): Chapter[] {
  const sorted = [...chapters];
  switch (sort) {
    case 'newest':
      return sorted.sort((a, b) => compareNumber(b, a));
    case 'number':
      return sorted.sort(compareNumber);
    case 'latest':
      return sorted.sort((a, b) => {
        const left = chapterTimestamp(a);
        const right = chapterTimestamp(b);
        if (left === undefined || right === undefined) {
          if (left === right) return compareNumber(a, b);
          return left === undefined ? 1 : -1;
        }
        return right.localeCompare(left) || compareNumber(a, b);
      });
    case 'unread':
      return sorted.sort((a, b) => {
        const left = readIds.has(a.id) ? 1 : 0;
        const right = readIds.has(b.id) ? 1 : 0;
        return left - right || compareNumber(a, b);
      });
  }
}

export function filterChapters(
  chapters: readonly Chapter[],
  filter: ChapterFilter,
  readIds: ReadonlySet<ChapterId>,
): readonly Chapter[] {
  if (filter === 'all') return chapters;
  return chapters.filter((chapter) =>
    filter === 'read' ? readIds.has(chapter.id) : !readIds.has(chapter.id),
  );
}

export function selectChapters(
  chapters: readonly Chapter[],
  input: {
    readonly mappingId: ProviderMappingId | undefined;
    readonly sort: ChapterSort;
    readonly filter: ChapterFilter;
    readonly readIds: ReadonlySet<ChapterId>;
  },
): Chapter[] {
  return sortChapters(
    filterChapters(chaptersForMapping(chapters, input.mappingId), input.filter, input.readIds),
    input.sort,
    input.readIds,
  );
}

/**
 * The next unread chapter in reading order (ascending chapter number) for one title:
 * the first unread chapter after the last-read chapter, else the first unread overall.
 * Used by the card quick action "Download next unread", matching the detail list's order.
 */
export function nextUnreadChapter(
  chapters: readonly Chapter[],
  readStates: readonly ChapterReadState[] | undefined,
  input: {
    readonly mappingId: ProviderMappingId | undefined;
    readonly lastReadChapterId: ChapterId | undefined;
    /** The title's own chapter languages; the last read chapter may be in another one. */
    readonly languages?: readonly string[] | undefined;
    /** Which release of a number to give, first choice first. */
    readonly languageOrder?: readonly string[] | undefined;
  },
): Chapter | undefined {
  const readIds = readChapterIdsInAnyRelease(chapters, readStates);
  const mapped = chaptersForMapping(chapters, input.mappingId);
  const rankOf = (chapter: Chapter) =>
    languageRank(normalizeChapterLanguage(chapter.language), input.languageOrder ?? []);
  const ordered = sortChapters(
    chaptersInLanguages(mapped, input.languages),
    'number',
    readIds,
  ).sort((a, b) => a.index - b.index || rankOf(a) - rankOf(b));
  const lastReadIndex =
    input.lastReadChapterId === undefined
      ? undefined
      : mapped.find((chapter) => chapter.id === input.lastReadChapterId)?.index;
  if (lastReadIndex !== undefined) {
    const afterLastRead = ordered.find(
      (chapter) => !readIds.has(chapter.id) && chapter.index > lastReadIndex,
    );
    if (afterLastRead !== undefined) return afterLastRead;
  }
  return ordered.find((chapter) => !readIds.has(chapter.id));
}

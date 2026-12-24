import {
  chapterNumberKey,
  chapterRowKeyer,
  isNumberedChapter,
  normalizeChapterLanguage,
  UNKNOWN_LANGUAGE_TAG,
  type Chapter,
  type ChapterId,
  type ChapterReadState,
} from '@app/shared';
import type { ChapterDownloadState } from '@/features/downloads/types.js';
import {
  offlineSummaryFromCounts,
  type OfflineSummary,
} from '@/features/downloads/offline-summary.js';
import { chaptersInLanguages } from './chapter-list.js';

/** One line of the chapter list: a chapter, whatever languages and releases it exists in. */
export interface ChapterRow {
  /** Stays the same when the release the row opens changes. */
  readonly key: string;
  /** What the row opens, marks and downloads. */
  readonly chapter: Chapter;
  /** The listed releases, the opened one included. */
  readonly releases: readonly Chapter[];
  /** Every other saved release: the other languages, then the rest of its own language. */
  readonly others: readonly Chapter[];
  /** The languages the chapter is saved in, the chosen ones first; empty when none is known. */
  readonly languages: readonly string[];
  /** Read once any saved release is, whatever languages are being shown. */
  readonly isRead: boolean;
  /** The releases that were read, listed or not: unmarking the row unmarks each of them. */
  readonly readIds: readonly ChapterId[];
  /** Every download of the listed releases, the one the row shows first. */
  readonly downloads: readonly ChapterDownloadState[];
}

export interface ChapterRowsInput {
  /** Every saved chapter of the source, whatever language is chosen. */
  readonly savedChapters?: readonly Chapter[] | undefined;
  /** The languages in effect, in priority order. */
  readonly languages?: readonly string[] | undefined;
  readonly readStates?: readonly ChapterReadState[] | undefined;
  readonly downloads?: readonly ChapterDownloadState[] | undefined;
}

function groupBy<T>(items: readonly T[], keyOf: (item: T) => string): Map<string, T[]> {
  const groups = new Map<string, T[]>();
  for (const item of items) {
    const key = keyOf(item);
    const group = groups.get(key);
    if (group === undefined) groups.set(key, [item]);
    else group.push(item);
  }
  return groups;
}

function languageRank(tag: string, languages: readonly string[]): number {
  const exact = languages.indexOf(tag);
  if (exact !== -1) return exact;
  const base = languages.indexOf(tag.split('-')[0]!);
  return base === -1 ? languages.length : base;
}

/** The other languages' releases, then this language's other ones. */
function otherReleases(chapter: Chapter, saved: readonly Chapter[]): readonly Chapter[] {
  const own = normalizeChapterLanguage(chapter.language);
  const byLanguage = groupBy(
    saved.filter((candidate) => candidate.id !== chapter.id),
    (candidate) => normalizeChapterLanguage(candidate.language),
  );
  return [
    ...[...byLanguage].flatMap(([tag, releases]) => (tag === own ? [] : releases)),
    ...(byLanguage.get(own) ?? []),
  ];
}

/** How much of a download can be read offline: all of it, some pages, or nothing. */
function offlineRank(download: ChapterDownloadState | undefined): number {
  return download?.status === 'complete' ? 2 : download?.status === 'partial' ? 1 : 0;
}

/** What a row says first when its releases differ: saved, then on its way, then stopped. */
function shownRank(download: ChapterDownloadState): number {
  const active = download.status === 'downloading' ? 2 : download.status === 'queued' ? 1 : 0;
  return offlineRank(download) > 0 ? offlineRank(download) + 2 : active;
}

/** Counts chapters as the list does, one per row, in some languages or in every one. */
export function chapterRowCounter(
  saved: readonly Chapter[],
): (languages?: readonly string[]) => number {
  const keyOf = chapterRowKeyer(saved);
  return (languages) => new Set(chaptersInLanguages(saved, languages).map(keyOf)).size;
}

/** How many rows can be read offline, in the unit the list and its unread count use. */
export function summarizeOfflineRows(rows: readonly ChapterRow[]): OfflineSummary {
  const isSaved = (row: ChapterRow) => row.downloads.some((entry) => offlineRank(entry) > 0);
  const failed = (row: ChapterRow) => row.downloads.some((entry) => entry.status === 'failed');
  return offlineSummaryFromCounts({
    totalChapters: rows.length,
    offlineChapters: rows.filter(isSaved).length,
    failedChapters: rows.filter((row) => !isSaved(row) && failed(row)).length,
  });
}

/**
 * Groups chapters into one row per number, in first-seen order. The row opens the release the
 * reader already started, else one saved on this device, else the one in their first language.
 */
export function chapterRows(
  chapters: readonly Chapter[],
  { savedChapters = [], languages = [], readStates = [], downloads = [] }: ChapterRowsInput = {},
): readonly ChapterRow[] {
  const listed = new Set(chapters.map((chapter) => chapter.id));
  const saved = [...chapters, ...savedChapters.filter((chapter) => !listed.has(chapter.id))];
  const keyOf = chapterRowKeyer(saved);
  const savedByKey = groupBy(saved, keyOf);
  const unnumbered = groupBy(
    saved.filter((chapter) => !isNumberedChapter(chapter.title, chapter.index)),
    chapterNumberKey,
  );
  const downloadOf = new Map(downloads.map((entry) => [entry.chapterId, entry]));
  const started = new Map<ChapterId, boolean>(
    readStates.map((state) => [state.chapterId, state.progress.completed]),
  );
  const rankOf = (chapter: Chapter) =>
    languageRank(normalizeChapterLanguage(chapter.language), languages);

  return [...groupBy(chapters, keyOf)].map(([key, releases]) => {
    const [chapter] = [...releases].sort(
      (a, b) =>
        Number(started.has(b.id)) - Number(started.has(a.id)) ||
        offlineRank(downloadOf.get(b.id)) - offlineRank(downloadOf.get(a.id)) ||
        rankOf(a) - rankOf(b) ||
        a.id.localeCompare(b.id),
    );
    const group = savedByKey.get(key) ?? releases;
    const tags = [...new Set(group.map((entry) => normalizeChapterLanguage(entry.language)))]
      .filter((tag) => tag !== UNKNOWN_LANGUAGE_TAG)
      .sort((a, b) => languageRank(a, languages) - languageRank(b, languages) || (a < b ? -1 : 1));
    // Never one row, but the same place in another language is still one tap away.
    const alternates = isNumberedChapter(chapter!.title, chapter!.index)
      ? group
      : (unnumbered.get(chapterNumberKey(chapter!)) ?? []).filter(
          (entry) =>
            normalizeChapterLanguage(entry.language) !==
            normalizeChapterLanguage(chapter!.language),
        );
    const readIds = group
      .filter((release) => started.get(release.id) === true)
      .map((release) => release.id);
    return {
      key,
      chapter: chapter!,
      releases,
      others: otherReleases(chapter!, alternates),
      languages: tags,
      isRead: readIds.length > 0,
      readIds,
      downloads: releases
        .flatMap((release) => downloadOf.get(release.id) ?? [])
        .sort(
          (a, b) =>
            shownRank(b) - shownRank(a) ||
            Number(b.chapterId === chapter!.id) - Number(a.chapterId === chapter!.id),
        ),
    };
  });
}

/** The first chapter to read: the lowest number, in the reader's language. */
export function firstChapterRow(rows: readonly ChapterRow[]): ChapterRow | undefined {
  return rows.reduce<ChapterRow | undefined>(
    (first, row) => (first === undefined || row.chapter.index < first.chapter.index ? row : first),
    undefined,
  );
}

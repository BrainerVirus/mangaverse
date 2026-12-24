import {
  normalizeChapterLanguage,
  UNKNOWN_LANGUAGE_TAG,
  type Chapter,
  type ChapterId,
  type ChapterReadState,
} from '@app/shared';

/** "Vol. 2 Ch. 12 - The Door", "Chapter 12", "Capítulo 12: La puerta": the number, then the name. */
const NUMBERED_TITLE =
  /^(?:vol(?:umen?)?\.?\s*\d+(?:\.\d+)?[\s,:-]*)?(?:ch(?:ap(?:ter|itre)?)?|cap(?:[ií]tulo|itolo)?|kap(?:itel)?|ep(?:isod(?:e|io))?|bab)\.?\s*#?(\d+(?:\.\d+)?)(?:(?:\s+[-–—]\s+|\s*:\s*|\s+)(.*))?$/iu;

export interface ChapterTitleParts {
  /** As the source writes it ("10.5"); absent when the title names no number. */
  readonly number?: string;
  readonly name?: string;
}

/** Splits a stored chapter title, which is English or the source's own words, into number and name. */
export function chapterTitleParts(title: string): ChapterTitleParts {
  const trimmed = title.trim();
  const match = NUMBERED_TITLE.exec(trimmed);
  if (match === null) return { name: trimmed };
  const number = match[1]!;
  const name = match[2]?.trim() ?? '';
  // Some sources repeat the number as the name ("Ch. 5 - Chapter 5").
  return name === '' || NUMBERED_TITLE.exec(name)?.[1] === number ? { number } : { number, name };
}

/** One line of the chapter list: a chapter, whatever languages and releases it exists in. */
export interface ChapterRow {
  /** What the row opens, marks and downloads. */
  readonly chapter: Chapter;
  /** The listed releases, the opened one included. */
  readonly releases: readonly Chapter[];
  /** Every other saved release: one per other language, then the rest of its own language. */
  readonly others: readonly Chapter[];
  /** The languages the chapter is saved in, the chosen ones first; empty when none is known. */
  readonly languages: readonly string[];
  readonly isRead: boolean;
}

export interface ChapterRowsInput {
  /** Every saved chapter of the source, whatever language is chosen. */
  readonly savedChapters?: readonly Chapter[] | undefined;
  /** The languages in effect, in priority order. */
  readonly languages?: readonly string[] | undefined;
  readonly readStates?: readonly ChapterReadState[] | undefined;
}

/** The volumes one chapter number needs told apart: only when one language has it in several. */
function numberKeyer(chapters: readonly Chapter[]): (chapter: Chapter) => string {
  const volumes = new Map<string, Set<string>>();
  for (const chapter of chapters) {
    if (chapter.volume === undefined) continue;
    const key = `${numberKey(chapter)}|${normalizeChapterLanguage(chapter.language)}`;
    volumes.set(key, (volumes.get(key) ?? new Set()).add(chapter.volume));
  }
  const restarting = new Set(
    [...volumes].filter(([, set]) => set.size > 1).map(([key]) => key.slice(0, key.indexOf('|'))),
  );
  return (chapter) => {
    // A chapter with no number of its own only borrows its place in the list, so it never merges.
    if (Number(chapterTitleParts(chapter.title).number) !== chapter.index) return chapter.id;
    const key = numberKey(chapter);
    return restarting.has(key) ? `${key}|${chapter.volume ?? ''}` : key;
  };
}

function numberKey(chapter: Chapter): string {
  return `${chapter.providerMappingId ?? ''}#${chapter.index}`;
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

/** One release per other language, then this language's other releases. */
function otherReleases(chapter: Chapter, saved: readonly Chapter[]): readonly Chapter[] {
  const own = normalizeChapterLanguage(chapter.language);
  const byLanguage = groupBy(
    saved.filter((candidate) => candidate.id !== chapter.id),
    (candidate) => normalizeChapterLanguage(candidate.language),
  );
  return [
    ...[...byLanguage].flatMap(([tag, releases]) => (tag === own ? [] : releases.slice(0, 1))),
    ...(byLanguage.get(own) ?? []),
  ];
}

/**
 * Groups chapters into one row per number, in first-seen order. The row opens the release the
 * reader already started, else the one in their first language.
 */
export function chapterRows(
  chapters: readonly Chapter[],
  { savedChapters = [], languages = [], readStates = [] }: ChapterRowsInput = {},
): readonly ChapterRow[] {
  const listed = new Set(chapters.map((chapter) => chapter.id));
  const saved = [...chapters, ...savedChapters.filter((chapter) => !listed.has(chapter.id))];
  const keyOf = numberKeyer(saved);
  const savedByKey = groupBy(saved, keyOf);
  const started = new Map<ChapterId, boolean>(
    readStates.map((state) => [state.chapterId, state.progress.completed]),
  );
  const rankOf = (chapter: Chapter) =>
    languageRank(normalizeChapterLanguage(chapter.language), languages);

  return [...groupBy(chapters, keyOf)].map(([key, releases]) => {
    const [chapter] = [...releases].sort(
      (a, b) =>
        Number(started.has(b.id)) - Number(started.has(a.id)) ||
        rankOf(a) - rankOf(b) ||
        a.id.localeCompare(b.id),
    );
    const group = savedByKey.get(key) ?? releases;
    const tags = [...new Set(group.map((entry) => normalizeChapterLanguage(entry.language)))]
      .filter((tag) => tag !== UNKNOWN_LANGUAGE_TAG)
      .sort((a, b) => languageRank(a, languages) - languageRank(b, languages) || (a < b ? -1 : 1));
    return {
      chapter: chapter!,
      releases,
      others: otherReleases(chapter!, group),
      languages: tags,
      isRead: releases.some((release) => started.get(release.id) === true),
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

import type { Chapter } from './chapter.js';
import { normalizeChapterLanguage } from './language-tags.js';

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

/** Whether the title names the number it is filed under, rather than only borrowing a place. */
export function isNumberedChapter(title: string, index: number): boolean {
  return Number(chapterTitleParts(title).number) === index;
}

/** What decides which row a chapter belongs to. */
export type ChapterRowIdentity = Pick<
  Chapter,
  'id' | 'title' | 'index' | 'volume' | 'language' | 'providerMappingId'
>;

/** A chapter's place in its source, whatever its language or release. */
export function chapterNumberKey(chapter: ChapterRowIdentity): string {
  return `${chapter.providerMappingId ?? ''}#${chapter.index}`;
}

/**
 * The key that puts every language and release of one chapter together. `chapters` is every saved
 * chapter of the title: volumes tell a number apart only when one language has it in several.
 * `@app/db` applies the same rule in SQL (`library-unread.ts`); change both together.
 */
export function chapterRowKeyer(
  chapters: readonly ChapterRowIdentity[],
): (chapter: ChapterRowIdentity) => string {
  const volumes = new Map<string, Set<string>>();
  for (const chapter of chapters) {
    if (chapter.volume === undefined) continue;
    const key = `${chapterNumberKey(chapter)}|${normalizeChapterLanguage(chapter.language)}`;
    volumes.set(key, (volumes.get(key) ?? new Set()).add(chapter.volume));
  }
  const restarting = new Set(
    [...volumes].filter(([, set]) => set.size > 1).map(([key]) => key.slice(0, key.indexOf('|'))),
  );
  return (chapter) => {
    // A chapter with no number of its own only borrows its place in the list, so it never merges.
    if (!isNumberedChapter(chapter.title, chapter.index)) return chapter.id;
    const key = chapterNumberKey(chapter);
    return restarting.has(key) ? `${key}|${chapter.volume ?? ''}` : key;
  };
}

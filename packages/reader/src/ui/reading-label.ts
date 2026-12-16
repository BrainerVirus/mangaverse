/** Formats the chapter number shown in the compact reading label. */
export type ChapterNumberLabel = (number: string) => string;

/** The English fallback for the chapter number prefix. */
export const DEFAULT_CHAPTER_NUMBER_LABEL: ChapterNumberLabel = (number) => `Ch. ${number}`;

/** "Series · Chapter", or whichever of the two is known. */
export function readingLabel(
  seriesTitle: string | undefined,
  chapterTitle: string | undefined,
): string | undefined {
  const parts = [seriesTitle, chapterTitle].filter((part) => part !== undefined && part !== '');
  return parts.length === 0 ? undefined : parts.join(' · ');
}

/** "Ch.", "Chap." or "Chapter", then the number: `Ch. 1 - The Summoner`, `Chapter 12: The Door`. */
const CHAPTER_NUMBER = /\bch(?:ap(?:ter)?)?\.?\s*(\d+(?:\.\d+)?)/i;

/**
 * "Ch. 12" from a chapter title that names its number, or undefined when it
 * does not. `formatNumber` lets the host translate the prefix without
 * changing the chapter-title parsing or the default label.
 */
export function chapterNumberLabel(
  chapterTitle: string | undefined,
  formatNumber: ChapterNumberLabel = DEFAULT_CHAPTER_NUMBER_LABEL,
): string | undefined {
  const match = chapterTitle === undefined ? null : CHAPTER_NUMBER.exec(chapterTitle);
  return match?.[1] === undefined ? undefined : formatNumber(match[1]);
}

/**
 * The phone label, chapter first: "Ch. 1 · Kuro no Shoukanshi". Undefined when the chapter title
 * names no number or there is no series title (the full label then already leads with the
 * chapter), so the full {@link readingLabel} stays in place.
 */
export function compactReadingLabel(
  seriesTitle: string | undefined,
  chapterTitle: string | undefined,
  formatNumber: ChapterNumberLabel = DEFAULT_CHAPTER_NUMBER_LABEL,
): string | undefined {
  if (seriesTitle === undefined || seriesTitle === '') return undefined;
  const chapter = chapterNumberLabel(chapterTitle, formatNumber);
  return chapter === undefined ? undefined : `${chapter} · ${seriesTitle}`;
}

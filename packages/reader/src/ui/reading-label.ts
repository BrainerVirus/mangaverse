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

/** "Ch. 12" from a chapter title that names its number, or undefined when it does not. */
export function chapterNumberLabel(chapterTitle: string | undefined): string | undefined {
  const match = chapterTitle === undefined ? null : CHAPTER_NUMBER.exec(chapterTitle);
  return match?.[1] === undefined ? undefined : `Ch. ${match[1]}`;
}

/**
 * The phone label, chapter first: "Ch. 1 · Kuro no Shoukanshi". Undefined when the chapter title
 * names no number or there is no series title (the full label then already leads with the
 * chapter), so the full {@link readingLabel} stays in place.
 */
export function compactReadingLabel(
  seriesTitle: string | undefined,
  chapterTitle: string | undefined,
): string | undefined {
  if (seriesTitle === undefined || seriesTitle === '') return undefined;
  const chapter = chapterNumberLabel(chapterTitle);
  return chapter === undefined ? undefined : `${chapter} · ${seriesTitle}`;
}

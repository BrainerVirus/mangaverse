import { isNumberedChapter, type Chapter, type ChapterReadState } from '@app/shared';

const DAY_MS = 24 * 60 * 60 * 1000;
const MINUTE_MS = 60 * 1000;
/** Enough gaps for a rhythm, and few enough to follow a change of it. */
const PACE_GAPS = 8;
const PACE_MIN_GAPS = 3;
/** Past this a title has no rhythm a reader can count on. */
const PACE_MAX_DAYS = 62;
/** Longer between two chapters is a pause, not reading. */
const READING_MAX_MINUTES = 45;
const READING_MIN_GAPS = 3;

function median(values: readonly number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[middle]! : (sorted[middle - 1]! + sorted[middle]!) / 2;
}

/** The day each chapter first came out in any language, newest first, each day once. */
function releaseDays(chapters: readonly Chapter[]): readonly number[] {
  const firstOut = new Map<number, number>();
  for (const { title, index, publishedAt } of chapters) {
    if (publishedAt === undefined || !isNumberedChapter(title, index)) continue;
    const at = Date.parse(publishedAt);
    if (Number.isNaN(at)) continue;
    firstOut.set(index, Math.min(firstOut.get(index) ?? at, at));
  }
  const days = new Set([...firstOut.values()].map((at) => Math.floor(at / DAY_MS)));
  return [...days].sort((a, b) => b - a);
}

/**
 * How many days pass between new chapters, from the dates the source gave; `undefined` when there
 * are too few, when they follow no rhythm, or when the last one is long overdue.
 */
export function releasePace(chapters: readonly Chapter[], now = Date.now()): number | undefined {
  const days = releaseDays(chapters).slice(0, PACE_GAPS + 1);
  const gaps = days.slice(1).map((day, index) => days[index]! - day);
  if (gaps.length < PACE_MIN_GAPS) return undefined;
  const pace = Math.round(median(gaps));
  const waited = Math.floor(now / DAY_MS) - days[0]!;
  return pace > PACE_MAX_DAYS || waited > pace * 3 + 7 ? undefined : pace;
}

/** The highest chapter number the source holds. */
function lastNumber(chapters: readonly Chapter[]): number {
  return chapters.reduce(
    (last, { title, index }) => (isNumberedChapter(title, index) ? Math.max(last, index) : last),
    0,
  );
}

/** Whether a finished title can be read to its end here. */
export function hasFinalChapter(
  finalChapter: string | undefined,
  chapters: readonly Chapter[],
): boolean {
  const final = Number(finalChapter);
  return final > 0 && lastNumber(chapters) >= final;
}

/**
 * About how long the unread chapters take this reader, in minutes, from the time between the
 * chapters they finished in one sitting; `undefined` until there are enough of those.
 */
export function minutesLeft(
  unreadCount: number,
  readStates: readonly ChapterReadState[] | undefined,
): number | undefined {
  const finished = (readStates ?? [])
    .flatMap(({ progress }) =>
      progress.completed && progress.updatedAt !== undefined
        ? [Date.parse(progress.updatedAt)]
        : [],
    )
    .sort((a, b) => a - b);
  const gaps = finished
    .slice(1)
    .map((at, index) => (at - finished[index]!) / MINUTE_MS)
    // Chapters marked as read together are seconds apart: nobody read those.
    .filter((minutes) => minutes >= 1 && minutes <= READING_MAX_MINUTES);
  if (unreadCount === 0 || gaps.length < READING_MIN_GAPS) return undefined;
  return Math.round(median(gaps) * unreadCount);
}

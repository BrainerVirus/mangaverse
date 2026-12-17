import { and, gte, lt, sql } from 'drizzle-orm';
import {
  readingRecapRange,
  resolveReadingRecapTimeZone,
  type ReadingRecapPeriod,
  type ReadingRecapStats,
} from '@app/shared';
import type { AppDrizzleDb } from '../adapter.js';
import { libraryEntries, readingHistory } from '../schema.js';

export interface ReadingRecapQuery {
  readonly period: ReadingRecapPeriod;
  /** IANA time zone for the calendar period; defaults to the host's resolved zone. */
  readonly timeZone?: string;
  /** Clock override (ISO instant) for tests and deterministic reads. */
  readonly now?: string;
}

/**
 * Local-only recap counts for the calendar week or month containing `now`.
 *
 * `reading_history` appends one row per accepted reader progress checkpoint, not
 * one per completion, so:
 * - `chaptersRead` counts distinct chapter ids with a checkpoint in [start, end).
 *   Re-reading the same chapter or saving several checkpoints counts once.
 * - `seriesRead` counts distinct manga ids among those checkpointed chapters.
 * - `newTitles` counts library entries added in [start, end): the audit's
 *   "new-to-library titles" reading of the proposal's "new titles".
 *
 * No duration metric exists or is estimated. The history predicate is a
 * range on the indexed `read_at` column (UTC ISO strings) and the library
 * predicate is a range on `added_at`; missing rows answer zero.
 */
export async function getReadingRecap(
  db: AppDrizzleDb,
  input: ReadingRecapQuery,
): Promise<ReadingRecapStats> {
  const now = input.now === undefined ? new Date() : new Date(input.now);
  if (!Number.isFinite(now.getTime())) {
    throw new RangeError('Reading recap needs a valid now instant.');
  }
  const timeZone = resolveReadingRecapTimeZone(input.timeZone);
  const range = readingRecapRange(now, input.period, timeZone);

  const history = db
    .select({
      chaptersRead: sql<number>`count(distinct ${readingHistory.chapterId})`,
      seriesRead: sql<number>`count(distinct ${readingHistory.mangaId})`,
    })
    .from(readingHistory)
    .where(and(gte(readingHistory.readAt, range.start), lt(readingHistory.readAt, range.end)))
    .get();

  const added = db
    .select({ newTitles: sql<number>`count(*)` })
    .from(libraryEntries)
    .where(and(gte(libraryEntries.addedAt, range.start), lt(libraryEntries.addedAt, range.end)))
    .get();

  return {
    ...range,
    chaptersRead: Number(history?.chaptersRead ?? 0),
    seriesRead: Number(history?.seriesRead ?? 0),
    newTitles: Number(added?.newTitles ?? 0),
  };
}

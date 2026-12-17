/**
 * Reading recap period bucketing (W4.4/B2, owner decision O8c).
 *
 * The recap is local-only and has no duration metric. It counts activity over a
 * calendar period in the user's IANA time zone:
 * - `week`: Monday 00:00 (ISO-8601 week start) through the next Monday 00:00.
 * - `month`: the first day of the calendar month 00:00 through the next month 00:00.
 *
 * The returned `start` is inclusive and `end` is exclusive, both as UTC ISO
 * instants. A local day is resolved from its civil date, so DST changes inside
 * the period never shift the boundary by an hour (and a skipped local midnight
 * starts at the first instant that exists on that date).
 */
export const READING_RECAP_PERIODS = ['week', 'month'] as const;

export type ReadingRecapPeriod = (typeof READING_RECAP_PERIODS)[number];

export const DEFAULT_READING_RECAP_PERIOD: ReadingRecapPeriod = 'week';

export interface ReadingRecapRange {
  readonly period: ReadingRecapPeriod;
  readonly timeZone: string;
  /** Inclusive UTC instant, ISO-8601 with milliseconds. */
  readonly start: string;
  /** Exclusive UTC instant, ISO-8601 with milliseconds. */
  readonly end: string;
}

/**
 * What the recap card shows. Every field is derived locally:
 * - `chaptersRead`: distinct chapters with at least one accepted reading-history
 *   progress checkpoint in the range. `reading_history` records checkpoints, not
 *   completions, so the metric is called "read", never "completed".
 * - `seriesRead`: distinct manga ids with a checkpoint in the range.
 * - `newTitles`: library entries added to the library in the range.
 */
export interface ReadingRecapStats extends ReadingRecapRange {
  readonly chaptersRead: number;
  readonly seriesRead: number;
  readonly newTitles: number;
}

interface CivilDate {
  readonly year: number;
  readonly month: number;
  readonly day: number;
}

const MS_PER_DAY = 86_400_000;

function pad(value: number, length: number): string {
  return String(value).padStart(length, '0');
}

function civilDateKey(date: CivilDate): string {
  return `${pad(date.year, 4)}-${pad(date.month, 2)}-${pad(date.day, 2)}`;
}

function createZoneFormatter(timeZone: string): Intl.DateTimeFormat {
  return new Intl.DateTimeFormat('en-US', {
    timeZone,
    calendar: 'gregory',
    numberingSystem: 'latn',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });
}

function zonedCivilDate(instantMs: number, formatter: Intl.DateTimeFormat): CivilDate {
  let year = 0;
  let month = 0;
  let day = 0;
  for (const part of formatter.formatToParts(new Date(instantMs))) {
    if (part.type === 'year') year = Number(part.value);
    else if (part.type === 'month') month = Number(part.value);
    else if (part.type === 'day') day = Number(part.value);
  }
  return { year, month, day };
}

/**
 * First instant (UTC ms) whose local civil date in the zone is on or after
 * `target`. A binary search over the local-date step handles non-existent local
 * midnights (DST jumping 00:00 to 01:00) by returning the transition instant.
 */
function zonedDayStartMs(target: CivilDate, formatter: Intl.DateTimeFormat): number {
  const targetKey = civilDateKey(target);
  const targetUtc = Date.UTC(target.year, target.month - 1, target.day);
  let low = targetUtc - 2 * MS_PER_DAY;
  let high = targetUtc + 2 * MS_PER_DAY;
  while (high - low > 1) {
    const mid = Math.floor((low + high) / 2);
    if (civilDateKey(zonedCivilDate(mid, formatter)) >= targetKey) high = mid;
    else low = mid;
  }
  return high;
}

function addCivilDays(date: CivilDate, days: number): CivilDate {
  const shifted = new Date(Date.UTC(date.year, date.month - 1, date.day) + days * MS_PER_DAY);
  return {
    year: shifted.getUTCFullYear(),
    month: shifted.getUTCMonth() + 1,
    day: shifted.getUTCDate(),
  };
}

/** Monday = 0, ..., Sunday = 6. */
function mondayIndex(date: CivilDate): number {
  return (new Date(Date.UTC(date.year, date.month - 1, date.day)).getUTCDay() + 6) % 7;
}

/** The runtime's IANA time zone, or UTC when it cannot be determined. */
export function resolveReadingRecapTimeZone(preferred?: string | null): string {
  const trimmed = preferred?.trim();
  if (trimmed !== undefined && trimmed.length > 0) return trimmed;
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  return typeof zone === 'string' && zone.length > 0 ? zone : 'UTC';
}

/**
 * The calendar period containing `now` in `timeZone`. The function is
 * locale-agnostic: week start is fixed at Monday and only the explicit IANA
 * zone (or the runtime's resolved zone when omitted) affects the result.
 */
export function readingRecapRange(
  now: Date | string | number,
  period: ReadingRecapPeriod,
  timeZone?: string,
): ReadingRecapRange {
  const allowedPeriods: readonly string[] = READING_RECAP_PERIODS;
  if (!allowedPeriods.includes(period)) {
    throw new RangeError(`Unsupported reading recap period: ${String(period)}`);
  }
  const nowDate = now instanceof Date ? now : new Date(now);
  if (!Number.isFinite(nowDate.getTime())) {
    throw new RangeError('Reading recap range needs a valid date.');
  }
  const zone = resolveReadingRecapTimeZone(timeZone);
  const formatter = createZoneFormatter(zone);
  const today = zonedCivilDate(nowDate.getTime(), formatter);

  let start: CivilDate;
  let end: CivilDate;
  if (period === 'week') {
    start = addCivilDays(today, -mondayIndex(today));
    end = addCivilDays(start, 7);
  } else {
    start = { year: today.year, month: today.month, day: 1 };
    end =
      start.month === 12
        ? { year: start.year + 1, month: 1, day: 1 }
        : { year: start.year, month: start.month + 1, day: 1 };
  }

  return {
    period,
    timeZone: zone,
    start: new Date(zonedDayStartMs(start, formatter)).toISOString(),
    end: new Date(zonedDayStartMs(end, formatter)).toISOString(),
  };
}

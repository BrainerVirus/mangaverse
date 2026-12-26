import { resolveReadingRecapTimeZone } from './reading-recap.js';

/**
 * Granular time periods for clearing local reading history (#764).
 *
 * - `hour`: the last 60 minutes from `now`.
 * - `today`: from local civil midnight `00:00:00` in the resolved time zone through `now`.
 * - `7d`: the last 7 × 24 hours from `now`.
 * - `30d`: the last 30 × 24 hours from `now`.
 * - `all`: every reading-history row.
 */
export const READING_HISTORY_CLEAR_PERIODS = ['hour', 'today', '7d', '30d', 'all'] as const;

export type ReadingHistoryClearPeriod = (typeof READING_HISTORY_CLEAR_PERIODS)[number];

const MS_PER_HOUR = 3_600_000;
const MS_PER_DAY = 86_400_000;

interface CivilDate {
  readonly year: number;
  readonly month: number;
  readonly day: number;
}

const zoneFormatterCache = new Map<string, Intl.DateTimeFormat>();

function getZoneFormatter(timeZone: string): Intl.DateTimeFormat {
  const cached = zoneFormatterCache.get(timeZone);
  if (cached !== undefined) return cached;
  const formatter = new Intl.DateTimeFormat('en-US', {
    timeZone,
    calendar: 'gregory',
    numberingSystem: 'latn',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });
  zoneFormatterCache.set(timeZone, formatter);
  return formatter;
}

function pad(value: number, length: number): string {
  return String(value).padStart(length, '0');
}

function civilDateKey(date: CivilDate): string {
  return `${pad(date.year, 4)}-${pad(date.month, 2)}-${pad(date.day, 2)}`;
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
 * First UTC millisecond whose local civil date in the zone is on or after `target`.
 * Binary-searching over the civil-date boundary handles DST transitions cleanly,
 * including skipped local midnights.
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

/**
 * Local civil date key (`YYYY-MM-DD`) for an instant in the given IANA time zone.
 * Returns an empty string when `instant` is not a valid date.
 */
export function readingHistoryDayKey(instant: Date | string | number, timeZone?: string): string {
  const date = instant instanceof Date ? instant : new Date(instant);
  if (!Number.isFinite(date.getTime())) return '';
  const zone = resolveReadingRecapTimeZone(timeZone);
  return civilDateKey(zonedCivilDate(date.getTime(), getZoneFormatter(zone)));
}

/**
 * Inclusive lower-bound UTC ISO instant for clearing reading history in `period`.
 * Returns `undefined` when `period` is `'all'` (no lower bound).
 */
export function readingHistoryClearSince(
  now: Date | string | number,
  period: ReadingHistoryClearPeriod,
  timeZone?: string,
): string | undefined {
  const allowed: readonly string[] = READING_HISTORY_CLEAR_PERIODS;
  if (!allowed.includes(period)) {
    throw new RangeError(`Unsupported reading history clear period: ${String(period)}`);
  }
  const nowDate = now instanceof Date ? now : new Date(now);
  if (!Number.isFinite(nowDate.getTime())) {
    throw new RangeError('Reading history clear range needs a valid date.');
  }
  if (period === 'all') return undefined;
  if (period === 'hour') return new Date(nowDate.getTime() - MS_PER_HOUR).toISOString();
  if (period === '7d') return new Date(nowDate.getTime() - 7 * MS_PER_DAY).toISOString();
  if (period === '30d') return new Date(nowDate.getTime() - 30 * MS_PER_DAY).toISOString();

  const zone = resolveReadingRecapTimeZone(timeZone);
  const formatter = getZoneFormatter(zone);
  const today = zonedCivilDate(nowDate.getTime(), formatter);
  return new Date(zonedDayStartMs(today, formatter)).toISOString();
}

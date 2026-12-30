import { formatters } from './formatters.js';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** A site that writes no zone can be this far ahead of the clock. */
const ZONES_AHEAD = 14 * HOUR;

const DAY_ALONE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** A shop that writes only the day, `2026-12-29`. Nobody knows the hour. */
export const isDayAlone = (instant: string | undefined): boolean =>
  instant !== undefined && DAY_ALONE.test(instant);

/** The start of a day alone where the reader is; `Date.parse` would take midnight UTC. */
function parse(instant: string): number {
  const [, year, month, day] = DAY_ALONE.exec(instant) ?? [];
  return year === undefined
    ? Date.parse(instant)
    : new Date(Number(year), Number(month) - 1, Number(day)).getTime();
}

/** When a chapter came out, or nothing for a date that is unreadable or still to come. */
export function releasedAt(instant: string | undefined, now: number): number | undefined {
  const at = instant === undefined ? Number.NaN : parse(instant);
  return Number.isNaN(at) || at > now + ZONES_AHEAD ? undefined : at;
}

/** "5 min. ago", "3 hr. ago", "2 days ago", then the day itself. "today" for a day alone. Nothing for a date `releasedAt` refuses. */
export function timeAgo(instant: string | undefined, now = Date.now()): string | undefined {
  const at = releasedAt(instant, now);
  if (at === undefined) return undefined;
  const ago = Math.max(0, now - at);
  const { relativeShort, day, date } = formatters();
  if (isDayAlone(instant) && ago < 7 * DAY) {
    const today = new Date(now).setHours(0, 0, 0, 0);
    // Rounded: a day is 23 or 25 hours long when the clocks change.
    return relativeShort.format(Math.min(0, Math.round((at - today) / DAY)), 'day');
  }
  if (ago < MINUTE) return relativeShort.format(0, 'second');
  if (ago < HOUR) return relativeShort.format(-Math.floor(ago / MINUTE), 'minute');
  if (ago < DAY) return relativeShort.format(-Math.floor(ago / HOUR), 'hour');
  if (ago < 7 * DAY) return relativeShort.format(-Math.floor(ago / DAY), 'day');
  return (ago < 300 * DAY ? day : date).format(at);
}

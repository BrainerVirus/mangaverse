import { formatters } from './formatters.js';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** A site that writes no zone can be this far ahead of the clock. */
const ZONES_AHEAD = 14 * HOUR;

/** When a chapter came out, or nothing for a date that is unreadable or still to come. */
export function releasedAt(instant: string | undefined, now: number): number | undefined {
  const at = instant === undefined ? Number.NaN : Date.parse(instant);
  return Number.isNaN(at) || at > now + ZONES_AHEAD ? undefined : at;
}

/** "5 min. ago", "3 hr. ago", "2 days ago", then the day itself. Nothing for a date `releasedAt` refuses. */
export function timeAgo(instant: string | undefined, now = Date.now()): string | undefined {
  const at = releasedAt(instant, now);
  if (at === undefined) return undefined;
  const ago = Math.max(0, now - at);
  const { relativeShort, day, date } = formatters();
  if (ago < MINUTE) return relativeShort.format(0, 'second');
  if (ago < HOUR) return relativeShort.format(-Math.floor(ago / MINUTE), 'minute');
  if (ago < DAY) return relativeShort.format(-Math.floor(ago / HOUR), 'hour');
  if (ago < 7 * DAY) return relativeShort.format(-Math.floor(ago / DAY), 'day');
  return (ago < 300 * DAY ? day : date).format(at);
}

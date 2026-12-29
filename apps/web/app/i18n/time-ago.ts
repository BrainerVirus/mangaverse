import { formatters } from './formatters.js';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** "5 min. ago", "3 hr. ago", "2 days ago", then the day itself. Nothing for an unreadable date. */
export function timeAgo(instant: string | undefined, now = Date.now()): string | undefined {
  const at = instant === undefined ? Number.NaN : Date.parse(instant);
  if (Number.isNaN(at)) return undefined;
  const ago = Math.max(0, now - at);
  const { relativeShort, day, date } = formatters();
  if (ago < MINUTE) return relativeShort.format(0, 'second');
  if (ago < HOUR) return relativeShort.format(-Math.floor(ago / MINUTE), 'minute');
  if (ago < DAY) return relativeShort.format(-Math.floor(ago / HOUR), 'hour');
  if (ago < 7 * DAY) return relativeShort.format(-Math.floor(ago / DAY), 'day');
  return (ago < 300 * DAY ? day : date).format(at);
}

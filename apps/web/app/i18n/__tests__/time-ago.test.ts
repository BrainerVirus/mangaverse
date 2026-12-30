import { afterEach, describe, expect, it } from 'vitest';
import { activateLocale } from '../runtime.js';
import { timeAgo } from '../time-ago.js';

const NOW = Date.parse('2026-12-29T12:00:00Z');
const before = (ms: number) => new Date(NOW - ms).toISOString();
const HOUR = 3_600_000;

describe('timeAgo', () => {
  afterEach(() => activateLocale('en'));

  it('counts minutes, hours and days, then names the day', () => {
    expect(timeAgo(before(5 * 60_000), NOW)).toBe('5 min. ago');
    expect(timeAgo(before(3 * HOUR), NOW)).toBe('3 hr. ago');
    expect(timeAgo(before(48 * HOUR), NOW)).toBe('2 days ago');
    expect(timeAgo(before(30 * 24 * HOUR), NOW)).toBe('Nov 29');
    expect(timeAgo('2024-03-05T12:00:00Z', NOW)).toBe('Mar 5, 2024');
  });

  it('keeps a day without a time that day, wherever the reader is', () => {
    const zone = process.env['TZ'];
    const said: unknown[] = [];
    for (const reader of ['America/Santiago', 'UTC', 'Asia/Tokyo']) {
      process.env['TZ'] = reader;
      const now = new Date(2026, 11, 29, 0, 30).getTime();
      said.push(['2026-12-29', '2026-12-28', '2026-12-26'].map((day) => timeAgo(day, now)));
    }
    if (zone === undefined) delete process.env['TZ'];
    else process.env['TZ'] = zone;
    expect(said).toEqual(Array(3).fill(['today', 'yesterday', '3 days ago']));
    expect(timeAgo('2026-05-12', NOW)).toBe('May 12');
  });

  it('reads a time ahead of the clock as now, and says nothing for an unreadable one', () => {
    expect(timeAgo(before(-2 * HOUR), NOW)).toBe('now');
    expect(timeAgo('soon', NOW)).toBeUndefined();
    expect(timeAgo(before(-3 * 24 * HOUR), NOW)).toBeUndefined();
    expect(timeAgo(undefined, NOW)).toBeUndefined();
  });
});

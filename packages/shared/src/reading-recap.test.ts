import { describe, expect, it } from 'vitest';

import {
  DEFAULT_READING_RECAP_PERIOD,
  readingRecapRange,
  resolveReadingRecapTimeZone,
} from './reading-recap.js';

describe('reading recap period ranges', () => {
  it('buckets a week from Monday 00:00 to the next Monday 00:00 in UTC', () => {
    expect(readingRecapRange('2026-12-16T15:30:00.000Z', 'week', 'UTC')).toEqual({
      period: 'week',
      timeZone: 'UTC',
      start: '2026-12-14T00:00:00.000Z',
      end: '2026-12-21T00:00:00.000Z',
    });
  });

  it('keeps Sunday in the week that began on Monday and starts a new week on Monday', () => {
    expect(readingRecapRange('2026-12-20T23:59:59.999Z', 'week', 'UTC')).toMatchObject({
      start: '2026-12-14T00:00:00.000Z',
      end: '2026-12-21T00:00:00.000Z',
    });
    expect(readingRecapRange('2026-12-21T00:00:00.000Z', 'week', 'UTC')).toMatchObject({
      start: '2026-12-21T00:00:00.000Z',
      end: '2026-12-28T00:00:00.000Z',
    });
  });

  it('buckets a calendar month and crosses the year boundary', () => {
    expect(readingRecapRange('2026-12-16T15:30:00.000Z', 'month', 'UTC')).toEqual({
      period: 'month',
      timeZone: 'UTC',
      start: '2026-12-01T00:00:00.000Z',
      end: '2027-01-01T00:00:00.000Z',
    });
    expect(readingRecapRange('2028-02-29T12:00:00.000Z', 'month', 'UTC')).toMatchObject({
      start: '2028-02-01T00:00:00.000Z',
      end: '2028-03-01T00:00:00.000Z',
    });
  });

  it('uses the local civil date from the IANA time zone, not the UTC date', () => {
    // 02:00Z is still Tuesday evening in Los Angeles, so its week started Monday local.
    expect(readingRecapRange('2026-12-16T02:00:00.000Z', 'week', 'America/Los_Angeles')).toEqual({
      period: 'week',
      timeZone: 'America/Los_Angeles',
      start: '2026-12-14T08:00:00.000Z',
      end: '2026-12-21T08:00:00.000Z',
    });
    // 02:00Z on the 16th is already Wednesday afternoon in Kiritimati (+14).
    expect(readingRecapRange('2026-12-16T02:00:00.000Z', 'week', 'Pacific/Kiritimati')).toEqual({
      period: 'week',
      timeZone: 'Pacific/Kiritimati',
      start: '2026-12-13T10:00:00.000Z',
      end: '2026-12-20T10:00:00.000Z',
    });
  });

  it('handles half-hour offsets and a local month boundary', () => {
    // 19:00Z on the 16th is 00:30 on the 17th in Kolkata (+05:30).
    expect(readingRecapRange('2026-12-16T19:00:00.000Z', 'week', 'Asia/Kolkata')).toEqual({
      period: 'week',
      timeZone: 'Asia/Kolkata',
      start: '2026-12-13T18:30:00.000Z',
      end: '2026-12-20T18:30:00.000Z',
    });
    // 2026-01-01T02:00Z is still 2025-12-31 in New York, so December is the month.
    expect(readingRecapRange('2026-01-01T02:00:00.000Z', 'month', 'America/New_York')).toEqual({
      period: 'month',
      timeZone: 'America/New_York',
      start: '2025-12-01T05:00:00.000Z',
      end: '2026-01-01T05:00:00.000Z',
    });
  });

  it('keeps local midnight across spring-forward and fall-back DST weeks', () => {
    // New York springs forward at 02:00 on Sunday 2026-03-08: the week is 167 hours.
    const spring = readingRecapRange('2026-03-08T12:00:00.000Z', 'week', 'America/New_York');
    expect(spring).toMatchObject({
      start: '2026-03-02T05:00:00.000Z',
      end: '2026-03-09T04:00:00.000Z',
    });
    expect(Date.parse(spring.end) - Date.parse(spring.start)).toBe(167 * 60 * 60 * 1000);

    // New York falls back at 02:00 on Sunday 2026-11-01: the week is 169 hours.
    const fall = readingRecapRange('2026-11-01T12:00:00.000Z', 'week', 'America/New_York');
    expect(fall).toMatchObject({
      start: '2026-10-26T04:00:00.000Z',
      end: '2026-11-02T05:00:00.000Z',
    });
    expect(Date.parse(fall.end) - Date.parse(fall.start)).toBe(169 * 60 * 60 * 1000);
  });

  it('resolves local midnight through DST shifts in other zones', () => {
    // São Paulo jumped from 00:00 to 01:00 on 2018-11-04. November starts before
    // the change (-03) and ends after it (-02); the week of Monday 2018-11-05
    // starts at 00:00 local (-02) = 02:00Z.
    const month = readingRecapRange('2018-11-15T12:00:00.000Z', 'month', 'America/Sao_Paulo');
    expect(month).toMatchObject({
      start: '2018-11-01T03:00:00.000Z',
      end: '2018-12-01T02:00:00.000Z',
    });
    const week = readingRecapRange('2018-11-05T12:00:00.000Z', 'week', 'America/Sao_Paulo');
    expect(week).toMatchObject({
      start: '2018-11-05T02:00:00.000Z',
      end: '2018-11-12T02:00:00.000Z',
    });
    // Havana starts DST at 00:00 on Sunday 2026-03-08; the week's end boundary is
    // Monday 2026-03-09 00:00 (-04), one hour earlier in UTC than the start.
    const havana = readingRecapRange('2026-03-08T12:00:00.000Z', 'week', 'America/Havana');
    expect(havana).toMatchObject({
      start: '2026-03-02T05:00:00.000Z',
      end: '2026-03-09T04:00:00.000Z',
    });
  });

  it('is locale-agnostic and accepts a Date or epoch milliseconds', () => {
    const date = new Date('2026-12-16T15:30:00.000Z');
    const fromDate = readingRecapRange(date, 'week', 'UTC');
    expect(readingRecapRange(date.getTime(), 'week', 'UTC')).toEqual(fromDate);
    expect(DEFAULT_READING_RECAP_PERIOD).toBe('week');
  });

  it('rejects an invalid date and an unsupported period', () => {
    expect(() => readingRecapRange(new Date(Number.NaN), 'week', 'UTC')).toThrow(
      'Reading recap range needs a valid date.',
    );
    expect(() =>
      readingRecapRange('2026-12-16T00:00:00.000Z', 'year' as unknown as 'week', 'UTC'),
    ).toThrow('Unsupported reading recap period');
  });

  it('resolves an explicit time zone and falls back to the runtime zone', () => {
    expect(resolveReadingRecapTimeZone('  Europe/Berlin  ')).toBe('Europe/Berlin');
    const runtime = resolveReadingRecapTimeZone();
    expect(runtime.length).toBeGreaterThan(0);
    const resolved = readingRecapRange('2026-12-16T12:00:00.000Z', 'week');
    expect(resolved.timeZone).toBe(runtime);
  });
});

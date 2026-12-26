import { describe, expect, it } from 'vitest';
import {
  READING_HISTORY_CLEAR_PERIODS,
  readingHistoryClearSince,
  readingHistoryDayKey,
} from './reading-history.js';

describe('readingHistoryDayKey', () => {
  it('resolves local civil calendar days across time zones', () => {
    // 2026-12-26 02:00 UTC is still Dec 25 in Los Angeles and already Dec 26 in Tokyo.
    const instant = '2026-12-26T02:00:00.000Z';
    expect(readingHistoryDayKey(instant, 'UTC')).toBe('2026-12-26');
    expect(readingHistoryDayKey(instant, 'America/Los_Angeles')).toBe('2026-12-25');
    expect(readingHistoryDayKey(instant, 'Asia/Tokyo')).toBe('2026-12-26');
  });

  it('returns an empty string for invalid timestamps', () => {
    expect(readingHistoryDayKey('not-a-date', 'UTC')).toBe('');
    expect(readingHistoryDayKey(Number.NaN, 'UTC')).toBe('');
  });
});

describe('readingHistoryClearSince', () => {
  it('computes exact lower-bound instants for every clear period in UTC', () => {
    const now = '2026-12-26T15:30:00.000Z';
    expect(READING_HISTORY_CLEAR_PERIODS).toEqual(['hour', 'today', '7d', '30d', 'all']);
    expect(readingHistoryClearSince(now, 'hour', 'UTC')).toBe('2026-12-26T14:30:00.000Z');
    expect(readingHistoryClearSince(now, 'today', 'UTC')).toBe('2026-12-26T00:00:00.000Z');
    expect(readingHistoryClearSince(now, '7d', 'UTC')).toBe('2026-12-19T15:30:00.000Z');
    expect(readingHistoryClearSince(now, '30d', 'UTC')).toBe('2026-11-26T15:30:00.000Z');
    expect(readingHistoryClearSince(now, 'all', 'UTC')).toBeUndefined();
  });

  it('resolves today midnight in non-UTC zones and across DST transitions', () => {
    // 02:00 UTC on Dec 26 is 18:00 PST on Dec 25 in Los Angeles; local midnight is 08:00 UTC on Dec 25.
    expect(
      readingHistoryClearSince('2026-12-26T02:00:00.000Z', 'today', 'America/Los_Angeles'),
    ).toBe('2026-12-25T08:00:00.000Z');
    // Sao Paulo skipped 00:00 on 2018-11-04 (DST sprang to 01:00 at 03:00 UTC).
    expect(readingHistoryClearSince('2018-11-04T12:00:00.000Z', 'today', 'America/Sao_Paulo')).toBe(
      '2018-11-04T03:00:00.000Z',
    );
  });

  it('rejects invalid dates and unknown periods', () => {
    expect(() => readingHistoryClearSince('bad', 'today', 'UTC')).toThrow(RangeError);
    expect(() =>
      readingHistoryClearSince('2026-12-26T12:00:00.000Z', 'year' as never, 'UTC'),
    ).toThrow(RangeError);
  });
});

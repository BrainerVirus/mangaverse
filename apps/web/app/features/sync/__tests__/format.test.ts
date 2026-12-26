import { describe, expect, it } from 'vitest';
import { formatLastSeenDay, formatLastSync, uploadRows } from '../format.js';

const NOW = Date.parse('2026-12-13T12:00:00.000Z');
const isoSecondsAgo = (seconds: number) => new Date(NOW - seconds * 1000).toISOString();

describe('formatLastSync', () => {
  it('Given no sync ever recorded, Then it says Never (or the caller-provided label)', () => {
    expect(formatLastSync(null, NOW)).toBe('Never');
    expect(formatLastSync('', NOW)).toBe('Never');
    expect(formatLastSync(null, NOW, { never: 'Nunca', justNow: 'Ahora' })).toBe('Nunca');
  });

  it('Given an unparseable timestamp, Then it falls back to Never instead of Invalid Date', () => {
    expect(formatLastSync('not-a-date', NOW)).toBe('Never');
  });

  it('Given a sync less than a minute ago (or in the future), Then it says Just now', () => {
    expect(formatLastSync(isoSecondsAgo(0), NOW)).toBe('Just now');
    expect(formatLastSync(isoSecondsAgo(30), NOW)).toBe('Just now');
    expect(formatLastSync(isoSecondsAgo(59), NOW)).toBe('Just now');
    // Clock skew: a future timestamp clamps to zero seconds, not a negative span.
    expect(formatLastSync(new Date(NOW + 120_000).toISOString(), NOW)).toBe('Just now');
    expect(formatLastSync(isoSecondsAgo(5), NOW, { never: 'Nunca', justNow: 'Ahora mismo' })).toBe(
      'Ahora mismo',
    );
  });

  it('Given whole minutes, Then it reports the rounded minute count', () => {
    expect(formatLastSync(isoSecondsAgo(60), NOW)).toBe('1 minute ago');
    expect(formatLastSync(isoSecondsAgo(119), NOW)).toBe('2 minutes ago');
    expect(formatLastSync(isoSecondsAgo(12 * 60), NOW)).toBe('12 minutes ago');
  });

  it('Given whole hours under a day, Then it reports the rounded hour count', () => {
    expect(formatLastSync(isoSecondsAgo(60 * 60), NOW)).toBe('1 hour ago');
    expect(formatLastSync(isoSecondsAgo(90 * 60), NOW)).toBe('2 hours ago');
    expect(formatLastSync(isoSecondsAgo(23 * 60 * 60), NOW)).toBe('23 hours ago');
  });

  it('Given a day or more, Then it falls back to the calendar date', () => {
    expect(formatLastSync(isoSecondsAgo(24 * 60 * 60), NOW)).toBe('Dec 12, 2026');
    expect(formatLastSync(isoSecondsAgo(30 * 24 * 60 * 60), NOW)).toBe('Nov 13, 2026');
  });
});

describe('uploadRows', () => {
  it('Given local counts, Then rows come back in send order with each count on its own label', () => {
    expect(
      uploadRows({
        identities: 1,
        mappings: 2,
        libraryEntries: 3,
        categories: 4,
        memberships: 5,
        chapterReadStates: 6,
        readerPreferences: 7,
        themePreferences: 8,
        themes: 9,
        appSettings: 10,
        providerSettings: 11,
      }),
    ).toEqual([
      { label: 'Titles', count: 1 },
      { label: 'Provider links', count: 2 },
      { label: 'Library entries', count: 3 },
      { label: 'Categories', count: 4 },
      { label: 'Category links', count: 5 },
      { label: 'Reading progress', count: 6 },
      { label: 'Reader settings', count: 7 },
      { label: 'Theme settings', count: 8 },
      { label: 'Custom themes', count: 9 },
      { label: 'App settings', count: 10 },
      { label: 'Provider settings', count: 11 },
    ]);
  });

  it('Given all-zero counts, Then every row is present with count 0 (the caller filters)', () => {
    const rows = uploadRows({
      identities: 0,
      mappings: 0,
      libraryEntries: 0,
      categories: 0,
      memberships: 0,
      chapterReadStates: 0,
      readerPreferences: 0,
      themePreferences: 0,
      themes: 0,
      appSettings: 0,
      providerSettings: 0,
    });

    expect(rows).toHaveLength(11);
    expect(rows.every((row) => row.count === 0)).toBe(true);
  });
});

describe('formatLastSeenDay', () => {
  it.each([
    [0, 'today'],
    [1, 'yesterday'],
    [-1, 'today'],
  ])('names a day %i days ago', (days, expected) => {
    const day = new Date(NOW - days * 86_400_000).toISOString();
    expect(formatLastSeenDay(day.slice(0, 10), NOW)).toBe(expected);
    // A server that is not updated yet sends the moment.
    expect(formatLastSeenDay(day, NOW)).toBe(expected);
  });

  it('shows an older day as the date it was, in any time zone', () => {
    expect(formatLastSeenDay('2026-12-01', NOW)).toBe('Dec 1, 2026');
    expect(formatLastSeenDay('soon', NOW)).toBe('');
  });
});

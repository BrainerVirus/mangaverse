// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { toChapterId, toMangaId, toProviderId } from '@app/shared';
import {
  formatReadingHistoryTime,
  groupReadingHistoryByDay,
  groupReadingRuns,
  readingHistoryWeek,
  readingRunRange,
  type ReadingHistoryListItem,
} from './reading-history.js';
import {
  historyQueryFromSearch,
  historySearchFromQuery,
  parseHistoryRouteSearch,
} from '@/lib/history-route-search.js';

function makeItem(
  id: string,
  readAt: string,
  overrides: Partial<ReadingHistoryListItem> = {},
): ReadingHistoryListItem {
  return {
    id,
    rowIds: [id],
    mangaId: toMangaId(`manga-${id}`),
    mangaTitle: `Series ${id}`,
    providerId: toProviderId('prov-a'),
    chapterId: toChapterId(`chapter-${id}`),
    chapterTitle: `Chapter ${id}`,
    chapterIndex: 1,
    readAt,
    ...overrides,
  };
}

describe('groupReadingHistoryByDay', () => {
  it('groups entries into Today, Yesterday, and older localized dates newest first', () => {
    const items = [
      makeItem('a', '2026-12-26T15:30:00.000Z'),
      makeItem('b', '2026-12-26T09:15:00.000Z'),
      makeItem('c', '2026-12-25T22:00:00.000Z'),
      makeItem('d', '2026-12-20T12:00:00.000Z'),
    ];

    const groups = groupReadingHistoryByDay(items, {
      now: '2026-12-26T18:00:00.000Z',
      timeZone: 'UTC',
      locale: 'en-US',
    });

    expect(groups.map((group) => group.kind)).toEqual(['today', 'yesterday', 'date']);
    expect(groups.map((group) => group.key)).toEqual(['2026-12-26', '2026-12-25', '2026-12-20']);
    expect(groups[0]!.items.map((item) => item.id)).toEqual(['a', 'b']);
    expect(groups[1]!.items.map((item) => item.id)).toEqual(['c']);
    expect(groups[2]!.items.map((item) => item.id)).toEqual(['d']);
    expect(groups[2]!.dateLabel).toMatch(/Dec 20, 2026/);
  });

  it('respects the caller time zone when instants cross UTC midnight', () => {
    // 2026-12-26T01:30Z is still Dec 25 in America/New_York (UTC-5).
    const items = [
      makeItem('ny-today', '2026-12-26T14:00:00.000Z'),
      makeItem('ny-yesterday', '2026-12-26T01:30:00.000Z'),
    ];

    const groups = groupReadingHistoryByDay(items, {
      now: '2026-12-26T16:00:00.000Z',
      timeZone: 'America/New_York',
      locale: 'en-US',
    });

    expect(groups.map((group) => ({ key: group.key, kind: group.kind }))).toEqual([
      { key: '2026-12-26', kind: 'today' },
      { key: '2026-12-25', kind: 'yesterday' },
    ]);
  });
});

describe('groupReadingRuns', () => {
  const at = '2026-12-26T15:30:00.000Z';
  const read = (id: string, manga: string, chapterTitle: string) =>
    makeItem(id, at, { mangaId: toMangaId(manga), chapterTitle });

  it('joins only neighbours of one title', () => {
    const runs = groupReadingRuns([
      read('1', 'a', 'Chapter 3'),
      read('2', 'a', 'Chapter 2'),
      read('3', 'b', 'Chapter 9'),
      read('4', 'a', 'Chapter 1'),
    ]);
    expect(runs.map((run) => run.rowIds)).toEqual([['1', '2'], ['3'], ['4']]);
  });

  it.each([
    [['Chapter 3', 'Chapter 2', 'Chapter 1'], { from: 1, to: 3 }],
    [['Chapter 1', 'Chapter 3', 'Chapter 2'], { from: 1, to: 3 }],
    [['Chapter 3', 'Chapter 1'], undefined],
    [['Chapter 2', 'Oneshot'], undefined],
    [['Chapter 2', 'Chapter 1.5', 'Chapter 1'], undefined],
    [['Chapter 2', 'Chapter 2'], undefined],
  ])('reads the range of %j', (titles, range) => {
    const [run] = groupReadingRuns(titles.map((title, index) => read(String(index), 'a', title)));
    expect(readingRunRange(run!)).toEqual(range);
  });
});

describe('readingHistoryWeek', () => {
  it('counts the last seven local days, oldest first', () => {
    const week = readingHistoryWeek(
      [
        makeItem('a', '2026-12-26T14:00:00.000Z'),
        makeItem('b', '2026-12-26T01:30:00.000Z'),
        makeItem('old', '2026-12-19T12:00:00.000Z'),
      ],
      { now: '2026-12-26T16:00:00.000Z', timeZone: 'America/New_York' },
    );
    expect(week.map((day) => day.key)).toEqual([
      '2026-12-20',
      '2026-12-21',
      '2026-12-22',
      '2026-12-23',
      '2026-12-24',
      '2026-12-25',
      '2026-12-26',
    ]);
    expect(week.map((day) => day.chapters)).toEqual([0, 0, 0, 0, 0, 1, 1]);
  });
});

describe('formatReadingHistoryTime', () => {
  it('formats valid instants and preserves invalid strings as fallback', () => {
    expect(
      formatReadingHistoryTime('2026-12-26T15:30:00.000Z', { timeZone: 'UTC', locale: 'en-US' }),
    ).toMatch(/3:30/);
    expect(formatReadingHistoryTime('not-a-date')).toBe('not-a-date');
  });
});

describe('history-route-search', () => {
  it('normalizes search params and omits blank queries', () => {
    expect(parseHistoryRouteSearch({})).toEqual({});
    expect(parseHistoryRouteSearch({ q: '   ' })).toEqual({});
    expect(parseHistoryRouteSearch({ q: 42 })).toEqual({});
    expect(parseHistoryRouteSearch({ q: '  Solo Leveling  ' })).toEqual({ q: 'Solo Leveling' });

    expect(historyQueryFromSearch({})).toBe('');
    expect(historyQueryFromSearch({ q: 'One Piece' })).toBe('One Piece');

    expect(historySearchFromQuery('   ')).toEqual({});
    expect(historySearchFromQuery('  Berserk ')).toEqual({ q: 'Berserk' });
  });
});

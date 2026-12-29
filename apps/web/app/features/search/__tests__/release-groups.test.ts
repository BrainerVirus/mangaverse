import { describe, expect, it } from 'vitest';
import type { MangaIdentity } from '@app/shared';
import { groupByRelease } from '../release-groups.js';

/** A Tuesday afternoon, in the zone of whoever runs the test. */
const NOW = new Date(2026, 11, 29, 15, 0).getTime();
const at = (...date: [number, number, number, number?, number?]) => new Date(...date).toISOString();
const title = (id: string, latestChapterAt?: string) =>
  ({
    id,
    ...(latestChapterAt === undefined ? {} : { latestChapterAt }),
  }) as unknown as MangaIdentity;

const kinds = (titles: readonly MangaIdentity[]) =>
  groupByRelease(titles, NOW)?.map((group) => [group.span.kind, group.titles.map(({ id }) => id)]);

describe('a new-chapters list by time', () => {
  it('goes from the last hour back to whole years', () => {
    expect(
      kinds([
        title('a', at(2026, 11, 29, 14, 30)),
        title('b', at(2026, 11, 29, 1)),
        title('c', at(2026, 11, 28, 23)),
        title('d', at(2026, 11, 26, 8)),
        title('e', at(2026, 11, 20, 8)),
        title('f', at(2026, 10, 3)),
        title('g', at(2024, 4, 3)),
      ]),
    ).toEqual([
      ['hour', ['a']],
      ['today', ['b']],
      ['yesterday', ['c']],
      ['weekday', ['d']],
      ['lastWeek', ['e']],
      ['month', ['f']],
      ['year', ['g']],
    ]);
  });

  it('keeps one group per time when the shop is out of order, and puts a future date in the first', () => {
    expect(
      kinds([
        title('a', at(2026, 11, 29, 1)),
        title('b', at(2026, 11, 29, 18)),
        title('c', at(2026, 11, 29, 2)),
      ]),
    ).toEqual([
      ['today', ['a', 'c']],
      ['hour', ['b']],
    ]);
  });

  it('says so for a title without a date, and gives no groups when no title has one', () => {
    expect(kinds([title('a', at(2026, 11, 29, 1)), title('b')])).toEqual([
      ['today', ['a']],
      ['undated', ['b']],
    ]);
    expect(kinds([title('a'), title('b')])).toBeUndefined();
  });
});

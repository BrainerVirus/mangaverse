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
      ['hour', ['b']],
      ['today', ['a', 'c']],
    ]);
  });

  it('goes newest first when the shop does not, and leaves out a date that is still days away', () => {
    expect(
      kinds([
        title('old', at(2024, 4, 3)),
        title('noon', at(2026, 11, 29, 12)),
        title('soon', at(2027, 0, 5)),
        title('older day', at(2026, 11, 25)),
        title('newer day', at(2026, 11, 26)),
      ]),
    ).toEqual([
      ['today', ['noon']],
      ['weekday', ['newer day']],
      ['weekday', ['older day']],
      ['year', ['old']],
      ['undated', ['soon']],
    ]);
  });

  it('counts calendar days, also where the clocks change at midnight', () => {
    const zone = process.env['TZ'];
    // On 6 September 2026 the day starts at 1:00 in Santiago, and the one before at 0:00.
    process.env['TZ'] = 'America/Santiago';
    const now = new Date(2026, 8, 6, 12).getTime();
    const spans = groupByRelease(
      [
        title('today', at(2026, 8, 6, 1, 10)),
        title('yesterday', at(2026, 8, 5, 0, 20)),
        title('before', at(2026, 8, 4, 23, 50)),
      ],
      now,
    )?.map((group) => group.span.kind);
    if (zone === undefined) delete process.env['TZ'];
    else process.env['TZ'] = zone;
    expect(spans).toEqual(['today', 'yesterday', 'weekday']);
  });

  it('puts a day without a time under that day, never under the last hour', () => {
    const zone = process.env['TZ'];
    process.env['TZ'] = 'America/Santiago';
    const spans = groupByRelease(
      [title('today', '2026-12-29'), title('yesterday', '2026-12-28')],
      new Date(2026, 11, 29, 0, 30).getTime(),
    )?.map((group) => group.span.kind);
    if (zone === undefined) delete process.env['TZ'];
    else process.env['TZ'] = zone;
    expect(spans).toEqual(['today', 'yesterday']);
  });

  it('says so for a title without a date, and gives no groups when no title has one', () => {
    expect(kinds([title('a', at(2026, 11, 29, 1)), title('b')])).toEqual([
      ['today', ['a']],
      ['undated', ['b']],
    ]);
    expect(kinds([title('a'), title('b')])).toBeUndefined();
  });
});

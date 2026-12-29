import type { MangaIdentity } from '@app/shared';

const HOUR = 3_600_000;

/** A stretch of time in the new-chapters list, from the last hour back to whole years. */
export type ReleaseSpan =
  | { readonly kind: 'hour' | 'today' | 'yesterday' | 'lastWeek' | 'undated' }
  /** One of the last days, by its weekday; `at` is that day's start. */
  | { readonly kind: 'weekday' | 'month' | 'year'; readonly at: number };

export interface ReleaseGroup {
  readonly key: string;
  readonly span: ReleaseSpan;
  readonly titles: readonly MangaIdentity[];
}

function dayStart(at: number, daysBack = 0): number {
  const day = new Date(at);
  day.setHours(0, 0, 0, 0);
  // By calendar day, not by 24 hours: a day is 23 or 25 hours long when the clocks change.
  day.setDate(day.getDate() - daysBack);
  return day.getTime();
}

function spanOf(released: string | undefined, now: number): ReleaseSpan {
  const at = released === undefined ? Number.NaN : Date.parse(released);
  if (Number.isNaN(at)) return { kind: 'undated' };
  // A site without a zone can be a few hours ahead: that is still "just now".
  if (at > now - HOUR) return { kind: 'hour' };
  if (at >= dayStart(now)) return { kind: 'today' };
  if (at >= dayStart(now, 1)) return { kind: 'yesterday' };
  if (at >= dayStart(now, 6)) return { kind: 'weekday', at: dayStart(at) };
  if (at >= dayStart(now, 13)) return { kind: 'lastWeek' };
  const date = new Date(at);
  if (date.getFullYear() === new Date(now).getFullYear()) {
    return { kind: 'month', at: new Date(date.getFullYear(), date.getMonth(), 1).getTime() };
  }
  return { kind: 'year', at: new Date(date.getFullYear(), 0, 1).getTime() };
}

const keyOf = (span: ReleaseSpan) => ('at' in span ? `${span.kind}-${span.at}` : span.kind);

/**
 * The titles of a new-chapters list under the time they came out. The site's order stays inside a
 * group, and a title out of order joins its group instead of opening the same one again. Nothing
 * when the shop gives no dates.
 */
export function groupByRelease(
  titles: readonly MangaIdentity[],
  now: number,
): readonly ReleaseGroup[] | undefined {
  if (!titles.some((manga) => manga.latestChapterAt !== undefined)) return undefined;
  const groups = new Map<string, { span: ReleaseSpan; titles: MangaIdentity[] }>();
  for (const manga of titles) {
    const span = spanOf(manga.latestChapterAt, now);
    const key = keyOf(span);
    const group = groups.get(key);
    if (group === undefined) groups.set(key, { span, titles: [manga] });
    else group.titles.push(manga);
  }
  return [...groups].map(([key, group]) => ({ key, ...group }));
}

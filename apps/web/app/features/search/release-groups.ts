import type { MangaIdentity } from '@app/shared';
import { isDayAlone, releasedAt } from '@/i18n/time-ago';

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

/** By calendar day, not by 24 hours: a day is 23 or 25 hours long when the clocks change. */
function dayStart(at: number, daysBack = 0): number {
  const day = new Date(at);
  // In one step: where the clocks change at midnight, today can start at 1:00 and yesterday not.
  return new Date(day.getFullYear(), day.getMonth(), day.getDate() - daysBack).getTime();
}

function spanOf(released: string | undefined, now: number): ReleaseSpan {
  const at = releasedAt(released, now);
  if (at === undefined) return { kind: 'undated' };
  if (at > now - HOUR && !isDayAlone(released)) return { kind: 'hour' };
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

/** Newest first; within a group the site's order stays. */
function startOf(span: ReleaseSpan, now: number): number {
  switch (span.kind) {
    case 'hour':
      return Number.POSITIVE_INFINITY;
    case 'today':
      return dayStart(now);
    case 'yesterday':
      return dayStart(now, 1);
    case 'lastWeek':
      return dayStart(now, 13);
    case 'undated':
      return Number.NEGATIVE_INFINITY;
    default:
      return span.at;
  }
}

const keyOf = (span: ReleaseSpan) => ('at' in span ? `${span.kind}-${span.at}` : span.kind);

/**
 * The titles of a new-chapters list under the time they came out, newest time first. The site's
 * order stays inside a group, and a title out of order joins its group instead of opening the same
 * one again. Nothing when the shop gives no dates.
 */
export function groupByRelease(
  titles: readonly MangaIdentity[],
  now: number,
): readonly ReleaseGroup[] | undefined {
  if (!titles.some((manga) => releasedAt(manga.latestChapterAt, now) !== undefined))
    return undefined;
  const groups = new Map<string, { span: ReleaseSpan; titles: MangaIdentity[] }>();
  for (const manga of titles) {
    const span = spanOf(manga.latestChapterAt, now);
    const key = keyOf(span);
    const group = groups.get(key);
    if (group === undefined) groups.set(key, { span, titles: [manga] });
    else group.titles.push(manga);
  }
  return [...groups]
    .map(([key, group]) => ({ key, ...group }))
    .sort((one, other) => startOf(other.span, now) - startOf(one.span, now) || 0);
}

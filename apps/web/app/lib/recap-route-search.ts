import type { ReadingRecapPeriod } from '@app/shared';

/** The recap period lives in the URL so a reload or Back keeps the chosen range. */
export interface RecapRouteSearch {
  /** Omitted for the default `week`, so the plain `/library/activity` stays clean. */
  readonly period?: ReadingRecapPeriod | undefined;
}

export function parseRecapRouteSearch(search: Record<string, unknown>): RecapRouteSearch {
  if (search['period'] === 'month') return { period: 'month' };
  if (search['period'] === 'week') return { period: 'week' };
  return {};
}

export function recapPeriodFromSearch(search: RecapRouteSearch): ReadingRecapPeriod {
  return search.period ?? 'week';
}

export function recapSearchFromPeriod(period: ReadingRecapPeriod): RecapRouteSearch {
  return period === 'week' ? {} : { period };
}

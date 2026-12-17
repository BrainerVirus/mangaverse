import { describe, expect, it } from 'vitest';

import {
  parseRecapRouteSearch,
  recapPeriodFromSearch,
  recapSearchFromPeriod,
} from '../recap-route-search.js';

describe('recap route search params', () => {
  it('keeps the default week out of the URL and reads it back as week', () => {
    expect(parseRecapRouteSearch({})).toEqual({});
    expect(recapPeriodFromSearch(parseRecapRouteSearch({}))).toBe('week');
    expect(recapSearchFromPeriod('week')).toEqual({});
  });

  it('round-trips the month period', () => {
    expect(parseRecapRouteSearch({ period: 'month' })).toEqual({ period: 'month' });
    expect(recapPeriodFromSearch(parseRecapRouteSearch({ period: 'month' }))).toBe('month');
    expect(recapSearchFromPeriod('month')).toEqual({ period: 'month' });
  });

  it('falls back to week for malformed values instead of failing the route', () => {
    expect(parseRecapRouteSearch({ period: 'year' })).toEqual({});
    expect(parseRecapRouteSearch({ period: 42 })).toEqual({});
    expect(parseRecapRouteSearch({ period: ['month'] })).toEqual({});
    expect(parseRecapRouteSearch({ period: 'week' })).toEqual({ period: 'week' });
  });
});

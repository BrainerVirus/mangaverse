import { describe, expect, it } from 'vitest';
import type { MangaIdentity } from '@app/shared';
import type { ProviderAppBinding } from '../../lib/provider-registry.js';
import {
  nextSectionPosition,
  restSectionOf,
  splitSectionPages,
  type ProviderSectionPage,
  type ProviderSectionPosition,
} from '../provider-discover.js';

const section = (id: string, onePage = false) => ({
  id,
  title: id,
  capability: 'discovery.browse' as const,
  browse: 'browseLatest' as const,
  ...(onePage ? { onePage: true as const } : {}),
});

/** A shop like MangaPill: its news are one page, its most read list has pages. */
const shop = {
  providerId: 'shop',
  sections: [section('latest', true), section('popular'), section('recent', true)],
} as unknown as ProviderAppBinding;

const page = (ids: readonly string[], hasMore: boolean, offset = 0): ProviderSectionPage => ({
  results: ids.map((id) => ({ id }) as unknown as MangaIdentity),
  hasMore,
  offset,
});

const next = (
  id: string,
  pages: readonly ProviderSectionPage[],
  positions: readonly ProviderSectionPosition[],
) => nextSectionPosition(shop, id, pages, positions);

describe('where an opened section goes on', () => {
  it('Given more pages, Then it asks for the next one', () => {
    expect(next('popular', [page(['a'], true)], [0])).toBe(24);
  });

  it('Given a section with one page, When it ends, Then the paged list of the shop follows', () => {
    expect(restSectionOf(shop, 'latest')).toBe('popular');
    expect(next('latest', [page(['a'], false)], [0])).toEqual({ rest: 0 });
    const pages = [page(['a'], false), page(['b'], true)];
    expect(next('latest', pages, [0, { rest: 0 }])).toEqual({ rest: 24 });
  });

  it('Given a site that sends its last page again, Then the list ends there', () => {
    const pages = [page(['a', 'b'], true), page(['a', 'b'], true, 24)];
    expect(next('popular', pages, [0, 24])).toBeUndefined();
    const rest = [page(['a'], false), page(['b'], true), page(['b'], true, 24)];
    expect(next('latest', rest, [0, { rest: 0 }, { rest: 24 }])).toBeUndefined();
  });

  it('Given the rest starts with titles the section had, Then it still goes on', () => {
    const pages = [page(['a'], false), page(['a'], true)];
    expect(next('latest', pages, [0, { rest: 0 }])).toEqual({ rest: 24 });
  });

  it('Given a section with no titles at all, Then nothing follows it', () => {
    expect(next('latest', [page([], false)], [0])).toBeUndefined();
  });

  it('Given a section with pages that ends, Then another paged list follows, never the one that ended', () => {
    const both = {
      ...shop,
      sections: [section('latest'), section('popular')],
    } as unknown as ProviderAppBinding;
    expect(restSectionOf(both, 'latest')).toBe('popular');
    expect(restSectionOf(both, 'popular')).toBe('latest');
    const alone = { ...shop, sections: [section('popular')] } as unknown as ProviderAppBinding;
    expect(restSectionOf(alone, 'popular')).toBeUndefined();
  });

  it('Given the rest repeats titles, Then each title shows once, in the section when it was there', () => {
    const { results, rest } = splitSectionPages({
      pages: [page(['a', 'b'], true), page(['b', 'c'], false), page(['c', 'd', 'd'], false)],
      pageParams: [0, 24, { rest: 0 }],
    });
    expect(results.map(({ id }) => id)).toEqual(['a', 'b', 'c']);
    expect(rest.map(({ id }) => id)).toEqual(['d']);
    expect(splitSectionPages(undefined)).toEqual({ results: [], rest: [] });
  });

  it('Given a shop with no paged list, Then it ends', () => {
    const small = { ...shop, sections: [section('latest', true)] } as ProviderAppBinding;
    expect(nextSectionPosition(small, 'latest', [page(['a'], false)], [0])).toBeUndefined();
  });
});

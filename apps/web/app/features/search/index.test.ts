// @vitest-environment node
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_SEARCH_VIEW_STATE,
  DiscoverPage,
  discoverQueryKeys,
  fetchSearchPage,
  SearchPage,
  searchQueryKeys,
  VirtualSearchGrid,
} from './index.js';

describe('@/features/search', () => {
  it('exports search page building blocks', () => {
    expect(typeof SearchPage).toBe('function');
    expect(typeof DiscoverPage).toBe('function');
    expect(typeof VirtualSearchGrid).toBe('function');
    expect(typeof fetchSearchPage).toBe('function');
    expect(DEFAULT_SEARCH_VIEW_STATE.query).toBe('');
    expect(searchQueryKeys.page({ query: 'test' })).toEqual([
      'search',
      'page',
      { query: 'test' },
      false,
    ]);
    expect(searchQueryKeys.provider('mangadex', 'test', true, 'rev|app:only:en')).toEqual([
      'search',
      'provider',
      'mangadex',
      'test',
      true,
      'rev|app:only:en',
    ]);
    expect(discoverQueryKeys.providers()).toEqual(['discover', 'providers']);
    expect(discoverQueryKeys.preview('mangadex', 'latest', true, 'rev|app:all')).toEqual([
      'discover',
      'preview',
      'mangadex',
      'latest',
      true,
      'rev|app:all',
    ]);
  });
});

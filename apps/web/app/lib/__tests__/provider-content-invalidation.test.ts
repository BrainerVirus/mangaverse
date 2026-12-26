// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { QueryClient } from '@tanstack/react-query';
import { libraryQueryKeys } from '@/features/library';
import { migrationQueryKeys } from '@/features/migration';
import { discoverQueryKeys, searchQueryKeys } from '@/features/search';
import { providerSelectionQueryKeys } from '../../queries/provider-selection-query-options.js';
import {
  invalidateProviderContentQueries,
  invalidateProviderDetailQueries,
} from '../provider-content-invalidation.js';

describe('provider content invalidation', () => {
  it('invalidates every language-dependent provider query family and the detail refresh queue', () => {
    const client = new QueryClient();
    const invalidate = vi.spyOn(client, 'invalidateQueries').mockResolvedValue(undefined);

    invalidateProviderContentQueries(client);

    const keys = invalidate.mock.calls.map(([filters]) => JSON.stringify(filters));
    expect(keys).toContain(JSON.stringify({ queryKey: searchQueryKeys.all }));
    expect(keys).toContain(JSON.stringify({ queryKey: discoverQueryKeys.all }));
    expect(keys).toContain(JSON.stringify({ queryKey: migrationQueryKeys.all }));
    expect(keys).toContain(JSON.stringify({ queryKey: libraryQueryKeys.updateReport() }));
    expect(keys).toContain(JSON.stringify({ queryKey: libraryQueryKeys.overviewAll() }));
    expect(keys).toContain(JSON.stringify({ queryKey: libraryQueryKeys.detailAll() }));
    expect(keys).toContain(JSON.stringify({ queryKey: ['manga-detail-refresh'] }));
    expect(keys).toContain(JSON.stringify({ queryKey: ['manga-detail-chapters'] }));
    expect(keys).toContain(JSON.stringify({ queryKey: providerSelectionQueryKeys.all }));
  });

  it('marks cached library digest and quick look detail queries stale on content invalidation', () => {
    const client = new QueryClient();
    const overviewKey = libraryQueryKeys.overview({});
    const detailKey = libraryQueryKeys.detail('manga-1' as never);
    client.setQueryData(overviewKey, { continueReading: [], recentlyUpdated: [] });
    client.setQueryData(detailKey, { chosenLanguages: ['en'] });

    expect(client.getQueryState(overviewKey)?.isInvalidated).toBe(false);
    expect(client.getQueryState(detailKey)?.isInvalidated).toBe(false);

    invalidateProviderContentQueries(client);

    expect(client.getQueryState(overviewKey)?.isInvalidated).toBe(true);
    expect(client.getQueryState(detailKey)?.isInvalidated).toBe(true);
  });

  it('refreshes related-title queries for every scope but leaves unrelated library caches alone', () => {
    const client = new QueryClient();
    const invalidate = vi.spyOn(client, 'invalidateQueries').mockResolvedValue(undefined);
    invalidateProviderDetailQueries(client);
    const predicate = invalidate.mock.calls
      .map(([filters]) => filters)
      .find((filters) => typeof filters?.predicate === 'function')?.predicate;

    expect(predicate).toBeTypeOf('function');
    const matches = (queryKey: readonly unknown[]) => predicate?.({ queryKey } as never) ?? false;
    expect(
      matches(['library', 'detail', 'manga-1', 'recommendations', 'map-1', 'rev|app:all']),
    ).toBe(true);
    expect(matches(['library', 'detail', 'manga-1', 'related', 'none', 'rev|app:all'])).toBe(true);
    expect(matches(['library', 'detail', 'manga-1'])).toBe(false);
    expect(matches(['library', 'page', 'all'])).toBe(false);

    // Stale caches from the old scope are not addressable under the new scope key.
    const oldKey = ['library', 'detail', 'manga-1', 'related', 'none', 'old|app:only:en'];
    const newKey = ['library', 'detail', 'manga-1', 'related', 'none', 'new|provider:all'];
    client.setQueryData(oldKey, [{ id: 'stale' }]);
    expect(client.getQueryData(newKey)).toBeUndefined();
  });
});

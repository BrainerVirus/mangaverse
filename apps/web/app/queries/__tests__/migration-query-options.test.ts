import { beforeEach, describe, expect, it, vi } from 'vitest';
import type * as ExtensionsModule from '@app/extensions';

const { resolveInstalledProvider, loadProviderSettings } = vi.hoisted(() => ({
  resolveInstalledProvider: vi.fn<(...args: unknown[]) => unknown>(),
  loadProviderSettings: vi.fn<(...args: unknown[]) => unknown>(),
}));

vi.mock('../../lib/provider-registry.js', () => ({ resolveInstalledProvider }));
vi.mock('@app/extensions', async (importOriginal) => {
  const actual = await importOriginal<typeof ExtensionsModule>();
  return { ...actual, loadProviderSettings };
});

import {
  migrationTargetSearchQueryOptions,
  searchProviderMangaTargets,
} from '../migration-query-options.js';

const db = { id: 'fake-db' } as never;

function provider(
  search?: (...args: unknown[]) => unknown,
  manifest: Record<string, unknown> = { id: 'target' },
) {
  return { manifest, ...(search !== undefined ? { search } : {}) };
}

describe('searchProviderMangaTargets', () => {
  beforeEach(() => {
    resolveInstalledProvider.mockReset();
    loadProviderSettings.mockReset().mockResolvedValue({});
  });

  it('maps provider search items to raw target ids', async () => {
    resolveInstalledProvider.mockResolvedValue(
      provider(async () => ({ items: [{ providerMangaId: 'remote-1', title: 'One Piece' }] })),
    );

    const results = await searchProviderMangaTargets(db, 'target', '  one piece  ');

    expect(results).toEqual([{ providerMangaId: 'remote-1', title: 'One Piece' }]);
  });

  it('passes the resolved content selection and settings into migration search', async () => {
    const search = vi.fn<(...args: unknown[]) => unknown>(async () => ({ items: [] }));
    resolveInstalledProvider.mockResolvedValue(
      provider(search, { id: 'target', languages: ['en', 'ja'] }),
    );
    loadProviderSettings.mockResolvedValue({
      contentSelection: { kind: 'only', tags: ['ja', 'fr'] },
    });

    await searchProviderMangaTargets(db, 'target', 'Naruto');

    expect(search).toHaveBeenCalledWith(
      expect.objectContaining({
        providerId: 'target',
        settings: {
          nsfwAllowed: false,
          contentSelection: { kind: 'only', tags: ['ja', 'fr'] },
        },
        contentSelection: { kind: 'only', tags: ['ja'] },
        contentSelectionResolution: expect.objectContaining({
          source: 'provider',
          languages: ['ja'],
          noMatch: false,
          available: ['en', 'ja'],
        }),
      }),
      { query: 'Naruto', limit: 12 },
    );
  });

  it('refuses a typed no-match before any provider search call', async () => {
    const search = vi.fn<(...args: unknown[]) => unknown>(async () => ({ items: [] }));
    resolveInstalledProvider.mockResolvedValue(
      provider(search, { id: 'target', languages: ['en'] }),
    );
    loadProviderSettings.mockResolvedValue({
      contentSelection: { kind: 'only', tags: ['ko'] },
    });

    await expect(searchProviderMangaTargets(db, 'target', 'Naruto')).rejects.toMatchObject({
      code: 'provider.content.no_match',
      details: { available: 'en' },
    });
    expect(search).not.toHaveBeenCalled();
  });

  it('Given app explicit content off, When provider stores explicit ratings, Then migration settings are ceiling-gated', async () => {
    const search = vi.fn<(...args: unknown[]) => unknown>(async () => ({ items: [] }));
    resolveInstalledProvider.mockResolvedValue(provider(search, { id: 'target' }));
    loadProviderSettings.mockResolvedValue({
      nsfwAllowed: true,
      contentRatingFilters: ['safe', 'suggestive', 'explicit'],
    });

    await searchProviderMangaTargets(db, 'target', 'Naruto', undefined, false);

    expect(search).toHaveBeenCalledWith(
      expect.objectContaining({
        settings: {
          nsfwAllowed: false,
          contentRatingFilters: ['safe', 'suggestive'],
        },
      }),
      { query: 'Naruto', limit: 12 },
    );
  });

  it('Given app explicit content on, When provider stores explicit ratings, Then provider settings pass through', async () => {
    const search = vi.fn<(...args: unknown[]) => unknown>(async () => ({ items: [] }));
    resolveInstalledProvider.mockResolvedValue(provider(search, { id: 'target' }));
    const stored = {
      nsfwAllowed: true,
      contentRatingFilters: ['safe', 'suggestive', 'explicit'],
    };
    loadProviderSettings.mockResolvedValue(stored);

    await searchProviderMangaTargets(db, 'target', 'Naruto', undefined, true);

    expect(search).toHaveBeenCalledWith(expect.objectContaining({ settings: stored }), {
      query: 'Naruto',
      limit: 12,
    });
  });

  it('rejects when the target provider is not installed or disabled', async () => {
    resolveInstalledProvider.mockResolvedValue(null);

    await expect(searchProviderMangaTargets(db, 'target', 'Naruto')).rejects.toThrow(
      /not installed or enabled/,
    );
  });

  it('rejects when the target provider cannot search', async () => {
    resolveInstalledProvider.mockResolvedValue(provider());

    await expect(searchProviderMangaTargets(db, 'target', 'Naruto')).rejects.toThrow(
      /does not support search/,
    );
  });

  it('propagates provider failures so the caller can report them', async () => {
    resolveInstalledProvider.mockResolvedValue(
      provider(async () => {
        throw new Error('provider unavailable');
      }),
    );

    await expect(searchProviderMangaTargets(db, 'target', 'Naruto')).rejects.toThrow(
      'provider unavailable',
    );
  });

  it('caps concurrent target provider searches', async () => {
    let active = 0;
    let peak = 0;
    const releases: (() => void)[] = [];

    resolveInstalledProvider.mockResolvedValue(
      provider(async () => {
        active += 1;
        peak = Math.max(peak, active);
        await new Promise<void>((resolve) => releases.push(resolve));
        active -= 1;
        return { items: [] };
      }),
    );

    const calls = Array.from({ length: 8 }, (_, index) =>
      searchProviderMangaTargets(db, 'target', `title-${index}`),
    );

    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(peak).toBe(4);

    while (releases.length > 0) {
      releases.shift()?.();
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
    await Promise.all(calls);
    expect(peak).toBe(4);
  });
});

describe('migrationTargetSearchQueryOptions', () => {
  beforeEach(() => {
    resolveInstalledProvider.mockReset();
    loadProviderSettings.mockReset().mockResolvedValue({});
  });

  it('stays disabled without a provider or query', () => {
    expect(migrationTargetSearchQueryOptions(db, null, 'Naruto').enabled).toBe(false);
    expect(migrationTargetSearchQueryOptions(db, 'target', '   ').enabled).toBe(false);
    expect(migrationTargetSearchQueryOptions(db, 'target', 'Naruto').enabled).toBe(true);
  });

  it('returns a ranked outcome and turns provider errors into row state', async () => {
    resolveInstalledProvider.mockResolvedValue(
      provider(async () => ({
        items: [
          { providerMangaId: 'far', title: 'One Piece' },
          { providerMangaId: 'exact', title: 'Naruto' },
        ],
      })),
    );

    const options = migrationTargetSearchQueryOptions(db, 'target', 'Naruto');
    const outcome = await options.queryFn!({} as never);

    expect(outcome).toMatchObject({ status: 'ok' });
    if (outcome.status !== 'ok') return;
    expect(outcome.results[0]?.providerMangaId).toBe('exact');

    resolveInstalledProvider.mockResolvedValue(provider());
    const failed = await migrationTargetSearchQueryOptions(db, 'target', 'Naruto').queryFn!(
      {} as never,
    );
    expect(failed.status).toBe('error');
    if (failed.status !== 'error') return;
    expect(failed.message).toMatch(/does not support search/);
  });
});

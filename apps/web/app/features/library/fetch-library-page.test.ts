// @vitest-environment node
import { describe, expect, it } from 'vitest';
import {
  addLibraryEntriesToCategories,
  addLibraryEntry,
  createLibraryCategory,
  createMangaIdentityWithInitialMapping,
  createSqlJsHarness,
  setLibraryEntryFavorite,
} from '@/data/testing';
import {
  toLibraryEntryId,
  toMangaId,
  toProviderId,
  validateLibraryShelfPredicate,
} from '@app/shared';
import { DEFAULT_LIBRARY_VIEW_STATE } from './view-state.js';
import {
  fetchLibraryItemsByIds,
  fetchLibraryPage,
  fetchLibraryShelfCount,
  fetchLibraryTitleMatches,
} from './fetch-library-page.js';

describe('fetchLibraryPage', () => {
  it('returns library items with manga identities from local db', async () => {
    const { db } = await createSqlJsHarness();

    const alpha = await createMangaIdentityWithInitialMapping(db, {
      canonicalTitle: 'Alpha Series',
      status: 'ongoing',
      contentRating: 'safe',
      providerId: toProviderId('prov-a'),
      providerMangaId: 'alpha-1',
    });
    const beta = await createMangaIdentityWithInitialMapping(db, {
      canonicalTitle: 'Beta Chronicles',
      status: 'completed',
      contentRating: 'safe',
      providerId: toProviderId('prov-a'),
      providerMangaId: 'beta-1',
    });
    expect(alpha.ok && beta.ok).toBe(true);
    if (!alpha.ok || !beta.ok) return;

    await addLibraryEntry(db, { mangaId: alpha.value.mangaId, status: 'reading' });
    await addLibraryEntry(db, { mangaId: beta.value.mangaId, status: 'planned' });

    const page = await fetchLibraryPage(db, DEFAULT_LIBRARY_VIEW_STATE);
    expect(page.items).toHaveLength(2);
    expect(
      page.items.map((item) => item.manga.canonicalTitle).sort((a, b) => a.localeCompare(b)),
    ).toEqual(['Alpha Series', 'Beta Chronicles']);
  });

  it('reads a 24-entry library with the same statement count as a 2-entry library', async () => {
    const { raw, db } = await createSqlJsHarness();
    const add = async (index: number) => {
      const created = await createMangaIdentityWithInitialMapping(db, {
        canonicalTitle: `Series ${index}`,
        status: 'ongoing',
        contentRating: 'safe',
        providerId: toProviderId('prov-a'),
        providerMangaId: `series-${index}`,
      });
      expect(created.ok).toBe(true);
      if (!created.ok) return;
      await addLibraryEntry(db, { mangaId: created.value.mangaId, status: 'reading' });
    };
    await add(0);
    await add(1);

    let statements = 0;
    const prepare = raw.prepare.bind(raw);
    raw.prepare = (...args) => {
      statements += 1;
      return prepare(...args);
    };

    await fetchLibraryPage(db, DEFAULT_LIBRARY_VIEW_STATE);
    const forTwo = statements;

    for (let index = 2; index < 24; index++) await add(index);
    statements = 0;
    const page = await fetchLibraryPage(db, DEFAULT_LIBRARY_VIEW_STATE);

    expect(page.items).toHaveLength(24);
    expect(statements).toBe(forTwo);
  });

  it('filters items by query on canonical titles', async () => {
    const { db } = await createSqlJsHarness();

    const created = await createMangaIdentityWithInitialMapping(db, {
      canonicalTitle: 'Hidden Gem',
      status: 'ongoing',
      contentRating: 'safe',
      providerId: toProviderId('prov-a'),
      providerMangaId: 'gem-1',
    });
    expect(created.ok).toBe(true);
    if (!created.ok) return;

    await addLibraryEntry(db, { mangaId: created.value.mangaId, status: 'reading' });

    const byQuery = await fetchLibraryPage(db, {
      ...DEFAULT_LIBRARY_VIEW_STATE,
      filter: { query: 'hidden' },
    });
    expect(byQuery.items).toHaveLength(1);

    const none = await fetchLibraryPage(db, {
      ...DEFAULT_LIBRARY_VIEW_STATE,
      filter: { query: 'missing' },
    });
    expect(none.items).toHaveLength(0);
  });
});

describe('palette title search helpers', () => {
  it('matches local library titles by query, bounded and blank-safe', async () => {
    const { db } = await createSqlJsHarness();
    for (const title of ['Dorohedoro', 'Blame!', 'Dorohedoro Extra', 'Berserk']) {
      const created = await createMangaIdentityWithInitialMapping(db, {
        canonicalTitle: title,
        status: 'ongoing',
        contentRating: 'safe',
        providerId: toProviderId('prov-a'),
        providerMangaId: title.toLowerCase().replaceAll(' ', '-'),
      });
      expect(created.ok).toBe(true);
      if (!created.ok) continue;
      await addLibraryEntry(db, { mangaId: created.value.mangaId, status: 'reading' });
    }

    expect(await fetchLibraryTitleMatches(db, '   ', 8)).toEqual([]);
    const matches = await fetchLibraryTitleMatches(db, 'doro', 1);
    expect(matches).toHaveLength(1);
    expect(matches[0]?.manga.canonicalTitle).toBe('Dorohedoro');
    const all = await fetchLibraryTitleMatches(db, 'doro', 8);
    expect(all.map((item) => item.manga.canonicalTitle)).toEqual([
      'Dorohedoro',
      'Dorohedoro Extra',
    ]);
  });

  it('loads library items for stored title ids and omits removed titles', async () => {
    const { db } = await createSqlJsHarness();
    const created = await createMangaIdentityWithInitialMapping(db, {
      canonicalTitle: 'In Library',
      status: 'ongoing',
      contentRating: 'safe',
      providerId: toProviderId('prov-a'),
      providerMangaId: 'in-library',
    });
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    await addLibraryEntry(db, { mangaId: created.value.mangaId, status: 'reading' });

    const missing = toMangaId('removed-title');
    const items = await fetchLibraryItemsByIds(db, [created.value.mangaId, missing]);
    expect(items).toHaveLength(1);
    expect(items[0]?.manga.canonicalTitle).toBe('In Library');
    expect(items[0]?.manga.id).toBe(created.value.mangaId);
    expect(await fetchLibraryItemsByIds(db, [])).toEqual([]);
  });
});

describe('fetchLibraryPage organization', () => {
  it('combines a repository filter with the query filter and lists providers', async () => {
    const { db } = await createSqlJsHarness();
    const category = await createLibraryCategory(db, { name: 'Action' });
    expect(category.ok).toBe(true);
    if (!category.ok) return;

    const add = async (title: string, status: 'reading' | 'completed') => {
      const created = await createMangaIdentityWithInitialMapping(db, {
        canonicalTitle: title,
        status: 'ongoing',
        contentRating: 'safe',
        providerId: toProviderId('prov-a'),
        providerMangaId: `org-${title}`,
      });
      expect(created.ok).toBe(true);
      if (!created.ok) return;
      const entry = await addLibraryEntry(db, { mangaId: created.value.mangaId, status });
      expect(entry.ok).toBe(true);
      if (!entry.ok) return;
      await addLibraryEntriesToCategories(db, [entry.value], [category.value]);
    };

    await add('Alpha Action', 'reading');
    await add('Beta Action', 'completed');

    const page = await fetchLibraryPage(db, {
      ...DEFAULT_LIBRARY_VIEW_STATE,
      filter: { categoryIds: [category.value], statuses: ['reading'], query: 'alpha' },
    });

    expect(page.items.map((item) => item.manga.canonicalTitle)).toEqual(['Alpha Action']);
    expect(page.providers).toEqual([toProviderId('prov-a')]);
    expect(page.categories.map((item) => item.name)).toEqual(['Action']);
  });
});

/** Titles inserted straight into the database: 250 rows do not need 500 host calls. */
function seedTitles(
  raw: Awaited<ReturnType<typeof createSqlJsHarness>>['raw'],
  count: number,
): void {
  raw.run('BEGIN');
  for (let index = 0; index < count; index += 1) {
    const suffix = String(index).padStart(4, '0');
    raw.run(
      'INSERT INTO manga_identities (id, canonical_title, status, content_rating, merged, default_provider_mapping_id) VALUES (?,?,?,?,?,?)',
      [`manga-${suffix}`, `Series ${suffix}`, 'ongoing', 'safe', 0, `mapping-${suffix}`],
    );
    raw.run(
      'INSERT INTO manga_provider_mappings (id, manga_id, provider_id, provider_manga_id) VALUES (?,?,?,?)',
      [`mapping-${suffix}`, `manga-${suffix}`, 'prov-a', `remote-${index}`],
    );
    raw.run(
      'INSERT INTO library_entries (id, manga_id, favorite, status, unread_count, added_at, updated_at) VALUES (?,?,?,?,?,?,?)',
      [
        `entry-${suffix}`,
        `manga-${suffix}`,
        index % 5 === 0 ? 1 : 0,
        'reading',
        0,
        `2026-01-01T00:00:${suffix}.000Z`,
        `2026-01-01T00:00:${suffix}.000Z`,
      ],
    );
  }
  raw.run('COMMIT');
}

describe('fetchLibraryPage paging', () => {
  it('Given 250 titles, Then the first page is bounded and the total counts the filter', async () => {
    const { db, raw } = await createSqlJsHarness();
    seedTitles(raw, 250);

    const first = await fetchLibraryPage(db, DEFAULT_LIBRARY_VIEW_STATE, { limit: 20 });
    expect(first.items).toHaveLength(20);
    expect(first.total).toBe(250);

    const second = await fetchLibraryPage(db, DEFAULT_LIBRARY_VIEW_STATE, {
      limit: 20,
      offset: 20,
    });
    expect(second.total).toBe(250);
    const firstIds = new Set(first.items.map((item) => item.entry.id));
    expect(second.items.some((item) => firstIds.has(item.entry.id))).toBe(false);

    const beyond = await fetchLibraryPage(db, DEFAULT_LIBRARY_VIEW_STATE, {
      limit: 20,
      offset: 250,
    });
    expect(beyond.items).toEqual([]);
    expect(beyond.total).toBe(250);

    const favorites = await fetchLibraryPage(
      db,
      { ...DEFAULT_LIBRARY_VIEW_STATE, filter: { favoritesOnly: true } },
      { limit: 10 },
    );
    expect(favorites.total).toBe(50);
    expect(favorites.items).toHaveLength(10);
  });

  it('Given a text query, Then it narrows SQL before the page bound', async () => {
    const { db, raw } = await createSqlJsHarness();
    seedTitles(raw, 250);

    const page = await fetchLibraryPage(
      db,
      { ...DEFAULT_LIBRARY_VIEW_STATE, filter: { query: 'series 0249' } },
      { limit: 5 },
    );
    expect(page.total).toBe(1);
    expect(page.items.map((item) => item.manga.canonicalTitle)).toEqual(['Series 0249']);
  });
});

describe('fetchLibraryPage smart shelf predicate', () => {
  it('filters and counts a shelf across the whole library and updates live', async () => {
    const { db, raw } = await createSqlJsHarness();
    seedTitles(raw, 250);
    const favorites = validateLibraryShelfPredicate({
      version: 2,
      rules: [{ field: 'favorite', op: 'is', value: true }],
    });
    expect(favorites.ok).toBe(true);
    if (!favorites.ok) return;

    const first = await fetchLibraryPage(db, DEFAULT_LIBRARY_VIEW_STATE, {
      limit: 10,
      predicate: favorites.value,
    });
    expect(first.total).toBe(50);
    expect(first.items).toHaveLength(10);
    expect(await fetchLibraryShelfCount(db, favorites.value)).toBe(50);

    // Manual search still narrows the active shelf before the page bound.
    const searched = await fetchLibraryPage(
      db,
      { ...DEFAULT_LIBRARY_VIEW_STATE, filter: { query: 'series 0000' } },
      { limit: 10, predicate: favorites.value },
    );
    expect(searched.total).toBe(1);
    expect(searched.items[0]?.entry.id).toBe(toLibraryEntryId('entry-0000'));

    // Changing a title's favorite state updates shelf membership and total live.
    const entryId = toLibraryEntryId('entry-0001');
    expect((await setLibraryEntryFavorite(db, entryId, true)).ok).toBe(true);
    expect(await fetchLibraryShelfCount(db, favorites.value)).toBe(51);
    const byQuery = await fetchLibraryPage(
      db,
      { ...DEFAULT_LIBRARY_VIEW_STATE, filter: { query: 'series 0001' } },
      { limit: 10, predicate: favorites.value },
    );
    expect(byQuery.total).toBe(1);
    expect(byQuery.items[0]?.entry.id).toBe(entryId);
  });
});

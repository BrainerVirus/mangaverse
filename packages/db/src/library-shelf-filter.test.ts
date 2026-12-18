// @vitest-environment node
import { describe, expect, it } from 'vitest';
import {
  matchesLibraryShelfPredicate,
  toCategoryId,
  toChapterId,
  toLibraryEntryId,
  toMangaId,
  validateLibraryShelfPredicate,
  type LibraryShelfPredicate,
  type LibraryShelfSubject,
} from '@app/shared';
import { createSqlJsHarness, type SqlJsHarness } from './testing/sqljs-harness.js';
import {
  addLibraryEntriesToCategories,
  listLibraryContinueReading,
  listLibraryEntries,
  listLibraryEntryPage,
  listLibraryRecentlyUpdated,
  setLibraryEntriesFavorite,
  setLibraryEntriesStatus,
  updateLibraryEntryReadingProgress,
} from './repositories/library.js';
import { setChapterCompleted } from './repositories/read-state.js';

interface SeedTitle {
  readonly id: string;
  readonly title: string;
  readonly alternative?: string;
  readonly favorite: boolean;
  readonly status: LibraryShelfSubject['status'];
  readonly unreadCount: number;
  readonly progressPercent: number | null;
  readonly categories: readonly string[];
  readonly providers: readonly string[];
  readonly addedAt: string;
  readonly chapters?: number;
  readonly lastReadChapter?: boolean;
}

const TITLES: readonly SeedTitle[] = [
  {
    id: 'alpha',
    title: 'Alpha',
    alternative: 'Red Dawn',
    favorite: true,
    status: 'reading',
    unreadCount: 2,
    progressPercent: 25,
    categories: ['cat-a'],
    providers: ['prov-a', 'prov-b'],
    addedAt: '2026-01-01T00:00:00.000Z',
    chapters: 2,
    lastReadChapter: true,
  },
  {
    id: 'beta',
    title: 'Beta',
    favorite: false,
    status: 'completed',
    unreadCount: 0,
    progressPercent: null,
    categories: ['cat-b'],
    providers: ['prov-b'],
    addedAt: '2026-01-02T00:00:00.000Z',
    chapters: 1,
  },
  {
    id: 'gamma',
    title: 'Gamma',
    favorite: true,
    status: 'reading',
    unreadCount: 5,
    progressPercent: 100,
    categories: ['cat-a', 'cat-hidden'],
    providers: ['prov-a'],
    addedAt: '2026-01-03T00:00:00.000Z',
    chapters: 1,
    lastReadChapter: true,
  },
  {
    id: 'delta',
    title: 'Delta',
    favorite: false,
    status: 'on_hold',
    unreadCount: 1,
    progressPercent: 50,
    categories: ['cat-hidden'],
    providers: ['prov-c'],
    addedAt: '2026-01-04T00:00:00.000Z',
    chapters: 1,
  },
  {
    id: 'eclair',
    title: 'Éclair',
    alternative: 'Lightning',
    favorite: true,
    status: 'reading',
    unreadCount: 3,
    progressPercent: 75,
    categories: ['cat-c'],
    providers: ['prov-a'],
    addedAt: '2026-01-05T00:00:00.000Z',
    chapters: 1,
  },
];

function compareIds(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

function seed(harness: SqlJsHarness): void {
  const { raw } = harness;
  const categoryIds = new Set<string>();
  for (const title of TITLES) for (const category of title.categories) categoryIds.add(category);
  for (const category of [...categoryIds].sort(compareIds)) {
    raw.run('INSERT INTO categories (id, name, pinned, sort_index) VALUES (?, ?, 0, 0)', [
      category,
      category,
    ]);
  }
  for (const title of TITLES) {
    const mappingId = `map-${title.id}`;
    raw.run(
      `INSERT INTO manga_identities
        (id, canonical_title, status, content_rating, merged, default_provider_mapping_id)
       VALUES (?, ?, 'ongoing', 'safe', 0, ?)`,
      [title.id, title.title, mappingId],
    );
    for (const [index, provider] of title.providers.entries()) {
      raw.run(
        `INSERT INTO manga_provider_mappings
          (id, manga_id, provider_id, provider_manga_id)
         VALUES (?, ?, ?, ?)`,
        [
          index === 0 ? mappingId : `map-${title.id}-${provider}`,
          title.id,
          provider,
          `${title.id}-${provider}`,
        ],
      );
    }
    if (title.alternative !== undefined) {
      raw.run(`INSERT INTO manga_titles (id, manga_id, value) VALUES (?, ?, ?)`, [
        `alt-${title.id}`,
        title.id,
        title.alternative,
      ]);
    }
    raw.run(
      `INSERT INTO library_entries
        (id, manga_id, favorite, status, unread_count, progress_percent, added_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        `entry-${title.id}`,
        title.id,
        title.favorite ? 1 : 0,
        title.status,
        title.unreadCount,
        title.progressPercent,
        title.addedAt,
        title.addedAt,
      ],
    );
    for (const category of title.categories) {
      raw.run(
        `INSERT INTO library_category_memberships (library_entry_id, category_id) VALUES (?, ?)`,
        [`entry-${title.id}`, category],
      );
    }
    for (let index = 1; index <= (title.chapters ?? 0); index += 1) {
      raw.run(
        `INSERT INTO chapters
          (id, manga_id, provider_mapping_id, title, chapter_index, language, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, 'en', ?, ?)`,
        [
          `ch-${title.id}-${index}`,
          title.id,
          mappingId,
          `Chapter ${index}`,
          index,
          title.addedAt,
          title.addedAt,
        ],
      );
    }
    if (title.lastReadChapter === true) {
      raw.run(`UPDATE library_entries SET last_read_chapter_id = ? WHERE id = ?`, [
        `ch-${title.id}-1`,
        `entry-${title.id}`,
      ]);
    }
  }
}

function subjectFor(title: SeedTitle): LibraryShelfSubject {
  return {
    title: title.title,
    ...(title.alternative === undefined ? {} : { alternativeTitles: [title.alternative] }),
    categoryIds: title.categories,
    status: title.status,
    favorite: title.favorite,
    providerIds: title.providers,
    unreadCount: title.unreadCount,
    ...(title.progressPercent === null ? {} : { progressPercent: title.progressPercent }),
  };
}

function canonical(input: unknown): LibraryShelfPredicate {
  const result = validateLibraryShelfPredicate(input);
  if (!result.ok) throw new Error(result.error.message);
  return result.value;
}

function expectedIds(predicate: LibraryShelfPredicate): string[] {
  return TITLES.filter((title) => matchesLibraryShelfPredicate(predicate, subjectFor(title)))
    .map((title) => `entry-${title.id}`)
    .sort(compareIds);
}

async function pageIds(
  harness: SqlJsHarness,
  predicate: LibraryShelfPredicate,
  options: {
    readonly limit?: number;
    readonly offset?: number;
    readonly filter?: Parameters<typeof listLibraryEntryPage>[1]['filter'];
  } = {},
) {
  const page = await listLibraryEntryPage(harness.db, {
    ...(options.filter === undefined ? {} : { filter: options.filter }),
    predicate,
    sort: { key: 'date_added', direction: 'asc' },
    limit: options.limit ?? 200,
    ...(options.offset === undefined ? {} : { offset: options.offset }),
  });
  return page;
}

describe('library shelf predicate SQL evaluation', () => {
  const predicates: readonly {
    readonly name: string;
    readonly predicate: LibraryShelfPredicate;
  }[] = [
    { name: 'empty matches all', predicate: canonical({ version: 2, rules: [] }) },
    {
      name: 'query canonical title',
      predicate: canonical({
        version: 2,
        rules: [{ field: 'query', op: 'contains', value: 'alp' }],
      }),
    },
    {
      name: 'query alternative title',
      predicate: canonical({
        version: 2,
        rules: [{ field: 'query', op: 'contains', value: 'red daw' }],
      }),
    },
    {
      name: 'query unicode fold',
      predicate: canonical({
        version: 2,
        rules: [{ field: 'query', op: 'contains', value: 'ÉCL' }],
      }),
    },
    {
      name: 'category in',
      predicate: canonical({
        version: 2,
        rules: [{ field: 'category', op: 'in', values: ['cat-a'] }],
      }),
    },
    {
      name: 'category not in',
      predicate: canonical({
        version: 2,
        rules: [{ field: 'category', op: 'not_in', values: ['cat-hidden'] }],
      }),
    },
    {
      name: 'status in',
      predicate: canonical({
        version: 2,
        rules: [{ field: 'status', op: 'in', values: ['reading'] }],
      }),
    },
    {
      name: 'status not in',
      predicate: canonical({
        version: 2,
        rules: [{ field: 'status', op: 'not_in', values: ['completed', 'on_hold'] }],
      }),
    },
    {
      name: 'favorite true',
      predicate: canonical({ version: 2, rules: [{ field: 'favorite', op: 'is', value: true }] }),
    },
    {
      name: 'favorite false',
      predicate: canonical({ version: 2, rules: [{ field: 'favorite', op: 'is', value: false }] }),
    },
    {
      name: 'provider in',
      predicate: canonical({
        version: 2,
        rules: [{ field: 'provider', op: 'in', values: ['prov-a', 'prov-c'] }],
      }),
    },
    {
      name: 'provider not in',
      predicate: canonical({
        version: 2,
        rules: [{ field: 'provider', op: 'not_in', values: ['prov-a'] }],
      }),
    },
    {
      name: 'unread at least',
      predicate: canonical({ version: 2, rules: [{ field: 'unreadCount', op: 'gte', value: 3 }] }),
    },
    {
      name: 'unread at most',
      predicate: canonical({ version: 2, rules: [{ field: 'unreadCount', op: 'lte', value: 1 }] }),
    },
    {
      name: 'progress at least',
      predicate: canonical({ version: 2, rules: [{ field: 'progress', op: 'gte', value: 75 }] }),
    },
    {
      name: 'progress at most includes missing as zero',
      predicate: canonical({ version: 2, rules: [{ field: 'progress', op: 'lte', value: 0 }] }),
    },
    {
      name: 'all combined',
      predicate: canonical({
        version: 2,
        match: 'all',
        rules: [
          { field: 'favorite', op: 'is', value: true },
          { field: 'category', op: 'not_in', values: ['cat-hidden'] },
          { field: 'progress', op: 'gte', value: 25 },
          { field: 'unreadCount', op: 'gte', value: 2 },
        ],
      }),
    },
    {
      name: 'any combined',
      predicate: canonical({
        version: 2,
        match: 'any',
        rules: [
          { field: 'status', op: 'in', values: ['completed'] },
          { field: 'provider', op: 'in', values: ['prov-c'] },
          { field: 'unreadCount', op: 'lte', value: 0 },
        ],
      }),
    },
  ];

  it.each(predicates)(
    'matches the pure evaluator for $name across the whole library',
    async ({ predicate }) => {
      const harness = await createSqlJsHarness();
      seed(harness);
      const page = await pageIds(harness, predicate);
      expect(page.total).toBe(expectedIds(predicate).length);
      expect(page.items.map((entry) => entry.id).sort(compareIds)).toEqual(expectedIds(predicate));
      const all = await listLibraryEntries(harness.db, { predicate });
      expect(all.map((entry) => entry.id).sort(compareIds)).toEqual(expectedIds(predicate));
    },
  );

  it('counts matches across pages and composes with manual filters and sorting', async () => {
    const harness = await createSqlJsHarness();
    seed(harness);
    const reading = canonical({
      version: 2,
      rules: [{ field: 'status', op: 'in', values: ['reading'] }],
    });
    // Three reading titles; two pages of one plus an empty tail still report the total.
    const first = await pageIds(harness, reading, { limit: 1 });
    expect(first.total).toBe(3);
    expect(first.items.map((entry) => entry.id)).toEqual(['entry-alpha']);
    const second = await pageIds(harness, reading, { limit: 1, offset: 1 });
    expect(second.total).toBe(3);
    expect(second.items.map((entry) => entry.id)).toEqual(['entry-gamma']);
    const third = await pageIds(harness, reading, { limit: 1, offset: 2 });
    expect(third.items.map((entry) => entry.id)).toEqual(['entry-eclair']);
    const empty = await pageIds(harness, reading, { limit: 1, offset: 3 });
    expect(empty.items).toEqual([]);
    expect(empty.total).toBe(3);

    // Manual filter ANDs with the shelf predicate.
    const favorites = canonical({
      version: 2,
      rules: [{ field: 'favorite', op: 'is', value: true }],
    });
    const combined = await pageIds(harness, favorites, {
      filter: { categoryIds: [toCategoryId('cat-a')] },
    });
    expect(combined.items.map((entry) => entry.id)).toEqual(['entry-alpha', 'entry-gamma']);
    expect(combined.total).toBe(2);

    const searchAndShelf = await pageIds(harness, favorites, {
      filter: { query: 'light' },
    });
    expect(searchAndShelf.items.map((entry) => entry.id)).toEqual(['entry-eclair']);
    expect(searchAndShelf.total).toBe(1);

    // Sorting stays the requested order while the predicate filters.
    const byTitleDesc = await listLibraryEntryPage(harness.db, {
      predicate: reading,
      sort: { key: 'title', direction: 'desc' },
      limit: 200,
    });
    expect(byTitleDesc.items.map((entry) => entry.id)).toEqual([
      'entry-gamma',
      'entry-eclair',
      'entry-alpha',
    ]);
  });

  it('applies the predicate to overview queries without loading the whole library', async () => {
    const harness = await createSqlJsHarness();
    seed(harness);
    const favorites = canonical({
      version: 2,
      rules: [{ field: 'favorite', op: 'is', value: true }],
    });
    const continueReading = await listLibraryContinueReading(harness.db, {
      predicate: favorites,
      limit: 10,
    });
    expect(continueReading.map((entry) => entry.id)).toEqual(['entry-gamma', 'entry-alpha']);

    const reading = canonical({
      version: 2,
      rules: [{ field: 'status', op: 'in', values: ['reading'] }],
    });
    const recently = await listLibraryRecentlyUpdated(harness.db, {
      predicate: reading,
      limit: 10,
    });
    // Gamma read its only chapter; Alpha still has chapter 2 past its last read.
    expect(recently.map((entry) => entry.id)).toEqual(['entry-eclair', 'entry-alpha']);
  });

  it('updates live when favorite, status, category, progress and read-state change', async () => {
    const harness = await createSqlJsHarness();
    seed(harness);
    const favorites = canonical({
      version: 2,
      rules: [{ field: 'favorite', op: 'is', value: true }],
    });
    expect((await pageIds(harness, favorites)).items.map((entry) => entry.id)).toEqual([
      'entry-alpha',
      'entry-gamma',
      'entry-eclair',
    ]);
    expect(
      (await setLibraryEntriesFavorite(harness.db, [toLibraryEntryId('entry-beta')], true)).ok,
    ).toBe(true);
    expect((await pageIds(harness, favorites)).items.map((entry) => entry.id)).toEqual([
      'entry-alpha',
      'entry-beta',
      'entry-gamma',
      'entry-eclair',
    ]);

    const reading = canonical({
      version: 2,
      rules: [{ field: 'status', op: 'in', values: ['reading'] }],
    });
    await setLibraryEntriesStatus(harness.db, [toLibraryEntryId('entry-alpha')], 'dropped');
    expect((await pageIds(harness, reading)).items.map((entry) => entry.id)).toEqual([
      'entry-gamma',
      'entry-eclair',
    ]);

    const category = canonical({
      version: 2,
      rules: [{ field: 'category', op: 'in', values: ['cat-a'] }],
    });
    await addLibraryEntriesToCategories(
      harness.db,
      [toLibraryEntryId('entry-beta')],
      [toCategoryId('cat-a')],
    );
    expect((await pageIds(harness, category)).items.map((entry) => entry.id)).toEqual([
      'entry-alpha',
      'entry-beta',
      'entry-gamma',
    ]);

    const advanced = canonical({
      version: 2,
      rules: [{ field: 'progress', op: 'gte', value: 60 }],
    });
    await updateLibraryEntryReadingProgress(harness.db, {
      mangaId: toMangaId('beta'),
      chapterId: toChapterId('ch-beta-1'),
      progressPercent: 80,
    });
    expect((await pageIds(harness, advanced)).items.map((entry) => entry.id)).toEqual([
      'entry-beta',
      'entry-gamma',
      'entry-eclair',
    ]);

    const unread = canonical({
      version: 2,
      rules: [{ field: 'unreadCount', op: 'gte', value: 2 }],
    });
    expect((await pageIds(harness, unread)).items.map((entry) => entry.id)).toEqual([
      'entry-alpha',
      'entry-gamma',
      'entry-eclair',
    ]);
    // Alpha has two chapters; marking one read leaves one unread.
    expect(await setChapterCompleted(harness.db, toChapterId('ch-alpha-1'), true)).toMatchObject({
      ok: true,
    });
    expect((await pageIds(harness, unread)).items.map((entry) => entry.id)).toEqual([
      'entry-gamma',
      'entry-eclair',
    ]);
  });
});

import { describe, expect, it } from 'vitest';
import { toCategoryId, toLibraryEntryId, toProviderId } from '@app/shared';
import { setSyncSession } from '../sync/local-state.js';
import { createSqlJsHarness } from '../testing/sqljs-harness.js';
import { createMangaIdentityWithInitialMapping } from './identities.js';
import {
  addLibraryEntriesToCategories,
  addLibraryEntry,
  createLibraryCategory,
  deleteLibraryCategory,
  getLibraryEntry,
  listLibraryContinueReading,
  listLibraryEntries,
  listLibraryEntryPage,
  listRecentlyReadLibraryEntries,
  listLibraryRecentlyUpdated,
  removeLibraryEntriesFromCategories,
  removeLibraryEntry,
  restoreLibraryEntry,
  setLibraryCategoryPinned,
  setLibraryEntriesFavorite,
  setLibraryEntriesStatus,
  setLibraryEntryActiveProviderMapping,
  setLibraryEntryCategories,
  setLibraryEntryFavorite,
  updateLibraryCategory,
} from './library.js';

async function createManga(
  db: Awaited<ReturnType<typeof createSqlJsHarness>>['db'],
  providerMangaId: string,
) {
  const created = await createMangaIdentityWithInitialMapping(db, {
    canonicalTitle: `Manga ${providerMangaId}`,
    status: 'ongoing',
    contentRating: 'safe',
    providerId: toProviderId('prov-race'),
    providerMangaId,
  });
  if (!created.ok) throw new Error(created.error.message);
  return created.value.mangaId;
}

describe('addLibraryEntry', () => {
  it('Given 32767 library entries, When listing and filtering, Then memberships survive chunk boundaries without duplicate entries', async () => {
    const { db, raw } = await createSqlJsHarness();
    raw.run(`
      WITH RECURSIVE n(x) AS (SELECT 0 UNION ALL SELECT x+1 FROM n WHERE x < 32766)
      INSERT INTO manga_identities (id, canonical_title, status, content_rating, merged, default_provider_mapping_id)
      SELECT 'm-'||x, 'Series '||x, 'ongoing', 'safe', 0, 'mapping-'||x FROM n;
      INSERT INTO library_entries (id, manga_id, favorite, status, unread_count, added_at)
      SELECT id, id, 0, 'reading', 0, id FROM manga_identities;
      INSERT INTO categories (id, name) VALUES ('category', 'Category');
      INSERT INTO library_category_memberships (library_entry_id, category_id)
      SELECT id, 'category' FROM library_entries;
    `);
    const all = await listLibraryEntries(db, { sort: { key: 'date_added', direction: 'asc' } });
    expect(all).toHaveLength(32767);
    expect(all[0]?.id).toBe('m-0');
    expect(all[500]?.categoryIds).toEqual(['category']);
    expect(all.at(-1)?.categoryIds).toEqual(['category']);
    // A filter list longer than the 500-id read chunk, and than one page: the SQL filter
    // must still dedupe and keep the full match set.
    const categoryIds = Array.from({ length: 1_500 }, (_, index) =>
      toCategoryId(`missing-${index}`),
    );
    categoryIds[500] = toCategoryId('category');
    const filtered = await listLibraryEntries(db, {
      filter: { categoryIds: [...categoryIds, toCategoryId('category')] },
      sort: { key: 'date_added', direction: 'asc' },
    });
    expect(filtered.map((entry) => entry.id)).toEqual(all.map((entry) => entry.id));
    raw.close();
  }, 30_000);
  it('sets categories across the SQL ceiling and preserves validation and clearing semantics', async () => {
    const { db, raw } = await createSqlJsHarness();
    const mangaId = await createManga(db, 'categories');
    const entryId = toLibraryEntryId('entry');
    await addLibraryEntry(db, { mangaId, id: entryId, status: 'reading' });
    raw.run(`
      WITH RECURSIVE n(x) AS (SELECT 0 UNION ALL SELECT x+1 FROM n WHERE x < 32766)
      INSERT INTO categories (id, name) SELECT 'c-'||x, 'Category '||x FROM n;
    `);
    const ids = Array.from({ length: 32767 }, (_, index) => toCategoryId(`c-${index}`));
    const prepare = raw.prepare.bind(raw);
    raw.prepare = (sql, ...args) => {
      const limit = sql.startsWith('insert') ? 1000 : 500;
      expect((sql.match(/\?/g) ?? []).length).toBeLessThanOrEqual(limit);
      return prepare(sql, ...args);
    };
    expect((await setLibraryEntryCategories(db, entryId, ids)).ok).toBe(true);
    const memberships = () =>
      raw.exec('SELECT category_id FROM library_category_memberships')[0]?.values.flat();
    expect(new Set(memberships())).toEqual(new Set(ids));
    const duplicate = await setLibraryEntryCategories(db, entryId, [ids[0]!, ids[0]!]);
    expect(duplicate).toMatchObject({ ok: false, error: { code: 'db.library.category_missing' } });
    const missing = await setLibraryEntryCategories(db, entryId, [...ids, toCategoryId('missing')]);
    expect(missing).toMatchObject({ ok: false, error: { code: 'db.library.category_missing' } });
    expect(new Set(memberships())).toEqual(new Set(ids));
    expect((await setLibraryEntryCategories(db, entryId, [])).ok).toBe(true);
    expect(memberships()).toBeUndefined();
    raw.close();
  }, 30_000);
  it('adds once and rejects a duplicate manga', async () => {
    const { db } = await createSqlJsHarness();
    const mangaId = await createManga(db, 'plain');

    const first = await addLibraryEntry(db, { mangaId, status: 'reading' });
    expect(first.ok).toBe(true);

    const second = await addLibraryEntry(db, { mangaId, status: 'reading' });
    expect(second.ok).toBe(false);
    if (second.ok) return;
    expect(second.error.code).toBe('db.library.duplicate');
    expect(second.error.message).toBe('Manga is already in the library.');
    expect(await listLibraryEntries(db)).toHaveLength(1);
  });

  it('persists an explicit id instead of generating one', async () => {
    const { db } = await createSqlJsHarness();
    const mangaId = await createManga(db, 'explicit-id');
    const id = toLibraryEntryId('entry-explicit');

    const result = await addLibraryEntry(db, { mangaId, status: 'reading', id });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value).toBe(id);

    expect((await listLibraryEntries(db)).map((entry) => entry.id)).toEqual([id]);
  });

  it('maps a concurrent insert that lands after the pre-check', async () => {
    const { db, raw } = await createSqlJsHarness();
    const mangaId = await createManga(db, 'race');

    // Simulates the other tab winning between the pre-check and the insert.
    raw.run(`
      CREATE TRIGGER library_entries_race BEFORE INSERT ON library_entries
      WHEN NEW.id <> 'race-winner'
      BEGIN
        INSERT INTO library_entries
          (id, manga_id, favorite, status, unread_count, added_at, updated_at)
        VALUES ('race-winner', NEW.manga_id, 0, NEW.status, 0, NEW.added_at, NEW.updated_at);
      END;
    `);

    const result = await addLibraryEntry(db, { mangaId, status: 'reading' });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.code).toBe('db.library.duplicate');
    expect(result.error.message).toBe('Manga is already in the library.');
    // The failed statement also rolls back the trigger's row.
    expect(await listLibraryEntries(db)).toHaveLength(0);
  });
});

describe('library overview shelves', () => {
  interface OverviewTitle {
    readonly mangaId: string;
    readonly mappingId: string;
    readonly entryId: string;
  }

  async function seedTitle(
    db: Awaited<ReturnType<typeof createSqlJsHarness>>['db'],
    remote: string,
  ): Promise<OverviewTitle> {
    const created = await createMangaIdentityWithInitialMapping(db, {
      canonicalTitle: `Overview ${remote}`,
      status: 'ongoing',
      contentRating: 'safe',
      providerId: toProviderId('prov-overview'),
      providerMangaId: remote,
    });
    if (!created.ok) throw new Error(created.error.message);
    const added = await addLibraryEntry(db, {
      mangaId: created.value.mangaId,
      status: 'reading',
    });
    if (!added.ok) throw new Error(added.error.message);
    return {
      mangaId: created.value.mangaId,
      mappingId: created.value.mappingId,
      entryId: added.value,
    };
  }

  function seedChapter(
    raw: Awaited<ReturnType<typeof createSqlJsHarness>>['raw'],
    title: OverviewTitle,
    chapterId: string,
    index: number,
    publishedAt: string | null,
  ): void {
    raw.run(
      `INSERT INTO chapters
         (id, manga_id, provider_mapping_id, provider_id, provider_chapter_id, title, chapter_index, published_at, created_at)
       VALUES (?, ?, ?, 'prov-overview', ?, ?, ?, ?, '2026-01-01T00:00:00.000Z')`,
      [
        chapterId,
        title.mangaId,
        title.mappingId,
        chapterId,
        `Chapter ${index}`,
        index,
        publishedAt,
      ],
    );
  }

  function seedReadState(
    raw: Awaited<ReturnType<typeof createSqlJsHarness>>['raw'],
    title: OverviewTitle,
    chapterId: string,
    input: { readonly completed: boolean; readonly updatedAt: string },
  ): void {
    raw.run(
      `INSERT INTO chapter_read_state
         (chapter_id, manga_id, provider_mapping_id, read_percent, last_page_index, completed, updated_at)
       VALUES (?, ?, ?, 50, 0, ?, ?)`,
      [chapterId, title.mangaId, title.mappingId, input.completed ? 1 : 0, input.updatedAt],
    );
  }

  function setResume(
    raw: Awaited<ReturnType<typeof createSqlJsHarness>>['raw'],
    title: OverviewTitle,
    input: {
      readonly lastReadChapterId: string | null;
      readonly progressPercent: number | null;
      readonly updatedAt: string;
    },
  ): void {
    raw.run(
      'UPDATE library_entries SET last_read_chapter_id = ?, progress_percent = ?, updated_at = ? WHERE manga_id = ?',
      [input.lastReadChapterId, input.progressPercent, input.updatedAt, title.mangaId],
    );
  }

  it('continue reading ranks by the newest read event, falling back to the resume stamp', async () => {
    const { db, raw } = await createSqlJsHarness();
    const a = await seedTitle(db, 'continue-a');
    const b = await seedTitle(db, 'continue-b');
    const c = await seedTitle(db, 'continue-c');
    const d = await seedTitle(db, 'continue-d');
    seedChapter(raw, a, 'a-ch-1', 1, null);
    seedChapter(raw, b, 'b-ch-1', 1, null);
    seedChapter(raw, c, 'c-ch-1', 1, null);
    seedChapter(raw, d, 'd-ch-1', 1, null);

    // A read newest of all (its read-state stamp decides), C has no read state so its
    // library resume stamp ranks it, B read oldest, D has read state but no resume
    // chapter on the library entry, so it is not on the shelf at all.
    seedReadState(raw, a, 'a-ch-1', { completed: false, updatedAt: '2026-03-01T00:00:00.000Z' });
    seedReadState(raw, b, 'b-ch-1', { completed: false, updatedAt: '2026-01-01T00:00:00.000Z' });
    seedReadState(raw, d, 'd-ch-1', { completed: false, updatedAt: '2026-04-01T00:00:00.000Z' });
    setResume(raw, a, {
      lastReadChapterId: 'a-ch-1',
      progressPercent: 50,
      updatedAt: '2026-01-01T00:00:00.000Z',
    });
    setResume(raw, b, {
      lastReadChapterId: 'b-ch-1',
      progressPercent: 50,
      updatedAt: '2026-02-01T00:00:00.000Z',
    });
    setResume(raw, c, {
      lastReadChapterId: 'c-ch-1',
      progressPercent: 10,
      updatedAt: '2026-02-15T00:00:00.000Z',
    });
    setResume(raw, d, {
      lastReadChapterId: null,
      progressPercent: null,
      updatedAt: '2026-04-01T00:00:00.000Z',
    });

    const shelf = await listLibraryContinueReading(db, { limit: 10 });
    expect(shelf.map((entry) => entry.mangaId)).toEqual([a.mangaId, c.mangaId, b.mangaId]);
    expect(
      (await listLibraryContinueReading(db, { limit: 1 })).map((entry) => entry.mangaId),
    ).toEqual([a.mangaId]);
    expect(await listLibraryContinueReading(db, { limit: 0 })).toEqual([]);
  });

  it('recently updated surfaces only titles with unread chapters past the last read one', async () => {
    const { db, raw } = await createSqlJsHarness();
    const updated = await seedTitle(db, 'updated-a');
    const fresh = await seedTitle(db, 'updated-f');
    const caughtUp = await seedTitle(db, 'updated-b');
    const allRead = await seedTitle(db, 'updated-c');
    const chapterless = await seedTitle(db, 'updated-d');

    // A: read chapter 1, chapter 3 is newer and unread -> updated (published Feb).
    for (const index of [1, 2, 3]) {
      seedChapter(
        raw,
        updated,
        `a-ch-${index}`,
        index,
        index === 3 ? '2026-02-01T00:00:00.000Z' : null,
      );
    }
    seedReadState(raw, updated, 'a-ch-1', {
      completed: true,
      updatedAt: '2026-01-10T00:00:00.000Z',
    });
    setResume(raw, updated, {
      lastReadChapterId: 'a-ch-1',
      progressPercent: 100,
      updatedAt: '2026-01-10T00:00:00.000Z',
    });

    // F: read chapter 1, chapter 2 unread and published newest -> first.
    seedChapter(raw, fresh, 'f-ch-1', 1, null);
    seedChapter(raw, fresh, 'f-ch-2', 2, '2026-03-01T00:00:00.000Z');
    seedReadState(raw, fresh, 'f-ch-1', { completed: true, updatedAt: '2026-01-10T00:00:00.000Z' });
    setResume(raw, fresh, {
      lastReadChapterId: 'f-ch-1',
      progressPercent: 100,
      updatedAt: '2026-01-10T00:00:00.000Z',
    });

    // B: already read the latest chapter on its mapping -> not updated.
    seedChapter(raw, caughtUp, 'b-ch-1', 1, null);
    seedChapter(raw, caughtUp, 'b-ch-2', 2, '2026-04-01T00:00:00.000Z');
    seedReadState(raw, caughtUp, 'b-ch-2', {
      completed: true,
      updatedAt: '2026-01-10T00:00:00.000Z',
    });
    setResume(raw, caughtUp, {
      lastReadChapterId: 'b-ch-2',
      progressPercent: 100,
      updatedAt: '2026-01-10T00:00:00.000Z',
    });

    // C: every chapter completed -> no unread chapter remains.
    seedChapter(raw, allRead, 'c-ch-1', 1, null);
    seedChapter(raw, allRead, 'c-ch-2', 2, '2026-05-01T00:00:00.000Z');
    seedReadState(raw, allRead, 'c-ch-1', {
      completed: true,
      updatedAt: '2026-01-10T00:00:00.000Z',
    });
    seedReadState(raw, allRead, 'c-ch-2', {
      completed: true,
      updatedAt: '2026-01-10T00:00:00.000Z',
    });
    setResume(raw, allRead, {
      lastReadChapterId: 'c-ch-1',
      progressPercent: 100,
      updatedAt: '2026-01-10T00:00:00.000Z',
    });

    // D: no chapters at all, so nothing can be newer.
    setResume(raw, chapterless, {
      lastReadChapterId: 'nowhere',
      progressPercent: 0,
      updatedAt: '2026-01-10T00:00:00.000Z',
    });

    const shelf = await listLibraryRecentlyUpdated(db, { limit: 10 });
    expect(shelf.map((entry) => entry.mangaId)).toEqual([fresh.mangaId, updated.mangaId]);
    expect(
      (await listLibraryRecentlyUpdated(db, { limit: 1 })).map((entry) => entry.mangaId),
    ).toEqual([fresh.mangaId]);
    expect(await listLibraryRecentlyUpdated(db, { limit: 0 })).toEqual([]);
    expect(
      (await listLibraryRecentlyUpdated(db, { limit: 10, filter: { statuses: ['planned'] } })).map(
        (entry) => entry.mangaId,
      ),
    ).toEqual([]);
  });
});

describe('library entry and category edge paths', () => {
  it('reports missing identities and entries across single-entry operations', async () => {
    const { db, raw } = await createSqlJsHarness();
    expect(
      await addLibraryEntry(db, { mangaId: 'missing' as never, status: 'reading' }),
    ).toMatchObject({ ok: false, error: { code: 'db.library.manga_missing' } });

    const mangaId = await createManga(db, 'edges-1');
    const entry = await addLibraryEntry(db, { mangaId, status: 'reading' });
    if (!entry.ok) throw new Error(entry.error.message);
    const entryId = entry.value;

    await removeLibraryEntry(db, toLibraryEntryId('missing-entry'));
    expect(await getLibraryEntry(db, toLibraryEntryId('missing-entry'))).toBeUndefined();

    expect(
      await setLibraryEntryFavorite(db, toLibraryEntryId('missing-entry'), true),
    ).toMatchObject({
      ok: false,
      error: { code: 'db.library.entry_missing' },
    });
    expect(
      await setLibraryEntryCategories(db, toLibraryEntryId('missing-entry'), []),
    ).toMatchObject({ ok: false, error: { code: 'db.library.entry_missing' } });
    expect(
      await setLibraryEntryActiveProviderMapping(db, toLibraryEntryId('missing-entry'), undefined),
    ).toMatchObject({ ok: false, error: { code: 'db.library.entry_missing' } });

    const otherManga = await createManga(db, 'edges-2');
    const otherEntry = await addLibraryEntry(db, { mangaId: otherManga, status: 'reading' });
    if (!otherEntry.ok) throw new Error(otherEntry.error.message);

    expect(
      await setLibraryEntryActiveProviderMapping(db, entryId, 'missing-mapping' as never),
    ).toMatchObject({ ok: false, error: { code: 'db.library.mapping_not_found' } });
    const other = raw.exec(
      `SELECT default_provider_mapping_id FROM manga_identities WHERE id = '${otherManga}'`,
    )[0]?.values[0]?.[0] as string;
    expect(await setLibraryEntryActiveProviderMapping(db, entryId, other as never)).toMatchObject({
      ok: false,
      error: { code: 'db.library.mapping_wrong_manga' },
    });

    expect(await setLibraryEntryFavorite(db, entryId, true)).toEqual({
      ok: true,
      value: undefined,
    });
    expect((await getLibraryEntry(db, entryId))?.favorite).toBe(true);

    // Clearing the active mapping follows the manga default.
    expect(await setLibraryEntryActiveProviderMapping(db, entryId, undefined)).toEqual({
      ok: true,
      value: undefined,
    });

    const category = await createLibraryCategory(db, { name: 'Remove me' });
    if (!category.ok) throw new Error(category.error.message);
    expect(await setLibraryEntryCategories(db, entryId, [category.value])).toEqual({
      ok: true,
      value: undefined,
    });
    await removeLibraryEntry(db, entryId);
    expect(await getLibraryEntry(db, entryId)).toBeUndefined();
    expect(raw.exec('SELECT COUNT(*) FROM library_category_memberships')[0]?.values[0]?.[0]).toBe(
      0,
    );
  });

  it('lists recently read entries with and without categories and supports empty-agent limit', async () => {
    const { db, raw } = await createSqlJsHarness();
    expect(await listRecentlyReadLibraryEntries(db, 0)).toEqual([]);

    const a = await createManga(db, 'recent-a');
    const b = await createManga(db, 'recent-b');
    const entryA = await addLibraryEntry(db, {
      mangaId: a,
      id: toLibraryEntryId('ea'),
      status: 'reading',
    });
    const entryB = await addLibraryEntry(db, {
      mangaId: b,
      id: toLibraryEntryId('eb'),
      status: 'reading',
    });
    if (!entryA.ok || !entryB.ok) throw new Error('setup failed');
    const catA = await createLibraryCategory(db, { name: 'One' });
    const catB = await createLibraryCategory(db, { name: 'Two' });
    if (!catA.ok || !catB.ok) throw new Error('setup failed');
    expect(
      await addLibraryEntriesToCategories(db, [entryA.value], [catA.value, catB.value]),
    ).toEqual({
      ok: true,
      value: undefined,
    });
    raw.run(
      "UPDATE library_entries SET last_read_chapter_id = 'ch-a', updated_at = '2026-05-01T00:00:00.000Z' WHERE id = 'ea'",
    );
    raw.run(
      "UPDATE library_entries SET last_read_chapter_id = 'ch-b', updated_at = '2026-04-01T00:00:00.000Z' WHERE id = 'eb'",
    );

    const recent = await listRecentlyReadLibraryEntries(db, 10);
    expect(recent.map((entry) => entry.id)).toEqual([
      toLibraryEntryId('ea'),
      toLibraryEntryId('eb'),
    ]);
    const compareIds = (left: string, right: string) => left.localeCompare(right);
    expect([...(recent[0]?.categoryIds ?? [])].sort(compareIds)).toEqual(
      [catA.value, catB.value].sort(compareIds),
    );
    expect(recent[1]?.categoryIds).toEqual([]);

    const page = await listLibraryEntryPage(db, { limit: 0 });
    expect(page.items).toEqual([]);
    expect(page.total).toBe(2);
  });

  it('validates category updates, pins and bulk operations', async () => {
    const { db } = await createSqlJsHarness();
    const first = await createLibraryCategory(db, { name: 'Alpha' });
    const second = await createLibraryCategory(db, { name: 'Beta' });
    if (!first.ok || !second.ok) throw new Error('setup failed');

    expect(
      await updateLibraryCategory(db, toCategoryId('missing'), { name: 'Nope' }),
    ).toMatchObject({ ok: false, error: { code: 'db.library.category_missing' } });
    expect(await updateLibraryCategory(db, second.value, { name: 'alpha' })).toMatchObject({
      ok: false,
    });
    expect(await setLibraryCategoryPinned(db, toCategoryId('missing'), true)).toMatchObject({
      ok: false,
      error: { code: 'db.library.category_missing' },
    });
    expect(await deleteLibraryCategory(db, toCategoryId('missing'))).toMatchObject({
      ok: false,
      error: { code: 'db.library.category_missing' },
    });

    expect(
      await removeLibraryEntriesFromCategories(db, [toLibraryEntryId('missing')], [first.value]),
    ).toMatchObject({ ok: false, error: { code: 'db.library.category_assignment_invalid' } });
    expect(
      await removeLibraryEntriesFromCategories(db, [], [toCategoryId('missing')]),
    ).toMatchObject({ ok: false, error: { code: 'db.library.category_assignment_invalid' } });
    expect(
      await setLibraryEntriesStatus(db, [toLibraryEntryId('missing')], 'completed'),
    ).toMatchObject({ ok: false, error: { code: 'db.library.entry_missing' } });
    expect(await setLibraryEntriesFavorite(db, [toLibraryEntryId('missing')], true)).toMatchObject({
      ok: false,
      error: { code: 'db.library.entry_missing' },
    });
  });
});

describe('restoreLibraryEntry', () => {
  it('brings back everything the removal took, once, minus a category deleted meanwhile', async () => {
    const { db, raw } = await createSqlJsHarness();
    const mangaId = await createManga(db, 'restore-1');
    const added = await addLibraryEntry(db, { mangaId, status: 'reading' });
    const kept = await createLibraryCategory(db, { name: 'Kept' });
    const gone = await createLibraryCategory(db, { name: 'Gone' });
    if (!added.ok || !kept.ok || !gone.ok) throw new Error('seed failed');
    await setLibraryEntryFavorite(db, added.value, true);
    await setLibraryEntryCategories(db, added.value, [kept.value, gone.value]);
    raw.run('UPDATE library_entries SET notes = ?, progress_percent = 42', ['Reread vol. 3']);
    const before = await getLibraryEntry(db, added.value);
    if (before === undefined) throw new Error('entry missing');

    await removeLibraryEntry(db, added.value);
    await deleteLibraryCategory(db, gone.value);
    expect(await restoreLibraryEntry(db, before)).toMatchObject({ ok: true, value: added.value });

    expect(await getLibraryEntry(db, added.value)).toMatchObject({
      favorite: true,
      status: 'reading',
      notes: 'Reread vol. 3',
      progressPercent: 42,
      addedAt: before.addedAt,
      categoryIds: [kept.value],
    });
    // The title is saved again, so a second Undo changes nothing.
    expect(await restoreLibraryEntry(db, before)).toMatchObject({ ok: false });
  });

  it.each(['library_category_memberships', 'sync_outbox'])(
    'leaves no blank entry to keep or sync when writing %s fails, and a retry restores it all',
    async (table) => {
      const { db, raw } = await createSqlJsHarness();
      setSyncSession(db, { accountId: 'account', deviceId: 'device', expectedGeneration: 0 });
      const mangaId = await createManga(db, 'restore-rollback');
      const added = await addLibraryEntry(db, { mangaId, status: 'reading' });
      const category = await createLibraryCategory(db, { name: 'Kept' });
      if (!added.ok || !category.ok) throw new Error('seed failed');
      await setLibraryEntryCategories(db, added.value, [category.value]);
      raw.run('UPDATE library_entries SET favorite = 1, notes = ?', ['Mine']);
      const before = await getLibraryEntry(db, added.value);
      if (before === undefined) throw new Error('entry missing');
      await removeLibraryEntry(db, added.value);
      const outbox = () =>
        raw.exec(
          'SELECT collection, record_key, op, payload_json FROM sync_outbox ORDER BY 1, 2',
        )[0]?.values;
      const queued = outbox();

      raw.run(
        `CREATE TRIGGER broken BEFORE INSERT ON ${table} BEGIN SELECT RAISE(ABORT, 'disk is full'); END`,
      );
      await expect(restoreLibraryEntry(db, before)).rejects.toThrow(/disk is full|Failed to run/);
      expect(await getLibraryEntry(db, added.value)).toBeUndefined();
      expect(outbox()).toEqual(queued);

      raw.run('DROP TRIGGER broken');
      expect(await restoreLibraryEntry(db, before)).toMatchObject({ ok: true });
      expect(await getLibraryEntry(db, added.value)).toMatchObject({
        favorite: true,
        notes: 'Mine',
        categoryIds: [category.value],
      });
      const entryRow = outbox()?.find(([collection]) => collection === 'library_entries');
      expect(entryRow?.[2]).toBe('upsert');
      expect(JSON.parse(String(entryRow?.[3]))).toMatchObject({ favorite: true, notes: 'Mine' });
    },
  );
});

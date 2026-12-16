import { describe, expect, it } from 'vitest';
import { SYNC_COLLECTIONS, toCategoryId, toProviderId } from '@app/shared';
import { SYNCED_TABLES } from '../data-host-protocol.js';
import { createSqlJsHarness } from '../testing/sqljs-harness.js';
import {
  createLibraryView,
  deleteLibraryView,
  listLibraryViews,
  renameLibraryView,
} from './library-views.js';
import { countPendingOutbox } from '../sync/account.js';
import { setSyncSession } from '../sync/local-state.js';

const ACCOUNT = '11111111-1111-4111-8111-111111111111';

describe('library views repository', () => {
  it('creates, lists in position order, renames and deletes saved views', async () => {
    const { db, raw } = await createSqlJsHarness();

    const first = await createLibraryView(db, {
      name: '  Reading  ',
      filter: {
        query: '  kur ',
        categoryIds: [toCategoryId('cat-1')],
        statuses: ['reading'],
        favoritesOnly: true,
        providerIds: [toProviderId('prov-a')],
      },
    });
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    const second = await createLibraryView(db, {
      name: 'Completed',
      filter: { statuses: ['completed'] },
    });
    expect(second.ok).toBe(true);
    if (!second.ok) return;
    const third = await createLibraryView(db, {
      name: 'Favorites',
      filter: { favoritesOnly: true },
    });
    expect(third.ok).toBe(true);
    if (!third.ok) return;

    let views = await listLibraryViews(db);
    expect(
      views.map((view) => ({ name: view.name, position: view.position, filter: view.filter })),
    ).toEqual([
      {
        name: 'Reading',
        position: 0,
        filter: {
          query: 'kur',
          categoryIds: ['cat-1'],
          statuses: ['reading'],
          favoritesOnly: true,
          providerIds: ['prov-a'],
        },
      },
      { name: 'Completed', position: 1, filter: { statuses: ['completed'] } },
      { name: 'Favorites', position: 2, filter: { favoritesOnly: true } },
    ]);
    for (const view of views) {
      expect(view.id).toBeTruthy();
      expect(view.createdAt).toBeTruthy();
      expect(view.updatedAt).toBeTruthy();
    }

    // The stored predicate is a versioned wrapper, never a bare filter.
    const rawStored = raw.exec('SELECT filter_json FROM library_views ORDER BY sort_index');
    expect(JSON.parse(String(rawStored[0]?.values[0]?.[0]))).toEqual({
      version: 1,
      filter: {
        query: 'kur',
        categoryIds: ['cat-1'],
        statuses: ['reading'],
        favoritesOnly: true,
        providerIds: ['prov-a'],
      },
    });

    const renamed = await renameLibraryView(db, second.value, { name: '  Finished  ' });
    expect(renamed.ok).toBe(true);
    views = await listLibraryViews(db);
    expect(views.map((view) => view.name)).toEqual(['Reading', 'Finished', 'Favorites']);

    const deleted = await deleteLibraryView(db, views[0]!.id);
    expect(deleted.ok).toBe(true);
    views = await listLibraryViews(db);
    expect(views.map((view) => view.name)).toEqual(['Finished', 'Favorites']);

    // A fresh create appends after the highest stored position.
    const fourth = await createLibraryView(db, { name: 'Latest', filter: { query: 'one' } });
    expect(fourth.ok).toBe(true);
    views = await listLibraryViews(db);
    expect(views.map((view) => [view.name, view.position])).toEqual([
      ['Finished', 1],
      ['Favorites', 2],
      ['Latest', 3],
    ]);
  });

  it('orders by explicit position first and tolerates equal positions deterministically', async () => {
    const { db, raw } = await createSqlJsHarness();
    await createLibraryView(db, { name: 'Alpha', filter: { statuses: ['reading'] } });
    await createLibraryView(db, { name: 'Beta', filter: { statuses: ['completed'] } });
    raw.run("UPDATE library_views SET sort_index = 5 WHERE name = 'Alpha'");
    raw.run("UPDATE library_views SET sort_index = 2 WHERE name = 'Beta'");
    expect((await listLibraryViews(db)).map((view) => view.name)).toEqual(['Beta', 'Alpha']);

    raw.run(
      "UPDATE library_views SET sort_index = 2, created_at = '2026-01-01T00:00:00.000Z' WHERE name = 'Alpha'",
    );
    raw.run(
      "UPDATE library_views SET sort_index = 2, created_at = '2026-01-02T00:00:00.000Z' WHERE name = 'Beta'",
    );
    expect((await listLibraryViews(db)).map((view) => view.name)).toEqual(['Alpha', 'Beta']);
  });

  it('validates names and predicates on write', async () => {
    const { db, raw } = await createSqlJsHarness();
    expect(await createLibraryView(db, { name: '   ', filter: {} })).toMatchObject({
      ok: false,
      error: { code: 'db.library.view_name_empty', message: 'View name cannot be empty.' },
    });
    expect(await createLibraryView(db, { name: 'x'.repeat(65), filter: {} })).toMatchObject({
      ok: false,
      error: { code: 'db.library.view_name_too_long' },
    });
    expect(
      await createLibraryView(db, {
        name: 'Bad',
        filter: { unknown: true } as unknown as Parameters<typeof createLibraryView>[1]['filter'],
      }),
    ).toMatchObject({ ok: false, error: { code: 'library.view.filter_invalid' } });

    const created = await createLibraryView(db, { name: 'Reading', filter: {} });
    expect(created.ok).toBe(true);
    if (!created.ok) return;

    // Duplicate names are compared trimmed and case-insensitively.
    expect(await createLibraryView(db, { name: ' reading ', filter: {} })).toMatchObject({
      ok: false,
      error: {
        code: 'db.library.view_name_duplicate',
        message: 'A saved view with this name already exists.',
      },
    });
    expect(await renameLibraryView(db, created.value, { name: 'READING' })).toMatchObject({
      ok: true,
    });
    expect((await listLibraryViews(db))[0]?.name).toBe('READING');
    expect(
      await renameLibraryView(db, 'missing-view' as typeof created.value, { name: 'Other' }),
    ).toMatchObject({ ok: false, error: { code: 'db.library.view_missing' } });
    expect(await deleteLibraryView(db, 'missing-view' as typeof created.value)).toMatchObject({
      ok: false,
      error: { code: 'db.library.view_missing' },
    });
    expect(raw.exec('SELECT COUNT(*) FROM library_views')[0]?.values[0]?.[0]).toBe(1);
  });

  it('skips corrupt or unsupported stored rows without failing the list', async () => {
    const { db, raw } = await createSqlJsHarness();
    const good = await createLibraryView(db, { name: 'Good', filter: { favoritesOnly: true } });
    expect(good.ok).toBe(true);

    raw.run(
      `INSERT INTO library_views (id, name, filter_json, sort_index, created_at, updated_at)
       VALUES
         ('broken-json', 'Broken JSON', '{not json', 1, '2026-01-01', '2026-01-01'),
         ('unknown-field', 'Unknown field', '{"version":1,"filter":{"sort":"title"}}', 2, '2026-01-01', '2026-01-01'),
         ('future-version', 'Future version', '{"version":2,"filter":{}}', 3, '2026-01-01', '2026-01-01'),
         ('bad-shape', 'Bad shape', '{"version":1,"filter":{"statuses":["archived"]}}', 4, '2026-01-01', '2026-01-01'),
         ('oversized', 'Oversized', '${'x'.repeat(70_000)}', 5, '2026-01-01', '2026-01-01')`,
    );
    // A raw empty name also fails validation and is skipped.
    raw.run(
      `INSERT INTO library_views (id, name, filter_json, sort_index, created_at, updated_at)
       VALUES ('empty-name', '   ', '{"version":1,"filter":{}}', 6, '2026-01-01', '2026-01-01')`,
    );

    const views = await listLibraryViews(db);
    expect(views).toHaveLength(1);
    expect(views[0]).toMatchObject({
      name: 'Good',
      filter: { favoritesOnly: true },
      position: 0,
    });
  });

  it('stays local-only: creating, renaming and deleting never writes the sync outbox', async () => {
    const { db, raw } = await createSqlJsHarness();
    setSyncSession(db, { accountId: ACCOUNT, deviceId: 'dev', expectedGeneration: 0 });
    const created = await createLibraryView(db, {
      name: 'Reading',
      filter: { statuses: ['reading'] },
    });
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    expect(await renameLibraryView(db, created.value, { name: 'In progress' })).toMatchObject({
      ok: true,
    });
    expect(await deleteLibraryView(db, created.value)).toMatchObject({ ok: true });
    expect(countPendingOutbox(db, ACCOUNT)).toBe(0);
    expect(raw.exec('SELECT COUNT(*) FROM sync_outbox')[0]?.values[0]?.[0]).toBe(0);
    expect(raw.exec('SELECT COUNT(*) FROM sync_pending')[0]?.values[0]?.[0]).toBe(0);
    // The sync contract and host change-capture table list exclude library views.
    expect([...SYNC_COLLECTIONS]).not.toContain('library_views');
    expect(Object.keys(SYNCED_TABLES)).not.toContain('library_views');
  });
});

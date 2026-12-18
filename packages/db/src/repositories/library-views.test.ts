import { describe, expect, it } from 'vitest';
import {
  SYNC_COLLECTIONS,
  toCategoryId,
  toProviderId,
  type LibraryShelfPredicate,
} from '@app/shared';
import { SYNCED_TABLES } from '../data-host-protocol.js';
import { createSqlJsHarness } from '../testing/sqljs-harness.js';
import {
  createLibraryView,
  deleteLibraryView,
  listLibraryViews,
  renameLibraryView,
  updateLibraryView,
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
      views.map((view) => ({
        name: view.name,
        position: view.position,
        predicate: view.predicate,
      })),
    ).toEqual([
      {
        name: 'Reading',
        position: 0,
        predicate: {
          version: 2,
          match: 'all',
          rules: [
            { field: 'category', op: 'in', values: ['cat-1'] },
            { field: 'favorite', op: 'is', value: true },
            { field: 'provider', op: 'in', values: ['prov-a'] },
            { field: 'query', op: 'contains', value: 'kur' },
            { field: 'status', op: 'in', values: ['reading'] },
          ].sort((a, b) => {
            const left = JSON.stringify(a);
            const right = JSON.stringify(b);
            return left < right ? -1 : left > right ? 1 : 0;
          }),
        },
      },
      {
        name: 'Completed',
        position: 1,
        predicate: {
          version: 2,
          match: 'all',
          rules: [{ field: 'status', op: 'in', values: ['completed'] }],
        },
      },
      {
        name: 'Favorites',
        position: 2,
        predicate: {
          version: 2,
          match: 'all',
          rules: [{ field: 'favorite', op: 'is', value: true }],
        },
      },
    ]);
    for (const view of views) {
      expect(view.id).toBeTruthy();
      expect(view.createdAt).toBeTruthy();
      expect(view.updatedAt).toBeTruthy();
    }

    // The stored predicate is the canonical version 2 wrapper, never a bare filter.
    const rawStored = raw.exec('SELECT filter_json FROM library_views ORDER BY sort_index');
    expect(JSON.parse(String(rawStored[0]?.values[0]?.[0]))).toEqual({
      version: 2,
      match: 'all',
      rules: [
        { field: 'category', op: 'in', values: ['cat-1'] },
        { field: 'favorite', op: 'is', value: true },
        { field: 'provider', op: 'in', values: ['prov-a'] },
        { field: 'query', op: 'contains', value: 'kur' },
        { field: 'status', op: 'in', values: ['reading'] },
      ].sort((a, b) => {
        const left = JSON.stringify(a);
        const right = JSON.stringify(b);
        return left < right ? -1 : left > right ? 1 : 0;
      }),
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

  it('stores, canonicalizes and updates smart shelf predicates', async () => {
    const { db, raw } = await createSqlJsHarness();
    const input: LibraryShelfPredicate = {
      version: 2,
      match: 'all',
      rules: [
        { field: 'unreadCount', op: 'gte', value: 2 },
        { field: 'category', op: 'not_in', values: [toCategoryId('cat-drop')] },
        { field: 'favorite', op: 'is', value: true },
        { field: 'progress', op: 'lte', value: 90 },
        { field: 'query', op: 'contains', value: '  Kuro  ' },
        { field: 'status', op: 'in', values: ['reading', 'on_hold'] },
      ],
    };
    const created = await createLibraryView(db, { name: 'Smart shelf', predicate: input });
    expect(created.ok).toBe(true);
    if (!created.ok) return;

    const [stored] = await listLibraryViews(db);
    expect(stored?.predicate).toEqual({
      version: 2,
      match: 'all',
      rules: [
        { field: 'category', op: 'not_in', values: ['cat-drop'] },
        { field: 'favorite', op: 'is', value: true },
        { field: 'progress', op: 'lte', value: 90 },
        { field: 'query', op: 'contains', value: 'Kuro' },
        { field: 'status', op: 'in', values: ['on_hold', 'reading'] },
        { field: 'unreadCount', op: 'gte', value: 2 },
      ],
    });
    const rawJson = String(
      raw.exec("SELECT filter_json FROM library_views WHERE name = 'Smart shelf'")[0]
        ?.values[0]?.[0],
    );
    expect(JSON.parse(rawJson)).toEqual(stored?.predicate);

    const updated = await updateLibraryView(db, created.value, {
      name: '  Renamed shelf  ',
      predicate: {
        version: 2,
        match: 'any',
        rules: [
          { field: 'provider', op: 'in', values: [toProviderId('prov-b')] },
          { field: 'unreadCount', op: 'lte', value: 0 },
        ],
      },
    });
    expect(updated.ok).toBe(true);
    const after = await listLibraryViews(db);
    expect(after).toHaveLength(1);
    expect(after[0]).toMatchObject({
      name: 'Renamed shelf',
      predicate: {
        version: 2,
        match: 'any',
        rules: [
          { field: 'provider', op: 'in', values: ['prov-b'] },
          { field: 'unreadCount', op: 'lte', value: 0 },
        ],
      },
    });
    expect(
      JSON.parse(String(raw.exec('SELECT filter_json FROM library_views')[0]?.values[0]?.[0])),
    ).toEqual(after[0]?.predicate);

    // Update rejects missing ids, duplicate names, malformed predicates and ambiguous inputs.
    expect(
      await updateLibraryView(db, 'missing-view' as typeof created.value, {
        name: 'Other',
        predicate: { version: 2, match: 'all', rules: [] },
      }),
    ).toMatchObject({ ok: false, error: { code: 'db.library.view_missing' } });
    await createLibraryView(db, { name: 'Other shelf', filter: { query: 'x' } });
    expect(
      await updateLibraryView(db, created.value, {
        name: ' other shelf ',
        predicate: { version: 2, match: 'all', rules: [] },
      }),
    ).toMatchObject({ ok: false, error: { code: 'db.library.view_name_duplicate' } });
    expect(
      await updateLibraryView(db, created.value, {
        name: 'Bad',
        predicate: {
          version: 2,
          match: 'all',
          rules: [{ field: 'rating', op: 'gte', value: 1 }],
        } as unknown as LibraryShelfPredicate,
      }),
    ).toMatchObject({ ok: false, error: { code: 'library.shelf.predicate_invalid' } });
    expect(
      await updateLibraryView(db, created.value, {
        name: 'Ambiguous',
        filter: { query: 'x' },
        predicate: { version: 2, match: 'all', rules: [] },
      }),
    ).toMatchObject({ ok: false, error: { code: 'library.shelf.predicate_invalid' } });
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
        filter: {
          unknown: true,
        } as unknown as NonNullable<Parameters<typeof createLibraryView>[1]['filter']>,
      }),
    ).toMatchObject({ ok: false, error: { code: 'library.view.filter_invalid' } });
    expect(
      await createLibraryView(db, {
        name: 'Bad shelf',
        predicate: {
          version: 2,
          match: 'all',
          rules: [{ field: 'query', op: 'equals', value: 'x' }],
        } as unknown as LibraryShelfPredicate,
      }),
    ).toMatchObject({ ok: false, error: { code: 'library.shelf.predicate_invalid' } });
    expect(await createLibraryView(db, { name: 'Missing' })).toMatchObject({
      ok: false,
      error: { code: 'library.shelf.predicate_invalid' },
    });
    expect(
      await createLibraryView(db, {
        name: 'Both',
        filter: {},
        predicate: { version: 2, match: 'all', rules: [] },
      }),
    ).toMatchObject({ ok: false, error: { code: 'library.shelf.predicate_invalid' } });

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

  it('normalizes legacy rows and skips corrupt or unsupported stored rows without failing the list', async () => {
    const { db, raw } = await createSqlJsHarness();
    const good = await createLibraryView(db, { name: 'Good', filter: { favoritesOnly: true } });
    expect(good.ok).toBe(true);

    raw.run(
      `INSERT INTO library_views (id, name, filter_json, sort_index, created_at, updated_at)
       VALUES
         ('legacy-row', 'Legacy row', '{"version":1,"filter":{"query":"  kur ","statuses":["reading","reading"]}}', 1, '2026-01-01', '2026-01-01'),
         ('smart-row', 'Smart row', '{"version":2,"match":"all","rules":[{"field":"unreadCount","op":"gte","value":2}]}', 2, '2026-01-01', '2026-01-01'),
         ('broken-json', 'Broken JSON', '{not json', 3, '2026-01-01', '2026-01-01'),
         ('unknown-field', 'Unknown field', '{"version":1,"filter":{"sort":"title"}}', 4, '2026-01-01', '2026-01-01'),
         ('future-version', 'Future version', '{"version":3,"match":"all","rules":[]}', 5, '2026-01-01', '2026-01-01'),
         ('bad-rule', 'Bad rule', '{"version":2,"match":"all","rules":[{"field":"status","op":"in","values":["archived"]}]}', 6, '2026-01-01', '2026-01-01'),
         ('bad-operator', 'Bad operator', '{"version":2,"match":"all","rules":[{"field":"unreadCount","op":"gt","value":1}]}', 7, '2026-01-01', '2026-01-01'),
         ('oversized', 'Oversized', '${'x'.repeat(70_000)}', 8, '2026-01-01', '2026-01-01')`,
    );
    // A raw empty name also fails validation and is skipped.
    raw.run(
      `INSERT INTO library_views (id, name, filter_json, sort_index, created_at, updated_at)
       VALUES ('empty-name', '   ', '{"version":1,"filter":{}}', 9, '2026-01-01', '2026-01-01')`,
    );

    const views = await listLibraryViews(db);
    expect(views.map((view) => [view.name, view.predicate])).toEqual([
      [
        'Good',
        {
          version: 2,
          match: 'all',
          rules: [{ field: 'favorite', op: 'is', value: true }],
        },
      ],
      [
        'Legacy row',
        {
          version: 2,
          match: 'all',
          rules: [
            { field: 'query', op: 'contains', value: 'kur' },
            { field: 'status', op: 'in', values: ['reading'] },
          ],
        },
      ],
      [
        'Smart row',
        {
          version: 2,
          match: 'all',
          rules: [{ field: 'unreadCount', op: 'gte', value: 2 }],
        },
      ],
    ]);
  });

  it('stays local-only: creating, updating, renaming and deleting never writes the sync outbox', async () => {
    const { db, raw } = await createSqlJsHarness();
    setSyncSession(db, { accountId: ACCOUNT, deviceId: 'dev', expectedGeneration: 0 });
    const created = await createLibraryView(db, {
      name: 'Reading',
      filter: { statuses: ['reading'] },
    });
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    expect(
      await updateLibraryView(db, created.value, {
        name: 'Unread',
        predicate: {
          version: 2,
          match: 'all',
          rules: [{ field: 'unreadCount', op: 'gte', value: 1 }],
        },
      }),
    ).toMatchObject({ ok: true });
    expect(await renameLibraryView(db, created.value, { name: 'In progress' })).toMatchObject({
      ok: true,
    });
    expect(await deleteLibraryView(db, created.value)).toMatchObject({ ok: true });
    expect(countPendingOutbox(db, ACCOUNT)).toBe(0);
    expect(raw.exec('SELECT COUNT(*) FROM sync_outbox')[0]?.values[0]?.[0]).toBe(0);
    expect(raw.exec('SELECT COUNT(*) FROM sync_pending')[0]?.values[0]?.[0]).toBe(0);
    // The sync contract and host change-capture table list exclude library views:
    // shelves remain local-only (O8d) and backups carry them.
    expect([...SYNC_COLLECTIONS]).not.toContain('library_views');
    expect(Object.keys(SYNCED_TABLES)).not.toContain('library_views');
  });
});

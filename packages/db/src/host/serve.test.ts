import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { toChapterId, toProviderId } from '@app/shared';
import { createDataHostClient, type DataHostClient } from '../data-host-client.js';
import { DATA_HOST_ERROR, DataHostError, type DataHostReply } from '../data-host-protocol.js';
import {
  appendReadingHistory,
  changeReaderSettings,
  clearReadingHistory,
  createLibraryCategory,
  createMangaIdentityWithInitialMapping,
  deleteReadingHistoryEntries,
  restoreReadingHistoryEntries,
  getAppSetting,
  getReaderSettings,
  getTitleReaderSettingsLayers,
  listLibraryCategories,
  listLibraryEntries,
  queryReadingHistory,
  reorderLibraryCategories,
  updateChapterPageDimensions,
  upsertAppSetting,
  upsertChapterWithPages,
  verifyProviderMigration,
} from '../routed.gen.js';
import { NATIVE_PRAGMAS, openNativeDatabase } from './open-native.js';
import { createDataHost, type DataHost } from './serve.js';
import { PROCEDURE_INPUTS } from './procedures.js';

interface Connected {
  readonly host: DataHost;
  readonly client: DataHostClient;
  readonly databasePath: string;
  /** Posts anything on the window's end, bypassing the client. */
  readonly post: (message: unknown) => void;
  readonly replies: DataHostReply[];
}

const cleanups: (() => void)[] = [];

afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
});

function connect(directory = mkdtempSync(join(tmpdir(), 'mangaverse-host-'))): Connected {
  const databasePath = join(directory, 'library.sqlite');
  const host = createDataHost({ databasePath });
  const { port1, port2 } = new MessageChannel();
  host.attach({
    postMessage: (reply) => port1.postMessage(reply),
    onMessage: (listener) => {
      port1.onmessage = (event) => listener(event.data);
    },
  });
  const replies: DataHostReply[] = [];
  const client = createDataHostClient({
    postMessage: (request) => port2.postMessage(request),
    onMessage: (listener) => {
      port2.onmessage = (event) => {
        replies.push(event.data as DataHostReply);
        listener(event.data);
      };
    },
    close: () => port2.close(),
  });
  cleanups.push(() => {
    host.close();
    port1.close();
    port2.close();
    rmSync(directory, { recursive: true, force: true });
  });
  return { host, client, databasePath, post: (message) => port2.postMessage(message), replies };
}

async function opened(): Promise<Connected> {
  const connected = connect();
  const result = await connected.client.open(null);
  expect(result.ok).toBe(true);
  return connected;
}

function connectAnotherWindow(host: DataHost): DataHostClient {
  const { port1, port2 } = new MessageChannel();
  host.attach({
    postMessage: (reply) => port1.postMessage(reply),
    onMessage: (listener) => {
      port1.onmessage = (event) => listener(event.data);
    },
  });
  const client = createDataHostClient({
    postMessage: (request) => port2.postMessage(request),
    onMessage: (listener) => {
      port2.onmessage = (event) => listener(event.data);
    },
    close: () => port2.close(),
  });
  cleanups.push(() => {
    port1.close();
    port2.close();
  });
  return client;
}

async function rejection(promise: Promise<unknown>): Promise<DataHostError> {
  const error = await promise.then(
    () => null,
    (reason: unknown) => reason,
  );
  expect(error).toBeInstanceOf(DataHostError);
  return error as DataHostError;
}

describe('data host', () => {
  it('opens node:sqlite with WAL, foreign keys and synchronous=NORMAL, fully migrated', async () => {
    const { databasePath, client } = await opened();
    const status = await client.status();
    expect(status).toEqual({ ok: true, value: { open: true, nativeExists: true } });

    const side = openNativeDatabase(databasePath);
    const pragma = (name: string) =>
      Object.values(side.client.database.prepare(`PRAGMA ${name}`).get() ?? {})[0];
    expect(pragma('journal_mode')).toBe(NATIVE_PRAGMAS.journal_mode);
    expect(pragma('foreign_keys')).toBe(NATIVE_PRAGMAS.foreign_keys);
    expect(pragma('synchronous')).toBe(NATIVE_PRAGMAS.synchronous);
    expect(pragma('busy_timeout')).toBe(NATIVE_PRAGMAS.busy_timeout);
    expect(pragma('secure_delete')).toBe(NATIVE_PRAGMAS.secure_delete);
    const migrations = side.client.database
      .prepare('SELECT count(*) AS n FROM __drizzle_migrations')
      .get();
    expect(migrations?.n).toBe(25);
    side.close();
  });

  it('routes migration verification through the data host with validated input', async () => {
    const { client } = await opened();
    const missing = await verifyProviderMigration(client.handle, { batchId: 'missing-batch' });
    expect(missing.ok).toBe(false);
    if (missing.ok) return;
    expect(missing.error.code).toBe('migration.verify_history_missing');

    const invalid = PROCEDURE_INPUTS.verifyProviderMigration.safeParse([
      { batchId: 'b1', mode: 'other' },
    ]);
    expect(invalid.success).toBe(false);
    const valid = PROCEDURE_INPUTS.verifyProviderMigration.safeParse([
      {
        batchId: 'b1',
        mode: 'rolled_back',
        expectations: [{ mangaId: 'm1', downloadCount: 1, lastReadStatus: 'comparable' }],
      },
    ]);
    expect(valid.success).toBe(true);
  });

  it('registers the title fold functions on node:sqlite too', () => {
    const directory = mkdtempSync(join(tmpdir(), 'mangaverse-host-fold-'));
    cleanups.push(() => rmSync(directory, { recursive: true, force: true }));
    const side = openNativeDatabase(join(directory, 'library.sqlite'));
    const row = side.client.database
      .prepare("SELECT mv_search_text('ÉCLAIR') AS search, mv_sort_text('Ä') AS sort")
      .get();
    expect(row).toEqual({ search: 'éclair', sort: 'a' });
    side.close();
  });

  it('runs a routed repository in the host with the same name and call shape', async () => {
    const { client } = await opened();
    const db = client.handle;
    const created = await createLibraryCategory(db, { name: 'Reading list' });
    expect(created.ok).toBe(true);
    const categories = await listLibraryCategories(db);
    expect(categories.map((category) => category.name)).toEqual(['Reading list']);
    expect(await listLibraryEntries(db)).toEqual([]);
  });

  it('refuses a call before the database is open', async () => {
    const { client } = connect();
    const error = await rejection(listLibraryCategories(client.handle));
    expect(error.code).toBe(DATA_HOST_ERROR.notOpen);
  });

  it('validates arguments with Zod before a procedure runs', async () => {
    const { client } = await opened();
    const db = client.handle;
    const badSort = await rejection(
      client.handle.call('listLibraryEntries', [{ sort: { key: 'nope', direction: 'asc' } }]),
    );
    expect(badSort.code).toBe(DATA_HOST_ERROR.invalidInput);
    const wrongArity = await rejection(client.handle.call('listLibraryCategories', ['extra']));
    expect(wrongArity.code).toBe(DATA_HOST_ERROR.invalidInput);
    const wrongType = await rejection(client.handle.call('upsertAppSetting', [42, 'value']));
    expect(wrongType.code).toBe(DATA_HOST_ERROR.invalidInput);
    // Nothing ran: the store is still empty.
    expect(await listLibraryCategories(db)).toEqual([]);
  });

  it('validates smart shelf predicates with the shared grammar before a procedure runs', async () => {
    const { client } = await opened();
    const base = { version: 2, match: 'all', rules: [] };
    const invalid = [
      { ...base, rules: [{ field: 'query', op: 'contains', value: '   ' }] },
      { ...base, rules: [{ field: 'progress', op: 'gte', value: 101 }] },
      { ...base, rules: [{ field: 'unreadCount', op: 'lte', value: -1 }] },
      { ...base, rules: [{ field: 'progress', op: 'gte', value: 49.5 }] },
      { ...base, rules: [{ field: 'unreadCount', op: 'lte', value: 2.5 }] },
      { ...base, rules: [{ field: 'favorite', op: 'is', value: true, extra: true }] },
      { ...base, extra: true },
    ];
    for (const predicate of invalid) {
      const error = await rejection(client.handle.call('listLibraryEntries', [{ predicate }]));
      expect(error.code).toBe(DATA_HOST_ERROR.invalidInput);
      expect(error).toBeInstanceOf(DataHostError);
    }
    const valid = await client.handle.call('listLibraryEntries', [
      {
        predicate: {
          version: 2,
          match: 'any',
          rules: [
            { field: 'query', op: 'contains', value: 'alpha' },
            { field: 'status', op: 'in', values: ['reading'] },
            { field: 'favorite', op: 'is', value: true },
            { field: 'progress', op: 'gte', value: 100 },
            { field: 'unreadCount', op: 'lte', value: 0 },
          ],
        },
      },
    ]);
    expect(valid).toEqual([]);
    const page = await client.handle.call('listLibraryEntryPage', [{ predicate: base, limit: 10 }]);
    expect(page).toEqual({ items: [], total: 0 });
  });

  it('reports a shared-grammar predicate issue at its single clean field path', () => {
    const parsed = PROCEDURE_INPUTS.listLibraryEntries.safeParse([
      {
        predicate: {
          version: 2,
          match: 'all',
          rules: [{ field: 'progress', op: 'gte', value: 101 }],
        },
      },
    ]);
    expect(parsed.success).toBe(false);
    if (parsed.success) return;
    expect(parsed.error.issues.map((issue) => issue.path)).toEqual([
      [0, 'predicate', 'rules', 0, 'value'],
    ]);
    expect(parsed.error.issues[0]?.message).toBe(
      'Smart shelf progress value must be a whole number from 0 to 100.',
    );
  });

  it('validates decoded page sizes before they reach chapter_pages', async () => {
    const { client } = await opened();
    for (const sizes of [
      [{ pageIndex: 0, width: 0, height: 6000 }],
      [{ pageIndex: 0, width: 800, height: 6000.5 }],
      [{ pageIndex: -1, width: 800, height: 6000 }],
      [{ pageIndex: 0, width: 800 }],
      'not an array',
    ]) {
      const error = await rejection(
        client.handle.call('updateChapterPageDimensions', ['ch-1', sizes]),
      );
      expect(error.code).toBe(DATA_HOST_ERROR.invalidInput);
    }
    // A valid call for a chapter that is not stored changes nothing.
    expect(
      await updateChapterPageDimensions(client.handle, toChapterId('missing'), [
        { pageIndex: 0, width: 800, height: 6000 },
      ]),
    ).toEqual({ ok: true, value: 0 });
  });

  it('refuses an unknown procedure and keeps withTransaction in the host', async () => {
    const { client } = await opened();
    for (const method of ['dropEverything', 'withTransaction']) {
      const error = await rejection(client.handle.call(method, []));
      expect(error.code).toBe(DATA_HOST_ERROR.unknownProcedure);
    }
  });

  it('answers a malformed message with a typed error and keeps serving', async () => {
    const { client, post, replies, host } = await opened();
    post({ kind: 'call', id: 41, method: 'listLibraryCategories' });
    post({ kind: 'drop', id: 42 });
    post('not a request');
    post({ kind: 'open', id: 43, snapshot: 'bytes' });
    await host.idle();
    await expect.poll(() => replies.length).toBeGreaterThanOrEqual(5);
    const refused = replies.filter((reply) => !reply.result.ok);
    expect(refused.map((reply) => reply.id)).toEqual([41, 42, null, 43]);
    for (const reply of refused) {
      expect(reply.result).toMatchObject({
        ok: false,
        error: { code: DATA_HOST_ERROR.malformedMessage },
      });
    }
    expect(await listLibraryCategories(client.handle)).toEqual([]);
  });

  it('answers calls strictly in arrival order, each after the writes sent before it', async () => {
    const { client } = await opened();
    const db = client.handle;
    const calls: Promise<unknown>[] = [];
    for (let index = 0; index < 20; index += 1) {
      calls.push(upsertAppSetting(db, 'counter', index));
      calls.push(getAppSetting(db, 'counter'));
    }
    const results = await Promise.all(calls);
    const reads = results.filter((_, index) => index % 2 === 1);
    expect(reads).toEqual(Array.from({ length: 20 }, (_, index) => index));
  });

  it('serves two windows from one queue', async () => {
    const first = await opened();
    const second = connectAnotherWindow(first.host);
    await createLibraryCategory(first.client.handle, { name: 'From window one' });
    const seen = await listLibraryCategories(second.handle);
    expect(seen.map((category) => category.name)).toEqual(['From window one']);
  });

  it('Given independent reader edits from two windows, the host merges both patches and resets only the requested scope', async () => {
    const { client, host } = await opened();
    const first = client.handle;
    const second = connectAnotherWindow(host).handle;
    const title = 'manga-1';
    const initial = await Promise.all([
      changeReaderSettings(first, { scope: 'global', patch: { readingMode: 'rtl' } }),
      changeReaderSettings(second, { scope: 'global', patch: { verticalGapPx: 16 } }),
      changeReaderSettings(first, { scope: 'title', mangaId: title, patch: { fitMode: 'auto' } }),
      changeReaderSettings(second, { scope: 'title', mangaId: title, patch: { spreadOffset: 1 } }),
    ]);
    expect(initial.every((result) => result.ok)).toBe(true);
    expect(await getTitleReaderSettingsLayers(second, title)).toMatchObject({
      global: { readingMode: 'rtl', verticalGapPx: 16 },
      overrides: { fitMode: 'auto', spreadOffset: 1 },
    });

    expect(
      await changeReaderSettings(first, { scope: 'global', patch: { fitMode: 'width' } }),
    ).toEqual({ ok: true, value: undefined });
    expect((await getTitleReaderSettingsLayers(second, title)).settings.fitMode).toBe('auto');
    const invalid = await changeReaderSettings(second, {
      scope: 'global',
      patch: { preloadAhead: 20 },
    });
    expect(invalid).toMatchObject({ ok: false, error: { code: 'reader.settings.invalid' } });
    expect((await getReaderSettings(first)).preloadAhead).toBe(4);

    await changeReaderSettings(second, { scope: 'global', patch: null });
    expect(await getTitleReaderSettingsLayers(first, title)).toMatchObject({
      global: { readingMode: 'auto', verticalGapPx: 0 },
      overrides: { fitMode: 'auto', spreadOffset: 1 },
    });
    await changeReaderSettings(first, { scope: 'global', patch: { pageLayout: 'double' } });
    await changeReaderSettings(second, { scope: 'title', mangaId: title, patch: null });
    expect(await getTitleReaderSettingsLayers(first, title)).toMatchObject({
      global: { pageLayout: 'double' },
      overrides: {},
      settings: { pageLayout: 'double', spreadOffset: 0 },
    });
  });

  it('rolls a transaction back when it fails part-way, and reports a typed error', async () => {
    const { client, databasePath } = await opened();
    const db = client.handle;
    const ids: string[] = [];
    for (const name of ['A', 'B', 'C']) {
      const created = await createLibraryCategory(db, { name });
      if (!created.ok) throw new Error(created.error.message);
      ids.push(created.value);
    }
    const before = await listLibraryCategories(db);

    // The second update of the reorder transaction fails after the first one has run.
    const side = openNativeDatabase(databasePath);
    side.client.exec(
      `CREATE TRIGGER fail_second BEFORE UPDATE ON categories WHEN NEW.id = '${ids[1]}'
       BEGIN SELECT RAISE(ABORT, 'forced failure'); END`,
    );
    const error = await rejection(
      reorderLibraryCategories(db, [ids[2]!, ids[1]!, ids[0]!] as never),
    );
    expect(error.code).toBe(DATA_HOST_ERROR.procedureFailed);
    expect(error.message).toMatch(/forced failure/);
    expect(await listLibraryCategories(db)).toEqual(before);

    side.client.exec('DROP TRIGGER fail_second');
    side.close();
    const committed = await reorderLibraryCategories(db, [ids[2]!, ids[1]!, ids[0]!] as never);
    expect(committed.ok).toBe(true);
    expect((await listLibraryCategories(db)).map((category) => category.name)).toEqual([
      'C',
      'B',
      'A',
    ]);
  });

  it('routes reading history append, query, delete, and time-window clear through the native host', async () => {
    const { client } = await opened();
    const db = client.handle;
    const created = await createMangaIdentityWithInitialMapping(db, {
      canonicalTitle: 'Host History Manga',
      status: 'ongoing',
      contentRating: 'safe',
      providerId: toProviderId('prov-host'),
      providerMangaId: 'host-hist-1',
    });
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    const { mangaId, mappingId } = created.value;
    const ch1 = toChapterId('host-ch-1');
    const ch2 = toChapterId('host-ch-2');
    await upsertChapterWithPages(db, {
      chapterId: ch1,
      mangaId,
      providerMappingId: mappingId,
      providerId: 'prov-host',
      title: 'First',
      index: 1,
      pages: [],
    });
    await upsertChapterWithPages(db, {
      chapterId: ch2,
      mangaId,
      providerMappingId: mappingId,
      providerId: 'prov-host',
      title: 'Second',
      index: 2,
      pages: [],
    });

    await appendReadingHistory(db, {
      mangaId,
      chapterId: ch1,
      providerMappingId: mappingId,
      readAt: '2026-12-26T10:00:00.000Z',
    });
    await appendReadingHistory(db, {
      mangaId,
      chapterId: ch1,
      providerMappingId: mappingId,
      readAt: '2026-12-26T10:20:00.000Z',
    });
    await appendReadingHistory(db, {
      mangaId,
      chapterId: ch2,
      providerMappingId: mappingId,
      readAt: '2026-12-25T10:00:00.000Z',
    });

    const queried = await queryReadingHistory(db, { query: 'host history', timeZone: 'UTC' });
    expect(queried.total).toBe(2);
    expect(queried.items[0]).toMatchObject({
      chapterId: ch1,
      chapterTitle: 'First',
      readAt: '2026-12-26T10:20:00.000Z',
    });

    const invalidClear = await rejection(
      client.handle.call('clearReadingHistory', [{ period: 'decade' }]),
    );
    expect(invalidClear.code).toBe(DATA_HOST_ERROR.invalidInput);

    const removed = await deleteReadingHistoryEntries(db, queried.items[1]!.rowIds);
    expect(removed.deleted).toBe(1);
    expect(await restoreReadingHistoryEntries(db, removed.rows)).toEqual({ restored: 1 });
    expect((await queryReadingHistory(db, { timeZone: 'UTC' })).total).toBe(2);
    await deleteReadingHistoryEntries(db, queried.items[1]!.rowIds);
    expect((await queryReadingHistory(db, { timeZone: 'UTC' })).total).toBe(1);

    expect(
      await clearReadingHistory(db, {
        period: 'today',
        timeZone: 'UTC',
        now: '2026-12-26T12:00:00.000Z',
      }),
    ).toMatchObject({ deleted: 1 });
    expect((await queryReadingHistory(db, { timeZone: 'UTC' })).total).toBe(0);
  });
});

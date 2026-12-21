import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import initSqlJs from 'sql.js';
import type { PersistedBytesStore, PersistedSnapshot } from '@app/db/browser';
import { mergeSnapshots } from '../browser-data-host/fallback-snapshot-merge.js';
import { detectBrowserHostSupport } from '../browser-data-host/index.js';
import type * as LocalDb from '../local-db.js';

/**
 * FU13 / D11: two tabs on the IndexedDB fallback (no OPFS sync access, no Web Locks).
 *
 * Each "tab" is its own module instance of `local-db.ts` (`vi.resetModules`), with its own
 * sql.js working copy, sharing one compare-and-swap snapshot store with the same contract
 * as `persisted-bytes-idb.ts`. Timers are faked so the coalesced flush runs only when the
 * test says, which makes the interleavings below deterministic.
 */

const shared = vi.hoisted(() => {
  const initialSql = [
    'CREATE TABLE sync_state (key TEXT PRIMARY KEY, value_json TEXT NOT NULL, updated_at TEXT);',
    '--> statement-breakpoint',
    'CREATE TABLE notes (id TEXT PRIMARY KEY, body TEXT NOT NULL, updated_at TEXT);',
    '--> statement-breakpoint',
    'CREATE TABLE note_tags (note_id TEXT NOT NULL REFERENCES notes(id) ON DELETE CASCADE, tag TEXT NOT NULL, PRIMARY KEY (note_id, tag));',
    '--> statement-breakpoint',
  ].join('\n');
  return {
    snapshot: undefined as { bytes: Uint8Array; version: number } | undefined,
    initialSql,
  };
});

vi.mock('../persisted-bytes-idb.js', () => ({
  createIndexedDbPersistedBytesStore: (): PersistedBytesStore => ({
    read: async (): Promise<PersistedSnapshot | undefined> => shared.snapshot,
    write: async (bytes, expectedVersion) => {
      if ((shared.snapshot?.version ?? 0) !== expectedVersion) return null;
      shared.snapshot = { bytes: bytes.slice(), version: expectedVersion + 1 };
      return shared.snapshot;
    },
    clear: async () => {
      shared.snapshot = undefined;
    },
  }),
}));

vi.mock('../local-db-bootstrap.js', () => ({
  loadSqlJs: () => initSqlJs(),
  loadBundledMigrations: async () => ({
    journal: {
      version: '7',
      dialect: 'sqlite',
      entries: [
        { idx: 0, version: '7', when: 1, tag: '0000_initial', breakpoints: true },
        { idx: 1, version: '7', when: 2, tag: '0001_add_note_extra', breakpoints: true },
      ],
    },
    files: [
      { tag: '0000_initial', hash: 'hash-0000', sql: shared.initialSql },
      {
        tag: '0001_add_note_extra',
        hash: 'hash-0001',
        sql: 'ALTER TABLE notes ADD COLUMN extra_note TEXT; --> statement-breakpoint',
      },
    ],
  }),
  resolveInitSqlJs: () => initSqlJs,
  resolveWasmAssetUrl: () => '',
}));

type LocalDbModule = typeof LocalDb;

interface Tab {
  readonly mod: LocalDbModule;
  run(statement: string): Promise<void>;
  ids(table?: string): Promise<string[]>;
}

const tabs: Tab[] = [];

async function openTab(): Promise<Tab> {
  vi.resetModules();
  const mod = await import('../local-db.js');
  await mod.getLocalDb();
  const tab: Tab = {
    mod,
    run: async (statement) => {
      (await mod.getLocalDbSession()).raw.run(statement);
    },
    ids: async (table = 'notes') => {
      const result = (await mod.getLocalDbSession()).raw.exec(
        table === 'notes'
          ? 'SELECT id FROM notes ORDER BY id'
          : `SELECT note_id || ':' || tag FROM ${table} ORDER BY 1`,
      );
      return (result[0]?.values ?? []).map((row) => String(row[0]));
    },
  };
  tabs.push(tab);
  return tab;
}

/** Runs every pending coalesced flush and the work it chains, in both tabs. */
async function settle(): Promise<void> {
  for (let round = 0; round < 5; round += 1) {
    await vi.runAllTimersAsync();
    await Promise.all(tabs.map((tab) => tab.mod.flushLocalDb()));
  }
}

/** What a third tab (or the same tab after a reload) reads from the durable store. */
async function reloadedIds(table = 'notes'): Promise<string[]> {
  const fresh = await openTab();
  return fresh.ids(table);
}

function pingOtherTabs(): void {
  window.dispatchEvent(new StorageEvent('storage', { key: 'mangaverse.local-db.version' }));
}

describe('local-db IndexedDB fallback with two tabs (FU13)', () => {
  it('clears legacy credentials before the fallback image can be flushed again', async () => {
    const first = await openTab();
    await first.run(
      `INSERT INTO sync_state VALUES ('auth','{"refreshToken":"old-private-credential"}',NULL)`,
    );
    await settle();
    const restarted = await openTab();
    const session = await restarted.mod.getLocalDbSession();
    expect(session.raw.exec("SELECT key FROM sync_state WHERE key='auth'")).toEqual([]);
    expect(shared.snapshot).toBeDefined();
    expect(
      new TextDecoder().decode(shared.snapshot?.bytes).includes('old-private-credential'),
    ).toBe(false);
  });
  beforeEach(() => {
    shared.snapshot = undefined;
    // Capability stubbing: no OPFS directory, no Web Locks, so every tab takes the fallback.
    Object.defineProperty(navigator, 'storage', { value: {}, configurable: true });
    Object.defineProperty(navigator, 'locks', { value: undefined, configurable: true });
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  });

  afterEach(() => {
    for (const tab of tabs.splice(0)) tab.mod.resetLocalDb();
    vi.useRealTimers();
    Reflect.deleteProperty(navigator, 'storage');
    Reflect.deleteProperty(navigator, 'locks');
  });

  it('Given the stubbed capabilities, Then the Worker host is not supported and the fallback runs', async () => {
    expect(detectBrowserHostSupport()).toBe(false);
    const tab = await openTab();
    await tab.run("INSERT INTO notes (id, body) VALUES ('seed', 'x')");
    await settle();
    expect(shared.snapshot?.version).toBe(1);
  });

  it('Given two tabs, When both write different records and flush concurrently, Then both are durable after reload', async () => {
    const a = await openTab();
    const b = await openTab();

    await a.run("INSERT INTO notes (id, body) VALUES ('from-a', 'a')");
    await b.run("INSERT INTO notes (id, body) VALUES ('from-b', 'b')");
    await Promise.all([a.mod.flushLocalDb(), b.mod.flushLocalDb()]);
    await settle();

    expect(await reloadedIds()).toEqual(['from-a', 'from-b']);
    // The losing tab converges on the merged snapshot without a reload.
    expect(await b.ids()).toEqual(['from-a', 'from-b']);
  });

  it.each([false, true])(
    'Given two tabs upgrading a snapshot (old tab writes first: %s), When they flush concurrently, Then all rows survive',
    async (staleWrite) => {
      const SQL = await initSqlJs();
      const old = new SQL.Database();
      old.exec(shared.initialSql);
      old.exec(`
        CREATE TABLE __drizzle_migrations (id SERIAL PRIMARY KEY, hash text NOT NULL, created_at numeric);
        INSERT INTO __drizzle_migrations (hash, created_at) VALUES ('hash-0000', 1);
      `);
      const oldBytes = old.export();
      old.close();
      shared.snapshot = { bytes: oldBytes, version: 1 };

      const a = await openTab();
      const b = await openTab();

      const expected = ['from-a', 'from-b'];
      if (staleWrite) {
        // A tab still running the previous deploy wins the first compare-and-swap.
        const stale = new SQL.Database(oldBytes);
        stale.run("INSERT INTO notes (id, body) VALUES ('stale', 'old bundle')");
        shared.snapshot = { bytes: stale.export(), version: 2 };
        stale.close();
        expected.push('stale');
      }

      await a.run("INSERT INTO notes (id, body) VALUES ('from-a', 'a')");
      await b.run("INSERT INTO notes (id, body) VALUES ('from-b', 'b')");
      await Promise.all([a.mod.flushLocalDb(), b.mod.flushLocalDb()]);
      await settle();

      expect(await reloadedIds()).toEqual(expected);
      // The losing tab reloads the merged snapshot; the winning tab converges through the
      // same storage-event watcher covered by the next two-tab test.
      expect(await b.ids()).toEqual(expected);
    },
  );

  it('Given a tab with an unflushed write, When another tab commits and pings first, Then the unflushed write survives', async () => {
    const a = await openTab();
    const b = await openTab();
    const stop = b.mod.watchLocalDbForExternalChanges(() => {});

    await b.run("INSERT INTO notes (id, body) VALUES ('from-b', 'b')");
    await a.run("INSERT INTO notes (id, body) VALUES ('from-a', 'a')");
    await a.mod.flushLocalDb();
    // B hears the ping before its own coalesced flush timer fires.
    pingOtherTabs();
    await settle();
    stop();

    expect(await reloadedIds()).toEqual(['from-a', 'from-b']);
    expect(await b.ids()).toEqual(['from-a', 'from-b']);
  });

  it('Given an update, a delete and a child row in different tabs, When they flush concurrently, Then each change lands', async () => {
    const seed = await openTab();
    await seed.run(
      "INSERT INTO notes (id, body) VALUES ('keep', 'v0'), ('drop', 'v0'), ('parent', 'v0')",
    );
    await settle();

    const a = await openTab();
    const b = await openTab();
    await a.run("UPDATE notes SET body = 'v1' WHERE id = 'keep'");
    await a.run("INSERT INTO note_tags (note_id, tag) VALUES ('parent', 't1')");
    await b.run("DELETE FROM notes WHERE id = 'drop'");
    await b.run("INSERT INTO notes (id, body) VALUES ('new-b', 'b')");
    await Promise.all([a.mod.flushLocalDb(), b.mod.flushLocalDb()]);
    await settle();

    expect(await reloadedIds()).toEqual(['keep', 'new-b', 'parent']);
    expect(await reloadedIds('note_tags')).toEqual(['parent:t1']);
    const fresh = await openTab();
    const body = (await fresh.mod.getLocalDbSession()).raw.exec(
      "SELECT body FROM notes WHERE id = 'keep'",
    );
    expect(body[0]?.values[0]?.[0]).toBe('v1');
  });

  it('Given two tabs, When both edit the same row, Then the later updated_at wins whichever tab flushes last', async () => {
    const seed = await openTab();
    await seed.run("INSERT INTO notes (id, body, updated_at) VALUES ('n', 'v0', '2026-01-01')");
    await settle();

    const a = await openTab();
    const b = await openTab();
    await a.run("UPDATE notes SET body = 'later', updated_at = '2026-03-01' WHERE id = 'n'");
    await b.run("UPDATE notes SET body = 'earlier', updated_at = '2026-02-01' WHERE id = 'n'");
    await a.mod.flushLocalDb();
    await b.mod.flushLocalDb();
    await settle();

    const fresh = await openTab();
    const body = (await fresh.mod.getLocalDbSession()).raw.exec(
      "SELECT body FROM notes WHERE id = 'n'",
    );
    expect(body[0]?.values[0]?.[0]).toBe('later');
  });

  it('Given one tab, When it writes and flushes alone, Then the snapshot is written once per flush with no merge', async () => {
    const a = await openTab();
    await a.run("INSERT INTO notes (id, body) VALUES ('solo', 's')");
    await settle();
    await a.run("INSERT INTO notes (id, body) VALUES ('solo-2', 's')");
    await settle();
    expect(shared.snapshot?.version).toBe(2);
    expect(await reloadedIds()).toEqual(['solo', 'solo-2']);
  });
});

describe('mergeSnapshots', () => {
  const schema =
    'CREATE TABLE notes (id TEXT PRIMARY KEY, body TEXT NOT NULL);' +
    'CREATE TABLE note_tags (note_id TEXT NOT NULL REFERENCES notes(id), tag TEXT NOT NULL, PRIMARY KEY (note_id, tag));';

  async function snapshot(statements: string): Promise<Uint8Array> {
    const SQL = await initSqlJs();
    const db = new SQL.Database();
    db.exec(schema + statements);
    const bytes = db.export();
    db.close();
    return bytes;
  }

  it('Given a schema the other tab does not have, Then it refuses to merge', async () => {
    const SQL = await initSqlJs();
    const base = await snapshot('');
    const local = await snapshot("INSERT INTO notes VALUES ('a', 'x');");
    const drifted = new SQL.Database();
    drifted.exec(`${schema}CREATE TABLE extra (id TEXT PRIMARY KEY);`);
    const remote = drifted.export();
    drifted.close();
    expect(await mergeSnapshots(SQL, base, local, remote)).toBeNull();
  });

  it('Given a local child row whose parent the other tab deleted, Then it refuses to merge rather than orphan it', async () => {
    const SQL = await initSqlJs();
    const base = await snapshot("INSERT INTO notes VALUES ('p', 'x');");
    const local = await snapshot(
      "INSERT INTO notes VALUES ('p', 'x'); INSERT INTO note_tags VALUES ('p', 't');",
    );
    const remote = await snapshot('');
    expect(await mergeSnapshots(SQL, base, local, remote)).toBeNull();
  });

  it('Given no base (nothing was stored when the tab opened), Then every local row is added to the other snapshot', async () => {
    const SQL = await initSqlJs();
    const local = await snapshot("INSERT INTO notes VALUES ('a', 'x');");
    const remote = await snapshot("INSERT INTO notes VALUES ('b', 'y');");
    const merged = await mergeSnapshots(SQL, null, local, remote);
    expect(merged).not.toBeNull();
    const db = new SQL.Database(merged!);
    expect(db.exec('SELECT id FROM notes ORDER BY id')[0]?.values).toEqual([['a'], ['b']]);
    db.close();
  });
});

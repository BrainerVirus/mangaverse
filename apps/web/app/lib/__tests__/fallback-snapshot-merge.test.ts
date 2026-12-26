// @vitest-environment node
import { beforeEach, describe, expect, it } from 'vitest';
import initSqlJs from 'sql.js';
import type { PersistedBytesStore, PersistedSnapshot, SqlJsStatic } from '@app/db/browser';
import {
  createMergingSnapshotStore,
  mergeSnapshots,
} from '../browser-data-host/fallback-snapshot-merge.js';

const SCHEMA = 'CREATE TABLE notes (id TEXT PRIMARY KEY, body TEXT NOT NULL, updated_at TEXT);';

async function snapshot(
  SQL: SqlJsStatic,
  statements: string,
  schema = SCHEMA,
): Promise<Uint8Array> {
  const db = new SQL.Database();
  db.exec(schema + statements);
  const bytes = db.export();
  db.close();
  return bytes;
}

async function bodiesOf(SQL: SqlJsStatic, bytes: Uint8Array): Promise<string[]> {
  const db = new SQL.Database(bytes);
  const rows = db.exec('SELECT id, body FROM notes ORDER BY id')[0]?.values ?? [];
  db.close();
  return rows.map((row) => `${String(row[0])}:${String(row[1])}`);
}

interface FakeInner {
  store: PersistedBytesStore;
  readonly state: {
    snapshot: PersistedSnapshot | undefined;
    failWrites: number;
    failReads: number;
  };
  externalWrite(bytes: Uint8Array): PersistedSnapshot;
}

function fakeInner(): FakeInner {
  const state: FakeInner['state'] = { snapshot: undefined, failWrites: 0, failReads: 0 };
  const store: PersistedBytesStore = {
    read: async () => {
      if (state.failReads > 0) {
        state.failReads -= 1;
        throw new Error('read exploded');
      }
      return state.snapshot;
    },
    write: async (bytes, expectedVersion) => {
      if (state.failWrites > 0) {
        state.failWrites -= 1;
        return null;
      }
      if ((state.snapshot?.version ?? 0) !== expectedVersion) return null;
      state.snapshot = { bytes: bytes.slice(), version: expectedVersion + 1 };
      return state.snapshot;
    },
    clear: async () => {
      state.snapshot = undefined;
    },
  };
  return {
    store,
    state,
    externalWrite(bytes) {
      const version = (state.snapshot?.version ?? 0) + 1;
      state.snapshot = { bytes: bytes.slice(), version };
      return state.snapshot;
    },
  };
}

let SQL: SqlJsStatic;

beforeEach(async () => {
  SQL = await initSqlJs();
});

describe('createMergingSnapshotStore lineage', () => {
  it('reads empty, writes at version one, and keeps serving the same view version', async () => {
    const inner = fakeInner();
    const store = createMergingSnapshotStore(inner.store, SQL);
    const bytes = await snapshot(SQL, "INSERT INTO notes VALUES ('a', 'one', '2026-01-01');");

    expect(await store.read()).toBeUndefined();
    expect(store.needsReload()).toBe(false);

    await expect(store.write(bytes)).resolves.toEqual({ bytes, version: 1 });
    await expect(store.read()).resolves.toEqual({ bytes, version: 1 });
    await expect(store.read()).resolves.toEqual({ bytes, version: 1 });
  });

  it('an external advance is accepted on the next read with a fresh view version', async () => {
    const inner = fakeInner();
    const store = createMergingSnapshotStore(inner.store, SQL);
    const first = await snapshot(SQL, "INSERT INTO notes VALUES ('a', 'one', '2026-01-01');");
    await store.write(first);

    const second = await snapshot(
      SQL,
      "INSERT INTO notes VALUES ('a', 'one', '2026-01-01'), ('b', 'two', '2026-01-01');",
    );
    inner.externalWrite(second);

    await expect(store.read()).resolves.toEqual({ bytes: second, version: 2 });
    expect(store.needsReload()).toBe(false);
  });

  it('a stale write merges onto the newer snapshot and flags needsReload until re-read', async () => {
    const inner = fakeInner();
    const store = createMergingSnapshotStore(inner.store, SQL);
    const base = await snapshot(SQL, "INSERT INTO notes VALUES ('base', 'b', '2026-01-01');");
    await store.write(base);

    const remote = await snapshot(
      SQL,
      "INSERT INTO notes VALUES ('base', 'b', '2026-01-01'), ('remote', 'r', '2026-01-01');",
    );
    inner.externalWrite(remote);
    const local = await snapshot(
      SQL,
      "INSERT INTO notes VALUES ('base', 'b', '2026-01-01'), ('local', 'l', '2026-01-01');",
    );

    const written = await store.write(local);

    expect(written?.version).toBe(2);
    expect(await bodiesOf(SQL, written!.bytes)).toEqual(['base:b', 'local:l', 'remote:r']);
    expect(store.needsReload()).toBe(true);

    // The session swaps in the merged bytes through its next read.
    const reread = await store.read();
    expect(reread?.version).toBe(3);
    expect(await bodiesOf(SQL, reread!.bytes)).toEqual(['base:b', 'local:l', 'remote:r']);
    expect(store.needsReload()).toBe(false);
  });

  it('when the store was cleared externally, the write loop re-creates it at version zero', async () => {
    const inner = fakeInner();
    const store = createMergingSnapshotStore(inner.store, SQL);
    await store.write(await snapshot(SQL, "INSERT INTO notes VALUES ('a', 'one', '2026-01-01');"));
    inner.state.snapshot = undefined;

    const next = await snapshot(SQL, "INSERT INTO notes VALUES ('b', 'two', '2026-01-01');");
    const written = await store.write(next);

    expect(written).toEqual({ bytes: next, version: 2 });
    expect(await bodiesOf(SQL, inner.state.snapshot!.bytes)).toEqual(['b:two']);
    expect(store.needsReload()).toBe(false);
  });

  it('a schema-drifted newer snapshot cannot merge, so the write reports null', async () => {
    const inner = fakeInner();
    const store = createMergingSnapshotStore(inner.store, SQL);
    await store.write(await snapshot(SQL, "INSERT INTO notes VALUES ('a', 'one', '2026-01-01');"));
    const drifted = await snapshot(
      SQL,
      "INSERT INTO notes VALUES ('a', 'one', '2026-01-01'); CREATE TABLE extra (id TEXT);",
    );
    inner.externalWrite(drifted);

    const local = await snapshot(SQL, "INSERT INTO notes VALUES ('a', 'changed', '2026-02-01');");
    await expect(store.write(local)).resolves.toBeNull();
    // The other tab's snapshot is untouched.
    expect(inner.state.snapshot?.bytes).toEqual(drifted);
  });

  it('merge attempts that keep losing the compare-and-swap eventually report null', async () => {
    const inner = fakeInner();
    const store = createMergingSnapshotStore(inner.store, SQL);
    const base = await snapshot(SQL, "INSERT INTO notes VALUES ('a', 'one', '2026-01-01');");
    await store.write(base);
    const remote = await snapshot(
      SQL,
      "INSERT INTO notes VALUES ('a', 'one', '2026-01-01'), ('b', 'two', '2026-01-01');",
    );
    inner.externalWrite(remote);
    inner.state.failWrites = 10;

    const local = await snapshot(SQL, "INSERT INTO notes VALUES ('a', 'local', '2026-02-01');");
    await expect(store.write(local)).resolves.toBeNull();
  });

  it('a transient compare-and-swap loss during the merge loop retries and then succeeds', async () => {
    const inner = fakeInner();
    const store = createMergingSnapshotStore(inner.store, SQL);
    const base = await snapshot(SQL, "INSERT INTO notes VALUES ('a', 'one', '2026-01-01');");
    await store.write(base);
    const remote = await snapshot(
      SQL,
      "INSERT INTO notes VALUES ('a', 'one', '2026-01-01'), ('b', 'two', '2026-01-01');",
    );
    inner.externalWrite(remote);
    // The first CAS (exact path) and the first merged write both lose.
    inner.state.failWrites = 2;

    const local = await snapshot(
      SQL,
      "INSERT INTO notes VALUES ('a', 'one', '2026-01-01'), ('c', 'three', '2026-01-01');",
    );
    const written = await store.write(local);

    expect(written).not.toBeNull();
    expect(await bodiesOf(SQL, written!.bytes)).toEqual(['a:one', 'b:two', 'c:three']);
  });

  it('clear empties the inner store and resets lineage so the next write starts clean', async () => {
    const inner = fakeInner();
    const store = createMergingSnapshotStore(inner.store, SQL);
    await store.write(await snapshot(SQL, "INSERT INTO notes VALUES ('a', 'one', '2026-01-01');"));

    await store.clear();

    expect(inner.state.snapshot).toBeUndefined();
    expect(await store.read()).toBeUndefined();
    expect(store.needsReload()).toBe(false);

    const next = await snapshot(SQL, "INSERT INTO notes VALUES ('z', 'zed', '2026-01-01');");
    await expect(store.write(next)).resolves.toMatchObject({ bytes: next });
    expect(await bodiesOf(SQL, inner.state.snapshot!.bytes)).toEqual(['z:zed']);
  });

  it('a rejected inner read does not poison the operation queue', async () => {
    const inner = fakeInner();
    const store = createMergingSnapshotStore(inner.store, SQL);
    inner.state.failReads = 1;

    await expect(store.read()).rejects.toThrow('read exploded');

    const bytes = await snapshot(SQL, "INSERT INTO notes VALUES ('a', 'one', '2026-01-01');");
    await expect(store.write(bytes)).resolves.toEqual({ bytes, version: 1 });
    await expect(store.read()).resolves.toEqual({ bytes, version: 1 });
  });
});

describe('mergeSnapshots refusals', () => {
  it('corrupt snapshot bytes merge to null instead of throwing', async () => {
    const valid = await snapshot(SQL, "INSERT INTO notes VALUES ('a', 'one', '2026-01-01');");

    await expect(mergeSnapshots(SQL, null, new Uint8Array([1, 2, 3]), valid)).resolves.toBeNull();
    await expect(mergeSnapshots(SQL, null, valid, new Uint8Array([9, 9]))).resolves.toBeNull();
  });

  it('a base from a different schema refuses the merge', async () => {
    const schema = `${SCHEMA}CREATE TABLE extra (id TEXT);`;
    const base = await snapshot(SQL, '', schema);
    const local = await snapshot(SQL, "INSERT INTO notes VALUES ('a', 'one', '2026-01-01');");
    const remote = await snapshot(SQL, "INSERT INTO notes VALUES ('b', 'two', '2026-01-01');");

    await expect(mergeSnapshots(SQL, base, local, remote)).resolves.toBeNull();
  });

  it('without an updated_at column, both-changed rows keep the local version', async () => {
    const schema = 'CREATE TABLE notes (id TEXT PRIMARY KEY, body TEXT NOT NULL);';
    const base = await snapshot(SQL, "INSERT INTO notes VALUES ('a', 'base');", schema);
    const local = await snapshot(SQL, "INSERT INTO notes VALUES ('a', 'local');", schema);
    const remote = await snapshot(SQL, "INSERT INTO notes VALUES ('a', 'remote');", schema);

    const merged = await mergeSnapshots(SQL, base, local, remote);

    expect(merged).not.toBeNull();
    expect(await bodiesOf(SQL, merged!)).toEqual(['a:local']);
  });
});

describe('mergeSnapshots sync_state downgrade watermarks', () => {
  const SYNC_SCHEMA =
    'CREATE TABLE sync_state (key TEXT PRIMARY KEY, value_json TEXT NOT NULL, updated_at TEXT NOT NULL);';

  function readStateJson(bytes: Uint8Array, key: string): Record<string, unknown> | null {
    const db = new SQL.Database(bytes);
    const value = db.exec(`SELECT value_json FROM sync_state WHERE key = '${key}'`)[0]
      ?.values[0]?.[0];
    db.close();
    return value === undefined ? null : (JSON.parse(String(value)) as Record<string, unknown>);
  }

  it('does not let a stale tab nextHlc write clobber sealed or lastKeyNo in state:<account>', async () => {
    const base = await snapshot(
      SQL,
      `INSERT INTO sync_state VALUES ('state:acct-1', '{"cursor":0,"generation":0,"clock":"0001"}', '2026-01-01T00:00:00.000Z');`,
      SYNC_SCHEMA,
    );
    const remote = await snapshot(
      SQL,
      `INSERT INTO sync_state VALUES ('state:acct-1', '{"cursor":4,"generation":0,"clock":"0001","sealed":true,"lastKeyNo":2}', '2026-01-01T00:01:00.000Z');`,
      SYNC_SCHEMA,
    );
    // Stale tab advances clock at a later timestamp without sealed/lastKeyNo.
    const local = await snapshot(
      SQL,
      `INSERT INTO sync_state VALUES ('state:acct-1', '{"cursor":0,"generation":0,"clock":"0002"}', '2026-01-01T00:02:00.000Z');`,
      SYNC_SCHEMA,
    );

    const merged = await mergeSnapshots(SQL, base, local, remote);
    expect(merged).not.toBeNull();
    expect(readStateJson(merged!, 'state:acct-1')).toMatchObject({
      clock: '0002',
      sealed: true,
      lastKeyNo: 2,
    });
  });

  it('merges seal:<account> watermarks monotonically even when the lower tab has a newer timestamp', async () => {
    const base = await snapshot(SQL, '', SYNC_SCHEMA);
    const remote = await snapshot(
      SQL,
      `INSERT INTO sync_state VALUES ('seal:acct-1', '{"sealed":true,"lastKeyNo":3}', '2026-01-01T00:01:00.000Z');`,
      SYNC_SCHEMA,
    );
    const local = await snapshot(
      SQL,
      `INSERT INTO sync_state VALUES ('seal:acct-1', '{"sealed":false,"lastKeyNo":1}', '2026-01-01T00:02:00.000Z');`,
      SYNC_SCHEMA,
    );

    const merged = await mergeSnapshots(SQL, base, local, remote);
    expect(merged).not.toBeNull();
    expect(readStateJson(merged!, 'seal:acct-1')).toEqual({ sealed: true, lastKeyNo: 3 });
  });

  it('never deletes a seal:<account> watermark row during merge', async () => {
    const base = await snapshot(
      SQL,
      `INSERT INTO sync_state VALUES ('seal:acct-1', '{"sealed":true,"lastKeyNo":1}', '2026-01-01T00:00:00.000Z');`,
      SYNC_SCHEMA,
    );
    const remote = await snapshot(
      SQL,
      `INSERT INTO sync_state VALUES ('seal:acct-1', '{"sealed":true,"lastKeyNo":2}', '2026-01-01T00:01:00.000Z');`,
      SYNC_SCHEMA,
    );
    const local = await snapshot(SQL, '', SYNC_SCHEMA);

    const merged = await mergeSnapshots(SQL, base, local, remote);
    expect(merged).not.toBeNull();
    expect(readStateJson(merged!, 'seal:acct-1')).toEqual({ sealed: true, lastKeyNo: 2 });
  });
});

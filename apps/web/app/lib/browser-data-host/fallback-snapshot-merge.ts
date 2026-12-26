import {
  scrubLegacyAuth,
  upgradeStoredDatabase,
  type PersistedBytesStore,
  type PersistedSnapshot,
  type PersistentDatabaseMigrations,
} from '@app/db/browser';
import type { Database, SqlJsStatic, SqlValue } from 'sql.js';

/**
 * The IndexedDB fallback (no OPFS sync access or Web Locks) keeps one sql.js working copy
 * per tab and persists whole snapshots with compare-and-swap. When two tabs write before
 * either hears the other, the second compare-and-swap fails and, without a merge, that
 * tab's own rows are thrown away (edge case D11, follow-up FU13).
 *
 * This store wraps the byte store with a three-way merge: the rows this tab changed since
 * the snapshot its working copy came from (the base) are replayed onto the newer snapshot,
 * by primary key. The session's version numbers are this store's own, so after a merged
 * write the next `read` reports a new version and the session swaps in the merged bytes.
 */
export interface MergingSnapshotStore extends PersistedBytesStore {
  /** True after a merged write until the session reloads the merged snapshot. */
  readonly needsReload: () => boolean;
}

interface Lineage {
  /** The snapshot the session's working copy derives from; null before anything was stored. */
  readonly bytes: Uint8Array | null;
  /** The store version this tab last reconciled with. */
  readonly storeVersion: number;
  /** True when the store held exactly `bytes` at `storeVersion`. */
  readonly exact: boolean;
}

const MERGE_ATTEMPTS = 3;

export function createMergingSnapshotStore(
  inner: PersistedBytesStore,
  sqlModule: SqlJsStatic,
  migrations?: PersistentDatabaseMigrations,
): MergingSnapshotStore {
  let lineage: Lineage = { bytes: null, storeVersion: 0, exact: true };
  let view = 0;
  // One operation at a time, so a sync's read cannot interleave with a flush's write.
  let queue: Promise<unknown> = Promise.resolve();
  const exclusive = <T>(operation: () => Promise<T>): Promise<T> => {
    const run = queue.then(operation, operation);
    queue = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  };

  const accept = (next: Lineage, bytes: Uint8Array): PersistedSnapshot => {
    lineage = next;
    view += 1;
    return { bytes, version: view };
  };

  return {
    needsReload: () => !lineage.exact,
    read: () =>
      exclusive(async () => {
        const latest = await inner.read();
        if (latest === undefined) {
          lineage = { bytes: null, storeVersion: 0, exact: true };
          return undefined;
        }
        if (lineage.exact && lineage.storeVersion === latest.version && lineage.bytes !== null) {
          return { bytes: latest.bytes, version: view };
        }
        return accept(
          { bytes: latest.bytes, storeVersion: latest.version, exact: true },
          latest.bytes,
        );
      }),
    write: (bytes) =>
      exclusive(async () => {
        if (lineage.exact) {
          const committed = await inner.write(bytes, lineage.storeVersion);
          if (committed !== null) {
            return accept({ bytes, storeVersion: committed.version, exact: true }, bytes);
          }
        }
        for (let attempt = 0; attempt < MERGE_ATTEMPTS; attempt += 1) {
          const latest = await inner.read();
          if (latest === undefined) {
            const committed = await inner.write(bytes, 0);
            if (committed === null) continue;
            return accept({ bytes, storeVersion: committed.version, exact: true }, bytes);
          }
          const merged = await mergeSnapshots(
            sqlModule,
            lineage.bytes,
            bytes,
            latest.bytes,
            migrations,
          );
          // Not mergeable (schema drift, a broken reference): the session's own reload path runs.
          if (merged === null) return null;
          const committed = await inner.write(merged, latest.version);
          if (committed === null) continue;
          // The working copy still lacks the other tab's rows; its next read swaps them in.
          return accept({ bytes, storeVersion: committed.version, exact: false }, merged);
        }
        return null;
      }),
    clear: () =>
      exclusive(async () => {
        await inner.clear();
        lineage = { bytes: null, storeVersion: 0, exact: true };
      }),
  };
}

/**
 * Replays the rows `local` changed since `base` onto `remote` and returns the merged bytes,
 * or null when the snapshots cannot be merged safely. Row-level: a row both sides changed
 * keeps the newer `updated_at` when the table has one, and the local row otherwise.
 */
export function mergeSnapshots(
  sqlModule: SqlJsStatic,
  baseBytes: Uint8Array | null,
  localBytes: Uint8Array,
  remoteBytes: Uint8Array,
  migrations?: PersistentDatabaseMigrations,
): Promise<Uint8Array | null> {
  const opened: Database[] = [];
  const open = (bytes: Uint8Array): Database => {
    const db = new sqlModule.Database(bytes);
    opened.push(db);
    return db;
  };
  return Promise.resolve()
    .then(() =>
      mergeInto(
        baseBytes === null ? null : open(baseBytes),
        open(localBytes),
        open(remoteBytes),
        migrations,
      ),
    )
    .catch(() => null)
    .finally(() => {
      for (const db of opened) db.close();
    });
}

function mergeInto(
  base: Database | null,
  local: Database,
  remote: Database,
  migrations?: PersistentDatabaseMigrations,
): Uint8Array | null {
  const localSchema = schemaOf(local);
  // Both the lineage base and a competing write from a still-open older tab
  // may predate the upgrade. Only migrate temporary handles, and refuse any
  // drift the bundled migrations cannot reconcile.
  for (const snapshot of [base, remote]) {
    if (snapshot === null || schemaOf(snapshot) === localSchema) continue;
    if (migrations === undefined) return null;
    upgradeStoredDatabase(snapshot, migrations);
    if (schemaOf(snapshot) !== localSchema) return null;
  }

  remote.run('PRAGMA foreign_keys = OFF');
  remote.run('BEGIN');
  let committed = false;
  try {
    for (const table of tablesOf(local)) mergeTable(table, base, local, remote);
    const broken = remote.exec('PRAGMA foreign_key_check');
    if (broken.length > 0 && broken[0]!.values.length > 0) return null;
    remote.run('COMMIT');
    committed = true;
  } finally {
    if (!committed) remote.run('ROLLBACK');
  }
  remote.run('PRAGMA foreign_keys = ON');
  scrubLegacyAuth(remote);
  return remote.export();
}

function schemaOf(db: Database): string {
  const result = db.exec(
    "SELECT type, name, sql FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' ORDER BY type, name",
  );
  return JSON.stringify(result[0]?.values ?? []);
}

function tablesOf(db: Database): string[] {
  const result = db.exec(
    "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name",
  );
  return (result[0]?.values ?? []).map((row) => String(row[0]));
}

function quote(identifier: string): string {
  return `"${identifier.replaceAll('"', '""')}"`;
}

interface TableShape {
  readonly columns: readonly string[];
  /** Column expressions that identify a row: the declared primary key, else the rowid. */
  readonly key: readonly string[];
  readonly updatedAt: number;
}

function shapeOf(db: Database, table: string): TableShape {
  const info = db.exec(`PRAGMA table_info(${quote(table)})`)[0]?.values ?? [];
  const columns = info.map((row) => String(row[1]));
  const key = info
    .filter((row) => Number(row[5]) > 0)
    .sort((left, right) => Number(left[5]) - Number(right[5]))
    .map((row) => quote(String(row[1])));
  return {
    columns,
    key: key.length > 0 ? key : ['rowid'],
    updatedAt: columns.indexOf('updated_at'),
  };
}

interface Row {
  readonly key: readonly SqlValue[];
  readonly values: readonly SqlValue[];
  readonly fingerprint: string;
}

function fingerprint(values: readonly SqlValue[]): string {
  return JSON.stringify(values, (_name, value: unknown) =>
    value instanceof Uint8Array ? { blob: Array.from(value) } : value,
  );
}

function rowsOf(db: Database, table: string, shape: TableShape): Map<string, Row> {
  const rows = new Map<string, Row>();
  const columns = shape.columns.map(quote).join(', ');
  const statement = db.prepare(`SELECT ${shape.key.join(', ')}, ${columns} FROM ${quote(table)}`);
  try {
    while (statement.step()) {
      const all = statement.get();
      const key = all.slice(0, shape.key.length);
      const values = all.slice(shape.key.length);
      rows.set(fingerprint(key), { key, values, fingerprint: fingerprint(values) });
    }
  } finally {
    statement.free();
  }
  return rows;
}

function mergeTable(table: string, base: Database | null, local: Database, remote: Database): void {
  const shape = shapeOf(local, table);
  const before = base === null ? new Map<string, Row>() : rowsOf(base, table, shape);
  const mine = rowsOf(local, table, shape);
  const where = shape.key.map((column) => `${column} = ?`).join(' AND ');

  for (const [id, row] of before) {
    if (table === 'sync_state' && isSealWatermarkKey(row.key[0])) continue;
    if (!mine.has(id)) remote.run(`DELETE FROM ${quote(table)} WHERE ${where}`, [...row.key]);
  }

  const changed = [...mine].filter(([id, row]) => before.get(id)?.fingerprint !== row.fingerprint);
  if (changed.length === 0) return;
  const theirs = rowsOf(remote, table, shape);
  const valueJsonIndex = table === 'sync_state' ? shape.columns.indexOf('value_json') : -1;
  const insert = `INSERT OR REPLACE INTO ${quote(table)} (${shape.columns.map(quote).join(', ')}) VALUES (${shape.columns.map(() => '?').join(', ')})`;
  for (const [id, row] of changed) {
    const other = theirs.get(id);
    const otherChanged = other !== undefined && other.fingerprint !== before.get(id)?.fingerprint;
    if (valueJsonIndex >= 0 && other !== undefined && isWatermarkCarrierKey(row.key[0])) {
      const merged = mergeSyncStateWatermarks(
        row,
        other,
        otherChanged && newerElsewhere(row, other, shape.updatedAt),
        valueJsonIndex,
      );
      remote.run(insert, [...merged]);
      continue;
    }
    if (otherChanged && newerElsewhere(row, other, shape.updatedAt)) continue;
    remote.run(insert, [...row.values]);
  }
}

function isSealWatermarkKey(key: SqlValue | undefined): boolean {
  return typeof key === 'string' && key.startsWith('seal:');
}

function isWatermarkCarrierKey(key: SqlValue | undefined): boolean {
  return typeof key === 'string' && (key.startsWith('seal:') || key.startsWith('state:'));
}

function parseSyncStateJson(value: SqlValue | undefined): Record<string, unknown> | null {
  if (typeof value !== 'string') return null;
  const parsed: unknown = JSON.parse(value);
  return typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)
    ? (parsed as Record<string, unknown>)
    : null;
}

/**
 * Downgrade watermarks (`sealed`, `lastKeyNo`) are strictly monotonic across tabs: a stale tab's
 * later `updated_at` (for example from `nextHlc`) must never clear `sealed` or lower `lastKeyNo`.
 */
function mergeSyncStateWatermarks(
  mine: Row,
  theirs: Row,
  theirsWins: boolean,
  valueJsonIndex: number,
): readonly SqlValue[] {
  const winner = theirsWins ? theirs : mine;
  const mineJson = parseSyncStateJson(mine.values[valueJsonIndex]);
  const theirsJson = parseSyncStateJson(theirs.values[valueJsonIndex]);
  const winnerJson = theirsWins ? theirsJson : mineJson;
  if (winnerJson === null) return winner.values;

  const sealed = mineJson?.sealed === true || theirsJson?.sealed === true;
  const mineKeyNo = typeof mineJson?.lastKeyNo === 'number' ? mineJson.lastKeyNo : 0;
  const theirsKeyNo = typeof theirsJson?.lastKeyNo === 'number' ? theirsJson.lastKeyNo : 0;
  const lastKeyNo = Math.max(mineKeyNo, theirsKeyNo);

  const merged: Record<string, unknown> = { ...winnerJson };
  if (sealed) merged.sealed = true;
  if (lastKeyNo > 0) merged.lastKeyNo = lastKeyNo;

  const next = [...winner.values];
  next[valueJsonIndex] = JSON.stringify(merged);
  return next;
}

/** Both tabs changed one row: the other tab's wins only when it is stamped later. */
function newerElsewhere(mine: Row, theirs: Row, updatedAt: number): boolean {
  if (updatedAt < 0) return false;
  const mineAt = mine.values[updatedAt];
  const theirsAt = theirs.values[updatedAt];
  if (typeof mineAt !== typeof theirsAt || mineAt === null || theirsAt === null) return false;
  return (theirsAt as string | number) > (mineAt as string | number);
}

import type { Database, SqlJsStatic } from 'sql.js';
import { createDrizzleFromSqlJs } from './client.js';
import { initializeAuth, type AuthSessionStore } from './sync/account.js';
import type { AppDrizzleDb } from './adapter.js';
import {
  migrateDatabaseFromBundled,
  type BundledMigrationFile,
  type BundledMigrationJournal,
} from './bundled-migrations.js';
import { recountStoredUnreadOnce } from './library-unread.js';
import { mergeUncommittedProgress } from './merge-uncommitted-progress.js';
import type { PersistedBytesStore } from './persisted-bytes-store.js';
import { backfillSingleLanguageChapters } from './single-language-chapters.js';

export interface PersistentDatabaseMigrations {
  readonly journal: BundledMigrationJournal;
  readonly files: readonly BundledMigrationFile[];
}

/** Clean an old browser image before handing it to a Worker/utility or
 * re-exporting a merged image. No token ever leaves the old SQLite handle. */
export function scrubLegacyAuth(raw: Database): boolean {
  if (!raw.exec("SELECT 1 FROM sqlite_master WHERE type='table' AND name='sync_state'").length)
    return false;
  if (!raw.exec("SELECT 1 FROM sync_state WHERE key='auth'").length) return false;
  raw.run('PRAGMA secure_delete=ON');
  raw.run("DELETE FROM sync_state WHERE key IN ('auth','account','active-auth-v2')");
  return true;
}

export async function cleanBrowserSnapshot(
  store: PersistedBytesStore,
  load: () => Promise<SqlJsStatic>,
): Promise<Uint8Array | null> {
  const snapshot = await store.read();
  if (!snapshot) return null;
  const raw = tryOpenStoredDatabase(await load(), snapshot.bytes);
  if (!raw) return snapshot.bytes;
  const cleaned = scrubLegacyAuth(raw);
  const bytes = cleaned ? raw.export() : snapshot.bytes;
  raw.close();
  if (cleaned && !(await store.write(bytes, snapshot.version)))
    throw new Error('The browser snapshot changed during migration.');
  return bytes;
}

export interface OpenPersistentDatabaseInput {
  readonly authStore?: AuthSessionStore;
  readonly store: PersistedBytesStore;
  readonly sqlModule: SqlJsStatic;
  readonly migrations: PersistentDatabaseMigrations;
  /**
   * Called after every write statement, synchronously. Used to schedule a
   * debounced flush so durability never depends on unload callbacks alone.
   */
  readonly onMutation?: () => void;
}

export type FlushResult = { readonly status: 'saved' | 'reloaded' | 'unchanged' };

export interface PersistentDatabase {
  /**
   * Current Drizzle handle. Re-read this property after `syncFromStore()`;
   * a reload replaces the handle and the old one is closed.
   */
  readonly db: AppDrizzleDb;
  /** Current raw handle; same replacement rule as `db`. */
  readonly raw: Database;
  /** True when stored bytes were unreadable and a fresh database was started. */
  readonly quarantinedBytes: boolean;
  /** Persists the current bytes when the store version still matches the loaded one. */
  flush: () => Promise<FlushResult>;
  /** Reloads the working copy from the store, replacing `db`/`raw`. */
  syncFromStore: () => Promise<void>;
  close: () => void;
}

function openFreshDatabase(
  sqlModule: SqlJsStatic,
  migrations: PersistentDatabaseMigrations,
): Database {
  const raw = new sqlModule.Database();
  migrateDatabaseFromBundled(raw, migrations.journal, migrations.files);
  return raw;
}

function tryOpenStoredDatabase(sqlModule: SqlJsStatic, bytes: Uint8Array): Database | null {
  try {
    const raw = new sqlModule.Database(bytes);
    // A readable SQLite file answers a schema query; random bytes do not.
    raw.exec('SELECT name FROM sqlite_master LIMIT 1');
    return raw;
  } catch {
    return null;
  }
}

/**
 * Additive web-only repair for stored snapshots whose migration ledger recorded
 * a migration without the matching schema change. The normal runner is still the
 * source of truth; this only recovers a known nullable column and is safe to run
 * on every open because it checks the live table definition first.
 */
function ensureKnownWebSchemaRepairs(raw: Database, onMutation?: () => void): void {
  const table = raw.exec(
    "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'chapter_pages'",
  );
  if ((table[0]?.values.length ?? 0) === 0) return;
  const columnsResult = raw.exec('PRAGMA table_info(chapter_pages)');
  const columns = new Set((columnsResult[0]?.values ?? []).map((row) => String(row[1])));
  if (!columns.has('image_referer')) {
    // Match 0019's quoting: the fallback merge compares sqlite_master.sql.
    raw.run('ALTER TABLE `chapter_pages` ADD COLUMN `image_referer` text');
    // DDL alone does not fire SQLite's update hook. Unlike a normal migration,
    // this repair has no ledger insert to trigger the worker/fallback flush.
    onMutation?.();
  }
}

export function upgradeStoredDatabase(
  raw: Database,
  migrations: PersistentDatabaseMigrations,
  onMutation?: () => void,
): void {
  migrateDatabaseFromBundled(raw, migrations.journal, migrations.files);
  ensureKnownWebSchemaRepairs(raw, onMutation);
}

/**
 * Opens a `sql.js` database backed by a compare-and-swap byte store.
 *
 * The in-memory database is the working copy. `flush` is the durability point:
 * it refuses to overwrite when another writer advanced the store first and
 * reports `reloaded` instead, so callers can rebuild their handles.
 */
export async function openPersistentDatabase(
  input: OpenPersistentDatabaseInput,
): Promise<PersistentDatabase> {
  const { store, sqlModule, migrations, onMutation } = input;

  /**
   * A stored-bytes open needs the update hook and `PRAGMA foreign_keys`
   * re-established, or later writes run without FK enforcement and without
   * scheduling durable flushes. `sql.js` >=1.15.2 `export()` snapshots through
   * SQLite's backup API and keeps the connection open, preserving both, so a
   * flush no longer re-runs this.
   */
  const enforceConnectionInvariants = (rawDb: Database): void => {
    rawDb.run('PRAGMA foreign_keys = ON');
    if (onMutation !== undefined) {
      rawDb.updateHook(() => {
        onMutation();
      });
    }
  };

  const stored = await store.read();
  let baseVersion = stored?.version ?? 0;
  let quarantinedBytes = false;
  let raw = stored ? tryOpenStoredDatabase(sqlModule, stored.bytes) : null;
  const openedStoredSnapshot = raw !== null;

  if (stored && raw === null) {
    quarantinedBytes = true;
    await store.clear();
    baseVersion = 0;
  }

  raw ??= openFreshDatabase(sqlModule, migrations);
  enforceConnectionInvariants(raw);
  if (openedStoredSnapshot) {
    upgradeStoredDatabase(raw, migrations, onMutation);
  }
  // Retired handles stay open for one further sync so a fetch that captured the
  // previous handle usually finishes. A consumer that outlives two syncs can
  // still be closed under it: the buffer keeps memory bounded to one generation.
  const retired: Database[] = [];
  let closed = false;
  const session = {
    raw,
    db: createDrizzleFromSqlJs(raw),
    quarantinedBytes,
    flush: async (): Promise<FlushResult> => {
      // sql.js >=1.15.2 `export()` snapshots through SQLite's backup API and keeps
      // the connection open, so registered functions, the update hook and PRAGMAs
      // survive it; nothing needs re-establishing here.
      const bytes = session.raw.export();
      const committed = await store.write(bytes, baseVersion);
      if (committed !== null) {
        baseVersion = committed.version;
        return { status: 'saved' };
      }
      // Another writer advanced first. Merge the local uncommitted progress rows
      // into its snapshot instead of dropping them, then retry once against the
      // version we just observed.
      const latest = await store.read();
      if (latest === undefined) {
        return { status: 'reloaded' };
      }
      const merged = mergeUncommittedProgress(latest.bytes, session.raw, sqlModule);
      if (merged === null) {
        return { status: 'reloaded' };
      }
      const retried = await store.write(merged, latest.version);
      if (retried === null) {
        return { status: 'reloaded' };
      }
      baseVersion = retried.version;
      return { status: 'reloaded' };
    },
    syncFromStore: async (): Promise<void> => {
      if (closed) return;
      const latest = await store.read();
      // The session may have been closed while `read` was in flight; swapping
      // a fresh handle into it would revive a database nothing owns.
      if (closed) return;
      if (latest === undefined) return;
      // Nothing changed since the last load; re-swapping would retire a handle
      // for no reason and burn the one-generation buffer.
      if (latest.version === baseVersion) return;
      const next = tryOpenStoredDatabase(sqlModule, latest.bytes);
      if (next === null) return;
      enforceConnectionInvariants(next);
      upgradeStoredDatabase(next, migrations, onMutation);
      retired.push(session.raw);
      if (retired.length > 1) {
        retired.shift()?.close();
      }
      session.raw = next;
      session.db = createDrizzleFromSqlJs(next);
      baseVersion = latest.version;
      if (input.authStore) await initializeAuth(session.db, input.authStore);
    },
    close: () => {
      if (closed) return;
      closed = true;
      session.raw.close();
      for (const handle of retired) {
        handle.close();
      }
      retired.length = 0;
    },
  };

  if (input.authStore) {
    raw.run('PRAGMA secure_delete = ON');
    const legacy = raw.exec("SELECT 1 FROM sync_state WHERE key='auth'").length > 0;
    await initializeAuth(session.db, input.authStore);
    if (legacy) await session.flush();
  }
  if (openedStoredSnapshot) {
    backfillSingleLanguageChapters(session.db);
    recountStoredUnreadOnce(session.db);
  }
  return session;
}

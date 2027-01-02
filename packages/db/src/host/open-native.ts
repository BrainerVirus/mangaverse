import { BetterSQLiteSession } from 'drizzle-orm/better-sqlite3/session';
import { readMigrationFiles } from 'drizzle-orm/migrator';
import { createTableRelationsHelpers, extractTablesRelationalConfig } from 'drizzle-orm/relations';
import { BaseSQLiteDatabase, SQLiteSyncDialect } from 'drizzle-orm/sqlite-core';
import type { AppDrizzleDb } from '../adapter.js';
import { getMigrationsFolder } from '../migrations-folder.js';
import { schema as appSchema, type AppSchema } from '../schema.js';
import { createSqlFunctions } from '../sqlite-functions.js';
import { NodeSqliteClient } from './node-sqlite-client.js';

export interface NativeDatabase {
  readonly db: AppDrizzleDb;
  readonly client: NodeSqliteClient;
  close(): void;
}

/** Durability and safety pragmas the host chooses explicitly: driver defaults differ (ADR 0001). */
export const NATIVE_PRAGMAS = {
  journal_mode: 'wal',
  foreign_keys: 1,
  synchronous: 1, // NORMAL: WAL keeps commits atomic; a power cut can lose only the last ones.
  busy_timeout: 5000, // node:sqlite defaults to 0; wait briefly instead of failing on transient WAL contention.
  secure_delete: 1, // Zero freed pages on delete/update so purged auth/sync metadata does not linger on disk.
} as const;

function drizzleOver(client: NodeSqliteClient): AppDrizzleDb {
  const dialect = new SQLiteSyncDialect();
  const tables = extractTablesRelationalConfig(appSchema, createTableRelationsHelpers);
  const schema = {
    fullSchema: appSchema,
    schema: tables.tables,
    tableNamesMap: tables.tableNamesMap,
  };
  // The session only calls prepare/exec/transaction, which the client provides on node:sqlite;
  // `better-sqlite3` itself is never loaded.
  const session = new BetterSQLiteSession(client as never, dialect, schema as never, {});
  return new BaseSQLiteDatabase<'sync', unknown, AppSchema>(
    'sync',
    dialect,
    session as never,
    schema as never,
  );
}

/** Applies the bundled migrations; a rerun applies nothing. */
function migrateNative(db: AppDrizzleDb, migrationsFolder: string): void {
  const migrations = readMigrationFiles({ migrationsFolder });
  const { dialect, session } = db as unknown as {
    dialect: SQLiteSyncDialect;
    session: Parameters<SQLiteSyncDialect['migrate']>[1];
  };
  dialect.migrate(migrations, session, { migrationsFolder });
}

/**
 * Opens (or creates) a native database at `path` with the host PRAGMAs, migrated to latest.
 * `migrationsFolder` exists for the release proofs, which open a profile with an older
 * journal to replay what a previous binary's migrator does; production never passes it.
 */
export function openNativeDatabase(
  path: string,
  options: { readonly migrationsFolder?: string } = {},
): NativeDatabase {
  const client = new NodeSqliteClient(path);
  client.exec(`PRAGMA journal_mode = ${NATIVE_PRAGMAS.journal_mode}`);
  client.exec(`PRAGMA foreign_keys = ${NATIVE_PRAGMAS.foreign_keys}`);
  client.exec(`PRAGMA synchronous = ${NATIVE_PRAGMAS.synchronous}`);
  client.exec(`PRAGMA busy_timeout = ${NATIVE_PRAGMAS.busy_timeout}`);
  client.exec(`PRAGMA secure_delete = ${NATIVE_PRAGMAS.secure_delete}`);
  for (const [name, fn] of Object.entries(createSqlFunctions())) {
    client.database.function(name, { deterministic: true }, fn as never);
  }
  const db = drizzleOver(client);
  migrateNative(db, options.migrationsFolder ?? getMigrationsFolder());
  return { db, client, close: () => client.close() };
}

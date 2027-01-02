import type { AppDrizzleDb } from './adapter.js';

/**
 * Runs `fn` inside a synchronous `BEGIN IMMEDIATE` SQLite transaction.
 *
 * Acquiring the write lock up front avoids `SQLITE_BUSY_SNAPSHOT` (517) on
 * read-then-write flows under WAL, which `busy_timeout` cannot retry. The
 * callback must not return a Promise; if it throws, the transaction rolls back
 * automatically.
 */
export function withTransaction<T>(db: AppDrizzleDb, fn: (tx: AppDrizzleDb) => T): T {
  return db.transaction((tx) => fn(tx as AppDrizzleDb), { behavior: 'immediate' });
}

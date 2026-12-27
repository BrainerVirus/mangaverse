import { join } from 'node:path';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';

const DATABASE = 'mangaverse.sqlite';
/** The app locks readers out for moments while it opens, recovers or closes the database. */
const BUSY_TIMEOUT_MS = 5_000;

/** Opens the profile's native database with a busy timeout and closes it when done. */
export function withDatabase<T>(
  userDataDir: string,
  run: (database: DatabaseSync) => T,
  options: { readonly readOnly?: boolean } = {},
): T {
  const database = new DatabaseSync(join(userDataDir, DATABASE), {
    ...options,
    timeout: BUSY_TIMEOUT_MS,
  });
  try {
    return run(database);
  } finally {
    database.close();
  }
}

/** Reads the profile's native database the way an outside tool would, read-only. */
export function query<T>(userDataDir: string, sql: string, ...params: SQLInputValue[]): T[] {
  return withDatabase(userDataDir, (database) => database.prepare(sql).all(...params) as T[], {
    readOnly: true,
  });
}

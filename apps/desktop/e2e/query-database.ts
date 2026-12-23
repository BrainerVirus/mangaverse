import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const DATABASE = 'mangaverse.sqlite';
/** The app locks readers out for moments while it opens, recovers or closes the database. */
const BUSY_TIMEOUT_MS = 5_000;

/** Reads the profile's native database the way an outside tool would, read-only. */
export function query<T>(userDataDir: string, sql: string): T[] {
  const database = new DatabaseSync(join(userDataDir, DATABASE), {
    readOnly: true,
    timeout: BUSY_TIMEOUT_MS,
  });
  try {
    return database.prepare(sql).all() as T[];
  } finally {
    database.close();
  }
}

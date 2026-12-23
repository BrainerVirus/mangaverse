import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { query } from './query-database.js';

const LOCK_MS = 500;

// Another process, because a read that waits for the lock blocks this one. WAL readers only
// meet a lock while the app opens, recovers or closes the database; exclusive mode holds it.
const HOLD_LOCK = `
  const { DatabaseSync } = require('node:sqlite');
  const database = new DatabaseSync(process.argv[1]);
  database.exec('PRAGMA journal_mode = wal; CREATE TABLE item (name TEXT)');
  database.close();
  const holder = new DatabaseSync(process.argv[1]);
  holder.exec("PRAGMA locking_mode = exclusive; INSERT INTO item VALUES ('kept')");
  process.stdout.write('locked');
  setTimeout(() => holder.close(), ${LOCK_MS});
`;

test('Given another process holds the database lock, When a spec queries it, Then the read waits for the lock', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'mangaverse-query-'));
  const holder = spawn(process.execPath, ['-e', HOLD_LOCK, join(directory, 'mangaverse.sqlite')], {
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  const exited = once(holder, 'exit');
  try {
    await once(holder.stdout, 'data');
    expect(query(directory, 'SELECT name FROM item')).toEqual([{ name: 'kept' }]);
  } finally {
    await exited;
    rmSync(directory, { recursive: true, force: true });
  }
});

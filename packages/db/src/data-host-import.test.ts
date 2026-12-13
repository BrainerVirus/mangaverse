import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readMigrationFiles } from 'drizzle-orm/migrator';
import initSqlJs from 'sql.js';
import { afterEach, describe, expect, it } from 'vitest';
import { migrateDatabaseFromBundled } from './bundled-migrations.js';
import { createDataHostClient } from './data-host-client.js';
import { DATA_HOST_ERROR } from './data-host-protocol.js';
import { getMigrationsFolder } from './migrations-folder.js';
import { importMarkerPath } from './host/import-snapshot.js';
import { createDataHost } from './host/serve.js';
import {
  createLibraryCategory,
  getAppSetting,
  getCacheEntryById,
  listLibraryCategories,
} from './routed.gen.js';

// The import-snapshot suite under src/host/ drives the same native host, but builds its
// renderer fixture through the sql.js-local repositories, so the host-routed config
// cannot run it. This file builds the snapshot with raw tables instead and drives the
// real data host over a MessageChannel in both configs: what is asserted here is the
// native side — a verified file on disk, a marker beside it, and rows served from it.

const cleanups: (() => void)[] = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0).reverse()) cleanup();
});

function scratch(): string {
  const directory = mkdtempSync(join(tmpdir(), 'mangaverse-host-import-'));
  cleanups.push(() =>
    rmSync(directory, { recursive: true, force: true, maxRetries: 20, retryDelay: 25 }),
  );
  return directory;
}

function host(directory: string) {
  const dataHost = createDataHost({ databasePath: join(directory, 'library.sqlite') });
  const { port1, port2 } = new MessageChannel();
  dataHost.attach({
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
    dataHost.close();
    port1.close();
    port2.close();
  });
  return { client };
}

/** A renderer snapshot the way the web build makes one: sql.js plus the bundled migrator. */
async function rendererSnapshot(withCache = false): Promise<Uint8Array> {
  const SQL = await initSqlJs();
  const raw = new SQL.Database();
  const folder = getMigrationsFolder();
  const journal = JSON.parse(readFileSync(join(folder, 'meta/_journal.json'), 'utf8'));
  const hashes = readMigrationFiles({ migrationsFolder: folder }).map((m) => m.hash);
  migrateDatabaseFromBundled(
    raw,
    journal,
    journal.entries.map((entry: { tag: string }, index: number) => ({
      tag: entry.tag,
      sql: readFileSync(join(folder, `${entry.tag}.sql`), 'utf8'),
      hash: hashes[index]!,
    })),
  );
  raw.run(
    `INSERT INTO manga_identities
       (id, canonical_title, status, content_rating, merged, default_provider_mapping_id, created_at, updated_at)
     VALUES ('manga-imported', 'Imported Title', 'ongoing', 'safe', 0, 'mapping-1',
             '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z')`,
  );
  raw.run("INSERT INTO categories (id, name) VALUES ('cat-imported', 'Imported category')");
  raw.run(
    "INSERT INTO app_settings (key, value_json, updated_at) VALUES ('onboarding', '{\"completed\":true}', '2026-01-01T00:00:00.000Z')",
  );
  if (withCache) {
    raw.run(
      `INSERT INTO cache_entries (id, provider_id, manga_id, cache_kind, byte_size, last_access_at, blob_key)
       VALUES ('cover-1', 'mangadex', 'manga-imported', 'cover', 4, '2026-01-01T00:00:00.000Z', 'cover:mangadex:manga-imported')`,
    );
  }
  const bytes = raw.export();
  raw.close();
  return bytes;
}

describe('data host snapshot import', () => {
  it('imports a renderer snapshot once into native sqlite and then serves it', async () => {
    const snapshot = await rendererSnapshot();
    const original = Uint8Array.from(snapshot);
    const directory = scratch();
    const { client } = host(directory);

    expect(await client.status()).toEqual({
      ok: true,
      value: { open: false, nativeExists: false },
    });
    const opened = await client.open(snapshot);
    if (!opened.ok) throw new Error(opened.error.message);
    const report = opened.value.imported;
    expect(report?.tables).toMatchObject({
      manga_identities: 1,
      categories: 1,
      app_settings: 1,
    });
    expect(report?.totalRows).toBeGreaterThanOrEqual(3);
    expect(report?.checksum).toMatch(/^[0-9a-f]{64}$/);
    expect(snapshot).toEqual(original);

    // The native file and its import marker are on disk, and rows are served from them.
    expect(existsSync(join(directory, 'library.sqlite'))).toBe(true);
    const marker = JSON.parse(
      readFileSync(importMarkerPath(join(directory, 'library.sqlite')), 'utf8'),
    );
    expect(marker).toMatchObject({ version: 1, totalRows: report?.totalRows });
    expect((await listLibraryCategories(client.handle)).map((c) => c.name)).toEqual([
      'Imported category',
    ]);
    expect(await getAppSetting(client.handle, 'onboarding')).toEqual({ completed: true });

    // Writing through the host lands in the native database.
    await createLibraryCategory(client.handle, { name: 'Written natively' });
  }, 30_000);

  it('never re-imports over an existing native database', async () => {
    const directory = scratch();
    const first = host(directory);
    const opened = await first.client.open(await rendererSnapshot());
    expect(opened.ok && opened.value.imported?.tables.categories).toBe(1);
    await createLibraryCategory(first.client.handle, { name: 'Written natively' });

    const second = host(directory);
    expect(await second.client.status()).toEqual({
      ok: true,
      value: { open: false, nativeExists: true },
    });
    const reopened = await second.client.open(await rendererSnapshot());
    expect(reopened).toEqual({ ok: true, value: { imported: null } });
    // The snapshot was not imported a second time: no duplicate category, native row kept.
    expect(
      (await listLibraryCategories(second.client.handle))
        .map((c) => c.name)
        .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)),
    ).toEqual(['Imported category', 'Written natively']);
  }, 30_000);

  it('refuses a non-sqlite snapshot with a typed error and imports nothing', async () => {
    const directory = scratch();
    const { client } = host(directory);
    const garbage = new TextEncoder().encode('this is not an SQLite file');

    const failed = await client.open(garbage);
    expect(failed).toMatchObject({ ok: false, error: { code: DATA_HOST_ERROR.importFailed } });
    expect(existsSync(join(directory, 'library.sqlite'))).toBe(false);
    expect(await client.status()).toEqual({
      ok: true,
      value: { open: false, nativeExists: false },
    });

    // A later attempt with a real snapshot still imports.
    const retried = await client.open(await rendererSnapshot());
    expect(retried.ok && retried.value.imported?.tables.categories).toBe(1);
  }, 30_000);

  it('rewrites cache blob pointers as part of the verified native import', async () => {
    const directory = scratch();
    const { client } = host(directory);
    const opened = await client.open(await rendererSnapshot(true), [
      { id: 'cover-1', blobKey: 'page:mangadex:manga-imported' },
    ]);
    expect(opened.ok && opened.value.imported?.tables.cache_entries).toBe(1);
    expect((await getCacheEntryById(client.handle, 'cover-1'))?.blobKey).toBe(
      'page:mangadex:manga-imported',
    );
  }, 30_000);
});

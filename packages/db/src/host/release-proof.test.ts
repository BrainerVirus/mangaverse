// S20 release proof, schema level: a profile created by a previous binary (journal stopped at
// 0012, before S8/S14b) is opened by this build's data host, and a profile this build migrated
// to 0015 is opened again by the previous binary's migrator and query shapes.
//
// "Previous binary" here is not a checkout of an old commit. The native migrator is the same
// code since #286 (`open-native.ts`), so it runs with a migrations folder truncated to the
// pre-S8 journal, which is what an older app bundle ships. Old repository behaviour is
// replayed from frozen copies of the pre-S8 query shapes and validator (5908292f^), cited
// inline; anything beyond those shapes is not claimed.
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { afterEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import {
  toChapterId,
  toMangaId,
  toProviderMappingId,
  validateBackupDocument,
  type AppSettings,
} from '@app/shared';
import { createDataHostClient, type DataHostClient } from '../data-host-client.js';
import { getMigrationsFolder } from '../migrations-folder.js';
import {
  applyBackupRestore,
  exportBackupDocumentV1,
  getAppSettings,
  getChapter,
  getProviderSettingsRecord,
  listChapterReadStatesForManga,
  listChapterWindow,
  listLibraryEntries,
  upsertAppSettings,
  upsertChapterMetadata,
} from '../routed.gen.js';
import { openNativeDatabase } from './open-native.js';
import { createDataHost } from './serve.js';

const cleanups: (() => void)[] = [];

afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
});

const PRE_S8_LAST_IDX = 12;
const LATEST_MIGRATIONS = 20;

function scratch(prefix: string): string {
  const directory = mkdtempSync(join(tmpdir(), prefix));
  cleanups.push(() => rmSync(directory, { recursive: true, force: true }));
  return directory;
}

/** The migrations folder an app bundle built before 0013 shipped: SQL 0000..0012 + journal. */
function previousEraMigrations(): string {
  const source = getMigrationsFolder();
  const folder = join(scratch('mangaverse-pre-s8-migrations-'), 'migrations');
  mkdirSync(join(folder, 'meta'), { recursive: true });
  const journal = JSON.parse(readFileSync(join(source, 'meta/_journal.json'), 'utf8')) as {
    entries: { idx: number; tag: string }[];
  };
  const entries = journal.entries.filter((entry) => entry.idx <= PRE_S8_LAST_IDX);
  expect(entries.at(-1)?.tag).toBe('0012_sync_device_tiebreak');
  for (const entry of entries) {
    copyFileSync(join(source, `${entry.tag}.sql`), join(folder, `${entry.tag}.sql`));
  }
  writeFileSync(join(folder, 'meta/_journal.json'), JSON.stringify({ ...journal, entries }));
  return folder;
}

function withRaw<T>(
  databasePath: string,
  folder: string | undefined,
  run: (raw: DatabaseSync) => T,
) {
  const native = openNativeDatabase(
    databasePath,
    folder === undefined ? {} : { migrationsFolder: folder },
  );
  try {
    return run(native.client.database);
  } finally {
    native.close();
  }
}

const LEGACY_APP_SETTINGS = {
  explicitContent: true,
  showProviderErrors: false,
  preferredLanguages: ['en', 'pt-BR'],
  lowMemoryMode: true,
  reduceMotion: true,
  reduceTransparency: false,
  imageCacheLimitBytes: 104_857_600,
  locale: 'ja',
  dnsResolver: 'quad9',
  dnsCustomUrl: '',
};

/** A pre-S8 profile with one of each row kind the upgrade must keep. */
function seedPreviousEraProfile(raw: DatabaseSync): void {
  raw.exec(`
    INSERT INTO manga_identities
      (id, canonical_title, status, content_rating, merged, default_provider_mapping_id,
       created_at, updated_at)
    VALUES ('manga-1', 'Legacy Title', 'ongoing', 'safe', 0, 'map-1',
            '2026-10-01T00:00:00.000Z', '2026-10-01T00:00:00.000Z');
    INSERT INTO manga_provider_mappings (id, manga_id, provider_id, provider_manga_id)
    VALUES ('map-1', 'manga-1', 'mangadex', 'remote-1');
    INSERT INTO categories (id, name, sort_index, pinned) VALUES ('cat-1', 'Shelf', 0, 1);
    INSERT INTO chapters
      (id, manga_id, provider_mapping_id, provider_id, provider_chapter_id, title, chapter_index)
    VALUES
      ('ch-a', 'manga-1', 'map-1', 'mangadex', 'rel-a', 'Chapter 1', 1),
      -- The same release recorded at two numbers: the 0013 collision rule holds this one.
      ('ch-b', 'manga-1', 'map-1', 'mangadex', 'rel-a', 'Chapter 2', 2),
      -- No provider id: an unresolved legacy row.
      ('ch-c', 'manga-1', 'map-1', 'mangadex', NULL, 'Chapter 3', 3),
      ('ch-d', 'manga-1', 'map-1', 'mangadex', 'rel-d', 'Chapter 4', 4);
    INSERT INTO chapter_pages (id, chapter_id, page_index, image_url, width, height)
    VALUES ('p-a0', 'ch-a', 0, 'https://uploads.example/a0.png', 800, 1200),
           ('p-a1', 'ch-a', 1, 'https://uploads.example/a1.png', 800, 1200),
           ('p-d0', 'ch-d', 0, 'https://uploads.example/d0.png', 640, 960);
    INSERT INTO library_entries
      (id, manga_id, favorite, status, unread_count, last_read_chapter_id, progress_percent,
       added_at, updated_at)
    VALUES ('lib-1', 'manga-1', 1, 'reading', 3, 'ch-a', 25,
            '2026-10-01T00:00:00.000Z', '2026-10-02T00:00:00.000Z');
    INSERT INTO library_category_memberships (library_entry_id, category_id)
    VALUES ('lib-1', 'cat-1');
    INSERT INTO chapter_read_state
      (chapter_id, manga_id, provider_mapping_id, read_percent, last_page_index, completed,
       started_at, updated_at)
    VALUES ('ch-a', 'manga-1', 'map-1', 50, 1, 0, '2026-10-02T00:00:00.000Z',
            '2026-10-02T00:00:00.000Z'),
           ('ch-c', 'manga-1', 'map-1', 100, 7, 1, '2026-10-03T00:00:00.000Z',
            '2026-10-03T00:00:00.000Z');
    INSERT INTO reading_history (id, manga_id, chapter_id, read_at, provider_mapping_id)
    VALUES ('hist-1', 'manga-1', 'ch-a', '2026-10-02T00:00:00.000Z', 'map-1');
  `);
  raw
    .prepare("INSERT INTO app_settings (key, value_json) VALUES ('global', ?)")
    .run(JSON.stringify(LEGACY_APP_SETTINGS));
  raw
    .prepare(
      "INSERT INTO provider_settings (provider_id, label, settings_json) VALUES ('mangadex', 'MangaDex', ?)",
    )
    .run(JSON.stringify({ preferredLanguages: ['es'], nsfwAllowed: false }));
}

interface Hosted {
  readonly client: DataHostClient;
  readonly close: () => void;
}

/** This build's data host on `databasePath`, as main starts it, with one window attached. */
async function hostOn(databasePath: string): Promise<Hosted> {
  const host = createDataHost({ databasePath });
  const { port1, port2 } = new MessageChannel();
  host.attach({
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
  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    host.close();
    port1.close();
    port2.close();
  };
  cleanups.unshift(close);
  const opened = await client.open(null);
  expect(opened.ok, 'the data host opens the profile').toBe(true);
  return { client, close };
}

function all<T>(raw: DatabaseSync, sql: string): T[] {
  return raw.prepare(sql).all() as T[];
}

function schemaSnapshot(raw: DatabaseSync): string[] {
  return all<{ sql: string | null; name: string }>(
    raw,
    "SELECT name, sql FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' ORDER BY type, name",
  ).map((row) => `${row.name}:${row.sql ?? ''}`);
}

/** A profile at 0012 with representative rows, on disk, closed. */
function previousEraProfile(): { databasePath: string; previous: string } {
  const previous = previousEraMigrations();
  const databasePath = join(scratch('mangaverse-s20-'), 'mangaverse.sqlite');
  withRaw(databasePath, previous, (raw) => {
    expect(all(raw, 'SELECT hash FROM __drizzle_migrations')).toHaveLength(PRE_S8_LAST_IDX + 1);
    seedPreviousEraProfile(raw);
  });
  return { databasePath, previous };
}

// Frozen from 5908292f^:packages/shared/src/app-settings.ts — the pre-S8 validator every
// released binary up to v0.0.4-nightly.20261214.37 reads `app_settings.global` with. Its
// `getAppSettings` returns `getDefaultAppSettings()` whenever this parse fails.
const PRE_S8_LOCALE = /^[a-z]{2}(-[A-Z]{2})?$/;
const preS8AppSettings = z.object({
  explicitContent: z.boolean(),
  showProviderErrors: z.boolean(),
  preferredLanguages: z.array(z.string().regex(PRE_S8_LOCALE)).min(1),
  lowMemoryMode: z.boolean(),
  reduceMotion: z.boolean().default(false),
  reduceTransparency: z.boolean().default(false),
  imageCacheLimitBytes: z.number().min(52_428_800).max(10_737_418_240),
  locale: z.union([
    z.literal('system'),
    z.string().regex(/^[a-z]{2,3}(?:-[A-Z][a-z]{3})?(?:-(?:[A-Z]{2}|\d{3}))?$/),
  ]),
  dnsResolver: z.enum(['system', 'cloudflare', 'google', 'quad9', 'custom']).default('system'),
  dnsCustomUrl: z.string().default(''),
});
const PRE_S8_DEFAULTS = {
  explicitContent: false,
  showProviderErrors: true,
  preferredLanguages: ['en'],
  lowMemoryMode: false,
  reduceMotion: false,
  reduceTransparency: false,
  locale: 'system',
  imageCacheLimitBytes: 524_288_000,
  dnsResolver: 'system',
  dnsCustomUrl: '',
};
/** What a pre-S8 binary's `getAppSettings` returns for the stored blob. */
function preS8ReadAppSettings(raw: DatabaseSync): Record<string, unknown> {
  const row = raw.prepare("SELECT value_json AS v FROM app_settings WHERE key = 'global'").get() as
    | { v: string }
    | undefined;
  if (row === undefined) return PRE_S8_DEFAULTS;
  const parsed = preS8AppSettings.safeParse(JSON.parse(row.v));
  return parsed.success ? parsed.data : PRE_S8_DEFAULTS;
}

/**
 * Frozen from 5908292f^:packages/db/src/repositories/chapters.ts `upsertChapterMetadata`: a
 * pre-S8 binary finds the row by `(mapping, chapter_index)` with `.get()` (first match) and
 * either updates title/provider ids or inserts a row without release/language.
 */
function preS8UpsertChapter(
  raw: DatabaseSync,
  input: { id: string; index: number; providerChapterId: string; title: string },
): 'updated' | 'inserted' {
  const existing = raw
    .prepare(
      `SELECT id FROM chapters WHERE provider_mapping_id = 'map-1' AND chapter_index = ? LIMIT 1`,
    )
    .get(input.index) as { id: string } | undefined;
  const now = '2026-12-01T00:00:00.000Z';
  if (existing === undefined) {
    raw
      .prepare(
        `INSERT INTO chapters (id, manga_id, provider_mapping_id, provider_id, provider_chapter_id,
           title, chapter_index, created_at, updated_at)
         VALUES (?, 'manga-1', 'map-1', 'mangadex', ?, ?, ?, ?, ?)`,
      )
      .run(input.id, input.providerChapterId, input.title, input.index, now, now);
    return 'inserted';
  }
  raw
    .prepare(
      `UPDATE chapters SET title = ?, provider_id = 'mangadex', provider_chapter_id = ?,
         updated_at = ? WHERE id = ?`,
    )
    .run(input.title, input.providerChapterId, now, existing.id);
  return 'updated';
}

const mangaId = toMangaId('manga-1');
const mappingId = toProviderMappingId('map-1');

describe('S20 drill 1: a pre-S8 (0012) profile opened by this build', () => {
  it('Given a 0012 profile, When the data host opens it, Then every row survives with 0013/0014 defaults and integrity holds', async () => {
    const { databasePath } = previousEraProfile();
    const before = withRaw(databasePath, previousEraMigrations(), (raw) => ({
      counts: all<{ t: string; n: number }>(
        raw,
        `SELECT 'chapters' t, count(*) n FROM chapters UNION ALL
         SELECT 'chapter_pages', count(*) FROM chapter_pages UNION ALL
         SELECT 'chapter_read_state', count(*) FROM chapter_read_state UNION ALL
         SELECT 'library_entries', count(*) FROM library_entries UNION ALL
         SELECT 'library_category_memberships', count(*) FROM library_category_memberships UNION ALL
         SELECT 'reading_history', count(*) FROM reading_history UNION ALL
         SELECT 'app_settings', count(*) FROM app_settings UNION ALL
         SELECT 'provider_settings', count(*) FROM provider_settings`,
      ),
    }));

    const { client, close } = await hostOn(databasePath);
    const db = client.handle;

    // The app boots on it: library, progress, chapter windows and settings all answer.
    const library = await listLibraryEntries(db);
    expect(library).toHaveLength(1);
    expect(library[0]).toMatchObject({
      mangaId: 'manga-1',
      favorite: true,
      status: 'reading',
      lastReadChapterId: 'ch-a',
      categoryIds: ['cat-1'],
    });
    const progress = await listChapterReadStatesForManga(db, mangaId);
    expect(
      progress
        .map((state) => [state.chapterId, state.progress.readPercent, state.progress.lastPageIndex])
        .sort((left, right) => String(left[0]).localeCompare(String(right[0]))),
    ).toEqual([
      ['ch-a', 50, 1],
      ['ch-c', 100, 7],
    ]);
    const chapterA = await getChapter(db, toChapterId('ch-a'));
    expect(chapterA).toMatchObject({ releaseId: 'rel-a', language: 'und', index: 1 });
    expect(
      chapterA?.pages.map((page) => [page.index, page.image.url, page.image.locatorExpiresAt]),
    ).toEqual([
      [0, 'https://uploads.example/a0.png', undefined],
      [1, 'https://uploads.example/a1.png', undefined],
    ]);

    // S12 window: migrated `und` rows are visible under "all" and under an explicit `und`
    // selection; an explicit list without `und` filters them (the UI then shows its
    // unknown-language notice, S12), which is the only way they leave the window.
    const ids = async (languages?: readonly string[]) =>
      (
        await listChapterWindow(db, {
          mangaId,
          limit: 50,
          ...(languages === undefined ? {} : { languages }),
        })
      ).map((row) => row.id);
    expect(await ids()).toEqual(['ch-a', 'ch-b', 'ch-c', 'ch-d']);
    expect(await ids(['und'])).toEqual(['ch-a', 'ch-b', 'ch-c', 'ch-d']);
    expect(await ids(['en', 'und'])).toEqual(['ch-a', 'ch-b', 'ch-c', 'ch-d']);
    expect(await ids(['en'])).toEqual([]);

    // Legacy settings read through the S8 adapter: the old list is the `only` it meant.
    const settings = await getAppSettings(db);
    expect(settings).toMatchObject({
      contentLanguages: { kind: 'only', tags: ['en', 'pt-BR'] },
      explicitContent: true,
      locale: 'ja',
      lowMemoryMode: true,
      dnsResolver: 'quad9',
    });
    expect((await getProviderSettingsRecord(db, 'mangadex'))?.settings).toMatchObject({
      preferredLanguages: ['es'],
    });
    close();

    withRaw(databasePath, undefined, (raw) => {
      expect(all(raw, 'SELECT hash FROM __drizzle_migrations')).toHaveLength(LATEST_MIGRATIONS);
      expect(
        all(raw, 'SELECT id, release_id, language FROM chapters ORDER BY id').map((row) =>
          Object.values(row as object),
        ),
      ).toEqual([
        ['ch-a', 'rel-a', 'und'],
        ['ch-b', null, 'und'],
        ['ch-c', null, 'und'],
        ['ch-d', 'rel-d', 'und'],
      ]);
      expect(
        all<{ n: number }>(
          raw,
          'SELECT count(*) n FROM chapter_pages WHERE locator_expires_at IS NOT NULL',
        )[0]?.n,
      ).toBe(0);
      expect(all(raw, 'PRAGMA foreign_key_check')).toEqual([]);
      expect(all(raw, 'PRAGMA integrity_check')).toEqual([{ integrity_check: 'ok' }]);
      // No row was lost or added by the upgrade.
      expect(
        all<{ t: string; n: number }>(
          raw,
          `SELECT 'chapters' t, count(*) n FROM chapters UNION ALL
           SELECT 'chapter_pages', count(*) FROM chapter_pages UNION ALL
           SELECT 'chapter_read_state', count(*) FROM chapter_read_state UNION ALL
           SELECT 'library_entries', count(*) FROM library_entries UNION ALL
           SELECT 'library_category_memberships', count(*) FROM library_category_memberships UNION ALL
           SELECT 'reading_history', count(*) FROM reading_history UNION ALL
           SELECT 'app_settings', count(*) FROM app_settings UNION ALL
           SELECT 'provider_settings', count(*) FROM provider_settings`,
        ),
      ).toEqual(before.counts);
    });
  });

  it('Given an upgraded profile, When a v4 (pre-S8) backup is restored and re-exported, Then it restores as und and exports v5', async () => {
    const { databasePath } = previousEraProfile();
    const { client } = await hostOn(databasePath);
    const db = client.handle;
    const v4 = JSON.parse(
      readFileSync(
        new URL('../../../shared/src/__fixtures__/backup-v4-pre-s8.json', import.meta.url),
        'utf8',
      ),
    ) as Record<string, unknown>;
    const restored = await applyBackupRestore(db, v4);
    expect(restored).toMatchObject({ ok: true });
    const chapter = await getChapter(db, toChapterId('chapter-legacy-1'));
    expect(chapter).toMatchObject({ language: 'und', providerChapterId: 'remote-ch-1' });
    expect(chapter?.releaseId).toBeUndefined();
    expect(
      (await listChapterWindow(db, { mangaId: toMangaId('manga-legacy'), limit: 10 })).map(
        (row) => row.id,
      ),
    ).toEqual(['chapter-legacy-1']);

    // The first online refresh after the restore resolves the restored row by its raw id
    // instead of adding a second copy beside the restored progress.
    const refreshed = await upsertChapterMetadata(db, {
      mangaId: toMangaId('manga-legacy'),
      providerMappingId: toProviderMappingId('mapping-legacy'),
      providerId: 'mangadex',
      providerChapterId: 'remote-ch-1',
      language: 'en',
      title: 'Chapter 1',
      index: 1,
    });
    expect(refreshed.ok && refreshed.value).toEqual({
      chapterId: 'chapter-legacy-1',
      created: false,
    });
    expect(
      (await listChapterWindow(db, { mangaId: toMangaId('manga-legacy'), limit: 10 })).map(
        (row) => [row.id, row.releaseId, row.language],
      ),
    ).toEqual([['chapter-legacy-1', 'remote-ch-1', 'en']]);
    expect(
      (await listChapterReadStatesForManga(db, toMangaId('manga-legacy'))).map((state) => [
        state.chapterId,
        state.progress.readPercent,
      ]),
    ).toEqual([['chapter-legacy-1', 35]]);

    const exported = await exportBackupDocumentV1(db, {
      createdAt: '2026-12-15T00:00:00.000Z',
      appVersion: 's20-proof',
    });
    expect(exported.schemaVersion).toBe(5);
    expect(validateBackupDocument(exported).ok).toBe(true);
    // Device-local settings never leave in a v5 file.
    expect(new Set(Object.keys(exported.appSettings ?? {}))).toEqual(
      new Set([
        'contentLanguages',
        'explicitContent',
        'locale',
        'reduceMotion',
        'reduceTransparency',
        'suspendCharacterShortcuts',
        'showProviderErrors',
      ]),
    );
  });
});

describe('S20 drill 2: a 0015 profile opened again by the previous binary', () => {
  it('Given a profile this build migrated, When the pre-S8 migrator opens it, Then it boots without migrating, crashing or changing the schema', async () => {
    const { databasePath, previous } = previousEraProfile();
    (await hostOn(databasePath)).close();
    const schema = withRaw(databasePath, undefined, schemaSnapshot);

    // drizzle's migrator compares only the newest recorded `created_at` with each journal
    // entry, so an older journal finds nothing newer to apply: no throw, no rewrite.
    const reopened = withRaw(databasePath, previous, (raw) => ({
      migrations: all(raw, 'SELECT hash FROM __drizzle_migrations').length,
      schema: schemaSnapshot(raw),
      integrity: all(raw, 'PRAGMA integrity_check'),
      // The pre-S8 read shapes name only the old columns; the additive ones are ignored.
      chapter: raw
        .prepare(
          `SELECT id, provider_chapter_id, title, chapter_index FROM chapters WHERE id = 'ch-a'`,
        )
        .get(),
      pages: all(
        raw,
        `SELECT id, page_index, image_url FROM chapter_pages WHERE chapter_id = 'ch-a' ORDER BY page_index`,
      ),
    }));
    expect(reopened.migrations).toBe(LATEST_MIGRATIONS);
    expect(reopened.schema).toEqual(schema);
    expect(reopened.integrity).toEqual([{ integrity_check: 'ok' }]);
    expect(reopened.chapter).toEqual({
      id: 'ch-a',
      provider_chapter_id: 'rel-a',
      title: 'Chapter 1',
      chapter_index: 1,
    });
    expect(reopened.pages).toHaveLength(2);
  });

  it('Given new-era rows, When the previous binary refreshes chapters and this build upgrades again, Then nothing is duplicated and progress stays on its row', async () => {
    const { databasePath, previous } = previousEraProfile();
    // This build writes a second-language release at the same number as ch-d.
    {
      const { client, close } = await hostOn(databasePath);
      const created = await upsertChapterMetadata(client.handle, {
        mangaId,
        providerMappingId: mappingId,
        providerId: 'mangadex',
        providerChapterId: 'rel-d-es',
        releaseId: 'rel-d-es',
        language: 'es',
        title: 'Capítulo 4',
        index: 4,
      });
      expect(created.ok).toBe(true);
      close();
    }

    // Rollback: the previous binary opens it, refreshes ch-d (English feed) and finds a new
    // chapter 5, then the user reads chapter 5 there.
    withRaw(databasePath, previous, (raw) => {
      preS8UpsertChapter(raw, { id: 'old-5', index: 5, providerChapterId: 'rel-5', title: 'Ch 5' });
      raw.exec(`INSERT INTO chapter_read_state
        (chapter_id, manga_id, provider_mapping_id, read_percent, last_page_index, completed)
        VALUES ('old-5', 'manga-1', 'map-1', 40, 3, 0)`);
      expect(all(raw, 'PRAGMA integrity_check')).toEqual([{ integrity_check: 'ok' }]);
    });

    // Upgrade again: this build refreshes the same feed by stable release.
    const { client, close } = await hostOn(databasePath);
    const db = client.handle;
    const refreshed = await upsertChapterMetadata(db, {
      mangaId,
      providerMappingId: mappingId,
      providerId: 'mangadex',
      providerChapterId: 'rel-5',
      releaseId: 'rel-5',
      language: 'en',
      title: 'Chapter 5',
      index: 5,
    });
    expect(refreshed.ok).toBe(true);
    expect(refreshed.ok && refreshed.value).toEqual({ chapterId: 'old-5', created: false });
    const atFive = await listChapterWindow(db, { mangaId, limit: 10, exactIndex: 5 });
    expect(atFive.map((row) => [row.id, row.releaseId, row.language])).toEqual([
      ['old-5', 'rel-5', 'en'],
    ]);
    const progress = await listChapterReadStatesForManga(db, mangaId);
    expect(progress.find((state) => state.chapterId === 'old-5')?.progress.readPercent).toBe(40);
    close();
  });

  it('Given two releases at one number, When the previous binary refreshes that number, Then it may retarget one row and this build heals it on the next refresh', async () => {
    const { databasePath, previous } = previousEraProfile();
    {
      const { client, close } = await hostOn(databasePath);
      // The old lookup walks the (mapping, number, id) index, so the lower id is the row an old
      // `.get()` hits: give it to the Spanish release.
      for (const [id, release, language, title] of [
        ['ch-6a', 'rel-6-es', 'es', 'Capítulo 6'],
        ['ch-6b', 'rel-6-en', 'en', 'Chapter 6'],
      ] as const) {
        const result = await upsertChapterMetadata(client.handle, {
          chapterId: toChapterId(id),
          mangaId,
          providerMappingId: mappingId,
          providerId: 'mangadex',
          providerChapterId: release,
          releaseId: release,
          language,
          title,
          index: 6,
        });
        expect(result.ok).toBe(true);
      }
      close();
    }

    // The old binary only knows the English feed and finds "chapter 6" by number.
    const retargeted = withRaw(databasePath, previous, (raw) => {
      expect(
        preS8UpsertChapter(raw, {
          id: 'unused',
          index: 6,
          providerChapterId: 'rel-6-en',
          title: 'Chapter 6',
        }),
      ).toBe('updated');
      return all(
        raw,
        `SELECT release_id, language, provider_chapter_id, title FROM chapters
         WHERE chapter_index = 6 ORDER BY rowid`,
      );
    });
    // Documented rollback floor: the Spanish row now points at the English request id while
    // its release identity and language stay Spanish. Integrity holds; nothing is deleted.
    expect(retargeted).toEqual([
      {
        release_id: 'rel-6-es',
        language: 'es',
        provider_chapter_id: 'rel-6-en',
        title: 'Chapter 6',
      },
      {
        release_id: 'rel-6-en',
        language: 'en',
        provider_chapter_id: 'rel-6-en',
        title: 'Chapter 6',
      },
    ]);

    // Back on this build, refreshing the Spanish release by its stable id restores its
    // request id and title: release identity, not the number, owns the row.
    const { client, close } = await hostOn(databasePath);
    const healed = await upsertChapterMetadata(client.handle, {
      mangaId,
      providerMappingId: mappingId,
      providerId: 'mangadex',
      providerChapterId: 'rel-6-es',
      releaseId: 'rel-6-es',
      language: 'es',
      title: 'Capítulo 6',
      index: 6,
    });
    expect(healed.ok).toBe(true);
    close();
    withRaw(databasePath, undefined, (raw) => {
      expect(
        all(
          raw,
          `SELECT release_id, provider_chapter_id, title FROM chapters WHERE chapter_index = 6 ORDER BY rowid`,
        ),
      ).toEqual([
        { release_id: 'rel-6-es', provider_chapter_id: 'rel-6-es', title: 'Capítulo 6' },
        { release_id: 'rel-6-en', provider_chapter_id: 'rel-6-en', title: 'Chapter 6' },
      ]);
    });
  });
});

describe('S20 drill 5: S8 app settings read by the previous binary', () => {
  async function storeThenReadOld(contentLanguages: AppSettings['contentLanguages']) {
    const { databasePath, previous } = previousEraProfile();
    const { client, close } = await hostOn(databasePath);
    const current = await getAppSettings(client.handle);
    const saved = await upsertAppSettings(client.handle, { ...current, contentLanguages });
    expect(saved.ok).toBe(true);
    close();
    return withRaw(databasePath, previous, (raw) => ({
      stored: JSON.parse(
        (
          raw.prepare("SELECT value_json AS v FROM app_settings WHERE key = 'global'").get() as {
            v: string;
          }
        ).v,
      ) as Record<string, unknown>,
      old: preS8ReadAppSettings(raw),
    }));
  }

  it('Given a lossless explicit list, When the previous binary reads it, Then it sees the same list and every other setting', async () => {
    const { stored, old } = await storeThenReadOld({ kind: 'only', tags: ['ja', 'pt-BR'] });
    expect(stored['preferredLanguages']).toEqual(['ja', 'pt-BR']);
    expect(old).toMatchObject({
      preferredLanguages: ['ja', 'pt-BR'],
      explicitContent: true,
      locale: 'ja',
      lowMemoryMode: true,
      dnsResolver: 'quad9',
    });
  });

  it.each([
    ['all', { kind: 'all' } as const],
    ['a tag the old pattern cannot hold', { kind: 'only', tags: ['es-419'] } as const],
  ])(
    'Given %s, When the previous binary reads it, Then no lying projection is written and the old read falls back to its defaults',
    async (_label, selection) => {
      const { stored, old } = await storeThenReadOld(selection);
      expect(stored).not.toHaveProperty('preferredLanguages');
      expect(stored['contentLanguages']).toEqual(selection);
      // Rollback floor: the pre-S8 validator rejects the whole blob, and its getAppSettings
      // answers with defaults for EVERY field (not only languages) until this build reads
      // the untouched row again. The stored row is not rewritten by the read.
      expect(old).toEqual(PRE_S8_DEFAULTS);
      expect(stored).toMatchObject({ explicitContent: true, locale: 'ja' });
    },
  );
});

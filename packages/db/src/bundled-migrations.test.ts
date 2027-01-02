import { describe, expect, it } from 'vitest';
import initSqlJs from 'sql.js';
import type { Database } from 'sql.js';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { migrateDatabaseFromBundled, parseBundledMigrationFiles } from './browser.js';
import { migrateDatabaseToLatest } from './node.js';

const migrationsRoot = fileURLToPath(new URL('../migrations', import.meta.url));
const initialSql = readFileSync(`${migrationsRoot}/0000_initial.sql`, 'utf8');
const cacheAssetSql = readFileSync(`${migrationsRoot}/0001_cache_asset_metadata.sql`, 'utf8');
const themesSql = readFileSync(`${migrationsRoot}/0002_themes.sql`, 'utf8');
const libraryUniqueMangaSql = readFileSync(
  `${migrationsRoot}/0003_library_unique_manga.sql`,
  'utf8',
);
const migrationHistoryUndoSql = readFileSync(
  `${migrationsRoot}/0004_migration_history_undo.sql`,
  'utf8',
);
const libraryCategoryPinnedSql = readFileSync(
  `${migrationsRoot}/0005_library_category_pinned.sql`,
  'utf8',
);
const installedExtensionManifestUrlSql = readFileSync(
  `${migrationsRoot}/0006_installed_extension_manifest_url.sql`,
  'utf8',
);
const extensionLogsSql = readFileSync(`${migrationsRoot}/0007_extension_logs.sql`, 'utf8');
const libraryPageIndexesSql = readFileSync(
  `${migrationsRoot}/0008_library_page_indexes.sql`,
  'utf8',
);
const downloadsSql = readFileSync(`${migrationsRoot}/0009_downloads.sql`, 'utf8');
const dropUnusedLibraryIndexesSql = readFileSync(
  `${migrationsRoot}/0010_drop_unused_library_indexes.sql`,
  'utf8',
);
const syncOutboxSql = readFileSync(`${migrationsRoot}/0011_sync_outbox.sql`, 'utf8');
const syncDeviceTiebreakSql = readFileSync(
  `${migrationsRoot}/0012_sync_device_tiebreak.sql`,
  'utf8',
);
const chapterReleaseIdentitySql = readFileSync(
  `${migrationsRoot}/0013_chapter_release_identity.sql`,
  'utf8',
);
const chapterPageLocatorExpirySql = readFileSync(
  `${migrationsRoot}/0014_chapter_page_locator_expiry.sql`,
  'utf8',
);
const libraryViewsSql = readFileSync(`${migrationsRoot}/0015_library_views.sql`, 'utf8');
const releaseEventsSql = readFileSync(`${migrationsRoot}/0016_release_events.sql`, 'utf8');
const themeAppearancePetSql = readFileSync(
  `${migrationsRoot}/0017_theme_appearance_pet.sql`,
  'utf8',
);
const themeStatusStyleSql = readFileSync(`${migrationsRoot}/0018_theme_status_style.sql`, 'utf8');
const chapterPageRefererSql = readFileSync(
  `${migrationsRoot}/0019_chapter_page_referer.sql`,
  'utf8',
);
const mangaChapterSelectionSql = readFileSync(
  `${migrationsRoot}/0020_manga_chapter_selection.sql`,
  'utf8',
);
const mappingAvailableLanguagesSql = readFileSync(
  `${migrationsRoot}/0021_mapping_available_languages.sql`,
  'utf8',
);
const readingHistoryIndexesSql = readFileSync(
  `${migrationsRoot}/0022_reading_history_indexes.sql`,
  'utf8',
);
const mangaSeriesFactsSql = readFileSync(`${migrationsRoot}/0023_manga_series_facts.sql`, 'utf8');
const fkIndexesSql = readFileSync(`${migrationsRoot}/0024_fk_indexes.sql`, 'utf8');
const journal = JSON.parse(readFileSync(`${migrationsRoot}/meta/_journal.json`, 'utf8'));

const migrationFiles = [
  {
    tag: '0000_initial',
    sql: initialSql,
    hash: '975ad6e194cffda2f81ec7effd5535768834630dc7df0145821e717bb5b624ea',
  },
  {
    tag: '0001_cache_asset_metadata',
    sql: cacheAssetSql,
    hash: 'be8c129e37327e353096a7daf815a2963471cbc0429ca76b2b5a2129251fd175',
  },
  {
    tag: '0002_themes',
    sql: themesSql,
    hash: 'b82ae03e19ad700a913d2407db98b5c89dbe24913d764eaa01b116b930f4fdd5',
  },
  {
    tag: '0003_library_unique_manga',
    sql: libraryUniqueMangaSql,
    hash: '438c0cf16e33a1fbd49d724396f8babf64c778498ff3daffbafd76a690fdbf42',
  },
  {
    tag: '0004_migration_history_undo',
    sql: migrationHistoryUndoSql,
    hash: 'bd23ab297e509cdcf4fd4ed91bb7cebb3a4236549257c507bb6d103cf9a7f6ef',
  },
  {
    tag: '0005_library_category_pinned',
    sql: libraryCategoryPinnedSql,
    hash: 'f88fba5bb7715abf811036f0da8d3a895956819fc07782392454640c3ae755b9',
  },
  {
    tag: '0006_installed_extension_manifest_url',
    sql: installedExtensionManifestUrlSql,
    hash: 'bd9dd7619965a6b2a7d88a59d84e65b58f179683c738edcf676703a04047f6fc',
  },
  {
    tag: '0007_extension_logs',
    sql: extensionLogsSql,
    hash: 'f5f3e68be2c6f46ff21681f230763e499e788ed133b0de3df942b443b5f07d12',
  },
  {
    tag: '0008_library_page_indexes',
    sql: libraryPageIndexesSql,
    hash: '3e1d8437b48edaa6b8c2f90af9e0e863b1a2f120604ce533c1d21a2855fb285b',
  },
  {
    tag: '0009_downloads',
    sql: downloadsSql,
    hash: '972b8031ccfb59c9dde30b52d04f6d4ede700bd25f806669fd0e47616188c6bc',
  },
  {
    tag: '0010_drop_unused_library_indexes',
    sql: dropUnusedLibraryIndexesSql,
    hash: '478d2a006ce56dff7ce9325f23742ddd78d2834e34acad1b2ce3efd7cef5ebe2',
  },
  {
    tag: '0011_sync_outbox',
    sql: syncOutboxSql,
    hash: '81233dafe7f9aadff06255ca257407ddd97d24ba93c08de7b11e92f007242326',
  },
  {
    tag: '0012_sync_device_tiebreak',
    sql: syncDeviceTiebreakSql,
    hash: '7b01a9c146a6f5613fcd23cd237507696b7a582438486f80e017c354b929708e',
  },
  {
    tag: '0013_chapter_release_identity',
    sql: chapterReleaseIdentitySql,
    hash: 'f655b10e2a6d198320a7a24bfc91906c5f8b3b364041a14ff8d21d083afc3bd4',
  },
  {
    tag: '0014_chapter_page_locator_expiry',
    sql: chapterPageLocatorExpirySql,
    hash: 'ced8c8f46714427c6f9aa5999b0f461a5fbc558582f78b687e26830e2953b231',
  },
  {
    tag: '0015_library_views',
    sql: libraryViewsSql,
    hash: 'c0bded566cebfb8608b09c2f993ff688605821658190533cda48a0c8f2842a89',
  },
  {
    tag: '0016_release_events',
    sql: releaseEventsSql,
    hash: '625463eb2e27f1737b7d6cbb0ea8b84540db49c57e8215f8272e6c2966116e54',
  },
  {
    tag: '0017_theme_appearance_pet',
    sql: themeAppearancePetSql,
    hash: 'e694101a52e551e6ec2decf82da1ac0109a37d750b91c935d18b7f1253ecc521',
  },
  {
    tag: '0018_theme_status_style',
    sql: themeStatusStyleSql,
    hash: 'a8ba9f55afd23d949a4d2022e41a513595814f17329535e72290ec623a16397d',
  },
  {
    tag: '0019_chapter_page_referer',
    sql: chapterPageRefererSql,
    hash: '81dbac00b8925093185b7ae2b81d3c218523a0be015a91b50ad5a0e8d629cbd5',
  },
  {
    tag: '0020_manga_chapter_selection',
    sql: mangaChapterSelectionSql,
    hash: 'dc35a5181237e13f452091bc8d1df6f5f1a597733af5f46876c5b28ba783e2f7',
  },
  {
    tag: '0021_mapping_available_languages',
    sql: mappingAvailableLanguagesSql,
    hash: 'a661af028f04b9ea67c94ba1c58f42d43bd9fd2b1716107cb12b47ff0e398218',
  },
  {
    tag: '0022_reading_history_indexes',
    sql: readingHistoryIndexesSql,
    hash: '9b2dec8249d778668379df0e2e1cb2220e35d1490093354d3ade9be6f5218af4',
  },
  {
    tag: '0023_manga_series_facts',
    sql: mangaSeriesFactsSql,
    hash: '6d847cc2194fad85d72dd0830e5dd695e6d85b4d7036615388cf6ae6f4bacc21',
  },
  {
    tag: '0024_fk_indexes',
    sql: fkIndexesSql,
    hash: '22d5ec2d6916e05ab9bb81a4478c83ac759c8065979c55ca0785db7e87691e79',
  },
];

/** Raw SQL, not the repository: today's columns do not exist yet in an old profile. */
function insertTitle(raw: Database, id: string, providerId: string, remoteId: string): void {
  raw.run(
    `INSERT INTO manga_identities
      (id, canonical_title, status, content_rating, merged, default_provider_mapping_id)
     VALUES (?, ?, 'ongoing', 'safe', 0, ?)`,
    [id, id, `${id}-mapping`],
  );
  raw.run(
    'INSERT INTO manga_provider_mappings (id, manga_id, provider_id, provider_manga_id) VALUES (?, ?, ?, ?)',
    [`${id}-mapping`, id, providerId, remoteId],
  );
}

function insertLibraryRow(
  raw: Database,
  id: string,
  mangaId: string,
  addedAt: string | null,
): void {
  raw.run(
    `INSERT INTO library_entries
      (id, manga_id, favorite, status, unread_count, added_at, updated_at)
     VALUES (?, ?, 0, 'reading', 0, ?, ?)`,
    [id, mangaId, addedAt, addedAt],
  );
}

function singleValue(raw: Database, sql: string, params: string[] = []): unknown {
  return raw.exec(sql, params)[0]?.values[0]?.[0];
}

function ids(raw: Database, sql: string, params: string[] = []): unknown[] {
  return (raw.exec(sql, params)[0]?.values ?? []).map((row) => row[0]);
}

describe('bundled migrations', () => {
  it('fixtures every migration listed in the journal', () => {
    expect(migrationFiles.map((file) => file.tag)).toEqual(
      journal.entries.map((entry: { tag: string }) => entry.tag),
    );
  });

  it('applies the same schema as filesystem migrations', async () => {
    const SQL = await initSqlJs();
    const bundled = new SQL.Database();
    migrateDatabaseFromBundled(bundled, journal, migrationFiles);

    const fsBacked = new SQL.Database();
    migrateDatabaseToLatest(fsBacked);

    const bundledTables = bundled
      .exec("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name")
      .flatMap((result) => result.values.map((row) => row[0]));
    const fsTables = fsBacked
      .exec("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name")
      .flatMap((result) => result.values.map((row) => row[0]));

    expect(bundledTables).toEqual(fsTables);
  });

  it('adds the library page indexes and then drops the unused ones', async () => {
    const SQL = await initSqlJs();
    const raw = new SQL.Database();
    // A profile stopped at 0007, with rows already in it.
    migrateDatabaseFromBundled(
      raw,
      { ...journal, entries: journal.entries.slice(0, 8) },
      migrationFiles.slice(0, 8),
    );
    insertTitle(raw, 'manga-existing', 'prov-old', 'old-1');
    insertLibraryRow(raw, 'existing', 'manga-existing', '2026-01-01T00:00:00.000Z');

    migrateDatabaseFromBundled(raw, journal, migrationFiles);

    const indexes = (raw.exec("PRAGMA index_list('library_entries')")[0]?.values ?? []).map(
      (row) => row[1],
    );
    expect(indexes).toContain('library_entries_favorite_added_idx');
    expect(indexes).toContain('library_entries_status_added_idx');
    // 0010 removed the four that never served a plan.
    expect(indexes).not.toContain('library_entries_added_idx');
    expect(indexes).not.toContain('library_entries_updated_idx');
    expect(indexes).not.toContain('library_entries_progress_idx');
    expect(indexes).not.toContain('library_entries_unread_idx');
    expect(singleValue(raw, 'SELECT COUNT(*) FROM library_entries')).toBe(1);
    // A second run applies nothing and keeps the rows.
    migrateDatabaseFromBundled(raw, journal, migrationFiles);
    expect(singleValue(raw, 'SELECT COUNT(*) FROM library_entries')).toBe(1);
  });

  it('adds the downloads table to a database that predates it', async () => {
    const SQL = await initSqlJs();
    const raw = new SQL.Database();
    migrateDatabaseFromBundled(
      raw,
      { ...journal, entries: journal.entries.slice(0, 9) },
      migrationFiles.slice(0, 9),
    );
    expect(singleValue(raw, "SELECT COUNT(*) FROM sqlite_master WHERE name = 'downloads'")).toBe(0);

    migrateDatabaseFromBundled(raw, journal, migrationFiles);

    expect(singleValue(raw, "SELECT COUNT(*) FROM sqlite_master WHERE name = 'downloads'")).toBe(1);
    raw.run(
      `INSERT INTO downloads
        (chapter_id, manga_id, provider_id, status, page_count, completed_pages,
         failed_page_indexes_json, attempts, created_at, updated_at)
       VALUES ('chapter-1', 'manga-1', 'mangadex', 'queued', 3, 1, '[2]', 1,
               '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z')`,
    );
    expect(
      singleValue(raw, 'SELECT status FROM downloads WHERE chapter_id = ?', ['chapter-1']),
    ).toBe('queued');
    expect(
      ids(raw, "SELECT name FROM sqlite_master WHERE type = 'index' AND name LIKE 'downloads_%'"),
    ).toEqual(['downloads_manga_idx', 'downloads_status_idx']);
    // A second run applies nothing and keeps the rows.
    migrateDatabaseFromBundled(raw, journal, migrationFiles);
    expect(singleValue(raw, 'SELECT COUNT(*) FROM downloads')).toBe(1);
  });

  it('keeps one library entry per manga before adding the unique index', async () => {
    const SQL = await initSqlJs();
    const raw = new SQL.Database();
    migrateDatabaseFromBundled(
      raw,
      { ...journal, entries: journal.entries.slice(0, 3) },
      migrationFiles.slice(0, 3),
    );

    const mangaId = 'manga-dup';
    insertTitle(raw, mangaId, 'prov-dup', 'dup-1');

    raw.run("INSERT INTO categories (id, name) VALUES ('c1', 'One'), ('c2', 'Two')");
    // Earliest added_at wins; the second row's category must move to the keeper.
    insertLibraryRow(raw, 'later', mangaId, '2026-01-02T00:00:00.000Z');
    insertLibraryRow(raw, 'earlier', mangaId, '2026-01-01T00:00:00.000Z');
    raw.run("INSERT INTO library_category_memberships VALUES ('later', 'c1'), ('earlier', 'c2')");

    // A tie on added_at is broken by id.
    const tieId = 'manga-tie';
    insertTitle(raw, tieId, 'prov-tie', 'tie-1');
    insertLibraryRow(raw, 'tie-b', tieId, '2026-02-01T00:00:00.000Z');
    insertLibraryRow(raw, 'tie-a', tieId, '2026-02-01T00:00:00.000Z');

    migrateDatabaseFromBundled(raw, journal, migrationFiles);

    expect(ids(raw, 'SELECT id FROM library_entries WHERE manga_id = ?', [mangaId])).toEqual([
      'earlier',
    ]);
    expect(ids(raw, 'SELECT id FROM library_entries WHERE manga_id = ?', [tieId])).toEqual([
      'tie-a',
    ]);
    expect(
      ids(raw, 'SELECT category_id FROM library_category_memberships ORDER BY category_id'),
    ).toEqual(['c1', 'c2']);

    const indexes = raw.exec("PRAGMA index_list('library_entries')")[0]?.values ?? [];
    const indexNames = indexes.map((row) => row[1]);
    expect(indexNames).toContain('library_entries_manga_unique_idx');
    expect(indexNames).not.toContain('library_entries_manga_idx');
    expect(indexes.find((row) => row[1] === 'library_entries_manga_unique_idx')?.[2]).toBe(1);

    expect(() =>
      insertLibraryRow(raw, 'second-entry', mangaId, '2026-03-01T00:00:00.000Z'),
    ).toThrow(/UNIQUE constraint failed: library_entries\.manga_id/);
    expect(singleValue(raw, 'SELECT COUNT(*) FROM library_entries')).toBe(2);
  });

  it('names the missing bundled file instead of failing obscurely', () => {
    expect(() => parseBundledMigrationFiles(journal, [])).toThrow(
      /Missing bundled migration SQL for tag "0000_initial"/,
    );
  });

  it('records only the migrations that ran when a later one fails, and resumes there', async () => {
    const SQL = await initSqlJs();
    const raw = new SQL.Database();
    const partialJournal = {
      version: '7',
      dialect: 'sqlite',
      entries: [
        { idx: 0, version: '7', when: 111, tag: '0000_first', breakpoints: true },
        { idx: 1, version: '7', when: 222, tag: '0001_second', breakpoints: true },
      ],
    };
    const first = {
      tag: '0000_first',
      sql: `
        --> statement-breakpoint
        CREATE TABLE partial_test (id TEXT);
        --> statement-breakpoint
        INSERT INTO partial_test (id) VALUES ('first');
        --> statement-breakpoint
      `,
      hash: 'hash-first',
    };
    const brokenSecond = {
      tag: '0001_second',
      sql: "INSERT INTO table_that_does_not_exist (id) VALUES ('second')",
      hash: 'hash-second',
    };

    expect(() => migrateDatabaseFromBundled(raw, partialJournal, [first, brokenSecond])).toThrow(
      /no such table/,
    );
    // The first migration is durably recorded; the failed one is not, so a retry
    // resumes at the failure instead of re-running (and re-creating) the first.
    expect(ids(raw, 'SELECT hash FROM __drizzle_migrations ORDER BY id')).toEqual(['hash-first']);
    expect(ids(raw, 'SELECT id FROM partial_test')).toEqual(['first']);

    const fixedSecond = {
      tag: '0001_second',
      sql: "INSERT INTO partial_test (id) VALUES ('second')",
      hash: 'hash-second',
    };
    migrateDatabaseFromBundled(raw, partialJournal, [first, fixedSecond]);
    expect(ids(raw, 'SELECT hash FROM __drizzle_migrations ORDER BY id')).toEqual([
      'hash-first',
      'hash-second',
    ]);
    expect(ids(raw, 'SELECT id FROM partial_test ORDER BY rowid')).toEqual(['first', 'second']);
    expect(
      raw.exec("SELECT created_at FROM __drizzle_migrations WHERE hash = 'hash-second'")[0]
        ?.values[0]?.[0],
    ).toBe(222);

    // A third run is a no-op.
    migrateDatabaseFromBundled(raw, partialJournal, [first, fixedSecond]);
    expect(ids(raw, 'SELECT id FROM partial_test ORDER BY rowid')).toEqual(['first', 'second']);
  });
});

describe('0013 chapter release identity', () => {
  it('Given a pre-S8 profile, When migrated, Then ids, pages and progress survive and collisions are held', async () => {
    const SQL = await initSqlJs();
    const raw = new SQL.Database();
    // A profile stopped at 0012, with rows already in it.
    migrateDatabaseFromBundled(
      raw,
      { ...journal, entries: journal.entries.slice(0, 13) },
      migrationFiles.slice(0, 13),
    );
    raw.run(
      `INSERT INTO manga_identities
        (id, canonical_title, status, content_rating, merged, default_provider_mapping_id)
       VALUES ('manga-1', 'Legacy', 'ongoing', 'safe', 0, 'map-1')`,
    );
    raw.run(
      `INSERT INTO manga_provider_mappings
        (id, manga_id, provider_id, provider_manga_id)
       VALUES ('map-1', 'manga-1', 'prov-1', 'legacy-1')`,
    );
    const insertChapter = (id: string, index: number, providerChapterId: string | null): void => {
      raw.run(
        `INSERT INTO chapters
          (id, manga_id, provider_mapping_id, provider_id, provider_chapter_id, title, chapter_index)
         VALUES (?, 'manga-1', 'map-1', 'prov-1', ?, ?, ?)`,
        [id, providerChapterId, id, index],
      );
    };
    insertChapter('legacy-a', 1, 'rel-a');
    // The same release recorded at two numbers: a genuine legacy collision.
    insertChapter('legacy-b', 2, 'rel-a');
    // No provider id at all: an unresolved legacy row.
    insertChapter('legacy-c', 3, null);
    insertChapter('legacy-d', 4, 'rel-d');
    raw.run(
      `INSERT INTO chapter_pages (id, chapter_id, page_index, image_url)
       VALUES ('page-1', 'legacy-a', 0, 'https://example.com/1.png'),
              ('page-2', 'legacy-a', 1, 'https://example.com/2.png')`,
    );
    raw.run(
      `INSERT INTO chapter_read_state
        (chapter_id, manga_id, provider_mapping_id, read_percent, last_page_index, completed, updated_at)
       VALUES ('legacy-a', 'manga-1', 'map-1', 0.5, 1, 0, '2026-01-01T00:00:00.000Z'),
              ('legacy-c', 'manga-1', 'map-1', 0.25, 0, 0, '2026-01-01T00:00:00.000Z')`,
    );

    migrateDatabaseFromBundled(raw, journal, migrationFiles);

    const rows = (
      raw.exec(`SELECT id, release_id, language, chapter_index FROM chapters ORDER BY id`)[0]
        ?.values ?? []
    ).map((row) => [row[0], row[1], row[2], row[3]]);
    expect(rows).toEqual([
      ['legacy-a', 'rel-a', 'und', 1],
      // The collision keeps its row but stays unresolved rather than being deleted.
      ['legacy-b', null, 'und', 2],
      ['legacy-c', null, 'und', 3],
      ['legacy-d', 'rel-d', 'und', 4],
    ]);
    expect(singleValue(raw, 'SELECT COUNT(*) FROM chapter_pages')).toBe(2);
    expect(singleValue(raw, 'SELECT COUNT(*) FROM chapter_read_state')).toBe(2);
    expect(raw.exec('PRAGMA foreign_key_check')[0]?.values ?? []).toEqual([]);
    expect(singleValue(raw, 'PRAGMA integrity_check')).toBe('ok');

    const indexes = (raw.exec("PRAGMA index_list('chapters')")[0]?.values ?? []).map(
      (row) => row[1],
    );
    expect(indexes).toContain('chapters_mapping_release_uidx');
    expect(indexes).toContain('chapters_manga_index_id_idx');
    expect(indexes).not.toContain('chapters_mapping_index_uidx');

    // A resolved release is unique per mapping; the partial index allows the
    // unresolved legacy row above to keep its null release.
    expect(() =>
      raw.run(
        `INSERT INTO chapters
          (id, manga_id, provider_mapping_id, provider_id, provider_chapter_id, release_id, title, chapter_index)
         VALUES ('legacy-e', 'manga-1', 'map-1', 'prov-1', 'rel-a', 'rel-a', 'dup', 9)`,
      ),
    ).toThrow(/UNIQUE constraint failed/);

    // Running the migration again changes nothing.
    migrateDatabaseFromBundled(raw, journal, migrationFiles);
    expect(singleValue(raw, 'SELECT COUNT(*) FROM chapters')).toBe(4);
    expect(singleValue(raw, "SELECT release_id FROM chapters WHERE id = 'legacy-a'")).toBe('rel-a');
    raw.close();
  });
});

describe('S20 rollback: a pre-S8 web bundle on a database this build migrated', () => {
  it('Given a 0016 database, When the pre-S8 bundled runner opens it, Then it applies nothing and the schema is unchanged', async () => {
    const SQL = await initSqlJs();
    const raw = new SQL.Database();
    migrateDatabaseFromBundled(raw, journal, migrationFiles);
    const schema = raw.exec('SELECT name, sql FROM sqlite_master ORDER BY type, name')[0]?.values;

    // A deploy rollback serves the bundle that shipped 0000..0012; its runner skips by hash.
    expect(() =>
      migrateDatabaseFromBundled(
        raw,
        { ...journal, entries: journal.entries.slice(0, 13) },
        migrationFiles.slice(0, 13),
      ),
    ).not.toThrow();
    expect(singleValue(raw, 'SELECT COUNT(*) FROM __drizzle_migrations')).toBe(25);
    expect(raw.exec('SELECT name, sql FROM sqlite_master ORDER BY type, name')[0]?.values).toEqual(
      schema,
    );
    expect(singleValue(raw, 'PRAGMA integrity_check')).toBe('ok');
    raw.close();
  });
});

describe('0014 chapter page locator expiry', () => {
  it('Given a pre-S14b profile, When migrated, Then locators gain typed expiry, duplicates collapse and metadata survives', async () => {
    const SQL = await initSqlJs();
    const raw = new SQL.Database();
    // A profile stopped at 0013, with a chapter and page rows already in it.
    migrateDatabaseFromBundled(
      raw,
      { ...journal, entries: journal.entries.slice(0, 14) },
      migrationFiles.slice(0, 14),
    );
    raw.run(
      `INSERT INTO manga_identities
        (id, canonical_title, status, content_rating, merged, default_provider_mapping_id)
       VALUES ('manga-1', 'Legacy', 'ongoing', 'safe', 0, 'map-1')`,
    );
    raw.run(
      `INSERT INTO manga_provider_mappings
        (id, manga_id, provider_id, provider_manga_id)
       VALUES ('map-1', 'manga-1', 'prov-1', 'legacy-1')`,
    );
    raw.run(
      `INSERT INTO chapters
        (id, manga_id, provider_mapping_id, provider_id, provider_chapter_id, release_id, title, chapter_index)
       VALUES ('chapter-1', 'manga-1', 'map-1', 'prov-1', 'rel-1', 'rel-1', 'Ch. 1', 1)`,
    );
    raw.run(
      `INSERT INTO chapter_pages (id, chapter_id, page_index, image_url, width, height)
       VALUES ('page-keep', 'chapter-1', 0, 'https://old.example/0.jpg', 800, 1200),
              ('page-dup', 'chapter-1', 0, 'https://old.example/dup.jpg', 1, 1),
              ('page-1', 'chapter-1', 1, 'https://old.example/1.jpg', 640, 960)`,
    );

    migrateDatabaseFromBundled(raw, journal, migrationFiles);

    const columns = (raw.exec("PRAGMA table_info('chapter_pages')")[0]?.values ?? []).map(
      (row) => row[1],
    );
    expect(columns).toContain('locator_expires_at');
    const rows = (
      raw.exec(
        `SELECT id, page_index, image_url, locator_expires_at, width, height
         FROM chapter_pages ORDER BY page_index`,
      )[0]?.values ?? []
    ).map((row) => [row[0], row[1], row[2], row[3], row[4], row[5]]);
    expect(rows).toEqual([
      ['page-keep', 0, 'https://old.example/0.jpg', null, 800, 1200],
      ['page-1', 1, 'https://old.example/1.jpg', null, 640, 960],
    ]);
    expect(singleValue(raw, 'PRAGMA integrity_check')).toBe('ok');
    expect(raw.exec('PRAGMA foreign_key_check')[0]?.values ?? []).toEqual([]);

    const indexes = (raw.exec("PRAGMA index_list('chapter_pages')")[0]?.values ?? []).map(
      (row) => row[1],
    );
    expect(indexes).toContain('chapter_pages_chapter_index_uidx');
    expect(() =>
      raw.run(
        `INSERT INTO chapter_pages (id, chapter_id, page_index, image_url)
         VALUES ('page-dup-2', 'chapter-1', 0, 'https://old.example/dup2.jpg')`,
      ),
    ).toThrow(/UNIQUE constraint failed/);

    // Running the migration again changes nothing.
    migrateDatabaseFromBundled(raw, journal, migrationFiles);
    expect(singleValue(raw, 'SELECT COUNT(*) FROM chapter_pages')).toBe(2);
    raw.close();
  });
});

describe('0015 library views', () => {
  it('Given a 0014 profile, When migrated, Then library_views is added and existing rows survive', async () => {
    const SQL = await initSqlJs();
    const raw = new SQL.Database();
    // A profile stopped at 0014, with an existing category and library row.
    migrateDatabaseFromBundled(
      raw,
      { ...journal, entries: journal.entries.slice(0, 15) },
      migrationFiles.slice(0, 15),
    );
    raw.run("INSERT INTO categories (id, name) VALUES ('cat-1', 'Fantasy')");
    raw.run(
      `INSERT INTO manga_identities
        (id, canonical_title, status, content_rating, merged, default_provider_mapping_id)
       VALUES ('manga-1', 'Legacy', 'ongoing', 'safe', 0, 'map-1')`,
    );
    raw.run(
      `INSERT INTO library_entries (id, manga_id, favorite, status, unread_count)
       VALUES ('entry-1', 'manga-1', 1, 'reading', 0)`,
    );
    expect(
      singleValue(raw, "SELECT COUNT(*) FROM sqlite_master WHERE name = 'library_views'"),
    ).toBe(0);

    migrateDatabaseFromBundled(raw, journal, migrationFiles);

    expect(
      singleValue(raw, "SELECT COUNT(*) FROM sqlite_master WHERE name = 'library_views'"),
    ).toBe(1);
    expect(singleValue(raw, 'SELECT name FROM categories WHERE id = ?', ['cat-1'])).toBe('Fantasy');
    expect(singleValue(raw, 'SELECT favorite FROM library_entries WHERE id = ?', ['entry-1'])).toBe(
      1,
    );
    expect(
      ids(
        raw,
        "SELECT name FROM sqlite_master WHERE type = 'index' AND name LIKE 'library_views_%'",
      ),
    ).toEqual(['library_views_name_uidx']);

    raw.run(
      `INSERT INTO library_views (id, name, filter_json, sort_index, created_at, updated_at)
       VALUES ('view-1', 'Reading', '{"version":1,"filter":{"statuses":["reading"]}}', 0,
               '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z')`,
    );
    expect(singleValue(raw, 'SELECT name FROM library_views WHERE id = ?', ['view-1'])).toBe(
      'Reading',
    );
    // Case-insensitive duplicate names are refused at the database boundary too.
    expect(() =>
      raw.run(
        `INSERT INTO library_views (id, name, filter_json, sort_index, created_at, updated_at)
         VALUES ('view-2', 'reading', '{"version":1,"filter":{}}', 1,
                 '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z')`,
      ),
    ).toThrow(/UNIQUE constraint failed/);

    // A second run applies nothing and keeps the rows.
    migrateDatabaseFromBundled(raw, journal, migrationFiles);
    expect(singleValue(raw, 'SELECT COUNT(*) FROM library_views')).toBe(1);
    expect(singleValue(raw, 'PRAGMA integrity_check')).toBe('ok');
    expect(raw.exec('PRAGMA foreign_key_check')[0]?.values ?? []).toEqual([]);
    raw.close();
  });
});

describe('0016 release events', () => {
  it('Given a 0015 profile, When migrated, Then release_events is added, cascades with chapters and keeps old rows', async () => {
    const SQL = await initSqlJs();
    const raw = new SQL.Database();
    // A profile stopped at 0015, with an existing title, chapter and library row.
    migrateDatabaseFromBundled(
      raw,
      { ...journal, entries: journal.entries.slice(0, 16) },
      migrationFiles.slice(0, 16),
    );
    raw.run(
      `INSERT INTO manga_identities
        (id, canonical_title, status, content_rating, merged, default_provider_mapping_id)
       VALUES ('manga-1', 'Legacy', 'ongoing', 'safe', 0, 'map-1')`,
    );
    raw.run(
      `INSERT INTO manga_provider_mappings
        (id, manga_id, provider_id, provider_manga_id)
       VALUES ('map-1', 'manga-1', 'prov-1', 'legacy-1')`,
    );
    raw.run(
      `INSERT INTO chapters
        (id, manga_id, provider_mapping_id, provider_id, provider_chapter_id, release_id, title, chapter_index)
       VALUES ('chapter-1', 'manga-1', 'map-1', 'prov-1', 'rel-1', 'rel-1', 'Ch. 1', 1)`,
    );
    raw.run(
      `INSERT INTO library_entries (id, manga_id, favorite, status, unread_count)
       VALUES ('entry-1', 'manga-1', 1, 'reading', 1)`,
    );
    expect(
      singleValue(raw, "SELECT COUNT(*) FROM sqlite_master WHERE name = 'release_events'"),
    ).toBe(0);

    migrateDatabaseFromBundled(raw, journal, migrationFiles);

    expect(
      singleValue(raw, "SELECT COUNT(*) FROM sqlite_master WHERE name = 'release_events'"),
    ).toBe(1);
    expect(
      singleValue(raw, "SELECT COUNT(*) FROM sqlite_master WHERE name = 'release_baselines'"),
    ).toBe(1);
    expect(
      ids(
        raw,
        "SELECT name FROM sqlite_master WHERE type = 'index' AND name LIKE 'release_baselines_%' ORDER BY name",
      ),
    ).toEqual(['release_baselines_manga_idx']);
    expect(
      singleValue(raw, 'SELECT canonical_title FROM manga_identities WHERE id = ?', ['manga-1']),
    ).toBe('Legacy');
    expect(singleValue(raw, 'SELECT favorite FROM library_entries WHERE id = ?', ['entry-1'])).toBe(
      1,
    );
    expect(
      ids(
        raw,
        "SELECT name FROM sqlite_master WHERE type = 'index' AND name LIKE 'release_events_%' ORDER BY name",
      ),
    ).toEqual([
      'release_events_active_idx',
      'release_events_chapter_uidx',
      'release_events_detected_idx',
      'release_events_dismissed_idx',
      'release_events_manga_idx',
    ]);

    raw.run(
      `INSERT INTO release_events (id, manga_id, chapter_id, provider_id, detected_at)
       VALUES ('event-1', 'manga-1', 'chapter-1', 'prov-1', '2026-12-01T00:00:00.000Z')`,
    );
    // One event per chapter: the unique index refuses a duplicate detection row.
    expect(() =>
      raw.run(
        `INSERT INTO release_events (id, manga_id, chapter_id, provider_id, detected_at)
         VALUES ('event-2', 'manga-1', 'chapter-1', 'prov-1', '2026-12-02T00:00:00.000Z')`,
      ),
    ).toThrow(/UNIQUE constraint failed/);

    // Deleting the chapter cascades its events away, while a release baseline
    // (per mapping, not per chapter) stays until its mapping or title goes.
    raw.run(
      `INSERT INTO release_baselines (provider_mapping_id, manga_id, baselined_at)
       VALUES ('map-1', 'manga-1', '2026-12-01T00:00:00.000Z')`,
    );
    raw.run("DELETE FROM chapters WHERE id = 'chapter-1'");
    expect(singleValue(raw, 'SELECT COUNT(*) FROM release_events')).toBe(0);
    expect(singleValue(raw, 'SELECT COUNT(*) FROM release_baselines')).toBe(1);
    raw.run("DELETE FROM manga_provider_mappings WHERE id = 'map-1'");
    expect(singleValue(raw, 'SELECT COUNT(*) FROM release_baselines')).toBe(0);

    // Running the migration again applies nothing.
    migrateDatabaseFromBundled(raw, journal, migrationFiles);
    expect(singleValue(raw, 'SELECT COUNT(*) FROM __drizzle_migrations')).toBe(25);
    expect(singleValue(raw, 'PRAGMA integrity_check')).toBe('ok');
    expect(raw.exec('PRAGMA foreign_key_check')[0]?.values ?? []).toEqual([]);
    raw.close();
  });
});

describe('0020 title chapter languages', () => {
  it('Given a 0019 profile, When migrated, Then every title keeps following the settings', async () => {
    const SQL = await initSqlJs();
    const raw = new SQL.Database();
    migrateDatabaseFromBundled(
      raw,
      { ...journal, entries: journal.entries.slice(0, 20) },
      migrationFiles.slice(0, 20),
    );
    insertTitle(raw, 'manga-old', 'prov-old', 'old-1');

    migrateDatabaseFromBundled(raw, journal, migrationFiles);

    expect(raw.exec('SELECT id, chapter_selection_json FROM manga_identities')[0]?.values).toEqual([
      ['manga-old', null],
    ]);
  });
});

describe('0021 languages a title has at its source', () => {
  it('Given a 0020 profile, When migrated, Then every mapping says nothing until its next refresh', async () => {
    const SQL = await initSqlJs();
    const raw = new SQL.Database();
    migrateDatabaseFromBundled(
      raw,
      { ...journal, entries: journal.entries.slice(0, 21) },
      migrationFiles.slice(0, 21),
    );
    insertTitle(raw, 'manga-old', 'prov-old', 'old-1');

    migrateDatabaseFromBundled(raw, journal, migrationFiles);

    expect(
      raw.exec('SELECT manga_id, available_languages_json FROM manga_provider_mappings')[0]?.values,
    ).toEqual([['manga-old', null]]);
  });
});

describe('0022 reading history indexes', () => {
  it('Given a 0021 profile with legacy reading history rows, When migrated, Then the new indexes exist and existing rows survive untouched', async () => {
    const SQL = await initSqlJs();
    const raw = new SQL.Database();
    migrateDatabaseFromBundled(
      raw,
      { ...journal, entries: journal.entries.slice(0, 22) },
      migrationFiles.slice(0, 22),
    );
    insertTitle(raw, 'manga-hist', 'prov-hist', 'hist-1');
    raw.run(
      `INSERT INTO reading_history (id, manga_id, chapter_id, read_at, provider_mapping_id)
       VALUES ('h1', 'manga-hist', 'ch-1', '2026-12-20T10:00:00.000Z', 'manga-hist-mapping'),
              ('h2', 'manga-hist', 'ch-1', '2026-12-20T10:05:00.000Z', 'manga-hist-mapping')`,
    );

    migrateDatabaseFromBundled(raw, journal, migrationFiles);

    const indexes = (raw.exec("PRAGMA index_list('reading_history')")[0]?.values ?? []).map(
      (row) => row[1],
    );
    expect(indexes).toContain('reading_history_read_at_idx');
    expect(indexes).toContain('reading_history_chapter_read_at_idx');
    expect(indexes).toContain('reading_history_manga_read_at_idx');
    // Legacy rows are preserved untouched (grouped when read, not rewritten).
    expect(ids(raw, 'SELECT id FROM reading_history ORDER BY id')).toEqual(['h1', 'h2']);
    expect(singleValue(raw, 'PRAGMA integrity_check')).toBe('ok');
    expect(raw.exec('PRAGMA foreign_key_check')[0]?.values ?? []).toEqual([]);

    // Re-running migration is a safe no-op.
    migrateDatabaseFromBundled(raw, journal, migrationFiles);
    expect(singleValue(raw, 'SELECT COUNT(*) FROM reading_history')).toBe(2);
    raw.close();
  });
});

describe('0023 what a source says about a series', () => {
  it('Given a 0022 profile, When migrated, Then a saved title says nothing until its next refresh', async () => {
    const SQL = await initSqlJs();
    const raw = new SQL.Database();
    migrateDatabaseFromBundled(
      raw,
      { ...journal, entries: journal.entries.slice(0, 23) },
      migrationFiles.slice(0, 23),
    );
    insertTitle(raw, 'manga-old', 'prov-old', 'old-1');

    migrateDatabaseFromBundled(raw, journal, migrationFiles);

    expect(
      raw.exec('SELECT id, release_year, demographic, final_chapter FROM manga_identities')[0]
        ?.values,
    ).toEqual([['manga-old', null, null, null]]);
    raw.close();
  });
});

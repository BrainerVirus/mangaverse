import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import initSqlJs from 'sql.js';
import { migrateDatabaseFromBundled } from '@app/db/browser';
import { resolveInitSqlJs, resolveWasmAssetUrl } from '../local-db.js';

const INITIAL_MIGRATION_HASH = '975ad6e194cffda2f81ec7effd5535768834630dc7df0145821e717bb5b624ea';

const CACHE_ASSET_MIGRATION_HASH =
  'be8c129e37327e353096a7daf815a2963471cbc0429ca76b2b5a2129251fd175';

const THEMES_MIGRATION_HASH = 'b82ae03e19ad700a913d2407db98b5c89dbe24913d764eaa01b116b930f4fdd5';

const LIBRARY_UNIQUE_MANGA_MIGRATION_HASH =
  '438c0cf16e33a1fbd49d724396f8babf64c778498ff3daffbafd76a690fdbf42';

const MIGRATION_HISTORY_UNDO_MIGRATION_HASH =
  'bd23ab297e509cdcf4fd4ed91bb7cebb3a4236549257c507bb6d103cf9a7f6ef';
const LIBRARY_CATEGORY_PINNED_MIGRATION_HASH =
  'f88fba5bb7715abf811036f0da8d3a895956819fc07782392454640c3ae755b9';
const INSTALLED_EXTENSION_MANIFEST_URL_MIGRATION_HASH =
  'bd9dd7619965a6b2a7d88a59d84e65b58f179683c738edcf676703a04047f6fc';
const EXTENSION_LOGS_MIGRATION_HASH =
  'f5f3e68be2c6f46ff21681f230763e499e788ed133b0de3df942b443b5f07d12';
const LIBRARY_PAGE_INDEXES_MIGRATION_HASH =
  '3e1d8437b48edaa6b8c2f90af9e0e863b1a2f120604ce533c1d21a2855fb285b';
const DOWNLOADS_MIGRATION_HASH = '972b8031ccfb59c9dde30b52d04f6d4ede700bd25f806669fd0e47616188c6bc';
const DROP_UNUSED_LIBRARY_INDEXES_MIGRATION_HASH =
  '478d2a006ce56dff7ce9325f23742ddd78d2834e34acad1b2ce3efd7cef5ebe2';
const SYNC_OUTBOX_MIGRATION_HASH =
  '81233dafe7f9aadff06255ca257407ddd97d24ba93c08de7b11e92f007242326';
const SYNC_DEVICE_TIEBREAK_MIGRATION_HASH =
  '7b01a9c146a6f5613fcd23cd237507696b7a582438486f80e017c354b929708e';
const CHAPTER_RELEASE_IDENTITY_MIGRATION_HASH =
  'f655b10e2a6d198320a7a24bfc91906c5f8b3b364041a14ff8d21d083afc3bd4';
const CHAPTER_PAGE_LOCATOR_EXPIRY_MIGRATION_HASH =
  'ced8c8f46714427c6f9aa5999b0f461a5fbc558582f78b687e26830e2953b231';
const LIBRARY_VIEWS_MIGRATION_HASH =
  'c0bded566cebfb8608b09c2f993ff688605821658190533cda48a0c8f2842a89';
const RELEASE_EVENTS_MIGRATION_HASH =
  '625463eb2e27f1737b7d6cbb0ea8b84540db49c57e8215f8272e6c2966116e54';
const THEME_APPEARANCE_PET_MIGRATION_HASH =
  'e694101a52e551e6ec2decf82da1ac0109a37d750b91c935d18b7f1253ecc521';
const THEME_STATUS_STYLE_MIGRATION_HASH =
  'a8ba9f55afd23d949a4d2022e41a513595814f17329535e72290ec623a16397d';
const CHAPTER_PAGE_REFERER_MIGRATION_HASH =
  '81dbac00b8925093185b7ae2b81d3c218523a0be015a91b50ad5a0e8d629cbd5';
const MANGA_CHAPTER_SELECTION_MIGRATION_HASH =
  'dc35a5181237e13f452091bc8d1df6f5f1a597733af5f46876c5b28ba783e2f7';
const MAPPING_AVAILABLE_LANGUAGES_MIGRATION_HASH =
  'a661af028f04b9ea67c94ba1c58f42d43bd9fd2b1716107cb12b47ff0e398218';
const READING_HISTORY_INDEXES_MIGRATION_HASH =
  '9b2dec8249d778668379df0e2e1cb2220e35d1490093354d3ade9be6f5218af4';
const MANGA_SERIES_FACTS_MIGRATION_HASH =
  '6d847cc2194fad85d72dd0830e5dd695e6d85b4d7036615388cf6ae6f4bacc21';
const FK_INDEXES_MIGRATION_HASH =
  '22d5ec2d6916e05ab9bb81a4478c83ac759c8065979c55ca0785db7e87691e79';

function loadBundledMigrationFixtures() {
  const testDir = dirname(fileURLToPath(import.meta.url));
  const migrationsRoot = join(testDir, '../../../../../packages/db/migrations');
  return {
    initialSql: readFileSync(join(migrationsRoot, '0000_initial.sql'), 'utf8'),
    cacheAssetSql: readFileSync(join(migrationsRoot, '0001_cache_asset_metadata.sql'), 'utf8'),
    themesSql: readFileSync(join(migrationsRoot, '0002_themes.sql'), 'utf8'),
    libraryUniqueMangaSql: readFileSync(
      join(migrationsRoot, '0003_library_unique_manga.sql'),
      'utf8',
    ),
    migrationHistoryUndoSql: readFileSync(
      join(migrationsRoot, '0004_migration_history_undo.sql'),
      'utf8',
    ),
    libraryCategoryPinnedSql: readFileSync(
      join(migrationsRoot, '0005_library_category_pinned.sql'),
      'utf8',
    ),
    installedExtensionManifestUrlSql: readFileSync(
      join(migrationsRoot, '0006_installed_extension_manifest_url.sql'),
      'utf8',
    ),
    extensionLogsSql: readFileSync(join(migrationsRoot, '0007_extension_logs.sql'), 'utf8'),
    libraryPageIndexesSql: readFileSync(
      join(migrationsRoot, '0008_library_page_indexes.sql'),
      'utf8',
    ),
    downloadsSql: readFileSync(join(migrationsRoot, '0009_downloads.sql'), 'utf8'),
    dropUnusedLibraryIndexesSql: readFileSync(
      join(migrationsRoot, '0010_drop_unused_library_indexes.sql'),
      'utf8',
    ),
    syncOutboxSql: readFileSync(join(migrationsRoot, '0011_sync_outbox.sql'), 'utf8'),
    syncDeviceTiebreakSql: readFileSync(
      join(migrationsRoot, '0012_sync_device_tiebreak.sql'),
      'utf8',
    ),
    chapterReleaseIdentitySql: readFileSync(
      join(migrationsRoot, '0013_chapter_release_identity.sql'),
      'utf8',
    ),
    chapterPageLocatorExpirySql: readFileSync(
      join(migrationsRoot, '0014_chapter_page_locator_expiry.sql'),
      'utf8',
    ),
    libraryViewsSql: readFileSync(join(migrationsRoot, '0015_library_views.sql'), 'utf8'),
    releaseEventsSql: readFileSync(join(migrationsRoot, '0016_release_events.sql'), 'utf8'),
    themeAppearancePetSql: readFileSync(
      join(migrationsRoot, '0017_theme_appearance_pet.sql'),
      'utf8',
    ),
    themeStatusStyleSql: readFileSync(join(migrationsRoot, '0018_theme_status_style.sql'), 'utf8'),
    chapterPageRefererSql: readFileSync(
      join(migrationsRoot, '0019_chapter_page_referer.sql'),
      'utf8',
    ),
    mangaChapterSelectionSql: readFileSync(
      join(migrationsRoot, '0020_manga_chapter_selection.sql'),
      'utf8',
    ),
    mappingAvailableLanguagesSql: readFileSync(
      join(migrationsRoot, '0021_mapping_available_languages.sql'),
      'utf8',
    ),
    readingHistoryIndexesSql: readFileSync(
      join(migrationsRoot, '0022_reading_history_indexes.sql'),
      'utf8',
    ),
    mangaSeriesFactsSql: readFileSync(join(migrationsRoot, '0023_manga_series_facts.sql'), 'utf8'),
    fkIndexesSql: readFileSync(join(migrationsRoot, '0024_fk_indexes.sql'), 'utf8'),
    journal: JSON.parse(readFileSync(join(migrationsRoot, 'meta/_journal.json'), 'utf8')),
  };
}

describe('resolveInitSqlJs', () => {
  const initFn = () => Promise.resolve({ Database: class {} });

  it('accepts a default export function (Vite ESM interop)', () => {
    expect(resolveInitSqlJs({ default: initFn })).toBe(initFn);
  });

  it('accepts initSqlJs named export (CJS/legacy interop)', () => {
    expect(resolveInitSqlJs({ initSqlJs: initFn })).toBe(initFn);
  });

  it('accepts a direct function module namespace', () => {
    expect(resolveInitSqlJs(initFn)).toBe(initFn);
  });

  it('accepts nested default export (double CJS interop)', () => {
    expect(resolveInitSqlJs({ default: { default: initFn } })).toBe(initFn);
  });

  it('throws when the module shape is invalid', () => {
    expect(() => resolveInitSqlJs({ default: {} })).toThrow(
      'sql.js dynamic import did not provide initSqlJs',
    );
  });
});

describe('resolveWasmAssetUrl', () => {
  it('returns the default URL from a Vite ?url import', () => {
    expect(resolveWasmAssetUrl({ default: '/assets/sql-wasm.wasm' })).toBe('/assets/sql-wasm.wasm');
  });

  it('throws when WASM URL is missing', () => {
    expect(() => resolveWasmAssetUrl({})).toThrow('sql.js WASM asset import did not provide a URL');
  });
});

describe('local-db bundled migration path', () => {
  it('uses the browser-safe db entry without node:url migration imports', async () => {
    const browser = await import('@app/db/browser');
    expect(typeof browser.migrateDatabaseFromBundled).toBe('function');
    expect(typeof browser.createDrizzleFromSqlJs).toBe('function');
    expect(typeof browser.migrateDatabaseToLatest).toBe('undefined');
  });

  it('applies the same bundled migration files used by getLocalDb()', async () => {
    const {
      initialSql,
      cacheAssetSql,
      themesSql,
      libraryUniqueMangaSql,
      migrationHistoryUndoSql,
      libraryCategoryPinnedSql,
      installedExtensionManifestUrlSql,
      extensionLogsSql,
      libraryPageIndexesSql,
      downloadsSql,
      dropUnusedLibraryIndexesSql,
      syncOutboxSql,
      syncDeviceTiebreakSql,
      chapterReleaseIdentitySql,
      chapterPageLocatorExpirySql,
      libraryViewsSql,
      releaseEventsSql,
      themeAppearancePetSql,
      themeStatusStyleSql,
      chapterPageRefererSql,
      mangaChapterSelectionSql,
      mappingAvailableLanguagesSql,
      readingHistoryIndexesSql,
      mangaSeriesFactsSql,
      fkIndexesSql,
      journal,
    } = loadBundledMigrationFixtures();
    const SQL = await initSqlJs();
    const db = new SQL.Database();

    migrateDatabaseFromBundled(db, journal, [
      {
        tag: '0000_initial',
        sql: initialSql,
        hash: INITIAL_MIGRATION_HASH,
      },
      {
        tag: '0001_cache_asset_metadata',
        sql: cacheAssetSql,
        hash: CACHE_ASSET_MIGRATION_HASH,
      },
      {
        tag: '0002_themes',
        sql: themesSql,
        hash: THEMES_MIGRATION_HASH,
      },
      {
        tag: '0003_library_unique_manga',
        sql: libraryUniqueMangaSql,
        hash: LIBRARY_UNIQUE_MANGA_MIGRATION_HASH,
      },
      {
        tag: '0004_migration_history_undo',
        sql: migrationHistoryUndoSql,
        hash: MIGRATION_HISTORY_UNDO_MIGRATION_HASH,
      },
      {
        tag: '0005_library_category_pinned',
        sql: libraryCategoryPinnedSql,
        hash: LIBRARY_CATEGORY_PINNED_MIGRATION_HASH,
      },
      {
        tag: '0006_installed_extension_manifest_url',
        sql: installedExtensionManifestUrlSql,
        hash: INSTALLED_EXTENSION_MANIFEST_URL_MIGRATION_HASH,
      },
      {
        tag: '0007_extension_logs',
        sql: extensionLogsSql,
        hash: EXTENSION_LOGS_MIGRATION_HASH,
      },
      {
        tag: '0008_library_page_indexes',
        sql: libraryPageIndexesSql,
        hash: LIBRARY_PAGE_INDEXES_MIGRATION_HASH,
      },
      {
        tag: '0009_downloads',
        sql: downloadsSql,
        hash: DOWNLOADS_MIGRATION_HASH,
      },
      {
        tag: '0010_drop_unused_library_indexes',
        sql: dropUnusedLibraryIndexesSql,
        hash: DROP_UNUSED_LIBRARY_INDEXES_MIGRATION_HASH,
      },
      {
        tag: '0011_sync_outbox',
        sql: syncOutboxSql,
        hash: SYNC_OUTBOX_MIGRATION_HASH,
      },
      {
        tag: '0012_sync_device_tiebreak',
        sql: syncDeviceTiebreakSql,
        hash: SYNC_DEVICE_TIEBREAK_MIGRATION_HASH,
      },
      {
        tag: '0013_chapter_release_identity',
        sql: chapterReleaseIdentitySql,
        hash: CHAPTER_RELEASE_IDENTITY_MIGRATION_HASH,
      },
      {
        tag: '0014_chapter_page_locator_expiry',
        sql: chapterPageLocatorExpirySql,
        hash: CHAPTER_PAGE_LOCATOR_EXPIRY_MIGRATION_HASH,
      },
      {
        tag: '0015_library_views',
        sql: libraryViewsSql,
        hash: LIBRARY_VIEWS_MIGRATION_HASH,
      },
      {
        tag: '0016_release_events',
        sql: releaseEventsSql,
        hash: RELEASE_EVENTS_MIGRATION_HASH,
      },
      {
        tag: '0017_theme_appearance_pet',
        sql: themeAppearancePetSql,
        hash: THEME_APPEARANCE_PET_MIGRATION_HASH,
      },
      {
        tag: '0018_theme_status_style',
        sql: themeStatusStyleSql,
        hash: THEME_STATUS_STYLE_MIGRATION_HASH,
      },
      {
        tag: '0019_chapter_page_referer',
        sql: chapterPageRefererSql,
        hash: CHAPTER_PAGE_REFERER_MIGRATION_HASH,
      },
      {
        tag: '0020_manga_chapter_selection',
        sql: mangaChapterSelectionSql,
        hash: MANGA_CHAPTER_SELECTION_MIGRATION_HASH,
      },
      {
        tag: '0021_mapping_available_languages',
        sql: mappingAvailableLanguagesSql,
        hash: MAPPING_AVAILABLE_LANGUAGES_MIGRATION_HASH,
      },
      {
        tag: '0022_reading_history_indexes',
        sql: readingHistoryIndexesSql,
        hash: READING_HISTORY_INDEXES_MIGRATION_HASH,
      },
      {
        tag: '0023_manga_series_facts',
        sql: mangaSeriesFactsSql,
        hash: MANGA_SERIES_FACTS_MIGRATION_HASH,
      },
      {
        tag: '0024_fk_indexes',
        sql: fkIndexesSql,
        hash: FK_INDEXES_MIGRATION_HASH,
      },
    ]);

    const tables = db
      .exec("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name")
      .flatMap((result) => result.values.map((row) => row[0]));

    expect(tables).toContain('installed_extensions');
    expect(tables).toContain('extension_logs');
    expect(tables).toContain('library_entries');
    expect(tables).toContain('themes');
    expect(tables).toContain('downloads');
    expect(tables).toContain('library_views');
    expect(tables).toContain('release_events');
    expect(tables).toContain('release_baselines');
    expect(tables).toContain('sync_outbox');
    expect(tables).toContain('__drizzle_migrations');
  });
});

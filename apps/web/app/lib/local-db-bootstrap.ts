// Loads the bundled SQLite migrations and sql.js for both the main-thread fallback
// (local-db.ts) and the browser data host worker. Kept apart from local-db.ts so the
// worker never imports the main-thread session, its flush coordinator or IndexedDB.
import type { BundledMigrationFile, BundledMigrationJournal } from '@app/db/browser';
import type { SqlJsStatic } from 'sql.js';

export type InitSqlJs = (config?: {
  locateFile?: (file: string) => string;
}) => Promise<SqlJsStatic>;

export type SqlJsDynamicModule = {
  default?: unknown;
  initSqlJs?: unknown;
};

/** Resolves initSqlJs across ESM/CJS/Vite dynamic-import interop shapes. */
export function resolveInitSqlJs(sqlModule: SqlJsDynamicModule | InitSqlJs): InitSqlJs {
  const unwrap = (value: unknown, depth = 0): unknown => {
    if (depth > 4) return value;
    if (typeof value === 'function') return value;
    if (!value || typeof value !== 'object') return value;

    const record = value as SqlJsDynamicModule;
    if (typeof record.initSqlJs === 'function') return record.initSqlJs;

    const nestedDefault = record.default;
    if (typeof nestedDefault === 'function') return nestedDefault;
    if (nestedDefault && typeof nestedDefault === 'object') {
      return unwrap(nestedDefault, depth + 1);
    }

    return value;
  };

  const candidate = unwrap(typeof sqlModule === 'function' ? sqlModule : sqlModule);

  if (typeof candidate !== 'function') {
    throw new Error('sql.js dynamic import did not provide initSqlJs');
  }

  return candidate as InitSqlJs;
}

export function resolveWasmAssetUrl(wasmModule: { default?: unknown }): string {
  const url = wasmModule.default;
  if (typeof url !== 'string' || url.length === 0) {
    throw new Error('sql.js WASM asset import did not provide a URL');
  }
  return url;
}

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

export interface BundledMigrations {
  readonly journal: BundledMigrationJournal;
  readonly files: readonly BundledMigrationFile[];
}

/** The bundled migrations, in order, exactly as `getLocalDb()` has always applied them. */
export async function loadBundledMigrations(): Promise<BundledMigrations> {
  const [
    { default: initialMigrationSql },
    { default: cacheAssetMigrationSql },
    { default: themesMigrationSql },
    { default: libraryUniqueMangaMigrationSql },
    { default: migrationHistoryUndoMigrationSql },
    { default: libraryCategoryPinnedMigrationSql },
    { default: installedExtensionManifestUrlMigrationSql },
    { default: extensionLogsMigrationSql },
    { default: libraryPageIndexesMigrationSql },
    { default: downloadsMigrationSql },
    { default: dropUnusedLibraryIndexesMigrationSql },
    { default: syncOutboxMigrationSql },
    { default: syncDeviceTiebreakMigrationSql },
    { default: chapterReleaseIdentityMigrationSql },
    { default: chapterPageLocatorExpiryMigrationSql },
    { default: libraryViewsMigrationSql },
    { default: releaseEventsMigrationSql },
    { default: themeAppearancePetMigrationSql },
    { default: themeStatusStyleMigrationSql },
    { default: chapterPageRefererMigrationSql },
    { default: mangaChapterSelectionMigrationSql },
    { default: mappingAvailableLanguagesMigrationSql },
    { default: migrationJournal },
  ] = await Promise.all([
    import('@app/db/migrations/0000_initial.sql?raw'),
    import('@app/db/migrations/0001_cache_asset_metadata.sql?raw'),
    import('@app/db/migrations/0002_themes.sql?raw'),
    import('@app/db/migrations/0003_library_unique_manga.sql?raw'),
    import('@app/db/migrations/0004_migration_history_undo.sql?raw'),
    import('@app/db/migrations/0005_library_category_pinned.sql?raw'),
    import('@app/db/migrations/0006_installed_extension_manifest_url.sql?raw'),
    import('@app/db/migrations/0007_extension_logs.sql?raw'),
    import('@app/db/migrations/0008_library_page_indexes.sql?raw'),
    import('@app/db/migrations/0009_downloads.sql?raw'),
    import('@app/db/migrations/0010_drop_unused_library_indexes.sql?raw'),
    import('@app/db/migrations/0011_sync_outbox.sql?raw'),
    import('@app/db/migrations/0012_sync_device_tiebreak.sql?raw'),
    import('@app/db/migrations/0013_chapter_release_identity.sql?raw'),
    import('@app/db/migrations/0014_chapter_page_locator_expiry.sql?raw'),
    import('@app/db/migrations/0015_library_views.sql?raw'),
    import('@app/db/migrations/0016_release_events.sql?raw'),
    import('@app/db/migrations/0017_theme_appearance_pet.sql?raw'),
    import('@app/db/migrations/0018_theme_status_style.sql?raw'),
    import('@app/db/migrations/0019_chapter_page_referer.sql?raw'),
    import('@app/db/migrations/0020_manga_chapter_selection.sql?raw'),
    import('@app/db/migrations/0021_mapping_available_languages.sql?raw'),
    import('@app/db/migrations/meta/_journal.json'),
  ]);

  return {
    journal: migrationJournal as BundledMigrationJournal,
    files: [
      { tag: '0000_initial', sql: initialMigrationSql, hash: INITIAL_MIGRATION_HASH },
      {
        tag: '0001_cache_asset_metadata',
        sql: cacheAssetMigrationSql,
        hash: CACHE_ASSET_MIGRATION_HASH,
      },
      { tag: '0002_themes', sql: themesMigrationSql, hash: THEMES_MIGRATION_HASH },
      {
        tag: '0003_library_unique_manga',
        sql: libraryUniqueMangaMigrationSql,
        hash: LIBRARY_UNIQUE_MANGA_MIGRATION_HASH,
      },
      {
        tag: '0004_migration_history_undo',
        sql: migrationHistoryUndoMigrationSql,
        hash: MIGRATION_HISTORY_UNDO_MIGRATION_HASH,
      },
      {
        tag: '0005_library_category_pinned',
        sql: libraryCategoryPinnedMigrationSql,
        hash: LIBRARY_CATEGORY_PINNED_MIGRATION_HASH,
      },
      {
        tag: '0006_installed_extension_manifest_url',
        sql: installedExtensionManifestUrlMigrationSql,
        hash: INSTALLED_EXTENSION_MANIFEST_URL_MIGRATION_HASH,
      },
      {
        tag: '0007_extension_logs',
        sql: extensionLogsMigrationSql,
        hash: EXTENSION_LOGS_MIGRATION_HASH,
      },
      {
        tag: '0008_library_page_indexes',
        sql: libraryPageIndexesMigrationSql,
        hash: LIBRARY_PAGE_INDEXES_MIGRATION_HASH,
      },
      { tag: '0009_downloads', sql: downloadsMigrationSql, hash: DOWNLOADS_MIGRATION_HASH },
      {
        tag: '0010_drop_unused_library_indexes',
        sql: dropUnusedLibraryIndexesMigrationSql,
        hash: DROP_UNUSED_LIBRARY_INDEXES_MIGRATION_HASH,
      },
      { tag: '0011_sync_outbox', sql: syncOutboxMigrationSql, hash: SYNC_OUTBOX_MIGRATION_HASH },
      {
        tag: '0012_sync_device_tiebreak',
        sql: syncDeviceTiebreakMigrationSql,
        hash: SYNC_DEVICE_TIEBREAK_MIGRATION_HASH,
      },
      {
        tag: '0013_chapter_release_identity',
        sql: chapterReleaseIdentityMigrationSql,
        hash: CHAPTER_RELEASE_IDENTITY_MIGRATION_HASH,
      },
      {
        tag: '0014_chapter_page_locator_expiry',
        sql: chapterPageLocatorExpiryMigrationSql,
        hash: CHAPTER_PAGE_LOCATOR_EXPIRY_MIGRATION_HASH,
      },
      {
        tag: '0015_library_views',
        sql: libraryViewsMigrationSql,
        hash: LIBRARY_VIEWS_MIGRATION_HASH,
      },
      {
        tag: '0016_release_events',
        sql: releaseEventsMigrationSql,
        hash: RELEASE_EVENTS_MIGRATION_HASH,
      },
      {
        tag: '0017_theme_appearance_pet',
        sql: themeAppearancePetMigrationSql,
        hash: THEME_APPEARANCE_PET_MIGRATION_HASH,
      },
      {
        tag: '0018_theme_status_style',
        sql: themeStatusStyleMigrationSql,
        hash: THEME_STATUS_STYLE_MIGRATION_HASH,
      },
      {
        tag: '0019_chapter_page_referer',
        sql: chapterPageRefererMigrationSql,
        hash: CHAPTER_PAGE_REFERER_MIGRATION_HASH,
      },
      {
        tag: '0020_manga_chapter_selection',
        sql: mangaChapterSelectionMigrationSql,
        hash: MANGA_CHAPTER_SELECTION_MIGRATION_HASH,
      },
      {
        tag: '0021_mapping_available_languages',
        sql: mappingAvailableLanguagesMigrationSql,
        hash: MAPPING_AVAILABLE_LANGUAGES_MIGRATION_HASH,
      },
    ],
  };
}

let sqlJsPromise: Promise<SqlJsStatic> | undefined;

/** Loads sql.js once per context (main thread or worker). */
export function loadSqlJs(): Promise<SqlJsStatic> {
  sqlJsPromise ??= (async () => {
    const [sqlModule, wasmModule] = await Promise.all([
      import('sql.js'),
      import('sql.js/dist/sql-wasm.wasm?url'),
    ]);
    const initSqlJs = resolveInitSqlJs(sqlModule);
    return initSqlJs({ locateFile: () => resolveWasmAssetUrl(wasmModule) });
  })();
  return sqlJsPromise;
}

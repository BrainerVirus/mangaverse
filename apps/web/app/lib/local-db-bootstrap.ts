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

export interface BundledMigrations {
  readonly journal: BundledMigrationJournal;
  readonly files: readonly BundledMigrationFile[];
}

/** The bundled migrations, in order, exactly as `getLocalDb()` has always applied them. */
export async function loadBundledMigrations(): Promise<BundledMigrations> {
  const { BUNDLED_MIGRATIONS } = await import('./bundled-migrations-data.js');
  return BUNDLED_MIGRATIONS;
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

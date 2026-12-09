/**
 * A fast, WASM-free answer to "has this browser ever opened the local library?".
 *
 * The onboarding gate needs it to send a fresh profile straight to setup without
 * waiting for the SQLite worker, its WASM binary and the first migrations. It
 * only reads storage metadata: the OPFS snapshot slots the browser data host
 * writes, and the IndexedDB database the fallback path uses. Both checks are
 * read-only and never create a store. On Electron (native data host present)
 * the metadata cannot answer, so the probe reports local data and lets the
 * database decide.
 */
const OPFS_SNAPSHOT_FILES = ['mangaverse.sqlite.0', 'mangaverse.sqlite.1'] as const;
const INDEXED_DB_NAME = 'mangaverse-local-db';

/**
 * Present only in the Electron app, where the preload exposes the native data
 * host (the same seam `local-db.ts` connects through). Electron's SQLite file
 * lives outside OPFS/IndexedDB, so the snapshot checks below can never see
 * it: without this, every desktop launch reads as a fresh profile and sends
 * onboarded users into setup. Unknown is not fresh — report local data and
 * let the database answer once it opens.
 */
function hasNativeDataHost(): boolean {
  const bridge = (globalThis as { mangaverseDataHost?: { connect?: unknown } }).mangaverseDataHost;
  return typeof bridge?.connect === 'function';
}

async function hasOpfsSnapshot(): Promise<boolean> {
  const storage = globalThis.navigator?.storage;
  if (typeof storage?.getDirectory !== 'function') return false;
  const root = await storage.getDirectory().catch(() => null);
  if (root === null) return false;
  for (const name of OPFS_SNAPSHOT_FILES) {
    const found = await root.getFileHandle(name).then(
      () => true,
      () => false,
    );
    if (found) return true;
  }
  return false;
}

async function hasIndexedDbStore(): Promise<boolean> {
  const idb = globalThis.indexedDB;
  if (typeof idb?.databases !== 'function') return false;
  const list = await idb.databases().catch(() => []);
  return list.some((database) => database.name === INDEXED_DB_NAME);
}

/** True when this browser already holds a local library snapshot. */
async function hasLocalData(): Promise<boolean> {
  if (typeof window === 'undefined') return false;
  if (hasNativeDataHost()) return true;
  if (await hasOpfsSnapshot()) return true;
  return hasIndexedDbStore();
}

let probe: Promise<boolean> | undefined;

/**
 * The single, memoized probe for this page load. `LocalDbProvider` awaits it
 * before opening the database, so the check always sees the storage state from
 * before this session created anything.
 */
export function localDataProbe(): Promise<boolean> {
  probe ??= hasLocalData();
  return probe;
}

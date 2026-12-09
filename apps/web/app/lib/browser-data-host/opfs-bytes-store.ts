// OPFS-backed snapshot store for the browser data host (W8). Lives in the Worker:
// `createSyncAccessHandle` is worker-only and gives this host the sole writable handle,
// so a second tab cannot open the same database even if the lock is bypassed.
import type { PersistedBytesStore, PersistedSnapshot } from '@app/db/browser';

interface SyncAccessHandle {
  read(buffer: Uint8Array, options?: { at?: number }): number;
  write(buffer: Uint8Array, options?: { at?: number }): number;
  truncate(size: number): void;
  getSize(): number;
  flush(): void;
  close(): void;
}

interface SyncAccessFileHandle {
  createSyncAccessHandle(): Promise<SyncAccessHandle>;
}

const DATABASE_FILE = 'mangaverse.sqlite';
const META_FILE = 'mangaverse.sqlite.meta.json';

const encoder = new TextEncoder();
const decoder = new TextDecoder();

function readAll(handle: SyncAccessHandle): Uint8Array {
  const size = handle.getSize();
  const bytes = new Uint8Array(size);
  if (size > 0) handle.read(bytes, { at: 0 });
  return bytes;
}

function writeAll(handle: SyncAccessHandle, bytes: Uint8Array): void {
  handle.truncate(0);
  if (bytes.byteLength > 0) handle.write(bytes, { at: 0 });
  handle.flush();
}

export interface OpfsBytesStore extends PersistedBytesStore {
  /** True when a snapshot is already stored, so an IndexedDB import is not repeated. */
  hasSnapshot(): boolean;
  close(): void;
}

export interface OpfsDirectory {
  getFileHandle(name: string, options?: { create?: boolean }): Promise<SyncAccessFileHandle>;
}

function defaultStorage(): StorageManager | undefined {
  const storage = (globalThis.navigator as Navigator | undefined)?.storage;
  return storage;
}

/**
 * Opens the database store in OPFS, or returns `null` where the browser cannot provide a
 * synchronous access handle (older Safari, private modes, a non-worker context). The
 * caller then keeps today's IndexedDB path.
 */
export async function createOpfsPersistedBytesStore(
  directory?: Promise<OpfsDirectory>,
): Promise<OpfsBytesStore | null> {
  const storage = defaultStorage();
  if (directory === undefined && storage?.getDirectory === undefined) return null;
  const root = (await Promise.resolve(
    directory ?? storage?.getDirectory?.() ?? Promise.reject(new Error('no OPFS')),
  ).catch(() => null)) as OpfsDirectory | null;
  if (root === null) return null;
  return openStore(root).catch(() => null);
}

async function openStore(root: OpfsDirectory): Promise<OpfsBytesStore | null> {
  const [dataFile, metaFile] = await Promise.all([
    root.getFileHandle(DATABASE_FILE, { create: true }),
    root.getFileHandle(META_FILE, { create: true }),
  ]);
  if (typeof dataFile.createSyncAccessHandle !== 'function') return null;
  const [data, meta] = await Promise.all([
    dataFile.createSyncAccessHandle(),
    metaFile.createSyncAccessHandle(),
  ]);
  let version = readVersion(meta);

  return {
    hasSnapshot: () => data.getSize() > 0,
    read: async (): Promise<PersistedSnapshot | undefined> => {
      const bytes = readAll(data);
      if (bytes.byteLength === 0) return undefined;
      return { bytes, version };
    },
    write: async (bytes, expectedVersion): Promise<PersistedSnapshot | null> => {
      if (expectedVersion !== version) return null;
      writeAll(data, bytes);
      version = expectedVersion + 1;
      writeVersion(meta, version);
      return { bytes, version };
    },
    clear: async (): Promise<void> => {
      writeAll(data, new Uint8Array());
      version = 0;
      writeVersion(meta, 0);
    },
    close: () => {
      data.close();
      meta.close();
    },
  };
}

function readVersion(meta: SyncAccessHandle): number {
  const bytes = readAll(meta);
  if (bytes.byteLength === 0) return 0;
  // The meta file is this module's own `{"version":N}`; a damaged value reads as 0.
  const match = /"version"\s*:\s*(\d+)/.exec(decoder.decode(bytes));
  return match === null ? 0 : Number(match[1]);
}

function writeVersion(meta: SyncAccessHandle, version: number): void {
  writeAll(meta, encoder.encode(JSON.stringify({ version })));
}

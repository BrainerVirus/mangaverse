// Page/cover blobs for the web build (W10). OPFS is preferred where the browser can write
// files (no blobs inside SQLite either way); IndexedDB remains the fallback and the source
// of blobs written before this switch, so the move is backward compatible.
import {
  deleteIndexedDbBlob,
  getIndexedDbBlob,
  listIndexedDbBlobKeys,
  putIndexedDbBlob,
  type StoredBlobRecord,
} from './blob-storage-idb.js';

const DIRECTORY_NAME = 'mangaverse-blobs';
const FILE_PREFIX = 'blob-';

interface WritableStreamLike {
  write(data: ArrayBuffer | Blob): Promise<void>;
  close(): Promise<void>;
}

interface FileHandleLike {
  getFile(): Promise<File>;
  createWritable?: () => Promise<WritableStreamLike>;
}

interface DirectoryLike {
  getFileHandle(name: string, options?: { create?: boolean }): Promise<FileHandleLike>;
  getDirectoryHandle(name: string, options?: { create?: boolean }): Promise<DirectoryLike>;
  removeEntry(name: string): Promise<void>;
  values(): AsyncIterable<{ name: string }>;
}

let directoryPromise: Promise<DirectoryLike | null> | undefined;

function storageManager(): StorageManager | undefined {
  return (globalThis.navigator as Navigator | undefined)?.storage;
}

async function opfsDirectory(): Promise<DirectoryLike | null> {
  if (directoryPromise !== undefined) return directoryPromise;
  directoryPromise = (async () => {
    const storage = storageManager();
    if (storage?.getDirectory === undefined) return null;
    return storage
      .getDirectory()
      .then((root) =>
        (root as unknown as DirectoryLike).getDirectoryHandle(DIRECTORY_NAME, { create: true }),
      )
      .catch(() => null);
  })();
  return directoryPromise;
}

function fileName(key: string): string {
  // Blob keys use ':' and can be long; percent-encoding keeps them legal on every
  // file system the browser maps OPFS onto.
  return `${FILE_PREFIX}${encodeURIComponent(key)}`;
}

const encoder = new TextEncoder();
const decoder = new TextDecoder();

/** `[2-byte mime length][mime][bytes]`, because OPFS loses a file's MIME type. */
function pack(mimeType: string, data: ArrayBuffer): ArrayBuffer {
  const mime = encoder.encode(mimeType);
  const buffer = new ArrayBuffer(2 + mime.byteLength + data.byteLength);
  const out = new Uint8Array(buffer);
  out[0] = mime.byteLength >> 8;
  out[1] = mime.byteLength & 0xff;
  out.set(mime, 2);
  out.set(new Uint8Array(data), 2 + mime.byteLength);
  return buffer;
}

function unpack(bytes: Uint8Array): StoredBlobRecord {
  if (bytes.byteLength < 2) return { data: bytes.buffer as ArrayBuffer, mimeType: '' };
  const mimeLength = ((bytes[0] ?? 0) << 8) | (bytes[1] ?? 0);
  const start = 2 + mimeLength;
  return {
    mimeType: decoder.decode(bytes.subarray(2, start)),
    data: bytes.buffer.slice(start) as ArrayBuffer,
  };
}

async function writeOpfs(
  directory: DirectoryLike,
  key: string,
  data: ArrayBuffer,
  mimeType: string,
): Promise<boolean> {
  const file = await directory.getFileHandle(fileName(key), { create: true });
  if (file.createWritable === undefined) return false;
  const writable = await file.createWritable();
  await writable.write(pack(mimeType, data));
  await writable.close();
  return true;
}

async function readOpfs(
  directory: DirectoryLike,
  key: string,
): Promise<StoredBlobRecord | undefined> {
  const file = await directory.getFileHandle(fileName(key));
  const stored = await file.getFile();
  return unpack(new Uint8Array(await stored.arrayBuffer()));
}

export async function putWebBlob(
  key: string,
  data: ArrayBuffer,
  mimeType: string,
  indexedDB?: IDBFactory,
): Promise<void> {
  const directory = await opfsDirectory();
  if (directory !== null) {
    const written = await writeOpfs(directory, key, data, mimeType).catch(() => false);
    if (written) return;
  }
  if (!indexedDB) throw new Error('Blob storage is not available in this environment.');
  await putIndexedDbBlob(key, data, mimeType, { indexedDB });
}

export async function getWebBlob(
  key: string,
  indexedDB?: IDBFactory,
): Promise<StoredBlobRecord | undefined> {
  const directory = await opfsDirectory();
  if (directory !== null) {
    // Not in OPFS? Fall through to an IndexedDB blob from before the switch.
    const stored = await readOpfs(directory, key).catch(() => undefined);
    if (stored !== undefined) return stored;
  }
  if (!indexedDB) return undefined;
  return getIndexedDbBlob(key, { indexedDB });
}

export async function deleteWebBlob(key: string, indexedDB?: IDBFactory): Promise<void> {
  const directory = await opfsDirectory();
  if (directory !== null) {
    // Absent in OPFS; an older IndexedDB copy may still exist.
    await directory.removeEntry(fileName(key)).catch(() => undefined);
  }
  if (indexedDB) await deleteIndexedDbBlob(key, { indexedDB });
}

function decodeKey(name: string): Promise<string | null> {
  if (!name.startsWith(FILE_PREFIX)) return Promise.resolve(null);
  return Promise.resolve(name.slice(FILE_PREFIX.length))
    .then(decodeURIComponent)
    .catch(() => null);
}

export async function listWebBlobKeys(indexedDB?: IDBFactory): Promise<string[]> {
  const keys = new Set<string>();
  const directory = await opfsDirectory();
  if (directory !== null) {
    for await (const entry of directory.values()) {
      const key = await decodeKey(entry.name);
      if (key !== null) keys.add(key);
    }
  }
  if (indexedDB) {
    for (const key of await listIndexedDbBlobKeys({ indexedDB })) keys.add(key);
  }
  return [...keys];
}

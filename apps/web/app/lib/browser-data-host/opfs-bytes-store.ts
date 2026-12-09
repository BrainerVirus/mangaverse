// OPFS-backed snapshot store for the browser data host (W8). Lives in the Worker:
// `createSyncAccessHandle` is worker-only and gives this host the sole writable handle,
// so a second tab cannot open the same database even if the lock is bypassed.
//
// Torn-write safety (F2): the snapshot alternates between two slots. Each slot carries
// its own `[magic][version][length]` header and is invalidated before its payload is
// rewritten, so a crash or quota error mid-write leaves the other, complete slot as the
// highest valid version. Opening repairs a torn state instead of refusing every write
// forever. The single-file layout from the first implementation is adopted once.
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

export interface OpfsDirectory {
  getFileHandle(name: string, options?: { create?: boolean }): Promise<SyncAccessFileHandle>;
  removeEntry?(name: string): Promise<void>;
}

const SLOT_FILES = ['mangaverse.sqlite.0', 'mangaverse.sqlite.1'] as const;
const LEGACY_DATA_FILE = 'mangaverse.sqlite';
const LEGACY_META_FILE = 'mangaverse.sqlite.meta.json';
const HEADER_SIZE = 12;
const MAGIC = 0x4d475631; // "MGV1"
const EMPTY_VERSION = 0;

const encoder = new TextEncoder();
const decoder = new TextDecoder();

function readAll(handle: SyncAccessHandle): Uint8Array {
  const size = handle.getSize();
  const bytes = new Uint8Array(size);
  if (size > 0) handle.read(bytes, { at: 0 });
  return bytes;
}

function header(version: number, length: number): Uint8Array {
  const bytes = new Uint8Array(HEADER_SIZE);
  const view = new DataView(bytes.buffer);
  view.setUint32(0, MAGIC, false);
  view.setUint32(4, version, false);
  view.setUint32(8, length, false);
  return bytes;
}

function parseHeader(bytes: Uint8Array): { version: number; length: number } | null {
  if (bytes.byteLength < HEADER_SIZE) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (view.getUint32(0, false) !== MAGIC) return null;
  const version = view.getUint32(4, false);
  const length = view.getUint32(8, false);
  if (version === EMPTY_VERSION || length === 0) return null;
  return { version, length };
}

interface SlotSnapshot {
  readonly slot: 0 | 1;
  readonly version: number;
  readonly bytes: Uint8Array;
}

function readSlot(slot: 0 | 1, handle: SyncAccessHandle): SlotSnapshot | null {
  const size = handle.getSize();
  if (size < HEADER_SIZE) return null;
  const headerBytes = new Uint8Array(HEADER_SIZE);
  handle.read(headerBytes, { at: 0 });
  const parsed = parseHeader(headerBytes);
  if (parsed === null) return null;
  if (size < HEADER_SIZE + parsed.length) return null;
  const bytes = new Uint8Array(parsed.length);
  const read = handle.read(bytes, { at: HEADER_SIZE });
  if (read !== parsed.length) return null;
  return { slot, version: parsed.version, bytes };
}

/** Writes a slot atomically from the reader's point of view: invalid, payload, then valid. */
function writeSlot(handle: SyncAccessHandle, version: number, bytes: Uint8Array): void {
  // A crash after this flush leaves an invalid header, so the other slot still wins.
  handle.write(header(EMPTY_VERSION, 0), { at: 0 });
  handle.flush();
  if (bytes.byteLength > 0) handle.write(bytes, { at: HEADER_SIZE });
  handle.flush();
  handle.write(header(version, bytes.byteLength), { at: 0 });
  handle.flush();
}

function writeInvalid(handle: SyncAccessHandle): void {
  handle.write(header(EMPTY_VERSION, 0), { at: 0 });
  handle.flush();
}

function legacyVersion(meta: Uint8Array | undefined): number {
  if (meta === undefined || meta.byteLength === 0) return 1;
  const match = /"version"\s*:\s*(\d+)/.exec(decoder.decode(meta));
  const parsed = match === null ? 1 : Number(match[1]);
  return parsed > 0 ? parsed : 1;
}

export interface OpfsBytesStore extends PersistedBytesStore {
  /** True when a snapshot is already stored, so an IndexedDB import is not repeated. */
  hasSnapshot(): boolean;
  close(): void;
}

function defaultStorage(): StorageManager | undefined {
  return (globalThis.navigator as Navigator | undefined)?.storage;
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
  const handles = await Promise.all(
    SLOT_FILES.map(async (name) => {
      const file = await root.getFileHandle(name, { create: true });
      if (typeof file.createSyncAccessHandle !== 'function') return null;
      return file.createSyncAccessHandle();
    }),
  );
  if (handles[0] === null || handles[0] === undefined) return null;
  if (handles[1] === null || handles[1] === undefined) return null;
  const slots = [handles[0], handles[1]] as [SyncAccessHandle, SyncAccessHandle];

  let current: SlotSnapshot | null = pickHighest([readSlot(0, slots[0]), readSlot(1, slots[1])]);
  if (current === null) {
    current = await adoptLegacySnapshot(root, slots[0]);
  }

  let version = current?.version ?? EMPTY_VERSION;
  // With nothing stored, the first write goes to slot 0.
  let active: 0 | 1 = current?.slot ?? 1;
  let bytes: Uint8Array | undefined = current?.bytes;

  const refresh = (): void => {
    const highest = pickHighest([readSlot(0, slots[0]), readSlot(1, slots[1])]);
    if (highest === null) {
      version = EMPTY_VERSION;
      active = 1;
      bytes = undefined;
      return;
    }
    version = highest.version;
    active = highest.slot;
    bytes = highest.bytes;
  };

  return {
    hasSnapshot: () => version > EMPTY_VERSION,
    read: async (): Promise<PersistedSnapshot | undefined> => {
      if (version === EMPTY_VERSION || bytes === undefined) return undefined;
      return { bytes, version };
    },
    write: async (next, expectedVersion): Promise<PersistedSnapshot | null> => {
      if (expectedVersion !== version) {
        // Another writer advanced; report the latest rather than overwriting it.
        refresh();
        return null;
      }
      const target: 0 | 1 = active === 0 ? 1 : 0;
      writeSlot(slots[target], version + 1, next);
      active = target;
      version += 1;
      bytes = next;
      return { bytes: next, version };
    },
    clear: async (): Promise<void> => {
      writeInvalid(slots[0]);
      writeInvalid(slots[1]);
      version = EMPTY_VERSION;
      active = 1;
      bytes = undefined;
    },
    close: () => {
      slots[0].close();
      slots[1].close();
    },
  };
}

function pickHighest(candidates: readonly (SlotSnapshot | null)[]): SlotSnapshot | null {
  let highest: SlotSnapshot | null = null;
  for (const candidate of candidates) {
    if (candidate === null) continue;
    if (highest === null || candidate.version > highest.version) highest = candidate;
  }
  return highest;
}

/** Adopts the first implementation's single-file snapshot once, then removes it. */
async function adoptLegacySnapshot(
  root: OpfsDirectory,
  slot: SyncAccessHandle,
): Promise<SlotSnapshot | null> {
  const legacyData = await root
    .getFileHandle(LEGACY_DATA_FILE)
    .then((file) => file.createSyncAccessHandle())
    .catch(() => null);
  if (legacyData === null) return null;
  const data = readAll(legacyData);
  legacyData.close();
  if (data.byteLength === 0) {
    // A stale sidecar with no data is the torn state F2 measured; treat it as empty.
    await removeLegacyFiles(root);
    return null;
  }
  const meta = await root
    .getFileHandle(LEGACY_META_FILE)
    .then((file) => file.createSyncAccessHandle())
    .then((handle) => {
      const bytes = readAll(handle);
      handle.close();
      return bytes;
    })
    .catch(() => undefined);
  const version = legacyVersion(meta);
  writeSlot(slot, version, data);
  await removeLegacyFiles(root);
  return { slot: 0, version, bytes: data };
}

async function removeLegacyFiles(root: OpfsDirectory): Promise<void> {
  const removeEntry = root.removeEntry?.bind(root);
  if (removeEntry === undefined) return;
  await Promise.all(
    [LEGACY_DATA_FILE, LEGACY_META_FILE].map((name) => removeEntry(name).catch(() => undefined)),
  );
}

/** Kept for the legacy meta file's encoding and any future diagnostic. */
export function encodeLegacyMeta(version: number): Uint8Array {
  return encoder.encode(JSON.stringify({ version }));
}

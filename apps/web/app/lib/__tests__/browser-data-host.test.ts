import { describe, expect, it } from 'vitest';
import { detectBrowserHostSupport } from '../browser-data-host/index.js';
import {
  createOpfsPersistedBytesStore,
  encodeLegacyMeta,
  type OpfsDirectory,
} from '../browser-data-host/opfs-bytes-store.js';

const ALL_CAPABILITIES = {
  dedicatedWorker: true,
  messageChannel: true,
  broadcastChannel: true,
  webLocks: true,
  opfs: true,
  syncAccessHandle: true,
  secureContext: true,
} as const;

const SLOT_A = 'mangaverse.sqlite.0';
const SLOT_B = 'mangaverse.sqlite.1';
const LEGACY_DATA = 'mangaverse.sqlite';
const LEGACY_META = 'mangaverse.sqlite.meta.json';

describe('detectBrowserHostSupport', () => {
  it('Given every browser capability, When detecting, Then the Worker host is used', () => {
    expect(detectBrowserHostSupport(ALL_CAPABILITIES)).toBe(true);
  });

  it('Given no Web Locks, When detecting, Then it falls back to the IndexedDB path', () => {
    expect(detectBrowserHostSupport({ ...ALL_CAPABILITIES, webLocks: false })).toBe(false);
  });

  it('Given no OPFS or no sync access handle, When detecting, Then it falls back', () => {
    expect(detectBrowserHostSupport({ ...ALL_CAPABILITIES, opfs: false })).toBe(false);
    expect(detectBrowserHostSupport({ ...ALL_CAPABILITIES, syncAccessHandle: false })).toBe(false);
  });

  it('Given an insecure context, When detecting, Then it falls back', () => {
    expect(detectBrowserHostSupport({ ...ALL_CAPABILITIES, secureContext: false })).toBe(false);
  });
});

interface FakeFile {
  bytes: Uint8Array;
}

interface FakeDirectory {
  readonly directory: OpfsDirectory;
  readonly files: Map<string, FakeFile>;
}

/** A shared byte buffer standing in for one OPFS file. */
function fakeHandle(file: FakeFile) {
  return {
    async createSyncAccessHandle() {
      return {
        read(buffer: Uint8Array, options?: { at?: number }) {
          const at = options?.at ?? 0;
          const slice = file.bytes.slice(at, at + buffer.byteLength);
          buffer.set(slice);
          return slice.byteLength;
        },
        write(buffer: Uint8Array, options?: { at?: number }) {
          const at = options?.at ?? 0;
          const next = new Uint8Array(Math.max(file.bytes.byteLength, at + buffer.byteLength));
          next.set(file.bytes);
          next.set(buffer, at);
          file.bytes = next;
          return buffer.byteLength;
        },
        truncate(size: number) {
          const next = new Uint8Array(size);
          next.set(file.bytes.slice(0, size));
          file.bytes = next;
        },
        getSize() {
          return file.bytes.byteLength;
        },
        flush() {},
        close() {},
      };
    },
  };
}

function fakeDirectory(): FakeDirectory {
  const files = new Map<string, FakeFile>();
  const directory: OpfsDirectory = {
    async getFileHandle(name: string, options?: { create?: boolean }) {
      let file = files.get(name);
      if (file === undefined) {
        if (options?.create !== true) throw new Error(`missing ${name}`);
        file = { bytes: new Uint8Array() };
        files.set(name, file);
      }
      return fakeHandle(file);
    },
    async removeEntry(name: string) {
      files.delete(name);
    },
  };
  return { directory, files };
}

function put(files: Map<string, FakeFile>, name: string, bytes: Uint8Array): void {
  files.set(name, { bytes });
}

/** A valid slot header (magic "MGV1", version, length), matching the store's layout. */
function header(version: number, length: number): Uint8Array {
  const bytes = new Uint8Array(12);
  const view = new DataView(bytes.buffer);
  view.setUint32(0, 0x4d475631, false);
  view.setUint32(4, version, false);
  view.setUint32(8, length, false);
  return bytes;
}

function concat(...parts: readonly Uint8Array[]): Uint8Array {
  const total = parts.reduce((sum, part) => sum + part.byteLength, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.byteLength;
  }
  return out;
}

async function open(fake: FakeDirectory) {
  return createOpfsPersistedBytesStore(Promise.resolve(fake.directory));
}

describe('OPFS snapshot store', () => {
  it('Given no stored snapshot, When read, Then it reports none', async () => {
    const store = await open(fakeDirectory());
    expect(store).not.toBeNull();
    expect(store?.hasSnapshot()).toBe(false);
    expect(await store?.read()).toBeUndefined();
  });

  it('Given writes, When read back after a reopen, Then the latest snapshot survives', async () => {
    const fake = fakeDirectory();
    const store = await open(fake);
    expect(store).not.toBeNull();
    const first = new Uint8Array([1, 2, 3, 4]);
    const second = new Uint8Array([5, 6, 7]);

    expect(await store!.write(first, 0)).toEqual({ bytes: first, version: 1 });
    expect(await store!.write(second, 1)).toEqual({ bytes: second, version: 2 });
    expect(store!.hasSnapshot()).toBe(true);

    // The next app launch reads the highest complete slot.
    const reopened = await open(fake);
    expect(await reopened?.read()).toEqual({ bytes: second, version: 2 });
  });

  it('Given a stale expected version, When writing, Then it refuses and keeps the snapshot', async () => {
    const store = await open(fakeDirectory());
    await store!.write(new Uint8Array([1]), 0);

    expect(await store!.write(new Uint8Array([2]), 0)).toBeNull();
    expect((await store!.read())?.bytes).toEqual(new Uint8Array([1]));
  });

  it('Given a stored snapshot, When cleared, Then nothing remains', async () => {
    const store = await open(fakeDirectory());
    await store!.write(new Uint8Array([9]), 0);
    await store!.clear();

    expect(store!.hasSnapshot()).toBe(false);
    expect(await store!.read()).toBeUndefined();
  });

  it('Given OPFS unavailable, When opening, Then it returns null so the caller falls back', async () => {
    const store = await createOpfsPersistedBytesStore(Promise.reject(new Error('no OPFS')));
    expect(store).toBeNull();
  });

  it('Given a crash mid-write to the next slot, When reopening, Then the previous snapshot wins and a write is accepted', async () => {
    const fake = fakeDirectory();
    const store = await open(fake);
    const previous = new Uint8Array([1, 2, 3]);
    await store!.write(previous, 0); // slot A, version 1
    store!.close();

    // Simulate a torn write to slot B: a header that claims version 2 / 100 bytes,
    // followed by only three payload bytes.
    put(fake.files, SLOT_B, concat(header(2, 100), new Uint8Array([9, 9, 9])));

    const reopened = await open(fake);
    expect(await reopened?.read()).toEqual({ bytes: previous, version: 1 });

    const next = new Uint8Array([4, 5]);
    expect(await reopened!.write(next, 1)).toEqual({ bytes: next, version: 2 });
    expect(await reopened?.read()).toEqual({ bytes: next, version: 2 });
  });

  it('Given both slots torn with no complete snapshot, When reopening, Then writes are accepted again', async () => {
    const fake = fakeDirectory();
    const store = await open(fake);
    await store!.write(new Uint8Array([1]), 0); // slot A, version 1
    store!.close();

    // The exact F2 failure: a stale header/version with no usable payload.
    put(fake.files, SLOT_A, concat(header(5, 100), new Uint8Array([7])));
    put(fake.files, SLOT_B, header(6, 0));

    const reopened = await open(fake);
    expect(reopened).not.toBeNull();
    expect(reopened?.hasSnapshot()).toBe(false);
    expect(await reopened?.read()).toBeUndefined();

    const recovered = new Uint8Array([8, 8]);
    expect(await reopened!.write(recovered, 0)).toEqual({ bytes: recovered, version: 1 });
  });

  it('Given the first implementation snapshot, When opening, Then it is adopted once and removed', async () => {
    const fake = fakeDirectory();
    const legacyBytes = new Uint8Array([10, 11, 12]);
    put(fake.files, LEGACY_DATA, legacyBytes);
    put(fake.files, LEGACY_META, encodeLegacyMeta(3));

    const store = await open(fake);
    expect(await store?.read()).toEqual({ bytes: legacyBytes, version: 3 });
    expect(fake.files.has(LEGACY_DATA)).toBe(false);
    expect(fake.files.has(LEGACY_META)).toBe(false);

    const next = new Uint8Array([13]);
    expect(await store!.write(next, 3)).toEqual({ bytes: next, version: 4 });
  });

  it('Given a stale legacy sidecar with empty data, When opening, Then writes are accepted again', async () => {
    const fake = fakeDirectory();
    put(fake.files, LEGACY_DATA, new Uint8Array());
    put(fake.files, LEGACY_META, encodeLegacyMeta(5));

    const store = await open(fake);
    expect(store?.hasSnapshot()).toBe(false);
    expect(await store?.read()).toBeUndefined();

    const recovered = new Uint8Array([14]);
    expect(await store!.write(recovered, 0)).toEqual({ bytes: recovered, version: 1 });
  });
});

import { describe, expect, it } from 'vitest';
import { detectBrowserHostSupport } from '../browser-data-host/index.js';
import {
  createOpfsPersistedBytesStore,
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

function fakeDirectory(): OpfsDirectory {
  const files = new Map<string, FakeFile>();
  return {
    async getFileHandle(name: string) {
      let file = files.get(name);
      if (file === undefined) {
        file = { bytes: new Uint8Array() };
        files.set(name, file);
      }
      return fakeHandle(file);
    },
  };
}

describe('OPFS snapshot store', () => {
  it('Given no stored snapshot, When read, Then it reports none', async () => {
    const store = await createOpfsPersistedBytesStore(Promise.resolve(fakeDirectory()));
    expect(store).not.toBeNull();
    expect(store?.hasSnapshot()).toBe(false);
    expect(await store?.read()).toBeUndefined();
  });

  it('Given a write, When read back, Then bytes and a bumped version survive', async () => {
    const directory = fakeDirectory();
    const store = await createOpfsPersistedBytesStore(Promise.resolve(directory));
    expect(store).not.toBeNull();
    const bytes = new Uint8Array([1, 2, 3, 4]);

    const committed = await store!.write(bytes, 0);
    expect(committed).toEqual({ bytes, version: 1 });
    expect(store!.hasSnapshot()).toBe(true);

    // A second open (the next app launch) reads the same file.
    const reopened = await createOpfsPersistedBytesStore(Promise.resolve(directory));
    expect(await reopened?.read()).toEqual({ bytes, version: 1 });
  });

  it('Given a stale expected version, When writing, Then it refuses and keeps the snapshot', async () => {
    const store = await createOpfsPersistedBytesStore(Promise.resolve(fakeDirectory()));
    await store!.write(new Uint8Array([1]), 0);

    expect(await store!.write(new Uint8Array([2]), 0)).toBeNull();
    expect((await store!.read())?.bytes).toEqual(new Uint8Array([1]));
  });

  it('Given a stored snapshot, When cleared, Then nothing remains', async () => {
    const store = await createOpfsPersistedBytesStore(Promise.resolve(fakeDirectory()));
    await store!.write(new Uint8Array([9]), 0);
    await store!.clear();

    expect(store!.hasSnapshot()).toBe(false);
    expect(await store!.read()).toBeUndefined();
  });

  it('Given OPFS unavailable, When opening, Then it returns null so the caller falls back', async () => {
    const store = await createOpfsPersistedBytesStore(Promise.reject(new Error('no OPFS')));
    expect(store).toBeNull();
  });
});

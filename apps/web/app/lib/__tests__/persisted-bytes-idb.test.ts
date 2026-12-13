import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createIndexedDbPersistedBytesStore } from '../persisted-bytes-idb.js';

/**
 * A minimal in-memory IndexedDB fake covering only the surface the store uses:
 * open (+upgrade), one transaction with get/put/delete, and close. Callbacks
 * are deferred to microtasks because the store assigns handlers right after
 * each call returns, exactly like real IndexedDB requests.
 */
interface FakeControls {
  failOpenWith: Error | null | undefined;
  failGetWith: Error | null | undefined;
  failPutWith: Error | null | undefined;
  failDeleteWith: Error | null | undefined;
  failTxWith: Error | null | undefined;
  readonly closedDbs: number;
}

class FakeRequest<T> {
  result!: T;
  error: Error | null = null;
  onsuccess: (() => void) | null = null;
  onerror: (() => void) | null = null;
  onupgradeneeded: (() => void) | null = null;
}

function installFakeIndexedDb(): FakeControls {
  const data = new Map<string, unknown>();
  const storeNames = new Set<string>();
  let created = false;
  let closedDbs = 0;

  const controls: FakeControls = {
    failOpenWith: undefined,
    failGetWith: undefined,
    failPutWith: undefined,
    failDeleteWith: undefined,
    failTxWith: undefined,
    get closedDbs() {
      return closedDbs;
    },
  };

  const makeTransaction = () => {
    const tx = {
      error: null as Error | null,
      oncomplete: null as (() => void) | null,
      onerror: null as (() => void) | null,
      objectStore: (_name: string) => ({
        get: (key: string) => {
          const request = new FakeRequest<unknown>();
          queueMicrotask(() => {
            if (controls.failGetWith !== undefined) {
              request.error = controls.failGetWith;
              request.onerror?.();
              return;
            }
            request.result = data.get(key);
            request.onsuccess?.();
          });
          return request;
        },
        put: (value: unknown, key: string) => {
          const request = new FakeRequest<undefined>();
          queueMicrotask(() => {
            if (controls.failPutWith !== undefined) {
              request.error = controls.failPutWith;
              request.onerror?.();
              return;
            }
            data.set(key, value);
            request.onsuccess?.();
            queueMicrotask(() => completeTx(tx));
          });
          return request;
        },
        delete: (key: string) => {
          const request = new FakeRequest<undefined>();
          queueMicrotask(() => {
            if (controls.failDeleteWith !== undefined) {
              request.error = controls.failDeleteWith;
              request.onerror?.();
              return;
            }
            data.delete(key);
            request.onsuccess?.();
            queueMicrotask(() => completeTx(tx));
          });
          return request;
        },
      }),
    };
    const completeTx = (candidate: typeof tx) => {
      if (controls.failTxWith !== undefined) {
        candidate.error = controls.failTxWith;
        candidate.onerror?.();
        return;
      }
      candidate.oncomplete?.();
    };
    return tx;
  };

  const fakeDb = {
    objectStoreNames: { contains: (name: string) => storeNames.has(name) },
    createObjectStore: (name: string) => {
      storeNames.add(name);
      return {};
    },
    transaction: (_name: string, _mode: string) => makeTransaction(),
    close: () => {
      closedDbs += 1;
    },
  };

  const fakeIndexedDB = {
    open: (_name: string, _version: number) => {
      const request = new FakeRequest<typeof fakeDb>();
      request.result = fakeDb;
      queueMicrotask(() => {
        if (controls.failOpenWith !== undefined) {
          request.error = controls.failOpenWith;
          request.onerror?.();
          return;
        }
        if (!created) {
          created = true;
          request.onupgradeneeded?.();
        }
        request.onsuccess?.();
      });
      return request;
    },
  };

  vi.stubGlobal('indexedDB', fakeIndexedDB);
  return controls;
}

const BYTES_A = new Uint8Array([1, 2, 3]);
const BYTES_B = new Uint8Array([4, 5]);

let controls: FakeControls;

beforeEach(() => {
  controls = installFakeIndexedDb();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('createIndexedDbPersistedBytesStore', () => {
  it('Given nothing stored, When reading, Then undefined (a fresh profile, not an error)', async () => {
    const store = createIndexedDbPersistedBytesStore();

    await expect(store.read()).resolves.toBeUndefined();
    expect(controls.closedDbs).toBe(1);
  });

  it('Given version 0 expected, When writing, Then the snapshot lands at version 1 and reads back', async () => {
    const store = createIndexedDbPersistedBytesStore();

    await expect(store.write(BYTES_A, 0)).resolves.toEqual({ bytes: BYTES_A, version: 1 });
    // A second store instance over the same database sees the same snapshot.
    await expect(createIndexedDbPersistedBytesStore().read()).resolves.toEqual({
      bytes: BYTES_A,
      version: 1,
    });
  });

  it('Given a stale expected version, When writing, Then null and the stored bytes are untouched', async () => {
    const store = createIndexedDbPersistedBytesStore();
    await store.write(BYTES_A, 0);

    // Another tab already advanced the snapshot; our CAS must lose, not overwrite.
    await expect(store.write(BYTES_B, 0)).resolves.toBeNull();
    await expect(store.read()).resolves.toEqual({ bytes: BYTES_A, version: 1 });
  });

  it('Given the current version, When writing, Then the version increments by exactly one', async () => {
    const store = createIndexedDbPersistedBytesStore();
    await store.write(BYTES_A, 0);

    await expect(store.write(BYTES_B, 1)).resolves.toEqual({ bytes: BYTES_B, version: 2 });
    await expect(store.write(BYTES_B, 2)).resolves.toEqual({ bytes: BYTES_B, version: 3 });
  });

  it('Given a stored snapshot, When cleared, Then reads are empty and version 0 is writable again', async () => {
    const store = createIndexedDbPersistedBytesStore();
    await store.write(BYTES_A, 0);

    await store.clear();

    await expect(store.read()).resolves.toBeUndefined();
    await expect(store.write(BYTES_B, 0)).resolves.toEqual({ bytes: BYTES_B, version: 1 });
  });

  it('Given the database cannot open, When reading or writing, Then the open error surfaces', async () => {
    const store = createIndexedDbPersistedBytesStore();
    const failure = new Error('quota exceeded');
    controls.failOpenWith = failure;

    await expect(store.read()).rejects.toBe(failure);
    await expect(store.write(BYTES_A, 0)).rejects.toBe(failure);
    await expect(store.clear()).rejects.toBe(failure);
  });

  it('Given the open request carries no error object, When opening fails, Then a generic error is used', async () => {
    const store = createIndexedDbPersistedBytesStore();
    controls.failOpenWith = null;

    await expect(store.read()).rejects.toThrow('Failed to open local database store.');
  });

  it('Given the read request fails, When reading, Then the request error surfaces', async () => {
    const store = createIndexedDbPersistedBytesStore();
    const failure = new Error('read boom');
    controls.failGetWith = failure;

    await expect(store.read()).rejects.toBe(failure);
  });

  it('Given the read request fails without an error object, When reading, Then a generic error is used', async () => {
    const store = createIndexedDbPersistedBytesStore();
    controls.failGetWith = null;

    await expect(store.read()).rejects.toThrow('Failed to read snapshot.');
  });

  it('Given the compare-and-swap read fails, When writing, Then nothing is stored', async () => {
    const store = createIndexedDbPersistedBytesStore();
    const failure = new Error('cas read boom');
    controls.failGetWith = failure;

    await expect(store.write(BYTES_A, 0)).rejects.toBe(failure);

    controls.failGetWith = undefined;
    await expect(store.read()).resolves.toBeUndefined();
  });

  it('Given the put fails, When writing, Then the put error surfaces and nothing is stored', async () => {
    const store = createIndexedDbPersistedBytesStore();
    controls.failPutWith = new Error('put boom');

    await expect(store.write(BYTES_A, 0)).rejects.toThrow('put boom');

    controls.failPutWith = undefined;
    await expect(store.read()).resolves.toBeUndefined();
  });

  it('Given the put fails without an error object, When writing, Then a generic error is used', async () => {
    const store = createIndexedDbPersistedBytesStore();
    controls.failPutWith = null;

    await expect(store.write(BYTES_A, 0)).rejects.toThrow('Failed to store snapshot.');
  });

  it('Given the write transaction fails after the put, When writing, Then the transaction error surfaces', async () => {
    const store = createIndexedDbPersistedBytesStore();
    controls.failTxWith = new Error('tx boom');

    await expect(store.write(BYTES_A, 0)).rejects.toThrow('tx boom');
  });

  it('Given the transaction fails without an error object, When writing, Then a generic error is used', async () => {
    const store = createIndexedDbPersistedBytesStore();
    controls.failTxWith = null;

    await expect(store.write(BYTES_A, 0)).rejects.toThrow('Snapshot transaction failed.');
  });

  it('Given the delete fails, When clearing, Then the delete error surfaces', async () => {
    const store = createIndexedDbPersistedBytesStore();
    controls.failDeleteWith = new Error('delete boom');

    await expect(store.clear()).rejects.toThrow('delete boom');
  });

  it('Given the delete fails without an error object, When clearing, Then a generic error is used', async () => {
    const store = createIndexedDbPersistedBytesStore();
    controls.failDeleteWith = null;

    await expect(store.clear()).rejects.toThrow('Failed to clear snapshot.');
  });

  it('Given the clear transaction fails, When clearing, Then the transaction error surfaces', async () => {
    const store = createIndexedDbPersistedBytesStore();
    controls.failTxWith = new Error('clear tx boom');

    await expect(store.clear()).rejects.toThrow('clear tx boom');
  });

  it('Given the clear transaction fails without an error object, When clearing, Then a generic error is used', async () => {
    const store = createIndexedDbPersistedBytesStore();
    controls.failTxWith = null;

    await expect(store.clear()).rejects.toThrow('Snapshot delete transaction failed.');
  });
});

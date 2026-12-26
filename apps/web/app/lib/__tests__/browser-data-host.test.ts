import { afterEach, describe, expect, it, vi } from 'vitest';
import { migrateDatabaseFromBundled } from '@app/db/browser';
import { loadBundledMigrations, loadSqlJs } from '../local-db-bootstrap.js';
import { createBrowserDataHost, detectBrowserHostSupport } from '../browser-data-host/index.js';
import {
  createOpfsPersistedBytesStore,
  encodeLegacyMeta,
  type OpfsDirectory,
} from '../browser-data-host/opfs-bytes-store.js';
import type {
  BrowserHostEvent,
  BrowserHostReply,
  BrowserHostRequest,
} from '../browser-data-host/protocol.js';
import type * as bootstrap from '../local-db-bootstrap.js';

vi.mock('../local-db-bootstrap.js', async (importOriginal) => ({
  ...(await importOriginal<typeof bootstrap>()),
  // Use sql.js's Node WASM loader instead of fetching a browser asset URL.
  loadSqlJs: async () => (await import('sql.js')).default(),
}));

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
function fakeHandle(file: FakeFile, beforeWrite?: () => void) {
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
          beforeWrite?.();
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

function fakeDirectory(beforeWrite?: () => void): FakeDirectory {
  const files = new Map<string, FakeFile>();
  const directory: OpfsDirectory = {
    async getFileHandle(name: string, options?: { create?: boolean }) {
      let file = files.get(name);
      if (file === undefined) {
        if (options?.create !== true) throw new Error(`missing ${name}`);
        file = { bytes: new Uint8Array() };
        files.set(name, file);
      }
      return fakeHandle(file, beforeWrite);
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

async function attachWorker(fake: FakeDirectory) {
  type WorkerPort = {
    postMessage(message: BrowserHostReply | BrowserHostEvent): void;
    onmessage?: (event: { data: BrowserHostRequest }) => void;
  };
  const scope: {
    onmessage?: (event: { data: unknown; ports: WorkerPort[] }) => void;
  } = {};
  vi.resetModules();
  vi.stubGlobal('self', scope);
  vi.stubGlobal('navigator', {
    storage: { getDirectory: async () => fake.directory },
  });
  await import('../browser-data-host/worker.js');
  const events: BrowserHostEvent[] = [];
  const pending = new Map<number, (reply: BrowserHostReply) => void>();
  const port: WorkerPort = {
    postMessage(message) {
      if ('id' in message) {
        pending.get(message.id)?.(message);
        pending.delete(message.id);
      } else {
        events.push(message);
      }
    },
  };
  scope.onmessage?.({ data: { kind: 'attach' }, ports: [port] });
  const send = (request: BrowserHostRequest) =>
    new Promise<BrowserHostReply>((resolve) => {
      pending.set(request.id, resolve);
      port.onmessage?.({ data: request });
    });
  const opened = await send({ id: 1, kind: 'open', snapshot: null });
  expect(opened.result.ok).toBe(true);
  let nextId = 2;
  return {
    send: (request: BrowserHostRequest) => send({ ...request, id: nextId++ }),
    events,
  };
}

describe('browser data host write replies', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it.each(['0018', '0019 recorded without its column'])(
    'Given an OPFS snapshot at %s, When the worker opens without user writes, Then the upgraded pages are durable',
    async (state) => {
      const fake = fakeDirectory();
      const SQL = await loadSqlJs();
      const { journal, files } = await loadBundledMigrations();
      const seed = new SQL.Database();
      migrateDatabaseFromBundled(
        seed,
        {
          ...journal,
          entries: journal.entries.filter((entry) => entry.idx <= 18),
        },
        files,
      );
      seed.exec(`
        INSERT INTO manga_identities (id, canonical_title, status, content_rating, merged, default_provider_mapping_id)
          VALUES ('m', 'Legacy', 'ongoing', 'safe', 0, 'map');
        INSERT INTO manga_provider_mappings (id, manga_id, provider_id, provider_manga_id)
          VALUES ('map', 'm', 'source', 'legacy');
        INSERT INTO chapters (id, manga_id, provider_mapping_id, release_id, title, chapter_index)
          VALUES ('c', 'm', 'map', 'release', 'First', 1);
        INSERT INTO chapter_pages (id, chapter_id, page_index, image_url)
          VALUES ('p', 'c', 0, 'https://example.org/page.jpg');
      `);
      const referer = files.find((file) => file.tag === '0019_chapter_page_referer')!;
      if (state !== '0018') {
        seed.run('INSERT INTO __drizzle_migrations (hash, created_at) VALUES (?, 1)', [
          referer.hash,
        ]);
      }
      expect(() => seed.exec('SELECT image_referer FROM chapter_pages')).toThrow(/no such column/);
      await (await open(fake))!.write(seed.export(), 0);
      seed.close();

      await attachWorker(fake);
      const saved = await (await open(fake))!.read();
      const durable = new SQL.Database(saved!.bytes);
      expect(
        durable.exec('SELECT id, image_url, image_referer FROM chapter_pages')[0]?.values,
      ).toEqual([['p', 'https://example.org/page.jpg', null]]);
      expect(
        durable.exec('SELECT count(*) FROM __drizzle_migrations WHERE hash = ?', [referer.hash])[0]
          ?.values,
      ).toEqual([[1]]);
      durable.close();
      await attachWorker(fake);
      expect((await (await open(fake))!.read())?.version).toBe(saved!.version);
    },
  );

  it('Given OPFS quota is exhausted, When saving a setting, Then the reply reports storage-full without announcing a durable write', async () => {
    const fake = fakeDirectory(() => {
      throw new DOMException('Write failed. Bearer private-token', 'QuotaExceededError');
    });
    const { send, events } = await attachWorker(fake);
    const reply = await send({
      id: 2,
      kind: 'call',
      method: 'upsertAppSetting',
      args: ['test', true],
    });

    expect(reply).toMatchObject({
      id: 2,
      flushed: false,
      result: {
        ok: false,
        error: {
          code: 'storage-full',
          message: 'This device is out of storage. Free some space and try again.',
          cause: {
            name: 'QuotaExceededError',
            message: 'QuotaExceededError: Write failed. Bearer [redacted]',
          },
        },
      },
    });
    expect(events).toEqual([]);
  });

  it('Given a failed OPFS save, When the host client rejects, Then feedback offers storage instead of retry and logs the redacted cause', async () => {
    const write = vi.fn<() => void>(() => {
      throw new DOMException('Write failed. Bearer private-token', 'QuotaExceededError');
    });
    const { send } = await attachWorker(fakeDirectory(write));
    vi.unstubAllGlobals();
    const { notify } = await import('@app/design-system');
    const notice = vi.spyOn(notify, 'failure').mockImplementation(() => {});
    const openStorage = vi.spyOn(globalThis, 'open').mockReturnValue(null);
    const { feedback, failureMessage } = await import('../app-feedback.js');
    const { eventLog } = await import('../event-log.js');
    await eventLog.clear();
    const client = await createBrowserDataHost({
      probe: async () => true,
      locks: () => ({ request: async (name, _options, accept) => accept({ name }) }),
      startOwner: async () => ({ request: send, dispose() {} }),
    });
    const error = await client!.handle.call('upsertAppSetting', ['test', true]).then(
      () => {
        throw new Error('Expected a failed save');
      },
      (rejection: unknown) => rejection,
    );
    expect(error).toMatchObject({ code: 'storage-full' });
    expect(failureMessage(error, 'Could not save settings.')).toBe(
      'This device is out of storage. Free some space and try again.',
    );
    feedback.onFailure(error, {
      source: 'save settings',
      feedback: { surface: 'toast' },
      onRetry: () => {},
    });
    expect(notice).toHaveBeenCalledExactlyOnceWith({
      key: 'storage-full',
      message: 'This device is out of storage. Free some space and try again.',
      action: { label: 'Manage storage', onClick: expect.any(Function) },
    });
    notice.mock.calls[0]?.[0].action?.onClick();
    expect(openStorage).toHaveBeenCalledExactlyOnceWith('/storage', '_blank', 'noopener');
    expect((await eventLog.list())[0]).toMatchObject({
      code: 'storage-full',
      message: expect.stringContaining('QuotaExceededError: Write failed. Bearer [redacted]'),
    });

    // The rejected write stays dirty; an explicit flush still reports the typed
    // error, but does not spin on the known quota failure.
    const attempts = write.mock.calls.length;
    await expect(client!.flush()).rejects.toMatchObject({ code: 'storage-full' });
    expect(write).toHaveBeenCalledTimes(attempts + 1);
    client!.dispose();
    await eventLog.clear();
  });

  it('Given a non-quota OPFS failure, When saving a setting, Then the generic procedure failure is unchanged', async () => {
    const fake = fakeDirectory(() => {
      throw new DOMException('Write failed.', 'InvalidStateError');
    });
    const { send, events } = await attachWorker(fake);
    const reply = await send({
      id: 2,
      kind: 'call',
      method: 'upsertAppSetting',
      args: ['test', true],
    });
    expect(reply).toEqual({
      id: 2,
      flushed: false,
      result: {
        ok: false,
        error: { code: 'data-host.procedure_failed', message: 'Write failed.' },
      },
    });
    expect(events).toEqual([]);
  });
});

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

  it('Given a slot file shorter than a header, When opening, Then that slot is ignored', async () => {
    const fake = fakeDirectory();
    put(fake.files, SLOT_A, new Uint8Array([1, 2, 3]));
    put(fake.files, SLOT_B, concat(header(4, 2), new Uint8Array([8, 9])));

    const store = await open(fake);

    expect(await store?.read()).toEqual({ bytes: new Uint8Array([8, 9]), version: 4 });
  });

  it('Given an empty write, When reading in-session it returns the empty bytes but a reopen finds no snapshot', async () => {
    const fake = fakeDirectory();
    const store = await open(fake);

    expect(await store!.write(new Uint8Array(0), 0)).toEqual({
      bytes: new Uint8Array(0),
      version: 1,
    });
    expect(await store?.read()).toEqual({ bytes: new Uint8Array(0), version: 1 });

    // A zero-length payload cannot carry a valid header on reopen.
    const reopened = await open(fake);
    expect(reopened?.hasSnapshot()).toBe(false);
    expect(await reopened?.read()).toBeUndefined();
  });

  it('Given a slot file without sync access support, When opening, Then the store is unavailable', async () => {
    const noSyncDirectory = {
      getFileHandle: async () => ({}),
      removeEntry: async () => undefined,
    } as unknown as OpfsDirectory;

    expect(await createOpfsPersistedBytesStore(Promise.resolve(noSyncDirectory))).toBeNull();
  });

  it('Given only the second slot lacks sync access, When opening, Then the store is unavailable', async () => {
    const fake = fakeDirectory();
    const directory = {
      getFileHandle: async (name: string, options?: { create?: boolean }) => {
        if (name === SLOT_B) return {};
        return fake.directory.getFileHandle(name, options);
      },
      removeEntry: async (name: string) => fake.directory.removeEntry?.(name),
    } as unknown as OpfsDirectory;

    expect(await createOpfsPersistedBytesStore(Promise.resolve(directory))).toBeNull();
  });

  it('Given legacy data without its meta sidecar, When opening, Then it adopts at version 1', async () => {
    const fake = fakeDirectory();
    put(fake.files, LEGACY_DATA, new Uint8Array([21, 22]));

    const store = await open(fake);

    expect(await store?.read()).toEqual({ bytes: new Uint8Array([21, 22]), version: 1 });
    expect(fake.files.has(LEGACY_DATA)).toBe(false);
  });

  it('Given legacy meta with an unparseable version, When opening, Then it adopts at version 1', async () => {
    const fake = fakeDirectory();
    put(fake.files, LEGACY_DATA, new Uint8Array([23]));
    put(fake.files, LEGACY_META, new TextEncoder().encode('{"version":0}'));

    const store = await open(fake);

    expect(await store?.read()).toEqual({ bytes: new Uint8Array([23]), version: 1 });
  });

  it('Given a directory without removeEntry, When adopting legacy data, Then adoption still succeeds', async () => {
    const fake = fakeDirectory();
    put(fake.files, LEGACY_DATA, new Uint8Array([31]));
    put(fake.files, LEGACY_META, encodeLegacyMeta(7));
    const directory = {
      getFileHandle: (name: string, options?: { create?: boolean }) =>
        fake.directory.getFileHandle(name, options),
    } as unknown as OpfsDirectory;

    const store = await createOpfsPersistedBytesStore(Promise.resolve(directory));

    expect(await store?.read()).toEqual({ bytes: new Uint8Array([31]), version: 7 });
  });

  it('Given one legacy file cannot be removed, When adopting, Then the other removal still happens', async () => {
    const fake = fakeDirectory();
    put(fake.files, LEGACY_DATA, new Uint8Array([41]));
    put(fake.files, LEGACY_META, encodeLegacyMeta(2));
    const directory = {
      getFileHandle: (name: string, options?: { create?: boolean }) =>
        fake.directory.getFileHandle(name, options),
      removeEntry: async (name: string) => {
        if (name === LEGACY_META) throw new Error('file busy');
        await fake.directory.removeEntry?.(name);
      },
    } as unknown as OpfsDirectory;

    const store = await createOpfsPersistedBytesStore(Promise.resolve(directory));

    expect(await store?.read()).toEqual({ bytes: new Uint8Array([41]), version: 2 });
    expect(fake.files.has(LEGACY_DATA)).toBe(false);
    expect(fake.files.has(LEGACY_META)).toBe(true);
  });

  it('Given another store cleared both slots, When this store writes stale, Then refresh resets it to empty', async () => {
    const fake = fakeDirectory();
    const first = await open(fake);
    await first!.write(new Uint8Array([1]), 0);
    const second = await open(fake);
    await second!.clear();

    // Stale expected version forces a refresh; both slots are now invalid.
    expect(await first!.write(new Uint8Array([2]), 0)).toBeNull();
    expect(first!.hasSnapshot()).toBe(false);
    expect(await first?.read()).toBeUndefined();
    expect(await first!.write(new Uint8Array([3]), 0)).toEqual({
      bytes: new Uint8Array([3]),
      version: 1,
    });
  });
});

describe('browser data host worker protocol edges', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  async function attachRaw(fake: FakeDirectory) {
    type WorkerPort = {
      postMessage(message: unknown): void;
      onmessage?: (event: { data: unknown }) => void;
      start?: () => void;
    };
    const scope: {
      onmessage?: (event: { data: unknown; ports: readonly WorkerPort[] }) => void;
    } = {};
    vi.resetModules();
    vi.stubGlobal('self', scope);
    vi.stubGlobal('navigator', {
      storage: { getDirectory: async () => fake.directory },
    });
    await import('../browser-data-host/worker.js');
    const replies: unknown[] = [];
    const port: WorkerPort = {
      postMessage(message) {
        replies.push(message);
      },
      onmessage: undefined,
      start: () => undefined,
    };
    scope.onmessage?.({ data: { kind: 'attach' }, ports: [port] });
    return {
      scope,
      port,
      replies,
      sendRaw: (data: unknown) => port.onmessage?.({ data }),
    };
  }

  it('a call before open is refused as not-open', async () => {
    const { replies, sendRaw } = await attachRaw(fakeDirectory());

    sendRaw({ id: 1, kind: 'call', method: 'upsertAppSetting', args: ['k', true] });

    await vi.waitFor(() => expect(replies).toHaveLength(1));
    expect(replies[0]).toMatchObject({
      id: 1,
      flushed: false,
      result: { ok: false, error: { code: 'data-host.not_open' } },
    });
  });

  it('status before open creates the store and reports closed with nothing stored', async () => {
    const { replies, sendRaw } = await attachRaw(fakeDirectory());

    sendRaw({ id: 1, kind: 'status' });
    await vi.waitFor(() => expect(replies).toHaveLength(1));
    expect(replies[0]).toMatchObject({
      result: { ok: true, value: { open: false, nativeExists: false } },
    });

    sendRaw({ id: 2, kind: 'open', snapshot: null });
    await vi.waitFor(() => expect(replies).toHaveLength(2));
    expect(replies[1]).toMatchObject({ result: { ok: true, value: { imported: null } } });

    sendRaw({ id: 3, kind: 'status' });
    await vi.waitFor(() => expect(replies).toHaveLength(3));
    expect(replies[2]).toMatchObject({
      result: { ok: true, value: { open: true, nativeExists: false } },
    });
  });

  it('a catalogue request on a slow network does not hold up local calls, and answers once per id', async () => {
    const { replies, sendRaw } = await attachRaw(fakeDirectory());
    sendRaw({ id: 1, kind: 'open', snapshot: null });
    await vi.waitFor(() => expect(replies).toHaveLength(1));
    const { PROCEDURES } = await import('@app/db/browser/worker');
    const spec = PROCEDURES.get('fetchSourceCatalog')!;
    const network = Promise.withResolvers<unknown>();
    const run = vi.spyOn(spec, 'run').mockReturnValue(network.promise);

    const request = {
      id: 2,
      kind: 'call',
      method: 'fetchSourceCatalog',
      args: [null, { channel: 'stable' }],
    };
    sendRaw(request);
    sendRaw(request);
    sendRaw({ id: 3, kind: 'call', method: 'upsertAppSetting', args: ['k', true] });
    await vi.waitFor(() => expect(replies).toContainEqual(expect.objectContaining({ id: 3 })));
    expect(replies).not.toContainEqual(expect.objectContaining({ id: 2 }));

    network.resolve({ kind: 'empty' });
    await vi.waitFor(() =>
      expect(replies).toContainEqual({
        id: 2,
        result: { ok: true, value: { kind: 'empty' } },
        flushed: false,
      }),
    );
    expect(run).toHaveBeenCalledTimes(1);
  });

  it('a sync pass on a slow network lets local calls through, even when it is asked for twice', async () => {
    const { replies, sendRaw } = await attachRaw(fakeDirectory());
    sendRaw({ id: 1, kind: 'open', snapshot: null });
    await vi.waitFor(() => expect(replies).toHaveLength(1));
    const { PROCEDURES } = await import('@app/db/browser/worker');
    const spec = PROCEDURES.get('runSyncPass')!;
    const write = PROCEDURES.get('upsertAppSetting')!;
    const network = Promise.withResolvers<void>();
    const passes: string[] = [];
    vi.spyOn(spec, 'inTurns').mockImplementation((offQueue) => async (db) => {
      passes.push('started');
      await offQueue(() => network.promise);
      await write.run(db, 'pulled', true);
      return { kind: 'synced' };
    });

    // A relay asks again until it hears back.
    const request = { id: 2, kind: 'call', method: 'runSyncPass', args: [null] };
    sendRaw(request);
    await vi.waitFor(() => expect(passes).toHaveLength(1));
    sendRaw(request);
    sendRaw({ id: 3, kind: 'call', method: 'getAppSetting', args: ['pulled'] });
    await vi.waitFor(() => expect(replies).toContainEqual(expect.objectContaining({ id: 3 })));
    expect(replies).not.toContainEqual(expect.objectContaining({ id: 2 }));

    network.resolve();
    // What the pass wrote is durable before its reply.
    await vi.waitFor(() =>
      expect(replies).toContainEqual({
        id: 2,
        result: { ok: true, value: { kind: 'synced' } },
        flushed: true,
      }),
    );
    expect(passes).toHaveLength(1);
  });

  it('flush before open is a no-op success', async () => {
    const { replies, sendRaw } = await attachRaw(fakeDirectory());

    sendRaw({ id: 1, kind: 'flush' });

    await vi.waitFor(() => expect(replies).toHaveLength(1));
    expect(replies[0]).toMatchObject({ result: { ok: true, value: null }, flushed: false });
  });

  it('malformed messages are refused with the malformed code and no execution', async () => {
    const { replies, sendRaw } = await attachRaw(fakeDirectory());

    sendRaw(null);
    sendRaw('junk');
    sendRaw({ kind: 'call' });
    sendRaw({ id: 'x', kind: 'call' });

    await vi.waitFor(() => expect(replies).toHaveLength(4));
    for (const reply of replies) {
      expect(reply).toMatchObject({
        id: -1,
        flushed: false,
        result: { ok: false, error: { code: 'data-host.malformed_message' } },
      });
    }
  });

  it('scope messages without a transferable port attach nothing and never throw', async () => {
    const { scope } = await attachRaw(fakeDirectory());

    expect(() => scope.onmessage?.({ data: { kind: 'attach' }, ports: [] })).not.toThrow();
    expect(() => scope.onmessage?.({ data: null, ports: [] })).not.toThrow();
    expect(() => scope.onmessage?.({ data: { kind: 'other' }, ports: [] })).not.toThrow();
  });

  it('an unknown procedure is refused by name after open', async () => {
    const { send } = await attachWorker(fakeDirectory());

    const reply = await send({ id: 2, kind: 'call', method: 'nopeProcedure', args: [] });

    expect(reply.result).toMatchObject({
      ok: false,
      error: {
        code: 'data-host.unknown_procedure',
        message: 'No procedure named nopeProcedure.',
      },
    });
  });

  it('arguments that fail the procedure schema are refused as invalid input', async () => {
    const { send } = await attachWorker(fakeDirectory());

    const reply = await send({ id: 2, kind: 'call', method: 'upsertAppSetting', args: [] });

    expect(reply.result).toMatchObject({
      ok: false,
      error: {
        code: 'data-host.invalid_input',
        message: 'Rejected arguments for upsertAppSetting.',
      },
    });
  });

  it('a procedure failure keeps its message and coded cause detail', async () => {
    const { send } = await attachWorker(fakeDirectory());
    const hostile = {
      toJSON(): never {
        throw Object.assign(new Error('coded boom'), { code: 'x.y' });
      },
    };

    const reply = await send({
      id: 2,
      kind: 'call',
      method: 'upsertAppSetting',
      args: ['k', hostile],
    });

    expect(reply.result).toMatchObject({
      ok: false,
      error: {
        code: 'data-host.procedure_failed',
        message: 'coded boom',
        details: { cause: 'x.y' },
      },
    });
  });

  it('opening twice reuses the live session and ignores the second snapshot', async () => {
    const { send } = await attachWorker(fakeDirectory());

    const written = await send({
      id: 2,
      kind: 'call',
      method: 'upsertAppSetting',
      args: ['kept', 'value'],
    });
    expect(written.result.ok).toBe(true);

    const reopened = await send({ id: 3, kind: 'open', snapshot: new Uint8Array([9, 9, 9]) });
    expect(reopened.result).toEqual({ ok: true, value: { imported: null } });

    const read = await send({ id: 4, kind: 'call', method: 'getAppSetting', args: ['kept'] });
    expect(read.result).toEqual({ ok: true, value: 'value' });
  });

  it('when OPFS is unavailable, opening without a snapshot fails as procedure_failed and with one as import_failed', async () => {
    const scope: { onmessage?: (event: { data: unknown; ports: readonly unknown[] }) => void } = {};
    vi.resetModules();
    vi.stubGlobal('self', scope);
    vi.stubGlobal('navigator', {
      storage: {
        getDirectory: async () => {
          throw new Error('denied');
        },
      },
    });
    await import('../browser-data-host/worker.js');
    const replies: unknown[] = [];
    const port = {
      postMessage: (message: unknown) => replies.push(message),
      onmessage: undefined as ((event: { data: unknown }) => void) | undefined,
      start: () => undefined,
    };
    scope.onmessage?.({ data: { kind: 'attach' }, ports: [port] });

    port.onmessage?.({ data: { id: 1, kind: 'open', snapshot: null } });
    await vi.waitFor(() => expect(replies).toHaveLength(1));
    expect(replies[0]).toMatchObject({
      result: {
        ok: false,
        error: { code: 'data-host.procedure_failed', message: 'OPFS is not available.' },
      },
    });

    port.onmessage?.({ data: { id: 2, kind: 'open', snapshot: new Uint8Array([1]) } });
    await vi.waitFor(() => expect(replies).toHaveLength(2));
    expect(replies[1]).toMatchObject({
      result: { ok: false, error: { code: 'data-host.import_failed' } },
    });
  });

  it('Given another store cleared both slots, When this store writes stale, Then refresh resets it to empty', async () => {
    const fake = fakeDirectory();
    const first = await open(fake);
    await first!.write(new Uint8Array([1]), 0);
    const second = await open(fake);
    await second!.clear();

    // Stale expected version forces a refresh; both slots are now invalid.
    expect(await first!.write(new Uint8Array([2]), 0)).toBeNull();
    expect(first!.hasSnapshot()).toBe(false);
    expect(await first?.read()).toBeUndefined();
    expect(await first!.write(new Uint8Array([3]), 0)).toEqual({
      bytes: new Uint8Array([3]),
      version: 1,
    });
  });
});

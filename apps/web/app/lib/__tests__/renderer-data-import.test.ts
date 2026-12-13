import { describe, expect, it, vi } from 'vitest';
import { ok, err, createAppError } from '@app/shared';
import type { RendererImportReport } from '@app/platform';
import {
  buildOldDataExport,
  getRendererImportState,
  mergeBlobRewrites,
  moveRendererBlobs,
  pageStoreKeyForKey,
  resetRendererImportState,
  runRendererDataImport,
  storedCoverRewrites,
  type BlobMoveDeps,
  type RendererImportDeps,
} from '../renderer-data-import.js';

const PAGE_KEY = 'page:mangadex:m1:c1:0';
const COVER_KEY = 'cover:mangadex:m1';
const CUSTOM_COVER_KEY = 'cover:mangadex:m2';

const bytes = (seed: number) => new Uint8Array([seed, seed + 1, seed + 2, seed + 3]);
const hash = async (value: Uint8Array) =>
  [...value].map((byte) => byte.toString(16).padStart(2, '0')).join('');

interface FakeIdb {
  readonly records: Map<string, { data: ArrayBuffer; mimeType: string }>;
  readonly written: Map<string, Uint8Array>;
  readonly putCalls: string[];
  readonly deps: BlobMoveDeps;
  failPutFor: string | null;
  tamperFor: string | null;
}

function fakeIdb(): FakeIdb {
  const state: FakeIdb = {
    records: new Map(),
    written: new Map(),
    putCalls: [],
    failPutFor: null,
    tamperFor: null,
    deps: undefined as unknown as BlobMoveDeps,
  };
  state.deps = {
    listKeys: async () => [...state.records.keys()],
    readBlob: async (key) => state.records.get(key),
    putBlob: async (key, data) => {
      state.putCalls.push(key);
      if (state.failPutFor === key) {
        return err(createAppError({ code: 'platform.io-failed', message: 'disk is full' }));
      }
      state.written.set(key, new Uint8Array(data));
      return ok(key);
    },
    verifyBlob: async (key) => {
      const stored = state.written.get(key);
      if (stored === undefined) return ok(undefined);
      const value = new Uint8Array(stored);
      if (state.tamperFor === key) value[0] = (value[0]! + 1) % 256;
      return ok({ byteSize: value.byteLength, sha256: await hash(value) });
    },
    sha256: hash,
  };
  return state;
}

function seededIdb(): FakeIdb {
  const idb = fakeIdb();
  const page = bytes(1);
  idb.records.set(PAGE_KEY, { data: page.buffer as ArrayBuffer, mimeType: 'image/jpeg' });
  idb.records.set(COVER_KEY, { data: bytes(9).buffer as ArrayBuffer, mimeType: 'image/jpeg' });
  idb.records.set(CUSTOM_COVER_KEY, {
    data: bytes(5).buffer as ArrayBuffer,
    mimeType: 'image/png',
  });
  idb.records.set('unrelated:key', {
    data: bytes(3).buffer as ArrayBuffer,
    mimeType: 'text/plain',
  });
  return idb;
}

interface Harness {
  readonly reports: RendererImportReport[];
  readonly opens: {
    snapshot: Uint8Array | null;
    rewrites: readonly { id: string; blobKey: string }[];
  }[];
  readonly rewritten: { id: string; blobKey: string }[][];
  readonly deps: RendererImportDeps;
  storedKeys: readonly string[];
  blobChecksums: Record<string, string>;
  listStoredFails: boolean;
  completed: boolean;
  openImported: boolean;
}

function harness(idb: FakeIdb): Harness {
  const state: Harness = {
    reports: [],
    opens: [],
    rewritten: [],
    storedKeys: [],
    blobChecksums: {},
    listStoredFails: false,
    completed: false,
    openImported: true,
    deps: undefined as unknown as RendererImportDeps,
  };
  state.deps = {
    markerState: async () =>
      ok({
        completed: state.completed,
        database: state.completed ? { tables: {}, totalRows: 0, checksum: 'x' } : null,
        blobChecksums: state.blobChecksums,
      }),
    recordComplete: async (report) => {
      state.reports.push(report);
      return ok(undefined);
    },
    blobs: idb.deps,
    listStoredKeys: async () =>
      state.listStoredFails
        ? err(createAppError({ code: 'platform.io-failed', message: 'store is unreadable' }))
        : ok(state.storedKeys),
    snapshot: null,
    openHost: async (snapshot, rewrites) => {
      state.opens.push({ snapshot, rewrites });
      return ok({
        imported: state.openImported
          ? { tables: { cache_entries: 2 }, totalRows: 2, checksum: 'f'.repeat(64) }
          : null,
      });
    },
    rewritePointers: async (rewrites) => {
      state.rewritten.push([...rewrites]);
      return rewrites.length;
    },
  };
  return state;
}

describe('pageStoreKeyForKey', () => {
  it('keeps page keys and moves covers under the page prefix', () => {
    expect(pageStoreKeyForKey(PAGE_KEY)).toBe(PAGE_KEY);
    expect(pageStoreKeyForKey(COVER_KEY)).toBe(`page:${COVER_KEY}`);
  });
});

describe('moveRendererBlobs', () => {
  it('moves pages and covers, rewrites only cover pointers, and verifies every digest', async () => {
    const idb = seededIdb();
    const moved = await moveRendererBlobs(idb.deps);

    expect(moved.pages).toBe(1);
    expect(moved.covers).toBe(2);
    expect(moved.totalBytes).toBe(bytes(1).length + bytes(9).length + bytes(5).length);
    expect(moved.rewrites).toEqual([
      { id: COVER_KEY, blobKey: `page:${COVER_KEY}` },
      { id: CUSTOM_COVER_KEY, blobKey: `page:${CUSTOM_COVER_KEY}` },
    ]);
    expect(idb.putCalls).toEqual([PAGE_KEY, `page:${COVER_KEY}`, `page:${CUSTOM_COVER_KEY}`]);
    // Every inventory entry carries the source hash.
    expect(moved.inventory[0]).toEqual({
      key: PAGE_KEY,
      mimeType: 'image/jpeg',
      byteSize: 4,
      sha256: await hash(bytes(1)),
    });
    // Nothing is deleted: the old IndexedDB copy stays until the verified marker.
    expect([...idb.records.keys()]).toEqual(
      expect.arrayContaining([PAGE_KEY, COVER_KEY, CUSTOM_COVER_KEY]),
    );
  });

  it('fails when the store reports different bytes, leaving every old blob in place', async () => {
    const idb = seededIdb();
    idb.tamperFor = PAGE_KEY;
    await expect(moveRendererBlobs(idb.deps)).rejects.toThrow(/does not match its source/);
    expect([...idb.records.keys()]).toEqual(
      expect.arrayContaining([PAGE_KEY, COVER_KEY, CUSTOM_COVER_KEY]),
    );
  });

  it('fails when the store accepts a write but keeps nothing under the target key', async () => {
    const idb = seededIdb();
    const deps: BlobMoveDeps = {
      ...idb.deps,
      // The put happened, the file is simply not there when verified.
      verifyBlob: async () => ok(undefined),
    };

    await expect(moveRendererBlobs(deps)).rejects.toThrow(/did not keep the moved image/);
    expect([...idb.records.keys()]).toEqual(
      expect.arrayContaining([PAGE_KEY, COVER_KEY, CUSTOM_COVER_KEY]),
    );
  });

  it('fails when verification itself errors, naming the image that did not move', async () => {
    const idb = seededIdb();
    const deps: BlobMoveDeps = {
      ...idb.deps,
      verifyBlob: async () =>
        err(createAppError({ code: 'platform.verify', message: 'verify blew up' })),
    };

    await expect(moveRendererBlobs(deps)).rejects.toThrow(/did not keep the moved image/);
  });

  it('fails when the stored byte count disagrees even though the digest matches', async () => {
    const idb = seededIdb();
    const deps: BlobMoveDeps = {
      ...idb.deps,
      verifyBlob: async (key) => {
        const verified = await idb.deps.verifyBlob(key);
        if (!verified.ok || verified.value === undefined) return verified;
        return ok({ sha256: verified.value.sha256, byteSize: verified.value.byteSize + 1 });
      },
    };

    await expect(moveRendererBlobs(deps)).rejects.toThrow(/does not match its source/);
  });
});

describe('runRendererDataImport', () => {
  it('moves blobs first, then lets the verified snapshot import rewrite the pointers', async () => {
    resetRendererImportState();
    const idb = seededIdb();
    const state = harness(idb);

    const outcome = await runRendererDataImport(state.deps);

    expect(outcome.status).toBe('complete');
    expect(state.opens).toHaveLength(1);
    expect(state.opens[0]?.rewrites).toEqual([
      { id: COVER_KEY, blobKey: `page:${COVER_KEY}` },
      { id: CUSTOM_COVER_KEY, blobKey: `page:${CUSTOM_COVER_KEY}` },
    ]);
    expect(state.rewritten).toEqual([]);
    expect(state.reports).toHaveLength(1);
    expect(state.reports[0]?.database?.totalRows).toBe(2);
    expect(Object.keys(state.reports[0]?.blobs.checksums ?? {})).toHaveLength(3);
    expect(getRendererImportState()).toMatchObject({ phase: 'complete', errorMessage: null });
  });

  it('Given a listed blob that cannot be read, When importing, Then the import fails with no marker and the old data kept', async () => {
    resetRendererImportState();
    const idb = seededIdb();
    const listed = [...idb.records.keys()];
    // Listed, then gone before it is read.
    idb.records.delete(CUSTOM_COVER_KEY);
    const state = harness({ ...idb, deps: { ...idb.deps, listKeys: async () => listed } });

    const outcome = await runRendererDataImport(state.deps);

    expect(outcome.status).toBe('failed');
    expect(outcome.status === 'failed' && outcome.hostOpened).toBe(false);
    expect(state.opens).toEqual([]);
    expect(state.reports).toEqual([]);
    expect(idb.records.has(COVER_KEY)).toBe(true);
    expect(getRendererImportState().errorMessage).toContain(CUSTOM_COVER_KEY);
  });

  it('runs only once: a recorded marker skips the move entirely', async () => {
    resetRendererImportState();
    const idb = seededIdb();
    const state = harness(idb);
    state.completed = true;

    expect(await runRendererDataImport(state.deps)).toEqual({ status: 'skipped' });
    expect(idb.putCalls).toEqual([]);
    expect(state.opens).toEqual([]);
    expect(state.reports).toEqual([]);
    expect(getRendererImportState().phase).toBe('skipped');
  });

  it('a blob write failure leaves no marker, opens nothing and keeps the old data', async () => {
    resetRendererImportState();
    const idb = seededIdb();
    idb.failPutFor = `page:${COVER_KEY}`;
    const state = harness(idb);

    const outcome = await runRendererDataImport(state.deps);

    expect(outcome.status).toBe('failed');
    expect(outcome.status === 'failed' && outcome.hostOpened).toBe(false);
    expect(state.opens).toEqual([]);
    expect(state.reports).toEqual([]);
    expect([...idb.records.keys()]).toEqual(expect.arrayContaining([COVER_KEY, CUSTOM_COVER_KEY]));
    expect(getRendererImportState()).toMatchObject({
      phase: 'failed',
      errorMessage: expect.stringContaining('disk is full'),
    });
  });

  it('a database import failure leaves the old data and reports the typed reason', async () => {
    resetRendererImportState();
    const idb = seededIdb();
    const state = harness(idb);
    const deps: RendererImportDeps = {
      ...state.deps,
      openHost: async () =>
        err(createAppError({ code: 'data-host.import_failed', message: 'foreign key broken' })),
    };

    const outcome = await runRendererDataImport(deps);

    expect(outcome.status).toBe('failed');
    expect(state.reports).toEqual([]);
    expect([...idb.records.keys()]).toEqual(expect.arrayContaining([COVER_KEY]));
    expect(getRendererImportState().errorMessage).toContain('foreign key broken');
  });

  it('rewrites pointers on an already-imported native database', async () => {
    resetRendererImportState();
    const idb = seededIdb();
    const state = harness(idb);
    state.openImported = false;

    expect((await runRendererDataImport(state.deps)).status).toBe('complete');
    expect(state.rewritten).toEqual([
      [
        { id: COVER_KEY, blobKey: `page:${COVER_KEY}` },
        { id: CUSTOM_COVER_KEY, blobKey: `page:${CUSTOM_COVER_KEY}` },
      ],
    ]);
  });

  it('a hash mismatch records no marker', async () => {
    resetRendererImportState();
    const idb = seededIdb();
    idb.tamperFor = `page:${COVER_KEY}`;
    const state = harness(idb);

    const outcome = await runRendererDataImport(state.deps);

    expect(outcome.status).toBe('failed');
    expect(state.reports).toEqual([]);
    expect(state.opens).toEqual([]);
  });

  it('fails at the marker step before moving anything when the marker cannot be read', async () => {
    resetRendererImportState();
    const idb = seededIdb();
    const state = harness(idb);
    const deps: RendererImportDeps = {
      ...state.deps,
      markerState: async () =>
        err(createAppError({ code: 'marker.read', message: 'marker unreadable' })),
    };

    const outcome = await runRendererDataImport(deps);

    expect(outcome.status).toBe('failed');
    const failure = (outcome as { failure: { step: string; message: string } }).failure;
    expect(failure.step).toBe('marker');
    expect(failure.message).toBe('marker unreadable');
    expect((outcome as { hostOpened: boolean }).hostOpened).toBe(false);
    expect((outcome as { openResult: unknown }).openResult).toBeNull();
    expect(idb.putCalls).toEqual([]);
    expect(state.opens).toEqual([]);
    expect(getRendererImportState().phase).toBe('failed');
  });

  it('wraps an unexpected blob-move failure in the blob step with the fallback message', async () => {
    resetRendererImportState();
    const idb = seededIdb();
    const state = harness(idb);
    const deps: RendererImportDeps = {
      ...state.deps,
      blobs: {
        ...idb.deps,
        listKeys: async () => {
          throw new Error('zzz');
        },
      },
    };

    const outcome = await runRendererDataImport(deps);

    expect(outcome.status).toBe('failed');
    const failure = (outcome as { failure: { step: string; message: string; cause?: unknown } })
      .failure;
    expect(failure.step).toBe('blob');
    expect(failure.message).toBe('The cached images did not move.');
    expect(failure.cause).toBeInstanceOf(Error);
    expect(state.opens).toEqual([]);
    expect(state.reports).toEqual([]);
  });

  it('fails at the pointer step after opening when the rewrite rejects', async () => {
    resetRendererImportState();
    const idb = seededIdb();
    const state = harness(idb);
    state.openImported = false;
    const deps: RendererImportDeps = {
      ...state.deps,
      rewritePointers: async () => {
        throw new Error('zzz');
      },
    };

    const outcome = await runRendererDataImport(deps);

    expect(outcome.status).toBe('failed');
    const failure = (outcome as { failure: { step: string; message: string } }).failure;
    expect(failure.step).toBe('pointer');
    expect(failure.message).toBe('The cache pointers could not be rewritten.');
    expect((outcome as { hostOpened: boolean }).hostOpened).toBe(true);
    expect((outcome as { openResult?: { ok: boolean } }).openResult?.ok).toBe(true);
    expect(state.reports).toEqual([]);
    expect(getRendererImportState().phase).toBe('failed');
  });

  it('fails at the marker step after opening when completion cannot be recorded', async () => {
    resetRendererImportState();
    const idb = seededIdb();
    const state = harness(idb);
    const deps: RendererImportDeps = {
      ...state.deps,
      recordComplete: async () =>
        err(createAppError({ code: 'marker.write', message: 'marker write refused' })),
    };

    const outcome = await runRendererDataImport(deps);

    expect(outcome.status).toBe('failed');
    const failure = (outcome as { failure: { step: string; message: string } }).failure;
    expect(failure.step).toBe('marker');
    expect(failure.message).toBe('marker write refused');
    expect((outcome as { hostOpened: boolean }).hostOpened).toBe(true);
    expect(state.opens).toHaveLength(1);
    expect(getRendererImportState().errorMessage).toBe('marker write refused');
  });

  it('does not re-verify a stored cover that this same pass just moved and verified', async () => {
    resetRendererImportState();
    const idb = seededIdb();
    const verifyBlob = vi.fn<BlobMoveDeps['verifyBlob']>(idb.deps.verifyBlob);
    const state = harness({
      ...idb,
      deps: { ...idb.deps, verifyBlob },
    });
    // The store listing after the move names the covers moved seconds ago.
    state.storedKeys = [`page:${COVER_KEY}`, `page:${CUSTOM_COVER_KEY}`];

    const outcome = await runRendererDataImport(state.deps);

    expect(outcome.status).toBe('complete');
    // One verification per moved blob (3), none again for the just-moved covers.
    expect(verifyBlob.mock.calls.map(([key]) => key)).toEqual([
      PAGE_KEY,
      `page:${COVER_KEY}`,
      `page:${CUSTOM_COVER_KEY}`,
    ]);
    // And the merged rewrites stay one per cover row.
    expect(state.opens[0]?.rewrites).toHaveLength(2);
  });

  it('wraps an unexpected stored-cover verification throw in the blob step', async () => {
    resetRendererImportState();
    const idb = seededIdb();
    idb.records.delete(COVER_KEY);
    idb.records.delete(CUSTOM_COVER_KEY);
    idb.written.set(`page:${COVER_KEY}`, bytes(9));
    const state = harness(idb);
    state.completed = true;
    state.storedKeys = [`page:${COVER_KEY}`];
    const deps: RendererImportDeps = {
      ...state.deps,
      force: true,
      blobs: {
        ...idb.deps,
        verifyBlob: async (key) => {
          if (key.startsWith('page:cover:')) throw new Error('zzz');
          return idb.deps.verifyBlob(key);
        },
      },
    };

    const outcome = await runRendererDataImport(deps);

    expect(outcome.status).toBe('failed');
    const failure = (outcome as { failure: { step: string; message: string } }).failure;
    expect(failure.step).toBe('blob');
    expect(failure.message).toBe('The stored covers could not be verified.');
    expect((outcome as { hostOpened: boolean }).hostOpened).toBe(false);
    expect(state.opens).toEqual([]);
    expect(state.reports).toEqual([]);
  });

  it('a user retry after a failure completes and records the marker once', async () => {
    resetRendererImportState();
    const idb = seededIdb();
    idb.failPutFor = PAGE_KEY;
    const state = harness(idb);

    expect((await runRendererDataImport(state.deps)).status).toBe('failed');
    expect(state.reports).toEqual([]);

    idb.failPutFor = null;
    expect((await runRendererDataImport(state.deps)).status).toBe('complete');
    expect(state.reports).toHaveLength(1);
    expect(getRendererImportState().phase).toBe('complete');
  });
});

describe('storedCoverRewrites', () => {
  it('turns stored covers into row rewrites and ignores pages', () => {
    expect(
      storedCoverRewrites([
        'page:cover:mangadex:m2',
        'page:mangadex:m1:c1:0',
        'cover:mangadex:m9',
        'page:cover:mangadex:m2',
      ]),
    ).toEqual([{ id: 'cover:mangadex:m2', blobKey: 'page:cover:mangadex:m2' }]);
  });

  it('merges by row id so a moved cover and its stored file are one rewrite', () => {
    expect(
      mergeBlobRewrites(
        [{ id: COVER_KEY, blobKey: `page:${COVER_KEY}` }],
        storedCoverRewrites([`page:${COVER_KEY}`, `page:${CUSTOM_COVER_KEY}`]),
      ),
    ).toEqual([
      { id: COVER_KEY, blobKey: `page:${COVER_KEY}` },
      { id: CUSTOM_COVER_KEY, blobKey: `page:${CUSTOM_COVER_KEY}` },
    ]);
  });
});

describe('runRendererDataImport on a stale snapshot with a kept cover', () => {
  /** The reported state: the marker exists, the native database and the IndexedDB cover are gone. */
  function staleProfile(): { idb: FakeIdb; state: Harness } {
    const idb = seededIdb();
    idb.records.delete(COVER_KEY);
    idb.records.delete(CUSTOM_COVER_KEY);
    const state = harness(idb);
    state.completed = true;
    state.storedKeys = [`page:${COVER_KEY}`, `page:${CUSTOM_COVER_KEY}`, PAGE_KEY];
    // The first import moved these files; main still holds them.
    idb.written.set(`page:${COVER_KEY}`, bytes(9));
    idb.written.set(`page:${CUSTOM_COVER_KEY}`, bytes(5));
    return { idb, state };
  }

  it('rewrites a kept cover pointer during the forced snapshot import', async () => {
    resetRendererImportState();
    const { state } = staleProfile();
    const deps: RendererImportDeps = { ...state.deps, force: true };

    const outcome = await runRendererDataImport(deps);

    expect(outcome.status).toBe('complete');
    expect(state.opens[0]?.rewrites).toEqual([
      { id: COVER_KEY, blobKey: `page:${COVER_KEY}` },
      { id: CUSTOM_COVER_KEY, blobKey: `page:${CUSTOM_COVER_KEY}` },
    ]);
    expect(state.rewritten).toEqual([]);
    expect(state.reports[0]).toMatchObject({ pointerRewrites: 2 });
    expect(state.reports[0]?.blobs.covers).toBe(0);
  });

  it('applies the kept-cover rewrites to a reopened native database too', async () => {
    resetRendererImportState();
    const { state } = staleProfile();
    state.openImported = false;

    expect((await runRendererDataImport({ ...state.deps, force: true })).status).toBe('complete');
    expect(state.rewritten).toEqual([
      [
        { id: COVER_KEY, blobKey: `page:${COVER_KEY}` },
        { id: CUSTOM_COVER_KEY, blobKey: `page:${CUSTOM_COVER_KEY}` },
      ],
    ]);
  });

  it('Given a kept sidecar whose cover file was deleted, When recovery runs, Then it fails visibly without rewriting or completing', async () => {
    resetRendererImportState();
    const { idb, state } = staleProfile();
    // The sidecar is still listed, but the byte file is gone.
    idb.written.delete(`page:${CUSTOM_COVER_KEY}`);

    const outcome = await runRendererDataImport({ ...state.deps, force: true });

    expect(outcome.status).toBe('failed');
    expect(outcome.status === 'failed' && outcome.hostOpened).toBe(false);
    expect(state.opens).toEqual([]);
    expect(state.rewritten).toEqual([]);
    expect(state.reports).toEqual([]);
    expect(getRendererImportState()).toMatchObject({ phase: 'failed' });
    expect(getRendererImportState().errorMessage).toContain(`page:${CUSTOM_COVER_KEY}`);
  });

  it('fails recovery when a kept cover no longer matches the digest the import verified', async () => {
    resetRendererImportState();
    const { state } = staleProfile();
    state.blobChecksums = { [`page:${CUSTOM_COVER_KEY}`]: await hash(bytes(6)) };

    const outcome = await runRendererDataImport({ ...state.deps, force: true });

    expect(outcome.status).toBe('failed');
    expect(state.opens).toEqual([]);
    expect(state.reports).toEqual([]);
  });

  it('completes recovery when a kept cover matches the digest the import verified', async () => {
    resetRendererImportState();
    const { state } = staleProfile();
    state.blobChecksums = { [`page:${CUSTOM_COVER_KEY}`]: await hash(bytes(5)) };

    expect((await runRendererDataImport({ ...state.deps, force: true })).status).toBe('complete');
  });

  it('fails before opening a database when the store cannot be listed', async () => {
    resetRendererImportState();
    const { state } = staleProfile();
    state.listStoredFails = true;

    const outcome = await runRendererDataImport({ ...state.deps, force: true });

    expect(outcome.status).toBe('failed');
    expect(outcome.status === 'failed' && outcome.hostOpened).toBe(false);
    expect(state.opens).toEqual([]);
    expect(state.reports).toEqual([]);
    expect(getRendererImportState().errorMessage).toContain('store is unreadable');
  });
});

describe('buildOldDataExport', () => {
  it('exports the snapshot bytes and a blob inventory while an import is failing', async () => {
    const idb = seededIdb();
    const exported = await buildOldDataExport({
      readSnapshot: async () => ({ bytes: bytes(7), version: 3 }),
      listKeys: async () => [...idb.records.keys()],
      readBlob: idb.deps.readBlob,
      sha256: hash,
      now: () => new Date('2026-01-02T03:04:05.000Z'),
    });

    expect(exported).toMatchObject({ version: 2, exportedAt: '2026-01-02T03:04:05.000Z' });
    expect(exported.snapshot).toMatchObject({
      version: 3,
      byteSize: 4,
      sha256: await hash(bytes(7)),
    });
    expect(atob(exported.snapshot!.base64)).toBe(String.fromCharCode(...bytes(7)));
    expect(exported.blobs.map((blob) => blob.key)).toEqual([PAGE_KEY, COVER_KEY, CUSTOM_COVER_KEY]);
    // Cached pages are refetchable, so they stay inventory only.
    expect(exported.blobs.find((blob) => blob.key === PAGE_KEY)).not.toHaveProperty('base64');
    expect(exported.unreadable).toEqual([]);
  });

  it('restores a custom cover from the exported file alone', async () => {
    const idb = seededIdb();
    const exported = await buildOldDataExport({
      readSnapshot: async () => undefined,
      listKeys: async () => [...idb.records.keys()],
      readBlob: idb.deps.readBlob,
      sha256: hash,
      now: () => new Date('2026-01-02T03:04:05.000Z'),
    });
    // Only the saved file survives: the old profile and its IndexedDB are gone.
    const file = `${JSON.stringify(exported, null, 2)}\n`;
    const saved = JSON.parse(file) as typeof exported;
    idb.records.clear();
    const restoredStore = fakeIdb();

    const entry = saved.blobs.find((blob) => blob.key === CUSTOM_COVER_KEY)!;
    const restored = Uint8Array.from(atob(entry.base64!), (char) => char.charCodeAt(0));
    expect(restored.byteLength).toBe(entry.byteSize);
    expect(await hash(restored)).toBe(entry.sha256);
    const targetKey = pageStoreKeyForKey(entry.key);
    await restoredStore.deps.putBlob(targetKey, restored.buffer as ArrayBuffer, entry.mimeType);

    expect(entry.mimeType).toBe('image/png');
    expect(restoredStore.written.get(targetKey)).toEqual(bytes(5));
    const verified = await restoredStore.deps.verifyBlob(targetKey);
    expect(verified.ok && verified.value?.sha256).toBe(await hash(bytes(5)));
  });

  it('names a listed blob it could not read instead of dropping it silently', async () => {
    const idb = seededIdb();
    const listed = [...idb.records.keys()];
    idb.records.delete(CUSTOM_COVER_KEY);

    const exported = await buildOldDataExport({
      readSnapshot: async () => undefined,
      listKeys: async () => listed,
      readBlob: idb.deps.readBlob,
      sha256: hash,
      now: () => new Date('2026-01-02T03:04:05.000Z'),
    });

    expect(exported.unreadable).toEqual([CUSTOM_COVER_KEY]);
  });
});

describe('renderer import state', () => {
  it('notifies subscribers and can be reset for a retry', async () => {
    resetRendererImportState();
    const listener = vi.fn<() => void>();
    const { subscribeRendererImport } = await import('../renderer-data-import.js');
    const unsubscribe = subscribeRendererImport(listener);
    const idb = seededIdb();
    idb.failPutFor = PAGE_KEY;
    await runRendererDataImport(harness(idb).deps);
    expect(listener).toHaveBeenCalled();
    expect(getRendererImportState().phase).toBe('failed');
    resetRendererImportState();
    expect(getRendererImportState().phase).toBe('idle');
    unsubscribe();
  });

  it('reset is a no-op once the import completed', async () => {
    resetRendererImportState();
    const idb = seededIdb();
    await runRendererDataImport(harness(idb).deps);
    expect(getRendererImportState().phase).toBe('complete');

    resetRendererImportState();

    expect(getRendererImportState().phase).toBe('complete');
    expect(getRendererImportState().report).not.toBeNull();
  });
});

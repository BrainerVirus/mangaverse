/**
 * @vitest-environment jsdom
 */
import { createHash } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createAppError, err, ok } from '@app/shared';

const mocks = vi.hoisted(() => ({
  adapter: {
    blobStorage: {
      put: vi.fn<(...args: never[]) => Promise<unknown>>(),
      verify: undefined as ((key: string) => Promise<unknown>) | undefined,
    },
    files: {
      saveTextFile: vi.fn<(...args: never[]) => Promise<unknown>>(),
    },
  },
  getIndexedDbBlob: vi.fn<(...args: never[]) => Promise<unknown>>(),
  listIndexedDbBlobKeys: vi.fn<() => Promise<readonly string[]>>(),
  readSnapshot: vi.fn<() => Promise<unknown>>(),
  bridge: {
    rendererImportState: vi.fn<() => Promise<unknown>>(),
    rendererImportComplete: vi.fn<(...args: never[]) => Promise<unknown>>(),
    pageStoreListKeys: vi.fn<() => Promise<unknown>>(),
  },
}));

vi.mock('@app/platform', () => ({
  createAppPlatformAdapter: () => mocks.adapter,
  getIndexedDbBlob: mocks.getIndexedDbBlob,
  listIndexedDbBlobKeys: mocks.listIndexedDbBlobKeys,
}));

vi.mock('../persisted-bytes-idb.js', () => ({
  createIndexedDbPersistedBytesStore: () => ({ read: mocks.readSnapshot }),
}));

import { createRendererImportDeps, exportOldRendererData } from '../renderer-data-import.js';

const openHost = vi.fn<() => Promise<unknown>>(async () => ok({ imported: null }));
const rewritePointers = vi.fn<() => Promise<unknown>>(async () => 0);
const SNAPSHOT = new Uint8Array([9, 8, 7]);

function installBridge() {
  (window as { mangaversePlatform?: unknown }).mangaversePlatform = mocks.bridge;
}

beforeEach(() => {
  mocks.adapter.blobStorage.put.mockReset();
  mocks.adapter.blobStorage.verify = undefined;
  mocks.adapter.files.saveTextFile.mockReset();
  mocks.getIndexedDbBlob.mockReset();
  mocks.listIndexedDbBlobKeys.mockReset();
  mocks.readSnapshot.mockReset();
  mocks.bridge.rendererImportState.mockReset();
  mocks.bridge.rendererImportComplete.mockReset();
  mocks.bridge.pageStoreListKeys.mockReset();
  delete (window as { mangaversePlatform?: unknown }).mangaversePlatform;
});

afterEach(() => {
  vi.unstubAllGlobals();
  delete (window as { mangaversePlatform?: unknown }).mangaversePlatform;
});

describe('createRendererImportDeps bridge detection', () => {
  it('Given no Electron bridge on the window, Then no deps are produced', () => {
    expect(createRendererImportDeps(openHost, rewritePointers, SNAPSHOT)).toBeUndefined();
  });

  it('Given a platform object without the import functions, Then no deps are produced', () => {
    (window as { mangaversePlatform?: unknown }).mangaversePlatform = { unrelated: true };
    expect(createRendererImportDeps(openHost, rewritePointers, SNAPSHOT)).toBeUndefined();
  });

  it('Given no window at all, Then no deps are produced instead of throwing', () => {
    vi.stubGlobal('window', undefined);
    expect(createRendererImportDeps(openHost, rewritePointers, SNAPSHOT)).toBeUndefined();
  });
});

describe('createRendererImportDeps wiring', () => {
  it('passes snapshot/openHost/rewritePointers through and delegates marker, record and listing to the bridge', async () => {
    installBridge();
    const marker = ok({ completed: false, database: null });
    const recorded = ok(undefined);
    const listed = ok(['page:cover:mangadex:m1']);
    mocks.bridge.rendererImportState.mockResolvedValue(marker);
    mocks.bridge.rendererImportComplete.mockResolvedValue(recorded);
    mocks.bridge.pageStoreListKeys.mockResolvedValue(listed);

    const deps = createRendererImportDeps(openHost, rewritePointers, SNAPSHOT);

    expect(deps).toBeDefined();
    expect(deps?.snapshot).toBe(SNAPSHOT);
    expect(deps?.openHost).toBe(openHost);
    expect(deps?.rewritePointers).toBe(rewritePointers);
    await expect(deps?.markerState()).resolves.toBe(marker);
    const report = { database: null } as never;
    await expect(deps?.recordComplete(report)).resolves.toBe(recorded);
    expect(mocks.bridge.rendererImportComplete).toHaveBeenCalledWith(report);
    await expect(deps?.listStoredKeys()).resolves.toBe(listed);
  });

  it('reads legacy blobs from IndexedDB through the platform helpers', async () => {
    installBridge();
    const record = { data: new ArrayBuffer(2), mimeType: 'image/png' };
    mocks.listIndexedDbBlobKeys.mockResolvedValue(['cover:mangadex:m1']);
    mocks.getIndexedDbBlob.mockResolvedValue(record);
    const deps = createRendererImportDeps(openHost, rewritePointers, null);

    await expect(deps?.blobs.listKeys()).resolves.toEqual(['cover:mangadex:m1']);
    await expect(deps?.blobs.readBlob('cover:mangadex:m1')).resolves.toBe(record);
    expect(mocks.getIndexedDbBlob).toHaveBeenCalledWith('cover:mangadex:m1');
  });

  it('maps a successful page-store put to the key and passes failures through untouched', async () => {
    installBridge();
    const data = new ArrayBuffer(3);
    mocks.adapter.blobStorage.put.mockResolvedValue(ok(undefined));
    const deps = createRendererImportDeps(openHost, rewritePointers, null);

    await expect(deps?.blobs.putBlob('page:x', data, 'image/jpeg')).resolves.toEqual({
      ok: true,
      value: 'page:x',
    });
    expect(mocks.adapter.blobStorage.put).toHaveBeenCalledWith('page:x', data, 'image/jpeg');

    const failure = err(createAppError({ code: 'platform.io', message: 'no space' }));
    mocks.adapter.blobStorage.put.mockResolvedValue(failure);
    await expect(deps?.blobs.putBlob('page:x', data, 'image/jpeg')).resolves.toBe(failure);
  });

  it('verifies through the adapter when it offers verify, and reports unverifiable otherwise', async () => {
    installBridge();
    const deps = createRendererImportDeps(openHost, rewritePointers, null);

    await expect(deps?.blobs.verifyBlob('page:x')).resolves.toEqual({
      ok: true,
      value: undefined,
    });

    const verified = ok({ sha256: 'abc', byteSize: 3 });
    mocks.adapter.blobStorage.verify = vi.fn<() => Promise<unknown>>(async () => verified);
    await expect(deps?.blobs.verifyBlob('page:x')).resolves.toBe(verified);
    expect(mocks.adapter.blobStorage.verify).toHaveBeenCalledWith('page:x');
  });

  it('sha256 produces the real hex digest of the bytes', async () => {
    installBridge();
    const deps = createRendererImportDeps(openHost, rewritePointers, null);
    const bytes = new Uint8Array([1, 2, 3, 250]);

    await expect(deps?.blobs.sha256(bytes)).resolves.toBe(
      createHash('sha256').update(bytes).digest('hex'),
    );
    await expect(deps?.blobs.sha256(new Uint8Array(0))).resolves.toBe(
      createHash('sha256').update(new Uint8Array(0)).digest('hex'),
    );
    // A view onto a larger buffer digests only its own window.
    const view = new Uint8Array([9, 1, 2, 3, 9]).subarray(1, 4);
    await expect(deps?.blobs.sha256(view)).resolves.toBe(
      createHash('sha256')
        .update(new Uint8Array([1, 2, 3]))
        .digest('hex'),
    );
  });
});

describe('exportOldRendererData', () => {
  const coverBytes = new Uint8Array([5, 6, 7, 8]);
  const pageBytes = new Uint8Array([1, 2]);

  function stubLegacyStore() {
    mocks.readSnapshot.mockResolvedValue({ bytes: new Uint8Array([42]), version: 2 });
    mocks.listIndexedDbBlobKeys.mockResolvedValue(['page:mangadex:m1:c1:0', 'cover:mangadex:m1']);
    mocks.getIndexedDbBlob.mockImplementation(async (key: string) =>
      key.startsWith('cover:')
        ? { data: coverBytes.buffer, mimeType: 'image/png' }
        : { data: pageBytes.buffer, mimeType: 'image/jpeg' },
    );
  }

  it('Given a saved export file, Then the returned value is its path and the file carries snapshot plus cover bytes', async () => {
    stubLegacyStore();
    mocks.adapter.files.saveTextFile.mockResolvedValue(
      ok({ path: '/downloads/mangaverse-old-data.json' }),
    );

    const result = await exportOldRendererData();

    expect(result).toEqual({ ok: true, value: '/downloads/mangaverse-old-data.json' });
    const call = mocks.adapter.files.saveTextFile.mock.calls[0]?.[0] as {
      suggestedName: string;
      content: string;
    };
    expect(call.suggestedName).toBe('mangaverse-old-data.json');
    const parsed = JSON.parse(call.content) as {
      snapshot: { version: number };
      blobs: { key: string; base64?: string }[];
    };
    expect(parsed.snapshot.version).toBe(2);
    const cover = parsed.blobs.find((blob) => blob.key === 'cover:mangadex:m1');
    expect(cover?.base64).toBe(btoa(String.fromCharCode(...coverBytes)));
    const page = parsed.blobs.find((blob) => blob.key === 'page:mangadex:m1:c1:0');
    expect(page).not.toHaveProperty('base64');
  });

  it('Given the save fails, Then the failure result passes through', async () => {
    stubLegacyStore();
    const failure = err(createAppError({ code: 'platform.save', message: 'user cancelled' }));
    mocks.adapter.files.saveTextFile.mockResolvedValue(failure);

    await expect(exportOldRendererData()).resolves.toBe(failure);
  });

  it('Given no window, Then it reports the old data is only available in the app window', async () => {
    vi.stubGlobal('window', undefined);

    const result = await exportOldRendererData();

    expect(result).toMatchObject({
      ok: false,
      error: {
        code: 'renderer-import.unavailable',
        message: 'The old local data is only available in the app window.',
      },
    });
    expect(mocks.adapter.files.saveTextFile).not.toHaveBeenCalled();
  });
});

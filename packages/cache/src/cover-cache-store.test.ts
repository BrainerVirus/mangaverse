import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { upsertInstalledExtension } from '@app/db';
import {
  err,
  ok,
  toExtensionInstallId,
  validateProviderManifest,
  type AppResult,
} from '@app/shared';
import type { PlatformAdapter, PlatformNetworkFetchOptions } from '@app/platform';
import { createSqlJsHarness } from '@app/db/testing';
import { jpegBytes, pngBytes } from './testing/image-fixtures.js';

import {
  getCachedCoverObjectUrl,
  getCachedCoverObjectUrlOutcome,
  getCoverCacheUsage,
  resolveCoverObjectUrl,
  resolveCoverObjectUrlOutcome,
  resolveCoverUrl,
  storeCoverInCache,
} from './cover-cache-store.js';
import { evictCacheToLimit, runCacheMaintenance } from './cache-maintenance.js';
import { configureByteFetchScheduler, resetByteFetchScheduler } from './byte-fetch-scheduler.js';
import { blobLockName } from './blob-writes.js';
import { buildCoverBlobKey, buildCoverPageKey, largeCoverCacheId } from './constants.js';
import { installFakeWebLocks } from './testing/fake-web-locks.js';

type HarnessDb = Awaited<ReturnType<typeof createSqlJsHarness>>['db'];

async function installProvider(
  db: HarnessDb,
  overrides: {
    readonly id: string;
    readonly sourceUrl: string;
    readonly imageReferer?: 'origin';
  },
): Promise<void> {
  const manifest = validateProviderManifest({
    id: overrides.id,
    name: `${overrides.id} provider`,
    version: '1.0.0',
    source: { url: overrides.sourceUrl },
    compatibility: { platforms: ['web', 'desktop'] },
    capabilities: { 'discovery.search': true },
    permissions: ['network.http'],
    languages: ['en'],
    contentFlags: { nsfw: false, suggestive: false, violence: false },
    ...(overrides.imageReferer !== undefined ? { imageReferer: overrides.imageReferer } : {}),
  });
  if (!manifest.ok) throw new Error(manifest.error.message);
  const written = await upsertInstalledExtension(db, {
    id: toExtensionInstallId(overrides.id),
    manifest: manifest.value,
    sourceUrl: overrides.sourceUrl,
    installedVersion: manifest.value.version,
    enabled: true,
    installedAt: '2026-01-01T00:00:00Z',
    updatedAt: '2026-01-01T00:00:00Z',
    state: 'installed',
    health: 'ok',
    warnings: [],
  });
  if (!written.ok) throw new Error(written.error.message);
}

function createMockAdapter(
  store = new Map<string, { data: ArrayBuffer; mimeType: string }>(),
): PlatformAdapter {
  const objectUrls = new Map<string, string>();
  let urlCounter = 0;

  return {
    capabilities: async () => ok({ runtime: 'web' } as never),
    clipboard: { readText: async () => ok(''), writeText: async () => ok(undefined) },
    files: {
      openTextFile: async () => ok({ content: '', cancelled: true }),
      saveTextFile: async () => ok({ content: '' }),
    },
    fullscreen: {
      enter: async () => ok(undefined),
      exit: async () => ok(undefined),
      isActive: async () => ok(false),
    },
    protocol: {
      getPendingInstallUrl: async () => ok(null),
      canHandleInstallLinks: async () => ok(false),
    },
    externalLinks: { open: async () => ok(undefined) },
    installPrompt: {
      getState: async () => ok({ kind: 'unsupported' }),
      prompt: async () => ok(undefined),
    },
    secureStorage: {
      get: async () => ok(undefined),
      set: async () => ok(undefined),
      delete: async () => ok(undefined),
    },
    diagnostics: { getSnapshot: async () => ok({}) },
    localService: {
      getInfo: async () => ok({ running: false, host: null, port: null }),
    },
    storage: {
      getItem: async () => ok(undefined),
      setItem: async () => ok(undefined),
      deleteItem: async () => ok(undefined),
      estimate: async () => ok({}),
      persist: async () => ok(false),
    },
    blobStorage: {
      put: async (key, data, mimeType) => {
        store.set(key, { data, mimeType });
        return ok(undefined);
      },
      get: async (key) => ok(store.get(key)),
      delete: async (key) => {
        store.delete(key);
        return ok(undefined);
      },
      listKeys: async () => ok([...store.keys()]),
      createObjectUrl: async (_data, mimeType) => {
        const url = `blob:mock-${urlCounter++}`;
        objectUrls.set(url, mimeType);
        return ok(url);
      },
      revokeObjectUrl: async (url) => {
        objectUrls.delete(url);
        return ok(undefined);
      },
    },
    providerNetwork: {
      replaceProviders: async () => ok(undefined),
      revokeProvider: async () => ok(undefined),
      nextRevision: async () => ok(1),
      request: async () =>
        ok({ status: 200, headers: {}, bodyText: '', finalUrl: 'https://example.com' }),
    },
    network: {
      fetchBytes: async (url) => {
        if (url.includes('fail')) {
          return ok(undefined);
        }
        return ok({ data: jpegBytes(), mimeType: 'image/jpeg' });
      },
    },
  };
}

describe('cover cache store', () => {
  let fakeLocks: ReturnType<typeof installFakeWebLocks>;

  beforeEach(() => {
    resetByteFetchScheduler();
    configureByteFetchScheduler({ minSpacingMs: 0 });
    fakeLocks = installFakeWebLocks();
  });

  afterEach(() => {
    fakeLocks.restore();
    resetByteFetchScheduler();
  });

  it('stores and reads cover blobs from cache metadata + blob storage', async () => {
    const { db } = await createSqlJsHarness();
    const adapter = createMockAdapter();
    const data = jpegBytes();

    const stored = await storeCoverInCache({
      db,
      adapter,
      providerId: 'mangadex',
      mangaId: 'dev-md-abc',
      remoteUrl: 'https://example.com/cover.jpg',
      data,
      mimeType: 'image/jpeg',
    });

    expect(stored?.fromCache).toBe(false);
    expect(stored?.objectUrl).toMatch(/^blob:mock-/);

    const cached = await getCachedCoverObjectUrl({
      db,
      adapter,
      providerId: 'mangadex',
      mangaId: 'dev-md-abc',
      remoteUrl: 'https://example.com/cover.jpg',
    });

    expect(cached?.fromCache).toBe(true);
    expect(cached?.objectUrl).toMatch(/^blob:mock-/);

    const usage = await getCoverCacheUsage(db);
    expect(usage.totalCount).toBe(1);
    expect(usage.totalBytes).toBe(3);
  });

  it('evicts least recently used entries when over limit', async () => {
    const { db } = await createSqlJsHarness();
    const blobStore = new Map<string, { data: ArrayBuffer; mimeType: string }>();
    const adapter = createMockAdapter(blobStore);

    await storeCoverInCache({
      db,
      adapter,
      providerId: 'mangadex',
      mangaId: 'dev-md-old',
      remoteUrl: 'https://example.com/old.jpg',
      data: jpegBytes(100),
      mimeType: 'image/jpeg',
    });

    await storeCoverInCache({
      db,
      adapter,
      providerId: 'mangadex',
      mangaId: 'dev-md-new',
      remoteUrl: 'https://example.com/new.jpg',
      data: jpegBytes(200),
      mimeType: 'image/jpeg',
    });

    const eviction = await evictCacheToLimit(db, adapter, { limitBytes: 250 });
    expect(eviction.evictedCount).toBe(1);

    const usage = await getCoverCacheUsage(db);
    expect(usage.totalBytes).toBe(200);
    expect(blobStore.has(buildCoverBlobKey('mangadex', 'dev-md-old'))).toBe(false);
    expect(blobStore.has(buildCoverBlobKey('mangadex', 'dev-md-new'))).toBe(true);
  });

  it('refetches when the cover source URL changes instead of reusing the old blob', async () => {
    const { db } = await createSqlJsHarness();
    const adapter = createMockAdapter();

    const old = await storeCoverInCache({
      db,
      adapter,
      providerId: 'mangadex',
      mangaId: 'dev-md-override',
      remoteUrl: 'https://uploads.mangadex.org/covers/provider.jpg',
      data: jpegBytes(),
      mimeType: 'image/jpeg',
    });
    expect(old?.fromCache).toBe(false);

    const stale = await getCachedCoverObjectUrl({
      db,
      adapter,
      providerId: 'mangadex',
      mangaId: 'dev-md-override',
      remoteUrl: 'https://example.com/custom.jpg',
    });
    expect(stale).toBeUndefined();

    const resolved = await resolveCoverObjectUrl({
      db,
      adapter,
      providerId: 'mangadex',
      mangaId: 'dev-md-override',
      remoteUrl: 'https://example.com/custom.jpg',
    });
    expect(resolved?.fromCache).toBe(false);
    expect(resolved?.objectUrl).not.toBe(old?.objectUrl);

    const cachedNew = await getCachedCoverObjectUrl({
      db,
      adapter,
      providerId: 'mangadex',
      mangaId: 'dev-md-override',
      remoteUrl: 'https://example.com/custom.jpg',
    });
    expect(cachedNew?.fromCache).toBe(true);
    expect(cachedNew?.objectUrl).not.toBe(old?.objectUrl);
  });

  it('Given a card cover and a large one of the same title, When both are stored, Then neither evicts the other', async () => {
    const { db } = await createSqlJsHarness();
    const adapter = createMockAdapter();
    const base = { db, adapter, providerId: 'mangadex' };
    const card = {
      ...base,
      mangaId: 'dev-md-1',
      remoteUrl: 'https://uploads.mangadex.org/covers/1/a.jpg.256.jpg',
    };
    const large = {
      ...base,
      mangaId: largeCoverCacheId('dev-md-1'),
      remoteUrl: 'https://uploads.mangadex.org/covers/1/a.jpg.512.jpg',
    };
    await resolveCoverObjectUrl(card);
    await resolveCoverObjectUrl(large);
    expect((await getCachedCoverObjectUrl(card))?.fromCache).toBe(true);
    expect((await getCachedCoverObjectUrl(large))?.fromCache).toBe(true);
    // Ordinary cover rows: the size limit still reclaims both.
    await evictCacheToLimit(db, adapter, { limitBytes: 0 });
    expect(await getCachedCoverObjectUrl(card)).toBeUndefined();
    expect(await getCachedCoverObjectUrl(large)).toBeUndefined();
  });

  it('Given an in-flight fetch for the old URL, When a new URL resolves for the same cover, Then they never share an object URL', async () => {
    const { db } = await createSqlJsHarness();
    const adapter = createMockAdapter();
    let releaseOld: () => void = () => {};
    const oldGate = new Promise<void>((resolve) => {
      releaseOld = resolve;
    });
    let markOldStarted: () => void = () => {};
    const oldStarted = new Promise<void>((resolve) => {
      markOldStarted = resolve;
    });

    adapter.network.fetchBytes = async (url) => {
      if (url.includes('/old.jpg')) {
        markOldStarted();
        await oldGate;
      }
      return ok({
        data: url.includes('/old.jpg') ? jpegBytes() : jpegBytes(),
        mimeType: 'image/jpeg',
      });
    };

    const oldFetch = resolveCoverObjectUrl({
      db,
      adapter,
      providerId: 'mangadex',
      mangaId: 'dev-md-inflight',
      remoteUrl: 'https://example.com/old.jpg',
    });
    await oldStarted;

    // A shared in-flight key would make this await the gated old fetch and hand
    // back its object URL, so the race reports the regression instead of hanging.
    const newResult = await Promise.race([
      resolveCoverObjectUrl({
        db,
        adapter,
        providerId: 'mangadex',
        mangaId: 'dev-md-inflight',
        remoteUrl: 'https://example.com/new.jpg',
      }),
      new Promise<undefined>((resolve) => setTimeout(() => resolve(undefined), 3_000)),
    ]);

    releaseOld();
    const oldResult = await oldFetch;

    expect(newResult?.objectUrl).toBeDefined();
    expect(oldResult?.objectUrl).toBeDefined();
    expect(newResult?.objectUrl).not.toBe(oldResult?.objectUrl);
  });

  it('downloads remote cover bytes via platform network and stores blob URL', async () => {
    const { db } = await createSqlJsHarness();
    const blobStore = new Map<string, { data: ArrayBuffer; mimeType: string }>();
    const adapter = createMockAdapter(blobStore);

    const resolved = await resolveCoverObjectUrl({
      db,
      adapter,
      providerId: 'mangadex',
      mangaId: 'dev-md-remote',
      remoteUrl: 'https://uploads.mangadex.org/covers/remote.jpg',
    });

    expect(resolved?.fromCache).toBe(false);
    expect(resolved?.objectUrl).toMatch(/^blob:mock-/);
    expect(blobStore.has(buildCoverBlobKey('mangadex', 'dev-md-remote'))).toBe(true);

    const cachedAgain = await resolveCoverObjectUrl({
      db,
      adapter,
      providerId: 'mangadex',
      mangaId: 'dev-md-remote',
      remoteUrl: 'https://uploads.mangadex.org/covers/remote.jpg',
    });
    expect(cachedAgain?.fromCache).toBe(true);
  });
});

describe('cache constants', () => {
  it('formats byte sizes for display', async () => {
    const { formatCacheBytes } = await import('./constants.js');
    expect(formatCacheBytes(512)).toBe('512 B');
    expect(formatCacheBytes(2048)).toBe('2.0 KB');
    expect(formatCacheBytes(524288000)).toBe('500.0 MB');
  });
});

describe('cover cache store with a main-side fetch-and-store', () => {
  it('Given a provider cover, When resolving it, Then main stores it under the provider allowlist and only page:// comes back', async () => {
    const { db } = await createSqlJsHarness();
    const blobStore = new Map<string, { data: ArrayBuffer; mimeType: string }>();
    const adapter = createMockAdapter(blobStore);
    let fetchBytes = 0;
    const storeCalls: unknown[] = [];
    adapter.network.fetchBytes = async () => {
      fetchBytes += 1;
      return ok(undefined);
    };
    adapter.blobStorage.resolveUrl = async (key: string) =>
      ok(key.startsWith('page:cover:') ? 'page://store/cover' : undefined);
    Object.assign(adapter.providerNetwork, {
      fetchAndStore: async (input: unknown) => {
        storeCalls.push(input);
        return ok({ url: 'page://store/cover', mimeType: 'image/jpeg', byteSize: 3 });
      },
      fetchAndStoreUserInitiated: async () => {
        throw new Error('a provider cover must not use the user-initiated path');
      },
    });

    const resolved = await resolveCoverObjectUrl({
      db,
      adapter,
      providerId: 'mangadex',
      mangaId: 'dev-md-main',
      remoteUrl: 'https://uploads.mangadex.org/covers/main.jpg',
    });

    expect(resolved).toMatchObject({ fromCache: false, objectUrl: 'page://store/cover' });
    expect(storeCalls).toEqual([
      {
        providerId: 'mangadex',
        url: 'https://uploads.mangadex.org/covers/main.jpg',
        key: 'page:cover:mangadex:dev-md-main',
      },
    ]);
    expect(fetchBytes).toBe(0);
    expect(blobStore.has(buildCoverBlobKey('mangadex', 'dev-md-main'))).toBe(false);

    const cached = await resolveCoverObjectUrl({
      db,
      adapter,
      providerId: 'mangadex',
      mangaId: 'dev-md-main',
      remoteUrl: 'https://uploads.mangadex.org/covers/main.jpg',
    });
    expect(cached).toMatchObject({ fromCache: true, objectUrl: 'page://store/cover' });
    expect(storeCalls).toHaveLength(1);
  });

  it('Given main writes the cover before the row, When a sweep runs in that window, Then the write guard keeps the blob', async () => {
    const { db } = await createSqlJsHarness();
    const blobStore = new Map<string, { data: ArrayBuffer; mimeType: string }>();
    const adapter = createMockAdapter(blobStore);
    const fakeLocks = installFakeWebLocks();
    const key = buildCoverPageKey('mangadex', 'dev-md-race');
    const remoteUrl = 'https://uploads.mangadex.org/covers/race.jpg';
    adapter.blobStorage.resolveUrl = async (candidate) =>
      ok(blobStore.has(candidate) ? 'page://store/cover' : undefined);
    let releaseStore!: () => void;
    const storeGate = new Promise<void>((resolve) => {
      releaseStore = resolve;
    });
    let markFileWritten!: () => void;
    const fileWritten = new Promise<void>((resolve) => {
      markFileWritten = resolve;
    });
    Object.assign(adapter.providerNetwork, {
      fetchAndStore: async (input: { url: string; key: string }) => {
        // Main writes the file before it replies; the renderer's row upsert runs after.
        blobStore.set(input.key, {
          data: new Uint8Array([0xff, 0xd8, 0xff]).buffer,
          mimeType: 'image/jpeg',
        });
        markFileWritten();
        await storeGate;
        return ok({ url: 'page://store/cover', mimeType: 'image/jpeg', byteSize: 3 });
      },
    });

    try {
      const resolving = resolveCoverObjectUrl({
        db,
        adapter,
        providerId: 'mangadex',
        mangaId: 'dev-md-race',
        remoteUrl,
      });
      await fileWritten;

      const maintenance = runCacheMaintenance(db, adapter, 1000);
      await vi.waitFor(async () => {
        const pending = (await fakeLocks.fake.locks.query()).pending;
        const queued = pending.some(
          (request) =>
            typeof request === 'object' &&
            request !== null &&
            Reflect.get(request, 'name') === blobLockName(key),
        );
        // Either the unguarded sweep already deleted the file, or the guard queued it.
        expect(!blobStore.has(key) || queued).toBe(true);
      });

      releaseStore();
      const resolved = await resolving;
      const outcome = await maintenance;

      expect(outcome.reclaimedBlobs).toBe(0);
      expect(blobStore.has(key)).toBe(true);
      expect(resolved).toMatchObject({ fromCache: false });
      expect(
        await getCachedCoverObjectUrl({
          db,
          adapter,
          providerId: 'mangadex',
          mangaId: 'dev-md-race',
          remoteUrl,
        }),
      ).toMatchObject({ fromCache: true });
    } finally {
      fakeLocks.restore();
    }
  });

  it('Given a user-supplied custom cover, When resolving it, Then main stores it without the provider allowlist and only page:// comes back', async () => {
    const { db } = await createSqlJsHarness();
    const blobStore = new Map<string, { data: ArrayBuffer; mimeType: string }>();
    const adapter = createMockAdapter(blobStore);
    const userCalls: unknown[] = [];
    let fetchBytes = 0;
    adapter.network.fetchBytes = async () => {
      fetchBytes += 1;
      return ok(undefined);
    };
    adapter.blobStorage.resolveUrl = async (key: string) =>
      ok(key.startsWith('page:cover:') ? 'page://store/custom' : undefined);
    Object.assign(adapter.providerNetwork, {
      fetchAndStore: async () => {
        throw new Error('a custom cover must not use the provider allowlist path');
      },
      fetchAndStoreUserInitiated: async (input: unknown) => {
        userCalls.push(input);
        return ok({ url: 'page://store/custom', mimeType: 'image/jpeg', byteSize: 3 });
      },
    });

    const resolved = await resolveCoverObjectUrl({
      db,
      adapter,
      providerId: 'mangadex',
      mangaId: 'dev-md-custom',
      remoteUrl: 'https://example.com/cover.jpg',
      userProvided: true,
    });

    expect(resolved).toMatchObject({ fromCache: false, objectUrl: 'page://store/custom' });
    expect(userCalls).toEqual([
      { url: 'https://example.com/cover.jpg', key: 'page:cover:mangadex:dev-md-custom' },
    ]);
    expect(fetchBytes).toBe(0);
    expect(blobStore.has(buildCoverBlobKey('mangadex', 'dev-md-custom'))).toBe(false);

    const cached = await getCachedCoverObjectUrl({
      db,
      adapter,
      providerId: 'mangadex',
      mangaId: 'dev-md-custom',
      remoteUrl: 'https://example.com/cover.jpg',
      userProvided: true,
    });
    expect(cached).toMatchObject({ fromCache: true, objectUrl: 'page://store/custom' });
    expect(userCalls).toHaveLength(1);
  });

  it('Given a web adapter that refuses the provider host, When resolving a cover, Then no bytes are fetched', async () => {
    const { db } = await createSqlJsHarness();
    const base = createMockAdapter();
    const fetchBytes = vi.fn<
      (url: string) => Promise<AppResult<{ data: ArrayBuffer; mimeType: string }>>
    >(async () => ok({ data: jpegBytes(), mimeType: 'image/jpeg' }));
    const adapter: PlatformAdapter = {
      ...base,
      providerNetwork: { ...base.providerNetwork, isAllowedHost: () => false },
      network: { fetchBytes },
    };

    const resolved = await resolveCoverObjectUrl({
      db,
      adapter,
      providerId: 'mangadex',
      mangaId: 'dev-md-blocked',
      remoteUrl: 'https://evil.example/cover.jpg',
    });

    expect(resolved).toBeUndefined();
    expect(fetchBytes).not.toHaveBeenCalled();
  });

  it('Given a provider cover on web, When fetching bytes, Then the provider id reaches the adapter', async () => {
    const { db } = await createSqlJsHarness();
    const base = createMockAdapter();
    const fetchBytes = vi.fn<
      (
        url: string,
        options?: PlatformNetworkFetchOptions,
      ) => Promise<AppResult<{ data: ArrayBuffer; mimeType: string }>>
    >(async () => ok({ data: jpegBytes(), mimeType: 'image/jpeg' }));
    const adapter: PlatformAdapter = { ...base, network: { fetchBytes } };

    const resolved = await resolveCoverObjectUrl({
      db,
      adapter,
      providerId: 'mangadex',
      mangaId: 'dev-md-provider',
      remoteUrl: 'https://uploads.mangadex.org/cover.jpg',
    });

    expect(resolved?.fromCache).toBe(false);
    expect(fetchBytes).toHaveBeenCalledWith('https://uploads.mangadex.org/cover.jpg', {
      providerId: 'mangadex',
      operation: 'cover',
    });
  });
});

describe('cover cache store failure paths and concurrency', () => {
  it('Given a store URL lookup that fails, When a cover row exists, Then it falls back to blob bytes', async () => {
    const { db } = await createSqlJsHarness();
    const adapter = createMockAdapter();
    await storeCoverInCache({
      db,
      adapter,
      providerId: 'mangadex',
      mangaId: 'fallback-url',
      remoteUrl: 'https://example.com/cover.jpg',
      data: jpegBytes(),
      mimeType: 'image/jpeg',
    });
    const originalGet = adapter.blobStorage.get.bind(adapter.blobStorage);
    const getSpy = vi.fn<typeof adapter.blobStorage.get>(originalGet);
    adapter.blobStorage.get = getSpy;
    adapter.blobStorage.resolveUrl = async () => err({ code: 'page.missing', message: 'gone' });

    const cached = await getCachedCoverObjectUrl({
      db,
      adapter,
      providerId: 'mangadex',
      mangaId: 'fallback-url',
      remoteUrl: 'https://example.com/cover.jpg',
    });

    expect(cached?.fromCache).toBe(true);
    expect(cached?.objectUrl).toMatch(/^blob:mock-/);
    expect(getSpy).toHaveBeenCalledTimes(1);
  });

  it('Given a store URL that resolves to nothing, When cached, Then the cover is a miss without reading bytes', async () => {
    const { db } = await createSqlJsHarness();
    const adapter = createMockAdapter();
    await storeCoverInCache({
      db,
      adapter,
      providerId: 'mangadex',
      mangaId: 'missing-file',
      remoteUrl: 'https://example.com/cover.jpg',
      data: jpegBytes(),
      mimeType: 'image/jpeg',
    });
    adapter.blobStorage.resolveUrl = async () => ok(undefined);
    const originalGet = adapter.blobStorage.get.bind(adapter.blobStorage);
    const getSpy = vi.fn<typeof adapter.blobStorage.get>(originalGet);
    adapter.blobStorage.get = getSpy;

    const cached = await getCachedCoverObjectUrl({
      db,
      adapter,
      providerId: 'mangadex',
      mangaId: 'missing-file',
      remoteUrl: 'https://example.com/cover.jpg',
    });

    expect(cached).toBeUndefined();
    expect(getSpy).not.toHaveBeenCalled();
  });

  it('Given a blob read fails or returns nothing, When cached, Then the result is a miss', async () => {
    const { db } = await createSqlJsHarness();
    const adapter = createMockAdapter();
    await storeCoverInCache({
      db,
      adapter,
      providerId: 'mangadex',
      mangaId: 'blob-missing',
      remoteUrl: 'https://example.com/cover.jpg',
      data: jpegBytes(),
      mimeType: 'image/jpeg',
    });
    const input = {
      db,
      adapter,
      providerId: 'mangadex',
      mangaId: 'blob-missing',
      remoteUrl: 'https://example.com/cover.jpg',
    };

    adapter.blobStorage.get = async () => ok(undefined);
    expect(await getCachedCoverObjectUrl(input)).toBeUndefined();
    adapter.blobStorage.get = async () => err({ code: 'blob.read_failed', message: 'boom' });
    expect(await getCachedCoverObjectUrl(input)).toBeUndefined();
  });

  it('Given object URL creation fails while reading or storing, When resolving, Then it reports no cover', async () => {
    const { db } = await createSqlJsHarness();
    const adapter = createMockAdapter();
    const cover = {
      db,
      adapter,
      providerId: 'mangadex',
      mangaId: 'no-url',
      remoteUrl: 'https://example.com/cover.jpg',
    };
    const working = adapter.blobStorage.createObjectUrl.bind(adapter.blobStorage);
    const broken: typeof working = async () =>
      err({ code: 'blob.create_failed', message: 'no URL' });

    adapter.blobStorage.createObjectUrl = broken;
    const bytes = { data: jpegBytes(), mimeType: 'image/jpeg' };
    expect(await storeCoverInCache({ ...cover, ...bytes })).toBeUndefined();

    adapter.blobStorage.createObjectUrl = working;
    expect(await storeCoverInCache({ ...cover, ...bytes })).toBeDefined();
    adapter.blobStorage.createObjectUrl = broken;
    expect(await getCachedCoverObjectUrl(cover)).toBeUndefined();
  });

  it('Given the blob write fails, When storing a cover, Then no row is written and nothing is returned', async () => {
    const { db } = await createSqlJsHarness();
    const adapter = createMockAdapter();
    adapter.blobStorage.put = async () => err({ code: 'blob.put_failed', message: 'full disk' });

    const stored = await storeCoverInCache({
      db,
      adapter,
      providerId: 'mangadex',
      mangaId: 'put-failed',
      remoteUrl: 'https://example.com/cover.jpg',
      data: jpegBytes(),
      mimeType: 'image/jpeg',
    });

    expect(stored).toBeUndefined();
    expect((await getCoverCacheUsage(db)).totalCount).toBe(0);
  });

  it('Given a web device that is slow to save or full, When resolving a cover, Then it shows without waiting for the save', async () => {
    const { db } = await createSqlJsHarness();
    const adapter = createMockAdapter();
    adapter.network.fetchBytes = async () => ok({ data: jpegBytes(), mimeType: 'image/jpeg' });
    const full = err({ code: 'platform.storage-full', message: 'This device is out of storage.' });
    let finishSave!: (result: typeof full) => void;
    adapter.blobStorage.put = () =>
      new Promise((resolve) => {
        finishSave = resolve;
      });

    const outcome = await resolveCoverObjectUrlOutcome({
      db,
      adapter,
      providerId: 'mangadex',
      mangaId: 'quota-exceeded',
      remoteUrl: 'https://uploads.mangadex.org/cover.jpg',
    });
    expect(outcome.kind).toBe('resolved');

    finishSave(full);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect((await getCoverCacheUsage(db)).totalCount).toBe(0);
  });

  it('Given web cover bytes cannot be fetched, When resolving, Then nothing is stored', async () => {
    const { db } = await createSqlJsHarness();
    const adapter = createMockAdapter();
    const stored = new Map<string, { data: ArrayBuffer; mimeType: string }>();
    adapter.blobStorage.put = async (key, data, mimeType) => {
      stored.set(key, { data, mimeType });
      return ok(undefined);
    };
    adapter.network.fetchBytes = async () => err({ code: 'network.failed', message: 'offline' });

    const resolved = await resolveCoverObjectUrl({
      db,
      adapter,
      providerId: 'mangadex',
      mangaId: 'fetch-err',
      remoteUrl: 'https://uploads.mangadex.org/cover.jpg',
    });

    expect(resolved).toBeUndefined();
    expect(stored.size).toBe(0);
    expect((await getCoverCacheUsage(db)).totalCount).toBe(0);
  });

  it('Given two concurrent resolutions of one cover, When the fetch is in flight, Then they share one download and one object URL', async () => {
    const { db } = await createSqlJsHarness();
    const adapter = createMockAdapter();
    let fetchBytes = 0;
    let release!: () => void;
    let started!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const fetchStarted = new Promise<void>((resolve) => {
      started = resolve;
    });
    adapter.network.fetchBytes = async () => {
      fetchBytes += 1;
      started();
      await gate;
      return ok({ data: pngBytes(), mimeType: 'image/png' });
    };
    const input = {
      db,
      adapter,
      providerId: 'mangadex',
      mangaId: 'dedupe',
      remoteUrl: 'https://uploads.mangadex.org/dedupe.png',
    };

    const first = resolveCoverObjectUrl(input);
    await fetchStarted;
    const second = resolveCoverObjectUrl(input);
    release();
    const [a, b] = await Promise.all([first, second]);

    expect(fetchBytes).toBe(1);
    expect(a?.objectUrl).toBe(b?.objectUrl);
    expect(a?.fromCache).toBe(false);
    expect(b?.fromCache).toBe(false);

    const cached = await resolveCoverObjectUrl(input);
    expect(cached).toMatchObject({ fromCache: true });
    expect(cached?.objectUrl).toMatch(/^blob:mock-/);
  });

  it('Given covers still in line, When every card that wanted one has left, Then only the wanted ones are downloaded', async () => {
    const { db } = await createSqlJsHarness();
    const adapter = createMockAdapter();
    const asked: string[] = [];
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    configureByteFetchScheduler({ maxConcurrentPerHost: 1, minSpacingMs: 0 });
    adapter.network.fetchBytes = async (url) => {
      asked.push(new URL(url).pathname);
      await gate;
      return ok({ data: pngBytes(), mimeType: 'image/png' });
    };
    const ask = (name: string, signal?: AbortSignal) =>
      resolveCoverObjectUrl({
        db,
        adapter,
        providerId: 'mangadex',
        mangaId: name,
        remoteUrl: `https://uploads.mangadex.org/${name}.png`,
        ...(signal === undefined ? {} : { signal }),
      });
    const busy = ask('busy');
    await vi.waitFor(() => expect(asked).toEqual(['/busy.png']));
    const passed = new AbortController();
    const calls = [
      ask('gone', passed.signal),
      ask('shared', passed.signal),
      ask('shared', new AbortController().signal),
      ask('seen'),
    ];
    // Until each of them is in line behind the busy one.
    await new Promise((resolve) => setTimeout(resolve, 50));
    passed.abort();
    release();
    await busy;
    const [gone, leftShared, shared, seen] = await Promise.all(calls);
    resetByteFetchScheduler();
    expect([...asked].sort()).toEqual(['/busy.png', '/seen.png', '/shared.png']);
    expect(gone).toBeUndefined();
    expect(leftShared?.objectUrl).toBe(shared?.objectUrl);
    expect(seen?.objectUrl).toMatch(/^blob:/);
  });

  it('Given a cover on screen that was in the cache, When one off screen asks, Then it does not wait for the first', async () => {
    const { db } = await createSqlJsHarness();
    const adapter = createMockAdapter();
    configureByteFetchScheduler({ minSpacingMs: 0 });
    adapter.network.fetchBytes = async () => ok({ data: pngBytes(), mimeType: 'image/png' });
    const ask = (name: string, onScreen: boolean) =>
      resolveCoverObjectUrl({
        db,
        adapter,
        providerId: 'mangadex',
        mangaId: name,
        remoteUrl: `https://uploads.mangadex.org/${name}.png`,
        onScreen: () => onScreen,
      });
    await ask('seen', true);
    await vi.waitFor(async () =>
      expect(await ask('seen', true)).toMatchObject({ fromCache: true }),
    );
    const below = await ask('below', false);
    resetByteFetchScheduler();
    expect(below?.objectUrl).toMatch(/^blob:/);
  });

  it('Given a cover that was just dropped from the line, When another card asks for it, Then it is asked for again', async () => {
    const { db } = await createSqlJsHarness();
    const adapter = createMockAdapter();
    const asked: string[] = [];
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    configureByteFetchScheduler({ maxConcurrentPerHost: 1, minSpacingMs: 0 });
    adapter.network.fetchBytes = async (url) => {
      asked.push(new URL(url).pathname);
      await gate;
      return ok({ data: pngBytes(), mimeType: 'image/png' });
    };
    const ask = (name: string, signal?: AbortSignal) =>
      resolveCoverObjectUrl({
        db,
        adapter,
        providerId: 'mangadex',
        mangaId: name,
        remoteUrl: `https://uploads.mangadex.org/${name}.png`,
        ...(signal === undefined ? {} : { signal }),
      });
    const busy = ask('busy');
    await vi.waitFor(() => expect(asked).toEqual(['/busy.png']));
    const passed = new AbortController();
    const left = ask('back', passed.signal);
    await new Promise((resolve) => setTimeout(resolve, 50));
    // The card leaves and another one takes its place before the drop has settled.
    passed.abort();
    const back = ask('back');
    release();
    await busy;
    expect(await left).toBeUndefined();
    expect((await back)?.objectUrl).toMatch(/^blob:/);
    resetByteFetchScheduler();
    expect(asked).toEqual(['/busy.png', '/back.png']);
  });

  it('Given a cover on screen that is still being saved, When it is asked for again, Then it is not downloaded twice', async () => {
    const { db } = await createSqlJsHarness();
    const adapter = createMockAdapter();
    let downloads = 0;
    adapter.network.fetchBytes = async () => {
      downloads += 1;
      return ok({ data: pngBytes(), mimeType: 'image/png' });
    };
    let finishSave!: () => void;
    const saving = new Promise<void>((resolve) => {
      finishSave = resolve;
    });
    const put = adapter.blobStorage.put.bind(adapter.blobStorage);
    adapter.blobStorage.put = async (...args) => {
      await saving;
      return put(...args);
    };
    const input = {
      db,
      adapter,
      providerId: 'mangadex',
      mangaId: 'saving',
      remoteUrl: 'https://uploads.mangadex.org/saving.png',
    };
    expect((await resolveCoverObjectUrl(input))?.fromCache).toBe(false);
    const again = resolveCoverObjectUrl(input);
    await new Promise((resolve) => setTimeout(resolve, 20));
    finishSave();
    expect((await again)?.fromCache).toBe(true);
    expect(downloads).toBe(1);
  });

  it('Given two concurrent resolutions of a disk-cached cover, Then they coalesce into one blob read and one object URL', async () => {
    const { db } = await createSqlJsHarness();
    const adapter = createMockAdapter();
    const remoteUrl = 'https://uploads.mangadex.org/coalesce-hit.jpg';
    await storeCoverInCache({
      db,
      adapter,
      providerId: 'mangadex',
      mangaId: 'coalesce-hit',
      remoteUrl,
      data: jpegBytes(),
      mimeType: 'image/jpeg',
    });

    const originalGet = adapter.blobStorage.get.bind(adapter.blobStorage);
    const originalCreateUrl = adapter.blobStorage.createObjectUrl.bind(adapter.blobStorage);
    const getSpy = vi.fn<typeof adapter.blobStorage.get>(originalGet);
    const createUrlSpy = vi.fn<typeof adapter.blobStorage.createObjectUrl>(originalCreateUrl);
    adapter.blobStorage.get = getSpy;
    adapter.blobStorage.createObjectUrl = createUrlSpy;

    const input = { db, adapter, providerId: 'mangadex', mangaId: 'coalesce-hit', remoteUrl };
    const [first, second] = await Promise.all([
      resolveCoverObjectUrl(input),
      resolveCoverObjectUrl(input),
    ]);

    expect(first).toEqual(second);
    expect(first?.fromCache).toBe(true);
    expect(getSpy).toHaveBeenCalledTimes(1);
    expect(createUrlSpy).toHaveBeenCalledTimes(1);
  });

  it('Given an in-flight cover fetch fails, When it settles, Then waiters get no cover and the next call retries', async () => {
    const { db } = await createSqlJsHarness();
    const adapter = createMockAdapter();
    let fetchBytes = 0;
    let release!: () => void;
    let started!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const fetchStarted = new Promise<void>((resolve) => {
      started = resolve;
    });
    adapter.network.fetchBytes = async () => {
      fetchBytes += 1;
      started();
      await gate;
      return ok(undefined);
    };
    const input = {
      db,
      adapter,
      providerId: 'mangadex',
      mangaId: 'dedupe-fail',
      remoteUrl: 'https://uploads.mangadex.org/missing.jpg',
    };

    const first = resolveCoverObjectUrl(input);
    await fetchStarted;
    const second = resolveCoverObjectUrl(input);
    release();
    await expect(Promise.all([first, second])).resolves.toEqual([undefined, undefined]);
    expect(fetchBytes).toBe(1);

    adapter.network.fetchBytes = async () => {
      fetchBytes += 1;
      return ok({ data: jpegBytes(), mimeType: 'image/jpeg' });
    };
    const retried = await resolveCoverObjectUrl(input);
    expect(retried?.fromCache).toBe(false);
    expect(fetchBytes).toBe(2);
  });

  it('Given main refuses to store a cover, When resolving, Then no cache row is written', async () => {
    const { db } = await createSqlJsHarness();
    const adapter = createMockAdapter();
    let calls = 0;
    Object.assign(adapter.providerNetwork, {
      fetchAndStore: async () => {
        calls += 1;
        if (calls === 1) return err({ code: 'provider.rejected', message: 'too large' });
        return ok(undefined);
      },
    });

    for (const mangaId of ['main-err', 'main-empty']) {
      const resolved = await resolveCoverObjectUrl({
        db,
        adapter,
        providerId: 'mangadex',
        mangaId,
        remoteUrl: 'https://uploads.mangadex.org/cover.jpg',
      });
      expect(resolved).toBeUndefined();
    }
    expect(calls).toBe(2);
    expect((await getCoverCacheUsage(db)).totalCount).toBe(0);
  });

  it('Given a user-provided cover on web, When resolving, Then the provider allowlist is bypassed and no provider id is sent', async () => {
    const { db } = await createSqlJsHarness();
    const adapter = createMockAdapter();
    Object.assign(adapter.providerNetwork, {
      isAllowedHost: () => false,
    });
    const originalFetchBytes = adapter.network.fetchBytes.bind(adapter.network);
    const fetchBytes = vi.fn<typeof adapter.network.fetchBytes>(originalFetchBytes);
    adapter.network.fetchBytes = fetchBytes;

    const resolved = await resolveCoverObjectUrl({
      db,
      adapter,
      providerId: 'mangadex',
      mangaId: 'web-custom',
      remoteUrl: 'https://custom.example/cover.jpg',
      userProvided: true,
    });

    expect(resolved?.fromCache).toBe(false);
    expect(fetchBytes).toHaveBeenCalledWith('https://custom.example/cover.jpg', undefined);
    const cached = await getCachedCoverObjectUrl({
      db,
      adapter,
      providerId: 'mangadex',
      mangaId: 'web-custom',
      remoteUrl: 'https://custom.example/cover.jpg',
      userProvided: true,
    });
    expect(cached?.fromCache).toBe(true);
  });

  it('Given resolveCoverUrl, When the cover resolves or fails, Then it returns only the local object URL', async () => {
    const { db } = await createSqlJsHarness();
    const adapter = createMockAdapter();
    const resolved = await resolveCoverUrl({
      db,
      adapter,
      providerId: 'mangadex',
      mangaId: 'cover-url-helper',
      remoteUrl: 'https://uploads.mangadex.org/helper.jpg',
    });
    expect(resolved).toMatch(/^blob:mock-/);

    adapter.network.fetchBytes = async () => ok(undefined);
    const failed = await resolveCoverUrl({
      db,
      adapter,
      providerId: 'mangadex',
      mangaId: 'cover-url-fail',
      remoteUrl: 'https://uploads.mangadex.org/fail.jpg',
    });
    expect(failed).toBeUndefined();
  });
});

describe('cover cache image codec gate', () => {
  const RAW_JXL = new Uint8Array([0xff, 0x0a, 0x00, 0x01]);
  const JXL_BOXED = new Uint8Array([
    0x00, 0x00, 0x00, 0x0c, 0x4a, 0x58, 0x4c, 0x20, 0x0d, 0x0a, 0x87, 0x0a,
  ]);

  it('Given a JXL cover declared image/jpeg, When resolved, Then it fails typed mismatch and creates no object URL', async () => {
    const { db } = await createSqlJsHarness();
    const adapter = createMockAdapter();
    adapter.network.fetchBytes = async () =>
      ok({
        data: (() => {
          const copy = new Uint8Array(new ArrayBuffer(RAW_JXL.byteLength));
          copy.set(RAW_JXL);
          return copy.buffer;
        })(),
        mimeType: 'image/jpeg',
      });
    const createObjectUrl = vi.spyOn(adapter.blobStorage, 'createObjectUrl');

    const outcome = await resolveCoverObjectUrlOutcome({
      db,
      adapter,
      providerId: 'mangadex',
      mangaId: 'dev-md-jxl',
      remoteUrl: 'https://uploads.mangadex.org/covers/jxl.jpg',
    });

    expect(outcome).toMatchObject({
      kind: 'failed',
      failure: { code: 'mime-mismatch', format: 'jxl' },
    });
    expect(createObjectUrl).not.toHaveBeenCalled();
  });

  it('Given boxed JXL declared image/jxl, When stored or resolved, Then it is refused unsupported-format', async () => {
    const { db } = await createSqlJsHarness();
    const adapter = createMockAdapter();
    adapter.network.fetchBytes = async () =>
      ok({
        data: (() => {
          const copy = new Uint8Array(new ArrayBuffer(JXL_BOXED.byteLength));
          copy.set(JXL_BOXED);
          return copy.buffer;
        })(),
        mimeType: 'image/jxl',
      });

    const outcome = await resolveCoverObjectUrlOutcome({
      db,
      adapter,
      providerId: 'mangadex',
      mangaId: 'dev-md-jxl-box',
      remoteUrl: 'https://uploads.mangadex.org/covers/jxl.jxl',
    });

    expect(outcome).toMatchObject({
      kind: 'failed',
      failure: { code: 'unsupported-format', format: 'jxl' },
    });
    expect(
      await storeCoverInCache({
        db,
        adapter,
        providerId: 'mangadex',
        mangaId: 'dev-md-jxl-direct',
        remoteUrl: 'https://example.com/cover.jxl',
        data: (() => {
          const copy = new Uint8Array(new ArrayBuffer(JXL_BOXED.byteLength));
          copy.set(JXL_BOXED);
          return copy.buffer;
        })(),
        mimeType: 'image/jxl',
      }),
    ).toBeUndefined();
  });

  it('Given main reports a typed format refusal, When resolving a cover, Then it survives as the same typed failure', async () => {
    const { db } = await createSqlJsHarness();
    const adapter = createMockAdapter();
    Object.assign(adapter.providerNetwork, {
      fetchAndStore: async () => ({
        ok: false as const,
        error: {
          code: 'image.unsupported-format',
          message: "This image uses a format this device can't display.",
          details: { format: 'jxl' },
        },
      }),
    });

    const outcome = await resolveCoverObjectUrlOutcome({
      db,
      adapter,
      providerId: 'mangadex',
      mangaId: 'dev-md-main-refused',
      remoteUrl: 'https://uploads.mangadex.org/covers/refused.jpg',
    });

    expect(outcome).toMatchObject({
      kind: 'failed',
      failure: { code: 'unsupported-format', format: 'jxl' },
    });
  });
});

describe('legacy cover rows (desktop serve-time gate)', () => {
  const RAW_JXL = new Uint8Array([0xff, 0x0a, 0x00, 0x01]);

  it('Given a legacy desktop cover row whose stored bytes fail the serve gate, Then the refusal is typed and no URL is issued', async () => {
    const { db } = await createSqlJsHarness();
    const adapter = createMockAdapter();
    await storeCoverInCache({
      db,
      adapter,
      providerId: 'mangadex',
      mangaId: 'legacy-cover-refused',
      remoteUrl: 'https://uploads.mangadex.org/covers/legacy.jpg',
      data: jpegBytes(),
      mimeType: 'image/jpeg',
    });
    adapter.blobStorage.resolveUrl = async () => ({
      ok: false as const,
      error: {
        code: 'image.mime-mismatch',
        message: "This image doesn't match the type its source declared.",
        details: { format: 'jxl', declaredMimeType: 'image/jpeg' },
      },
    });
    const getSpy = vi.spyOn(adapter.blobStorage, 'get');
    const createObjectUrl = vi.spyOn(adapter.blobStorage, 'createObjectUrl');

    const outcome = await getCachedCoverObjectUrlOutcome({
      db,
      adapter,
      providerId: 'mangadex',
      mangaId: 'legacy-cover-refused',
      remoteUrl: 'https://uploads.mangadex.org/covers/legacy.jpg',
    });

    expect(outcome).toMatchObject({
      kind: 'failed',
      failure: { code: 'mime-mismatch', format: 'jxl' },
    });
    expect(getSpy).not.toHaveBeenCalled();
    expect(createObjectUrl).not.toHaveBeenCalled();
    expect(
      await getCachedCoverObjectUrl({
        db,
        adapter,
        providerId: 'mangadex',
        mangaId: 'legacy-cover-refused',
        remoteUrl: 'https://uploads.mangadex.org/covers/legacy.jpg',
      }),
    ).toBeUndefined();
    expect(RAW_JXL.byteLength).toBeGreaterThan(0);
  });

  it('Given a supported legacy desktop cover row, When resolved, Then its page:// URL still resolves', async () => {
    const { db } = await createSqlJsHarness();
    const adapter = createMockAdapter();
    await storeCoverInCache({
      db,
      adapter,
      providerId: 'mangadex',
      mangaId: 'legacy-cover-ok',
      remoteUrl: 'https://uploads.mangadex.org/covers/ok.jpg',
      data: jpegBytes(),
      mimeType: 'image/jpeg',
    });
    adapter.blobStorage.resolveUrl = async () => ok('page://store/legacy-cover');

    expect(
      await getCachedCoverObjectUrlOutcome({
        db,
        adapter,
        providerId: 'mangadex',
        mangaId: 'legacy-cover-ok',
        remoteUrl: 'https://uploads.mangadex.org/covers/ok.jpg',
      }),
    ).toMatchObject({
      kind: 'resolved',
      result: { objectUrl: 'page://store/legacy-cover', fromCache: true },
    });
  });
});

describe('cover cache store image referer', () => {
  const COVER_URL = 'https://img-r1.2xstorage.com/thumb/solo-leveling.webp';

  it('Given an opted-in provider manifest, When the desktop cover store fetches, Then main receives the source root referer', async () => {
    const { db } = await createSqlJsHarness();
    await installProvider(db, {
      id: 'mangagoku',
      sourceUrl: 'https://www.mangagoku.com',
      imageReferer: 'origin',
    });
    const adapter = createMockAdapter();
    const storeCalls: unknown[] = [];
    Object.assign(adapter.providerNetwork, {
      fetchAndStore: async (input: unknown) => {
        storeCalls.push(input);
        return ok({ url: 'page://store/cover', mimeType: 'image/webp', byteSize: 9 });
      },
    });

    const resolved = await resolveCoverObjectUrl({
      db,
      adapter,
      providerId: 'mangagoku',
      mangaId: 'cover-referer',
      remoteUrl: COVER_URL,
    });

    expect(resolved).toMatchObject({ fromCache: false, objectUrl: 'page://store/cover' });
    expect(storeCalls).toEqual([
      {
        providerId: 'mangagoku',
        url: COVER_URL,
        key: 'page:cover:mangagoku:cover-referer',
        referer: 'https://www.mangagoku.com/',
      },
    ]);
  });

  it('Given an opted-in provider manifest, When the web cover fetches, Then fetchBytes receives the source root referer', async () => {
    const { db } = await createSqlJsHarness();
    await installProvider(db, {
      id: 'mangagoku',
      sourceUrl: 'https://www.mangagoku.com',
      imageReferer: 'origin',
    });
    const base = createMockAdapter();
    const fetchBytes = vi.fn<
      (
        url: string,
        options?: PlatformNetworkFetchOptions,
      ) => Promise<AppResult<{ data: ArrayBuffer; mimeType: string }>>
    >(async () => ok({ data: jpegBytes(), mimeType: 'image/jpeg' }));
    const adapter: PlatformAdapter = { ...base, network: { fetchBytes } };

    const resolved = await resolveCoverObjectUrl({
      db,
      adapter,
      providerId: 'mangagoku',
      mangaId: 'cover-referer-web',
      remoteUrl: COVER_URL,
    });

    expect(resolved?.fromCache).toBe(false);
    expect(fetchBytes).toHaveBeenCalledWith(COVER_URL, {
      providerId: 'mangagoku',
      referer: 'https://www.mangagoku.com/',
      operation: 'cover',
    });
  });

  it('Given an installed provider without the flag, When covers fetch, Then desktop and web calls stay referer-less', async () => {
    const { db: desktopDb } = await createSqlJsHarness();
    await installProvider(desktopDb, { id: 'mangadex', sourceUrl: 'https://mangadex.org' });
    const desktop = createMockAdapter();
    const storeCalls: unknown[] = [];
    Object.assign(desktop.providerNetwork, {
      fetchAndStore: async (input: unknown) => {
        storeCalls.push(input);
        return ok({ url: 'page://store/cover', mimeType: 'image/jpeg', byteSize: 3 });
      },
    });
    await resolveCoverObjectUrl({
      db: desktopDb,
      adapter: desktop,
      providerId: 'mangadex',
      mangaId: 'plain-main',
      remoteUrl: 'https://uploads.mangadex.org/covers/plain.jpg',
    });
    expect(storeCalls).toEqual([
      {
        providerId: 'mangadex',
        url: 'https://uploads.mangadex.org/covers/plain.jpg',
        key: 'page:cover:mangadex:plain-main',
      },
    ]);

    const { db: webDb } = await createSqlJsHarness();
    await installProvider(webDb, { id: 'mangadex', sourceUrl: 'https://mangadex.org' });
    const base = createMockAdapter();
    const fetchBytes = vi.fn<
      (
        url: string,
        options?: PlatformNetworkFetchOptions,
      ) => Promise<AppResult<{ data: ArrayBuffer; mimeType: string }>>
    >(async () => ok({ data: jpegBytes(), mimeType: 'image/jpeg' }));
    const web: PlatformAdapter = { ...base, network: { fetchBytes } };
    await resolveCoverObjectUrl({
      db: webDb,
      adapter: web,
      providerId: 'mangadex',
      mangaId: 'plain-web',
      remoteUrl: 'https://uploads.mangadex.org/covers/plain.jpg',
    });
    expect(fetchBytes).toHaveBeenCalledWith('https://uploads.mangadex.org/covers/plain.jpg', {
      providerId: 'mangadex',
      operation: 'cover',
    });
  });

  it('Given an opted-in manifest whose source is not https, When the web cover fetches, Then no referer is sent', async () => {
    const { db } = await createSqlJsHarness();
    await installProvider(db, {
      id: 'mangagoku',
      sourceUrl: 'http://www.mangagoku.com',
      imageReferer: 'origin',
    });
    const base = createMockAdapter();
    const fetchBytes = vi.fn<
      (
        url: string,
        options?: PlatformNetworkFetchOptions,
      ) => Promise<AppResult<{ data: ArrayBuffer; mimeType: string }>>
    >(async () => ok({ data: jpegBytes(), mimeType: 'image/jpeg' }));
    const adapter: PlatformAdapter = { ...base, network: { fetchBytes } };

    await resolveCoverObjectUrl({
      db,
      adapter,
      providerId: 'mangagoku',
      mangaId: 'plain-http-source',
      remoteUrl: COVER_URL,
    });
    expect(fetchBytes).toHaveBeenCalledWith(COVER_URL, {
      providerId: 'mangagoku',
      operation: 'cover',
    });
  });

  it('Given an opted-in provider manifest, When a user-provided cover loads, Then no provider referer is sent', async () => {
    const { db } = await createSqlJsHarness();
    await installProvider(db, {
      id: 'mangagoku',
      sourceUrl: 'https://www.mangagoku.com',
      imageReferer: 'origin',
    });
    const adapter = createMockAdapter();
    const userCalls: unknown[] = [];
    Object.assign(adapter.providerNetwork, {
      fetchAndStore: async () => {
        throw new Error('a custom cover must not use the provider allowlist path');
      },
      fetchAndStoreUserInitiated: async (input: unknown) => {
        userCalls.push(input);
        return ok({ url: 'page://store/custom', mimeType: 'image/jpeg', byteSize: 3 });
      },
    });

    const resolved = await resolveCoverObjectUrl({
      db,
      adapter,
      providerId: 'mangagoku',
      mangaId: 'custom-referer',
      remoteUrl: 'https://example.com/custom.jpg',
      userProvided: true,
    });

    expect(resolved).toMatchObject({ fromCache: false, objectUrl: 'page://store/custom' });
    expect(userCalls).toEqual([
      { url: 'https://example.com/custom.jpg', key: 'page:cover:mangagoku:custom-referer' },
    ]);
  });

  it('Given multiple uncached covers for the same db, Then installed_extensions is queried once via the memoized referer cache', async () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date('2026-01-01T00:00:00.000Z'));
      configureByteFetchScheduler({ minSpacingMs: 0 });
      const { db, raw } = await createSqlJsHarness();
      await installProvider(db, {
        id: 'mangagoku',
        sourceUrl: 'https://www.mangagoku.com',
        imageReferer: 'origin',
      });
      const base = createMockAdapter();
      const fetchBytes = vi.fn<
        (
          url: string,
          options?: PlatformNetworkFetchOptions,
        ) => Promise<AppResult<{ data: ArrayBuffer; mimeType: string }>>
      >(async () => ok({ data: jpegBytes(), mimeType: 'image/jpeg' }));
      const adapter: PlatformAdapter = { ...base, network: { fetchBytes } };

      const extensionSqls: string[] = [];
      const prepare = raw.prepare.bind(raw);
      raw.prepare = (sql: string) => {
        if (sql.includes('installed_extensions')) extensionSqls.push(sql);
        return prepare(sql);
      };

      await resolveCoverObjectUrl({
        db,
        adapter,
        providerId: 'mangagoku',
        mangaId: 'memo-1',
        remoteUrl: 'https://img-r1.2xstorage.com/thumb/1.webp',
      });
      const selectsAfterFirst = extensionSqls.length;
      expect(selectsAfterFirst).toBeGreaterThan(0);

      await Promise.all([
        resolveCoverObjectUrl({
          db,
          adapter,
          providerId: 'mangagoku',
          mangaId: 'memo-2',
          remoteUrl: 'https://img-r1.2xstorage.com/thumb/2.webp',
        }),
        resolveCoverObjectUrl({
          db,
          adapter,
          providerId: 'mangagoku',
          mangaId: 'memo-3',
          remoteUrl: 'https://img-r1.2xstorage.com/thumb/3.webp',
        }),
      ]);
      expect(extensionSqls).toHaveLength(selectsAfterFirst);

      // After the 60s memo TTL expires, the next uncached cover refreshes once.
      vi.setSystemTime(new Date('2026-01-01T00:01:01.000Z'));
      await resolveCoverObjectUrl({
        db,
        adapter,
        providerId: 'mangagoku',
        mangaId: 'memo-4',
        remoteUrl: 'https://img-r1.2xstorage.com/thumb/4.webp',
      });
      expect(extensionSqls.length).toBeGreaterThan(selectsAfterFirst);
      expect(fetchBytes).toHaveBeenCalledTimes(4);
      for (const call of fetchBytes.mock.calls) {
        expect(call[1]).toEqual({
          providerId: 'mangagoku',
          referer: 'https://www.mangagoku.com/',
          operation: 'cover',
        });
      }
    } finally {
      resetByteFetchScheduler();
      vi.useRealTimers();
    }
  });

  it('Given repeated cover cache hits within 5 minutes, Then touchCacheEntry writes only once until the throttle window expires', async () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date('2026-01-01T00:00:00.000Z'));
      const { db, raw } = await createSqlJsHarness();
      const adapter = createMockAdapter();
      await storeCoverInCache({
        db,
        adapter,
        providerId: 'mangadex',
        mangaId: 'touch-throttle',
        remoteUrl: 'https://uploads.mangadex.org/covers/throttled.jpg',
        data: jpegBytes(),
        mimeType: 'image/jpeg',
      });

      let touchUpdates = 0;
      const prepare = raw.prepare.bind(raw);
      raw.prepare = (sql: string) => {
        if (sql.includes('update "cache_entries" set "last_access_at"')) touchUpdates += 1;
        return prepare(sql);
      };

      const lookup = {
        db,
        adapter,
        providerId: 'mangadex',
        mangaId: 'touch-throttle',
        remoteUrl: 'https://uploads.mangadex.org/covers/throttled.jpg',
      };
      expect(await getCachedCoverObjectUrl(lookup)).toMatchObject({ fromCache: true });
      expect(touchUpdates).toBe(1);

      vi.setSystemTime(new Date('2026-01-01T00:04:59.000Z'));
      expect(await getCachedCoverObjectUrl(lookup)).toMatchObject({ fromCache: true });
      expect(touchUpdates).toBe(1);

      vi.setSystemTime(new Date('2026-01-01T00:05:00.000Z'));
      expect(await getCachedCoverObjectUrl(lookup)).toMatchObject({ fromCache: true });
      expect(touchUpdates).toBe(2);
    } finally {
      resetByteFetchScheduler();
      vi.useRealTimers();
    }
  });

  it('Given a background cover with retryOnRateLimit=false, When it receives 429, Then it settles without retrying and foreground covers run ahead of queued background covers on the same host', async () => {
    vi.useFakeTimers();
    resetByteFetchScheduler();
    configureByteFetchScheduler({ maxConcurrentPerHost: 1, minSpacingMs: 0 });
    try {
      const { db } = await createSqlJsHarness();
      const order: string[] = [];
      let limitedLargeCalls = 0;
      const fetchBytes = vi.fn<
        (
          url: string,
          options?: PlatformNetworkFetchOptions,
        ) => Promise<AppResult<{ data: ArrayBuffer; mimeType: string }>>
      >(async (url: string) => {
        order.push(url);
        if (url.endsWith('/hero-1.jpg.512.jpg')) {
          limitedLargeCalls += 1;
          return {
            ok: false as const,
            error: {
              code: 'platform.gateway-refused',
              message: 'Rate limited',
              retryable: true,
              details: { status: 429, retryAfterMs: 1_000 },
            },
          };
        }
        return ok({ data: jpegBytes(), mimeType: 'image/jpeg' });
      });
      const base = createMockAdapter();
      const adapter: PlatformAdapter = { ...base, network: { fetchBytes } };

      const largePromise = resolveCoverObjectUrlOutcome({
        db,
        adapter,
        providerId: 'mangadex',
        mangaId: 'hero-1::large',
        remoteUrl: 'https://uploads.mangadex.org/covers/hero-1.jpg.512.jpg',
        priority: 'background',
        retryOnRateLimit: false,
      });
      // Queued BEFORE the foreground small cover while the single slot is busy/parked.
      const queuedLargePromise = resolveCoverObjectUrlOutcome({
        db,
        adapter,
        providerId: 'mangadex',
        mangaId: 'hero-3::large',
        remoteUrl: 'https://uploads.mangadex.org/covers/hero-3.jpg.512.jpg',
        priority: 'background',
        retryOnRateLimit: false,
      });
      const smallPromise = resolveCoverObjectUrlOutcome({
        db,
        adapter,
        providerId: 'mangadex',
        mangaId: 'hero-2',
        remoteUrl: 'https://uploads.mangadex.org/covers/hero-2.jpg.256.jpg',
      });

      const largeOutcome = await largePromise;
      expect(largeOutcome).toMatchObject({
        kind: 'failed',
        failure: { rateLimited: true },
      });

      await vi.advanceTimersByTimeAsync(1_000);
      const [smallOutcome, queuedLargeOutcome] = await Promise.all([
        smallPromise,
        queuedLargePromise,
      ]);
      expect(smallOutcome.kind).toBe('resolved');
      expect(queuedLargeOutcome.kind).toBe('resolved');

      // hero-1.512 never retried after 429, and foreground hero-2.256 ran ahead of queued background hero-3.512.
      expect(limitedLargeCalls).toBe(1);
      expect(order).toEqual([
        'https://uploads.mangadex.org/covers/hero-1.jpg.512.jpg',
        'https://uploads.mangadex.org/covers/hero-2.jpg.256.jpg',
        'https://uploads.mangadex.org/covers/hero-3.jpg.512.jpg',
      ]);
    } finally {
      resetByteFetchScheduler();
      vi.useRealTimers();
    }
  });

  it('Given an in-flight background cover with retryOnRateLimit=false, When a foreground retryOnRateLimit=true call arrives for the same cover, Then it never coalesces onto the weaker entry or inherits its 429 failure', async () => {
    vi.useFakeTimers();
    resetByteFetchScheduler();
    configureByteFetchScheduler({ maxConcurrentPerHost: 1, minSpacingMs: 0 });
    try {
      const { db } = await createSqlJsHarness();
      let releaseBlocker!: () => void;
      const blockerGate = new Promise<void>((resolve) => {
        releaseBlocker = resolve;
      });
      let markBlockerStarted!: () => void;
      const blockerStarted = new Promise<void>((resolve) => {
        markBlockerStarted = resolve;
      });
      const order: string[] = [];
      let targetAttempts = 0;

      const fetchBytes = vi.fn<
        (
          url: string,
          options?: PlatformNetworkFetchOptions,
        ) => Promise<AppResult<{ data: ArrayBuffer; mimeType: string }>>
      >(async (url: string) => {
        order.push(url);
        if (url.endsWith('/blocker.jpg')) {
          markBlockerStarted();
          await blockerGate;
          return ok({ data: jpegBytes(), mimeType: 'image/jpeg' });
        }
        if (url.endsWith('/target.jpg')) {
          targetAttempts += 1;
          if (targetAttempts === 1) {
            return {
              ok: false as const,
              error: {
                code: 'platform.gateway-refused',
                message: 'Rate limited',
                retryable: true,
                details: { status: 429, retryAfterMs: 1_000 },
              },
            };
          }
          return ok({ data: jpegBytes(), mimeType: 'image/jpeg' });
        }
        return ok({ data: jpegBytes(), mimeType: 'image/jpeg' });
      });
      const base = createMockAdapter();
      const adapter: PlatformAdapter = { ...base, network: { fetchBytes } };

      // Occupy the single host slot so subsequent calls queue cleanly.
      const blockerPromise = resolveCoverObjectUrlOutcome({
        db,
        adapter,
        providerId: 'mangadex',
        mangaId: 'blocker',
        remoteUrl: 'https://uploads.mangadex.org/covers/blocker.jpg',
      });
      await blockerStarted;

      // Queue a weaker background/no-retry request first, then a stronger foreground/retry request
      // for the exact same cover, plus another background cover in between.
      const backgroundTarget = resolveCoverObjectUrlOutcome({
        db,
        adapter,
        providerId: 'mangadex',
        mangaId: 'target',
        remoteUrl: 'https://uploads.mangadex.org/covers/target.jpg',
        priority: 'background',
        retryOnRateLimit: false,
      });
      const queuedOtherBackground = resolveCoverObjectUrlOutcome({
        db,
        adapter,
        providerId: 'mangadex',
        mangaId: 'other-bg',
        remoteUrl: 'https://uploads.mangadex.org/covers/other-bg.jpg',
        priority: 'background',
        retryOnRateLimit: false,
      });
      const foregroundTarget = resolveCoverObjectUrlOutcome({
        db,
        adapter,
        providerId: 'mangadex',
        mangaId: 'target',
        remoteUrl: 'https://uploads.mangadex.org/covers/target.jpg',
        priority: 'foreground',
        retryOnRateLimit: true,
      });

      releaseBlocker();
      await blockerPromise;

      // Foreground target runs ahead of queued background covers, hits 429, and parks to retry.
      // Background target runs after the park or fails immediately without inheriting foreground's retry.
      await vi.advanceTimersByTimeAsync(1_000);
      const [fgOutcome, bgOutcome, otherBgOutcome] = await Promise.all([
        foregroundTarget,
        backgroundTarget,
        queuedOtherBackground,
      ]);

      expect(fgOutcome.kind).toBe('resolved');
      expect(otherBgOutcome.kind).toBe('resolved');
      // Foreground target ran immediately after blocker (ahead of other-bg), never waiting behind background.
      expect(order[0]).toBe('https://uploads.mangadex.org/covers/blocker.jpg');
      expect(order[1]).toBe('https://uploads.mangadex.org/covers/target.jpg');
      // Both target attempts completed; foreground resolved even after the initial 429.
      expect(targetAttempts).toBeGreaterThanOrEqual(2);
      // Background target either failed on 429 or succeeded on retry/cache, never blocking foreground.
      expect(['resolved', 'failed']).toContain(bgOutcome.kind);
    } finally {
      resetByteFetchScheduler();
      vi.useRealTimers();
    }
  });

  it('Given an in-flight background retryOnRateLimit=false cover that receives 429, When a foreground retryOnRateLimit=true call arrives while it is in flight, Then the foreground call retries and resolves instead of inheriting the 429 failure', async () => {
    vi.useFakeTimers();
    resetByteFetchScheduler();
    configureByteFetchScheduler({ maxConcurrentPerHost: 2, minSpacingMs: 0 });
    try {
      const { db } = await createSqlJsHarness();
      let releaseFirst429!: () => void;
      const first429Gate = new Promise<void>((resolve) => {
        releaseFirst429 = resolve;
      });
      let markFirstStarted!: () => void;
      const firstStarted = new Promise<void>((resolve) => {
        markFirstStarted = resolve;
      });
      let attempts = 0;

      const fetchBytes = vi.fn<
        (
          url: string,
          options?: PlatformNetworkFetchOptions,
        ) => Promise<AppResult<{ data: ArrayBuffer; mimeType: string }>>
      >(async () => {
        attempts += 1;
        if (attempts === 1) {
          markFirstStarted();
          await first429Gate;
          return {
            ok: false as const,
            error: {
              code: 'platform.gateway-refused',
              message: 'Rate limited',
              retryable: true,
              details: { status: 429, retryAfterMs: 1_000 },
            },
          };
        }
        return ok({ data: jpegBytes(), mimeType: 'image/jpeg' });
      });
      const base = createMockAdapter();
      const adapter: PlatformAdapter = { ...base, network: { fetchBytes } };

      const backgroundPromise = resolveCoverObjectUrlOutcome({
        db,
        adapter,
        providerId: 'mangadex',
        mangaId: 'same-cover',
        remoteUrl: 'https://uploads.mangadex.org/covers/same.jpg',
        priority: 'background',
        retryOnRateLimit: false,
      });
      await firstStarted;

      const foregroundPromise = resolveCoverObjectUrlOutcome({
        db,
        adapter,
        providerId: 'mangadex',
        mangaId: 'same-cover',
        remoteUrl: 'https://uploads.mangadex.org/covers/same.jpg',
        priority: 'foreground',
        retryOnRateLimit: true,
      });
      // A weaker caller arriving while foreground is in flight coalesces onto foreground.
      const coalescedBgPromise = resolveCoverObjectUrlOutcome({
        db,
        adapter,
        providerId: 'mangadex',
        mangaId: 'same-cover',
        remoteUrl: 'https://uploads.mangadex.org/covers/same.jpg',
        priority: 'background',
        retryOnRateLimit: false,
      });

      releaseFirst429();
      const bgOutcome = await backgroundPromise;
      expect(bgOutcome).toMatchObject({
        kind: 'failed',
        failure: { rateLimited: true },
      });

      await vi.advanceTimersByTimeAsync(1_000);
      const [fgOutcome, coalescedOutcome] = await Promise.all([
        foregroundPromise,
        coalescedBgPromise,
      ]);
      expect(fgOutcome.kind).toBe('resolved');
      expect(coalescedOutcome).toBe(fgOutcome);
      expect(attempts).toBe(2);
    } finally {
      resetByteFetchScheduler();
      vi.useRealTimers();
    }
  });

  it('Given a grid of concurrent cover lookups, Then they coalesce into one DB query and never serve stale data across ticks', async () => {
    const { db } = await createSqlJsHarness();
    const adapter = createMockAdapter();

    // Seed 4 cached covers across two providers; leave 4 uncached.
    for (let i = 0; i < 4; i += 1) {
      const providerId = i % 2 === 0 ? 'mangadex' : 'mangapill';
      // oxlint-disable-next-line eslint/no-await-in-loop -- sequential test fixture seeding
      await storeCoverInCache({
        db,
        adapter,
        providerId,
        mangaId: `manga-${i}`,
        remoteUrl: `https://covers.test/${providerId}/manga-${i}.jpg`,
        data: jpegBytes(),
        mimeType: 'image/jpeg',
      });
    }

    const selectSpy = vi.spyOn(db, 'select');
    selectSpy.mockClear();

    // 8 simultaneous lookups in one tick -> 1 single DB query (listCacheEntriesByKind).
    const outcomes = await Promise.all(
      Array.from({ length: 8 }, (_, i) => {
        const providerId = i % 2 === 0 ? 'mangadex' : 'mangapill';
        return getCachedCoverObjectUrlOutcome({
          db,
          adapter,
          providerId,
          mangaId: `manga-${i}`,
          remoteUrl: `https://covers.test/${providerId}/manga-${i}.jpg`,
        });
      }),
    );

    expect(selectSpy).toHaveBeenCalledTimes(1);
    expect(outcomes.slice(0, 4).every((o) => o.kind === 'resolved' && o.result.fromCache)).toBe(
      true,
    );
    expect(outcomes.slice(4).every((o) => o.kind === 'miss')).toBe(true);

    // Storing a previously missing cover is visible on the very next tick (no cross-tick cache).
    await storeCoverInCache({
      db,
      adapter,
      providerId: 'mangadex',
      mangaId: 'manga-4',
      remoteUrl: 'https://covers.test/mangadex/manga-4.jpg',
      data: jpegBytes(),
      mimeType: 'image/jpeg',
    });
    selectSpy.mockClear();
    const afterStore = await getCachedCoverObjectUrlOutcome({
      db,
      adapter,
      providerId: 'mangadex',
      mangaId: 'manga-4',
      remoteUrl: 'https://covers.test/mangadex/manga-4.jpg',
    });
    expect(selectSpy).toHaveBeenCalledTimes(1);
    expect(afterStore.kind).toBe('resolved');
    selectSpy.mockRestore();
  });
});

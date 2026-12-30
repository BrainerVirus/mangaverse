import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { err, ok, type AppResult } from '@app/shared';
import {
  platformStorageFull,
  type PlatformAdapter,
  type PlatformNetworkFetchOptions,
} from '@app/platform';
import { createSqlJsHarness } from '@app/db/testing';
import { jpegBytes } from './testing/image-fixtures.js';
import { configureByteFetchScheduler, resetByteFetchScheduler } from './byte-fetch-scheduler.js';

import {
  getCachedPageObjectUrl,
  getCachedPageObjectUrlOutcome,
  listCachedChapterPageIndexes,
  markChapterPagesAsRead,
  markChapterPagesDownloaded,
  prefetchChapterPages,
  removeChapterPageEntries,
  resolvePageObjectUrl,
  resolvePageObjectUrlOutcome,
  resolvePageUrl,
  runPrefetchQueue,
  storePageInCache,
  summarizeDownloadCache,
} from './page-cache-store.js';
import {
  createMangaIdentityWithInitialMapping,
  getChapterPageLocator,
  listCacheEntriesForManga,
  replaceChapterPageLocators,
  upsertCacheEntry,
  upsertChapterWithPages,
} from '@app/db';
import { toChapterId, toChapterPageId, toProviderId } from '@app/shared';
import {
  createPageLocatorRefreshSession,
  type PageLocatorRefreshHandler,
} from './page-locator-refresh.js';
import { runCacheMaintenance } from './cache-maintenance.js';
import { blobLockName, withBlobWrite } from './blob-writes.js';
import {
  buildPageBlobKey,
  buildPageCacheEntryId,
  CACHE_RETENTION_DOWNLOAD,
  CACHE_RETENTION_READ,
  PAGE_CACHE_KIND,
} from './constants.js';
import { installFakeWebLocks } from './testing/fake-web-locks.js';

/** Only `blobStorage` and `network` are touched by the page cache store. */
function createPageAdapter(): {
  adapter: PlatformAdapter;
  peakFetches: () => number;
  calls: {
    readonly createObjectUrl: () => number;
    readonly get: () => number;
    readonly put: () => number;
    readonly fetch: () => number;
  };
} {
  const blobs = new Map<string, { data: ArrayBuffer; mimeType: string }>();
  let inFlight = 0;
  let peak = 0;
  let creates = 0;
  let gets = 0;
  let puts = 0;
  let fetches = 0;

  return {
    adapter: {
      blobStorage: {
        put: async (key: string, data: ArrayBuffer, mimeType: string) => {
          puts += 1;
          blobs.set(key, { data, mimeType });
          return ok(undefined);
        },
        get: async (key: string) => {
          gets += 1;
          return ok(blobs.get(key));
        },
        delete: async (key: string) => {
          blobs.delete(key);
          return ok(undefined);
        },
        createObjectUrl: async (_data: ArrayBuffer, _mimeType: string) => {
          creates += 1;
          return ok(`blob:page-${blobs.size}`);
        },
        revokeObjectUrl: async (_url: string) => ok(undefined),
      },
      providerNetwork: {},
      network: {
        fetchBytes: async () => {
          fetches += 1;
          inFlight += 1;
          peak = Math.max(peak, inFlight);
          // Yield so every queued page overlaps the ones already in flight.
          await new Promise((resolve) => setTimeout(resolve, 0));
          inFlight -= 1;
          return ok({ data: jpegBytes(), mimeType: 'image/jpeg' });
        },
      },
    } as unknown as PlatformAdapter,
    peakFetches: () => peak,
    calls: {
      createObjectUrl: () => creates,
      get: () => gets,
      put: () => puts,
      fetch: () => fetches,
    },
  };
}

const CHAPTER = {
  providerId: 'mangadex',
  mangaId: 'dev-md-abc',
  chapterId: 'dev-md-ch-1',
};

beforeEach(() => {
  resetByteFetchScheduler();
  configureByteFetchScheduler({ minSpacingMs: 0 });
});

afterEach(() => {
  resetByteFetchScheduler();
});

describe('page cache store', () => {
  it('Given a long chapter, When prefetching, Then pages are fetched with a bounded fan-out', async () => {
    const { db } = await createSqlJsHarness();
    const { adapter, peakFetches } = createPageAdapter();
    const pages = Array.from({ length: 12 }, (_value, pageIndex) => ({
      pageIndex,
      remoteUrl: `https://uploads.mangadex.org/x${pageIndex + 1}.jpg`,
    }));

    await prefetchChapterPages({ db, adapter, ...CHAPTER, pages });

    expect(peakFetches()).toBeLessThanOrEqual(4);
    // Bounded must not mean truncated: the whole chapter still ends up local.
    expect(await listCachedChapterPageIndexes(db, CHAPTER)).toEqual(pages.map((p) => p.pageIndex));
  });

  it('Given a cached row whose blob is gone, When listing complete pages, Then the page is not counted', async () => {
    const { db } = await createSqlJsHarness();
    const { adapter, calls } = createPageAdapter();
    const pages = Array.from({ length: 3 }, (_value, pageIndex) => ({
      pageIndex,
      remoteUrl: `https://uploads.mangadex.org/missing${pageIndex}.jpg`,
    }));
    await prefetchChapterPages({ db, adapter, ...CHAPTER, pages });

    const entries = await listCacheEntriesForManga(db, CHAPTER.providerId, CHAPTER.mangaId);
    const middle = entries.find((entry) => entry.metadata?.pageIndex === 1);
    if (middle?.blobKey === undefined) throw new Error('expected a cached blob key for page 1');
    await adapter.blobStorage.delete(middle.blobKey);

    // A row alone is a hint; with the adapter, a missing blob is not a finished page.
    expect(await listCachedChapterPageIndexes(db, CHAPTER)).toEqual([0, 1, 2]);
    expect(await listCachedChapterPageIndexes(db, { ...CHAPTER, adapter })).toEqual([0, 2]);

    // A download prefetch with verification fetches the missing page again.
    const before = calls.fetch();
    await prefetchChapterPages({
      db,
      adapter,
      ...CHAPTER,
      pages,
      verifyCachedBlobs: true,
    });
    expect(calls.fetch()).toBe(before + 1);
    expect(await listCachedChapterPageIndexes(db, { ...CHAPTER, adapter })).toEqual([0, 1, 2]);
  });

  it('Given a byte budget, When prefetching, Then new fetches stop once the budget is spent', async () => {
    const pages = Array.from({ length: 10 }, (_value, pageIndex) => ({
      pageIndex,
      remoteUrl: `https://uploads.mangadex.org/budget${pageIndex}.jpg`,
    }));
    const resolved: number[] = [];

    const outcome = await runPrefetchQueue({
      pages,
      budgetBytes: 1,
      resolvePage: async (page) => {
        resolved.push(page.pageIndex);
        return { status: 'fetched', byteSize: 1024 };
      },
    });

    // Only the four fetches already in flight when the budget is hit are issued.
    expect(resolved).toEqual([0, 1, 2, 3]);
    expect(outcome.downloadedBytes).toBe(4 * 1024);
  });

  it('Given mixed outcomes, When prefetching, Then cached, fetched and failed pages are counted', async () => {
    const pages = Array.from({ length: 4 }, (_value, pageIndex) => ({
      pageIndex,
      remoteUrl: `https://uploads.mangadex.org/outcome${pageIndex}.jpg`,
    }));
    const outcome = await runPrefetchQueue({
      pages,
      budgetBytes: 0,
      resolvePage: async (page) =>
        page.pageIndex === 0
          ? { status: 'cached', byteSize: 90 }
          : page.pageIndex === 1
            ? { status: 'fetched', byteSize: 100 }
            : page.pageIndex === 2
              ? { status: 'failed', failure: { code: 'network', message: 'nope' } }
              : { status: 'fetched', byteSize: 50 },
    });

    expect(outcome).toMatchObject({
      cachedPages: 1,
      fetchedPages: 2,
      failedPages: 1,
      downloadedBytes: 150,
    });
  });

  it('Given cache hits, When prefetching, Then they do not consume the download budget', async () => {
    const pages = Array.from({ length: 8 }, (_value, pageIndex) => ({
      pageIndex,
      remoteUrl: `https://uploads.mangadex.org/mixed${pageIndex}.jpg`,
    }));
    const resolved: number[] = [];

    const outcome = await runPrefetchQueue({
      pages,
      budgetBytes: 1500,
      resolvePage: async (page) => {
        resolved.push(page.pageIndex);
        return page.pageIndex < 4
          ? { status: 'cached', byteSize: 100_000 }
          : { status: 'fetched', byteSize: 1000 };
      },
    });

    expect(resolved).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
    // 4 cached pages at 100 kB each would be 400 kB; only the fresh pages count,
    // and four workers can overshoot the 1500-byte budget with the 4 in-flight pages.
    expect(outcome.downloadedBytes).toBe(4 * 1000);
  });

  it('Given a page fetched once, When resolving it again, Then both paths report the cache flag and byte size', async () => {
    const { db } = await createSqlJsHarness();
    const { adapter } = createPageAdapter();
    const page = {
      db,
      adapter,
      ...CHAPTER,
      pageIndex: 0,
      remoteUrl: 'https://uploads.mangadex.org/bytes.jpg',
    };

    const fresh = await resolvePageObjectUrl(page);
    expect(fresh).toMatchObject({ fromCache: false, byteSize: 3 });

    const cached = await resolvePageObjectUrl(page);
    expect(cached).toMatchObject({ fromCache: true, byteSize: 3 });
  });

  it('Given an unlimited budget, When prefetching, Then every page is fetched', async () => {
    const pages = Array.from({ length: 12 }, (_value, pageIndex) => ({
      pageIndex,
      remoteUrl: `https://uploads.mangadex.org/unlimited${pageIndex}.jpg`,
    }));
    const resolved: number[] = [];

    const outcome = await runPrefetchQueue({
      pages,
      budgetBytes: 0,
      resolvePage: async (page) => {
        resolved.push(page.pageIndex);
        return { status: 'fetched', byteSize: 1024 * 1024 };
      },
    });

    expect(resolved).toHaveLength(12);
    expect(outcome.downloadedBytes).toBe(12 * 1024 * 1024);
  });

  it('Given a partially cached chapter, When listing its cached pages, Then only stored indexes come back', async () => {
    const { db } = await createSqlJsHarness();
    const { adapter } = createPageAdapter();
    await prefetchChapterPages({
      db,
      adapter,
      ...CHAPTER,
      pages: [
        { pageIndex: 0, remoteUrl: 'https://uploads.mangadex.org/x1.jpg' },
        { pageIndex: 2, remoteUrl: 'https://uploads.mangadex.org/x3.jpg' },
      ],
    });
    await prefetchChapterPages({
      db,
      adapter,
      ...CHAPTER,
      chapterId: 'dev-md-ch-other',
      pages: [{ pageIndex: 0, remoteUrl: 'https://uploads.mangadex.org/y1.jpg' }],
    });

    expect(await listCachedChapterPageIndexes(db, CHAPTER)).toEqual([0, 2]);
  });

  it('Given prefetched pages, When prefetching runs, Then no object URL is created or leaked', async () => {
    const { db } = await createSqlJsHarness();
    const { adapter, calls } = createPageAdapter();
    const pages = Array.from({ length: 12 }, (_value, pageIndex) => ({
      pageIndex,
      remoteUrl: `https://uploads.mangadex.org/urls${pageIndex}.jpg`,
    }));

    await prefetchChapterPages({ db, adapter, ...CHAPTER, pages, retention: 'read' });

    expect(calls.createObjectUrl()).toBe(0);
    expect(await listCachedChapterPageIndexes(db, CHAPTER)).toHaveLength(12);
  });

  it('Given already cached pages, When prefetching again, Then it reads metadata only and touches nothing', async () => {
    const { db, raw } = await createSqlJsHarness();
    const { adapter, calls } = createPageAdapter();
    const pages = Array.from({ length: 5 }, (_value, pageIndex) => ({
      pageIndex,
      remoteUrl: `https://uploads.mangadex.org/repeat${pageIndex}.jpg`,
    }));
    await prefetchChapterPages({ db, adapter, ...CHAPTER, pages, retention: 'read' });
    const before = (await listCacheEntriesForManga(db, CHAPTER.providerId, CHAPTER.mangaId)).map(
      (entry) => ({ id: entry.id, lastAccessAt: entry.lastAccessAt }),
    );

    const putsBefore = calls.put();
    const getsBefore = calls.get();
    const fetchesBefore = calls.fetch();
    const statements: string[] = [];
    const prepare = raw.prepare.bind(raw);
    raw.prepare = (sql: string) => {
      statements.push(sql);
      return prepare(sql);
    };
    await new Promise((resolve) => setTimeout(resolve, 5));
    await prefetchChapterPages({ db, adapter, ...CHAPTER, pages, retention: 'read' });

    // Only the chapter-scoped index read runs; no per-page existence check.
    expect(new Set(statements).size).toBe(1);
    expect(calls.put()).toBe(putsBefore);
    expect(calls.get()).toBe(getsBefore);
    expect(calls.fetch()).toBe(fetchesBefore);
    expect(calls.createObjectUrl()).toBe(0);
    expect(
      (await listCacheEntriesForManga(db, CHAPTER.providerId, CHAPTER.mangaId)).map((entry) => ({
        id: entry.id,
        lastAccessAt: entry.lastAccessAt,
      })),
    ).toEqual(before);
  });

  it('Given pages already marked read, When marking again, Then no row is written', async () => {
    const { db } = await createSqlJsHarness();
    const { adapter } = createPageAdapter();
    const pages = Array.from({ length: 3 }, (_value, pageIndex) => ({
      pageIndex,
      remoteUrl: `https://uploads.mangadex.org/mark${pageIndex}.jpg`,
    }));
    await prefetchChapterPages({ db, adapter, ...CHAPTER, pages, retention: 'read' });
    await markChapterPagesAsRead(db, CHAPTER);
    const first = await listCacheEntriesForManga(db, CHAPTER.providerId, CHAPTER.mangaId);
    expect(first.map((entry) => entry.metadata?.retention)).toEqual(['read', 'read', 'read']);
    const accessBefore = new Map(first.map((entry) => [entry.id, entry.lastAccessAt]));

    await new Promise((resolve) => setTimeout(resolve, 5));
    await markChapterPagesAsRead(db, CHAPTER);

    const accessAfter = new Map(
      (await listCacheEntriesForManga(db, CHAPTER.providerId, CHAPTER.mangaId)).map((entry) => [
        entry.id,
        entry.lastAccessAt,
      ]),
    );
    expect(accessAfter).toEqual(accessBefore);
  });

  it('Given an aborted prefetch, When the fetch resolves, Then it does not store the page', async () => {
    const { db } = await createSqlJsHarness();
    let resolveFetch!: (value: unknown) => void;
    const putCalls: string[] = [];
    const adapter = {
      blobStorage: {
        put: async (key: string) => {
          putCalls.push(key);
          return ok(undefined);
        },
        get: async () => ok(undefined),
        delete: async () => ok(undefined),
        createObjectUrl: async () => ok('blob:page'),
        revokeObjectUrl: async () => ok(undefined),
      },
      providerNetwork: {},
      network: {
        fetchBytes: () =>
          new Promise((resolve) => {
            resolveFetch = resolve;
          }),
      },
    } as unknown as PlatformAdapter;
    const controller = new AbortController();

    const prefetch = prefetchChapterPages({
      db,
      adapter,
      ...CHAPTER,
      pages: [{ pageIndex: 0, remoteUrl: 'https://uploads.mangadex.org/abort.jpg' }],
      signal: controller.signal,
    });
    await new Promise((resolve) => setTimeout(resolve, 0));
    controller.abort();
    resolveFetch({ data: jpegBytes(), mimeType: 'image/jpeg' });
    await prefetch;

    expect(putCalls).toEqual([]);
    expect(await listCachedChapterPageIndexes(db, CHAPTER)).toEqual([]);
  });

  it('Given a sweep that keeps what it started, When a turn aborts it, Then the page on its way is saved, the rest is not asked for, and the next sweep does not download it again', async () => {
    const { db } = await createSqlJsHarness();
    configureByteFetchScheduler({ minSpacingMs: 0, maxConcurrentPerHost: 1 });
    const base = createPageAdapter();
    const asked: string[] = [];
    let release!: () => void;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    let finishSave!: () => void;
    const saving = new Promise<void>((resolve) => {
      finishSave = resolve;
    });
    const adapter: PlatformAdapter = {
      ...base.adapter,
      blobStorage: {
        ...base.adapter.blobStorage,
        put: async (...args) => {
          await saving;
          return base.adapter.blobStorage.put(...args);
        },
      },
      network: {
        fetchBytes: async (url) => {
          asked.push(new URL(url).pathname);
          await held;
          return ok({ data: jpegBytes(), mimeType: 'image/jpeg' });
        },
      },
    };
    const pages = [0, 1].map((pageIndex) => ({
      pageIndex,
      remoteUrl: `https://pages.test/${pageIndex}`,
    }));
    const turn = new AbortController();
    const sweep = (signal?: AbortSignal) =>
      prefetchChapterPages({
        db,
        adapter,
        ...CHAPTER,
        pages,
        keepStarted: true,
        ...(signal === undefined ? {} : { signal }),
      });
    const first = sweep(turn.signal);
    await vi.waitFor(() => expect(asked).toEqual(['/0']));
    turn.abort();
    release();
    await new Promise((resolve) => setTimeout(resolve, 20));
    const second = sweep();
    await new Promise((resolve) => setTimeout(resolve, 20));
    finishSave();
    const outcome = await first;
    expect(outcome).toMatchObject({ fetchedPages: 1, failedPages: 1 });
    expect(await second).toMatchObject({ cachedPages: 1, fetchedPages: 1 });
    expect(asked).toEqual(['/0', '/1']);
    expect(await listCachedChapterPageIndexes(db, CHAPTER)).toEqual([0, 1]);
    resetByteFetchScheduler();
  });

  it('Given a page on screen that is still being saved, When it is shown or swept again, Then it is not downloaded twice', async () => {
    const { db } = await createSqlJsHarness();
    const base = createPageAdapter();
    let finishSave!: () => void;
    const saving = new Promise<void>((resolve) => {
      finishSave = resolve;
    });
    const adapter: PlatformAdapter = {
      ...base.adapter,
      blobStorage: {
        ...base.adapter.blobStorage,
        put: async (...args) => {
          await saving;
          return base.adapter.blobStorage.put(...args);
        },
      },
    };
    const page = { pageIndex: 0, remoteUrl: 'https://uploads.mangadex.org/saving.jpg' };
    const input = { db, adapter, ...CHAPTER, ...page };
    expect((await resolvePageObjectUrlOutcome(input)).kind).toBe('resolved');
    const again = resolvePageObjectUrlOutcome(input);
    const swept = prefetchChapterPages({ db, adapter, ...CHAPTER, pages: [page] });
    await new Promise((resolve) => setTimeout(resolve, 20));
    finishSave();
    expect(await again).toMatchObject({ kind: 'resolved', result: { fromCache: true } });
    expect(await swept).toMatchObject({ cachedPages: 1, fetchedPages: 0 });
    expect(base.calls.fetch()).toBe(1);
  });
});

/** Desktop's shape: the store keeps page bytes itself and serves them by URL. */
function createUrlServingAdapter() {
  const files = new Map<string, ArrayBuffer>();
  let objectUrls = 0;
  let reads = 0;
  const adapter = {
    blobStorage: {
      put: async (key: string, data: ArrayBuffer) => {
        files.set(key, data);
        return ok(undefined);
      },
      get: async () => {
        reads += 1;
        return ok(undefined);
      },
      delete: async (key: string) => {
        files.delete(key);
        return ok(undefined);
      },
      listKeys: async () => ok([...files.keys()]),
      createObjectUrl: async () => {
        objectUrls += 1;
        return ok('blob:unexpected');
      },
      revokeObjectUrl: async () => ok(undefined),
      resolveUrl: async (key: string) =>
        ok(files.has(key) ? `page://store/${encodeURIComponent(key).length}` : undefined),
    },
    providerNetwork: {},
    network: {
      fetchBytes: async () =>
        ok({ data: new Uint8Array([0xff, 0xd8, 0xff]).buffer, mimeType: 'image/jpeg' }),
    },
  } as unknown as PlatformAdapter;
  return { adapter, files, objectUrls: () => objectUrls, reads: () => reads };
}

describe('page cache store with a URL-serving store', () => {
  const page = (
    db: Awaited<ReturnType<typeof createSqlJsHarness>>['db'],
    adapter: PlatformAdapter,
  ) => ({
    db,
    adapter,
    ...CHAPTER,
    pageIndex: 0,
    remoteUrl: 'https://uploads.mangadex.org/served.jpg',
  });

  it('Given a fetched page, When resolving it, Then the store URL is used and no bytes are read back or wrapped', async () => {
    const { db } = await createSqlJsHarness();
    const store = createUrlServingAdapter();

    const fresh = await resolvePageObjectUrl(page(db, store.adapter));
    expect(fresh).toMatchObject({ fromCache: false, byteSize: 3 });
    expect(fresh?.objectUrl).toMatch(/^page:\/\/store\//);

    const cached = await resolvePageObjectUrl(page(db, store.adapter));
    expect(cached).toEqual({ objectUrl: fresh?.objectUrl, fromCache: true, byteSize: 3 });
    expect(store.objectUrls()).toBe(0);
    expect(store.reads()).toBe(0);
  });

  it('Given a display cap, When a stored page:// URL resolves, Then it gains the display query and stays a store URL', async () => {
    const { db } = await createSqlJsHarness();
    const store = createUrlServingAdapter();
    const capped = { ...page(db, store.adapter), maxDisplayEdge: 2048 };

    const fresh = await resolvePageObjectUrl(capped);
    const cached = await resolvePageObjectUrl(capped);

    expect(fresh?.objectUrl).toMatch(/^page:\/\/store\/[^?]+\?display=2048$/);
    expect(cached?.objectUrl).toBe(fresh?.objectUrl);
    expect(store.objectUrls()).toBe(0);
    expect(store.reads()).toBe(0);
  });

  it('Given a row whose file is gone, When resolving, Then the page is fetched and stored again', async () => {
    const { db } = await createSqlJsHarness();
    const store = createUrlServingAdapter();
    await resolvePageObjectUrl(page(db, store.adapter));
    store.files.clear();

    const again = await resolvePageObjectUrl(page(db, store.adapter));
    expect(again).toMatchObject({ fromCache: false });
    expect(store.files.size).toBe(1);
  });
});

/** Desktop's newest shape: main fetches and stores, returning only URL and size. */
function createMainStoreAdapter() {
  const files = new Map<string, { data: ArrayBuffer; mimeType: string }>();
  let fetchBytes = 0;
  let puts = 0;
  let objectUrls = 0;
  const adapter = {
    blobStorage: {
      put: async () => {
        puts += 1;
        return ok(undefined);
      },
      get: async () => ok(undefined),
      delete: async (key: string) => {
        files.delete(key);
        return ok(undefined);
      },
      listKeys: async () => ok([...files.keys()]),
      createObjectUrl: async () => {
        objectUrls += 1;
        return ok('blob:unexpected');
      },
      revokeObjectUrl: async () => ok(undefined),
      resolveUrl: async (key: string) =>
        ok(files.has(key) ? `page://store/${key.length}` : undefined),
    },
    providerNetwork: {
      async fetchAndStore(input: { url: string; key: string }) {
        if (input.url.includes('fail')) return ok(undefined);
        files.set(input.key, {
          data: new Uint8Array([0xff, 0xd8, 0xff]).buffer,
          mimeType: 'image/jpeg',
        });
        return ok({ url: `page://store/${input.key.length}`, mimeType: 'image/jpeg', byteSize: 3 });
      },
    },
    network: {
      fetchBytes: async () => {
        fetchBytes += 1;
        return ok({ data: jpegBytes(), mimeType: 'image/jpeg' });
      },
    },
  } as unknown as PlatformAdapter;
  return {
    adapter,
    files,
    fetchBytesCalled: () => fetchBytes,
    puts: () => puts,
    objectUrls: () => objectUrls,
  };
}

describe('page cache store with a main-side fetch-and-store', () => {
  const page = (
    db: Awaited<ReturnType<typeof createSqlJsHarness>>['db'],
    adapter: PlatformAdapter,
    remoteUrl = 'https://uploads.mangadex.org/page.jpg',
  ) => ({
    db,
    adapter,
    ...CHAPTER,
    pageIndex: 0,
    remoteUrl,
  });

  it('Given a page, When resolving it, Then only main metadata and a page:// URL reach the renderer', async () => {
    const { db } = await createSqlJsHarness();
    const store = createMainStoreAdapter();

    const fresh = await resolvePageObjectUrl(page(db, store.adapter));

    expect(fresh).toMatchObject({ fromCache: false, byteSize: 3 });
    expect(fresh?.objectUrl).toMatch(/^page:\/\/store\//);
    expect(store.fetchBytesCalled()).toBe(0);
    expect(store.puts()).toBe(0);
    expect(store.objectUrls()).toBe(0);
    expect([...store.files.keys()]).toEqual(['page:mangadex:dev-md-abc:dev-md-ch-1:0']);

    const cached = await resolvePageObjectUrl(page(db, store.adapter));
    expect(cached).toEqual({ objectUrl: fresh?.objectUrl, fromCache: true, byteSize: 3 });
    expect(store.fetchBytesCalled()).toBe(0);
  });

  it('Given a page referer, When resolving on desktop, Then the referer rides the main store request', async () => {
    const { db } = await createSqlJsHarness();
    const store = createMainStoreAdapter();
    const seen: Array<{ providerId: string; url: string; key: string; referer?: string }> = [];
    const original = store.adapter.providerNetwork.fetchAndStore!;
    store.adapter.providerNetwork.fetchAndStore = async (input) => {
      seen.push(input);
      return original(input);
    };

    const resolved = await resolvePageObjectUrl({
      ...page(db, store.adapter, 'https://img.mangagoku.com/page.jpg'),
      referer: 'https://www.mangagoku.com/',
    });

    expect(resolved?.fromCache).toBe(false);
    expect(seen).toEqual([
      {
        providerId: 'mangadex',
        url: 'https://img.mangagoku.com/page.jpg',
        key: 'page:mangadex:dev-md-abc:dev-md-ch-1:0',
        referer: 'https://www.mangagoku.com/',
      },
    ]);
  });

  it('Given prefetch, When main stores the page, Then no bytes or object URL are produced', async () => {
    const { db } = await createSqlJsHarness();
    const store = createMainStoreAdapter();

    const outcome = await prefetchChapterPages({
      db,
      adapter: store.adapter,
      ...CHAPTER,
      pages: [{ pageIndex: 0, remoteUrl: 'https://uploads.mangadex.org/page.jpg' }],
    });

    expect(outcome).toMatchObject({ fetchedPages: 1, cachedPages: 0, failedPages: 0 });
    expect(outcome.downloadedBytes).toBe(3);
    expect(store.fetchBytesCalled()).toBe(0);
    expect(store.objectUrls()).toBe(0);
    expect(store.puts()).toBe(0);
    expect(await listCachedChapterPageIndexes(db, CHAPTER)).toEqual([0]);
  });

  it('Given a display cap, When a page:// page resolves fresh and from the cache, Then the URL asks main for that cap and no bytes reach the renderer', async () => {
    const { db } = await createSqlJsHarness();
    const store = createMainStoreAdapter();
    const capped = { ...page(db, store.adapter), maxDisplayEdge: 2048 };

    const fresh = await resolvePageObjectUrl(capped);
    const cached = await resolvePageObjectUrl(capped);
    const original = await resolvePageObjectUrl(page(db, store.adapter));

    expect(fresh?.objectUrl).toMatch(/^page:\/\/store\/\d+\?display=2048$/);
    expect(cached).toEqual({ objectUrl: fresh?.objectUrl, fromCache: true, byteSize: 3 });
    expect(original?.objectUrl).toMatch(/^page:\/\/store\/\d+$/);
    expect(store.fetchBytesCalled()).toBe(0);
    expect(store.objectUrls()).toBe(0);
  });

  it('Given a cap out of range or fractional, When the page:// URL is built, Then the query carries the clamped whole cap', async () => {
    const { db } = await createSqlJsHarness();
    const store = createMainStoreAdapter();

    const huge = await resolvePageObjectUrl({ ...page(db, store.adapter), maxDisplayEdge: 1e9 });
    const tiny = await resolvePageObjectUrl({ ...page(db, store.adapter), maxDisplayEdge: 10.4 });

    expect(huge?.objectUrl).toMatch(/\?display=4096$/);
    expect(tiny?.objectUrl).toMatch(/\?display=256$/);
  });

  it('Given a main-store failure, When resolving, Then it does not fall back to fetching bytes', async () => {
    const { db } = await createSqlJsHarness();
    const store = createMainStoreAdapter();

    const result = await resolvePageObjectUrl(
      page(db, store.adapter, 'https://uploads.mangadex.org/fail.jpg'),
    );

    expect(result).toBeUndefined();
    expect(store.fetchBytesCalled()).toBe(0);
    expect(store.puts()).toBe(0);
  });

  it('Given main writes the bytes before the row, When a sweep runs in that window, Then the write guard keeps the blob', async () => {
    const { db } = await createSqlJsHarness();
    const store = createMainStoreAdapter();
    const fakeLocks = installFakeWebLocks();
    const key = 'page:mangadex:dev-md-abc:dev-md-ch-1:0';
    let releaseStore!: () => void;
    const storeGate = new Promise<void>((resolve) => {
      releaseStore = resolve;
    });
    let markFileWritten!: () => void;
    const fileWritten = new Promise<void>((resolve) => {
      markFileWritten = resolve;
    });
    Object.assign(store.adapter.providerNetwork, {
      fetchAndStore: async (input: { url: string; key: string }) => {
        // Main writes the file before it replies; the renderer's row upsert runs after.
        store.files.set(input.key, {
          data: new Uint8Array([0xff, 0xd8, 0xff]).buffer,
          mimeType: 'image/jpeg',
        });
        markFileWritten();
        await storeGate;
        return ok({
          url: `page://store/${input.key.length}`,
          mimeType: 'image/jpeg',
          byteSize: 3,
        });
      },
    });

    try {
      const resolving = resolvePageObjectUrl(page(db, store.adapter));
      await fileWritten;

      const maintenance = runCacheMaintenance(db, store.adapter, 1000);
      await vi.waitFor(async () => {
        const pending = (await fakeLocks.fake.locks.query()).pending;
        const queued = pending.some(
          (request) =>
            typeof request === 'object' &&
            request !== null &&
            Reflect.get(request, 'name') === blobLockName(key),
        );
        // Either the unguarded sweep already deleted the file, or the guard queued it.
        expect(!store.files.has(key) || queued).toBe(true);
      });

      releaseStore();
      const resolved = await resolving;
      const outcome = await maintenance;

      expect(outcome.reclaimedBlobs).toBe(0);
      expect(store.files.has(key)).toBe(true);
      expect(resolved).toMatchObject({ fromCache: false });
      expect(await resolvePageObjectUrl(page(db, store.adapter))).toMatchObject({
        fromCache: true,
      });
    } finally {
      fakeLocks.restore();
    }
  });

  it('Given a web adapter that refuses the provider host, When resolving a page, Then no bytes are fetched', async () => {
    const { db } = await createSqlJsHarness();
    const base = createPageAdapter().adapter;
    const fetchBytes = vi.fn<
      (url: string) => Promise<AppResult<{ data: ArrayBuffer; mimeType: string }>>
    >(async () => ok({ data: jpegBytes(), mimeType: 'image/jpeg' }));
    const adapter: PlatformAdapter = {
      ...base,
      providerNetwork: { ...base.providerNetwork, isAllowedHost: () => false },
      network: { fetchBytes },
    };

    const resolved = await resolvePageObjectUrl({
      db,
      adapter,
      ...CHAPTER,
      pageIndex: 0,
      remoteUrl: 'https://evil.example/page.jpg',
    });

    expect(resolved).toBeUndefined();
    expect(fetchBytes).not.toHaveBeenCalled();
  });
  it('Given a downloaded chapter, When it is read and touched, Then the download retention stays', async () => {
    const { db } = await createSqlJsHarness();
    const { adapter } = createPageAdapter();
    const pages = Array.from({ length: 3 }, (_value, pageIndex) => ({
      pageIndex,
      remoteUrl: `https://uploads.mangadex.org/download${pageIndex}.jpg`,
    }));

    await prefetchChapterPages({
      db,
      adapter,
      ...CHAPTER,
      pages,
      retention: CACHE_RETENTION_DOWNLOAD,
    });
    await markChapterPagesAsRead(db, CHAPTER);
    await resolvePageObjectUrl({
      db,
      adapter,
      ...CHAPTER,
      pageIndex: 0,
      remoteUrl: 'https://uploads.mangadex.org/download0.jpg',
    });

    const entries = await listCacheEntriesForManga(db, CHAPTER.providerId, CHAPTER.mangaId);
    expect(entries).toHaveLength(3);
    for (const entry of entries) {
      expect(entry.metadata?.retention).toBe(CACHE_RETENTION_DOWNLOAD);
    }
    expect(await summarizeDownloadCache(db)).toMatchObject({
      pages: 3,
      bytes: 9,
      byChapter: [{ chapterId: CHAPTER.chapterId, pages: 3, bytes: 9 }],
    });
  });

  it('Given pages already read, When a download starts, Then they are adopted instead of fetched again', async () => {
    const { db } = await createSqlJsHarness();
    const { adapter, calls } = createPageAdapter();
    const pages = [
      { pageIndex: 0, remoteUrl: 'https://uploads.mangadex.org/a0.jpg' },
      { pageIndex: 1, remoteUrl: 'https://uploads.mangadex.org/a1.jpg' },
    ];
    await prefetchChapterPages({ db, adapter, ...CHAPTER, pages, retention: CACHE_RETENTION_READ });
    expect(calls.fetch()).toBe(2);

    expect(await markChapterPagesDownloaded(db, CHAPTER)).toBe(2);
    expect(await markChapterPagesDownloaded(db, CHAPTER)).toBe(0);
    const outcome = await prefetchChapterPages({
      db,
      adapter,
      ...CHAPTER,
      pages,
      retention: CACHE_RETENTION_DOWNLOAD,
    });

    expect(outcome).toMatchObject({ cachedPages: 2, fetchedPages: 0, failedPages: 0 });
    expect(calls.fetch()).toBe(2);
  });

  it('Given a download, When each page settles, Then progress is reported per page', async () => {
    const { db } = await createSqlJsHarness();
    const { adapter } = createPageAdapter();
    const pages = Array.from({ length: 4 }, (_value, pageIndex) => ({
      pageIndex,
      remoteUrl: `https://uploads.mangadex.org/progress${pageIndex}.jpg`,
    }));
    const seen: { pageIndex: number; status: string }[] = [];

    await prefetchChapterPages({
      db,
      adapter,
      ...CHAPTER,
      pages,
      retention: CACHE_RETENTION_DOWNLOAD,
      onPage: (page, outcome) => {
        seen.push({ pageIndex: page.pageIndex, status: outcome.status });
      },
    });

    expect(seen).toHaveLength(4);
    expect(seen.every((entry) => entry.status === 'fetched')).toBe(true);
  });

  it('Given a full disk while downloading, When a page save fails, Then the typed failure is reported and other pages are kept', async () => {
    const { db } = await createSqlJsHarness();
    const base = createPageAdapter();
    let writes = 0;
    const adapter: PlatformAdapter = {
      ...base.adapter,
      blobStorage: {
        ...base.adapter.blobStorage,
        put: async (key, data, mimeType) => {
          writes += 1;
          if (writes === 2) {
            return err(platformStorageFull('This device is out of storage.'));
          }
          return base.adapter.blobStorage.put(key, data, mimeType);
        },
      },
    };
    const pages = Array.from({ length: 4 }, (_value, pageIndex) => ({
      pageIndex,
      remoteUrl: `https://uploads.mangadex.org/disk${pageIndex}.jpg`,
    }));

    const outcome = await prefetchChapterPages({
      db,
      adapter,
      ...CHAPTER,
      pages,
      retention: CACHE_RETENTION_DOWNLOAD,
    });

    expect(outcome.failures).toEqual([{ pageIndex: expect.any(Number), code: 'storage-full' }]);
    expect(outcome.failedPages).toBe(1);
    expect(outcome.fetchedPages).toBe(3);
    expect(await listCachedChapterPageIndexes(db, CHAPTER)).toHaveLength(3);
  });

  it('Given a removed download, When its pages are removed, Then rows and blobs are gone and the bytes are reported', async () => {
    const { db } = await createSqlJsHarness();
    const { adapter } = createPageAdapter();
    const pages = Array.from({ length: 3 }, (_value, pageIndex) => ({
      pageIndex,
      remoteUrl: `https://uploads.mangadex.org/remove${pageIndex}.jpg`,
    }));
    await prefetchChapterPages({
      db,
      adapter,
      ...CHAPTER,
      pages,
      retention: CACHE_RETENTION_DOWNLOAD,
    });

    expect(await removeChapterPageEntries(db, adapter, CHAPTER)).toEqual({
      removedEntries: 3,
      removedBytes: 9,
      failedBlobKeys: [],
    });
    expect(await listCacheEntriesForManga(db, CHAPTER.providerId, CHAPTER.mangaId)).toEqual([]);
    expect(await summarizeDownloadCache(db)).toMatchObject({ pages: 0, bytes: 0 });
    expect(await removeChapterPageEntries(db, adapter, CHAPTER)).toEqual({
      removedEntries: 0,
      removedBytes: 0,
      failedBlobKeys: [],
    });
  });

  it('Given a page locator with a referer on web, When fetching bytes, Then the provider id and referer reach the adapter', async () => {
    const { db, raw } = await createSqlJsHarness();
    const created = await createMangaIdentityWithInitialMapping(db, {
      canonicalTitle: 'Referer cache',
      status: 'ongoing',
      contentRating: 'safe',
      providerId: toProviderId('prov-ref'),
      providerMangaId: 'referer-cache-1',
    });
    if (!created.ok) throw new Error(created.error.message);
    const chapterId = toChapterId('chapter-referer');
    const mapped = await upsertChapterWithPages(db, {
      chapterId,
      mangaId: created.value.mangaId,
      providerMappingId: created.value.mappingId,
      providerId: 'prov-ref',
      providerChapterId: 'release-referer',
      releaseId: 'release-referer',
      title: 'Chapter 1',
      index: 1,
      pages: [
        {
          id: toChapterPageId('referer-0'),
          index: 0,
          image: {
            url: 'https://img.mangagoku.com/page.jpg',
            referer: 'https://www.mangagoku.com/',
          },
        },
      ],
    });
    if (!mapped.ok) throw new Error(mapped.error.message);
    const base = createPageAdapter().adapter;
    const fetchBytes = vi.fn<
      (
        url: string,
        options?: PlatformNetworkFetchOptions,
      ) => Promise<AppResult<{ data: ArrayBuffer; mimeType: string }>>
    >(async () => ok({ data: jpegBytes(), mimeType: 'image/jpeg' }));
    const adapter: PlatformAdapter = { ...base, network: { fetchBytes } };

    const resolved = await resolvePageObjectUrl({
      db,
      adapter,
      providerId: 'prov-ref',
      mangaId: created.value.mangaId,
      chapterId,
      pageIndex: 0,
      remoteUrl: 'https://img.mangagoku.com/page.jpg',
    });

    expect(resolved?.fromCache).toBe(false);
    expect(fetchBytes).toHaveBeenCalledWith('https://img.mangagoku.com/page.jpg', {
      providerId: 'prov-ref',
      referer: 'https://www.mangagoku.com/',
      operation: 'page',
    });
    raw.close();
  });

  it('Given a page on web, When fetching bytes, Then the provider id reaches the adapter', async () => {
    const { db } = await createSqlJsHarness();
    const base = createPageAdapter().adapter;
    const fetchBytes = vi.fn<
      (
        url: string,
        options?: PlatformNetworkFetchOptions,
      ) => Promise<AppResult<{ data: ArrayBuffer; mimeType: string }>>
    >(async () => ok({ data: jpegBytes(), mimeType: 'image/jpeg' }));
    const adapter: PlatformAdapter = { ...base, network: { fetchBytes } };

    const resolved = await resolvePageObjectUrl({
      db,
      adapter,
      ...CHAPTER,
      pageIndex: 0,
      remoteUrl: 'https://uploads.mangadex.org/page.jpg',
    });

    expect(resolved?.fromCache).toBe(false);
    expect(fetchBytes).toHaveBeenCalledWith('https://uploads.mangadex.org/page.jpg', {
      providerId: 'mangadex',
      operation: 'page',
    });
  });
});

describe('page cache store error, dedupe and retention semantics', () => {
  it('Given platform, blob, and other fetch errors, When prefetching, Then storage and network failures are classified', async () => {
    const { db } = await createSqlJsHarness();
    const base = createPageAdapter();
    const fetchBytes = vi.fn<
      (url: string) => Promise<AppResult<{ data: ArrayBuffer; mimeType: string }>>
    >(async (url) => {
      if (url.includes('platform')) {
        return err({ code: 'platform.busy', message: 'Platform busy' });
      }
      if (url.includes('blob')) {
        return err({ code: 'blob.write_failed', message: 'Blob write failed' });
      }
      return err({ code: 'http.timeout', message: 'Timed out' });
    });
    const adapter: PlatformAdapter = { ...base.adapter, network: { fetchBytes } };

    const outcome = await prefetchChapterPages({
      db,
      adapter,
      ...CHAPTER,
      pages: [
        { pageIndex: 0, remoteUrl: 'https://uploads.mangadex.org/platform.jpg' },
        { pageIndex: 1, remoteUrl: 'https://uploads.mangadex.org/blob.jpg' },
        { pageIndex: 2, remoteUrl: 'https://uploads.mangadex.org/other.jpg' },
      ],
    });

    expect(outcome.failures).toEqual([
      { pageIndex: 0, code: 'storage' },
      { pageIndex: 1, code: 'storage' },
      { pageIndex: 2, code: 'network' },
    ]);
    expect(outcome.failedPages).toBe(3);
    expect(outcome.fetchedPages).toBe(0);
  });

  it('Given a long rate-limited page fetch, When prefetching a chapter, Then remaining pages stop and the park is reported', async () => {
    const { db } = await createSqlJsHarness();
    configureByteFetchScheduler({ minSpacingMs: 0, maxConcurrentPerHost: 1 });
    const base = createPageAdapter();
    const fetchBytes = vi.fn<
      (url: string) => Promise<AppResult<{ data: ArrayBuffer; mimeType: string }>>
    >(async () =>
      err({
        code: 'platform.gateway-refused',
        message: 'The shared gateway is busy or at its limit.',
        details: { status: 429, retryAfterMs: 15_000 },
      }),
    );
    const adapter = { ...base.adapter, network: { fetchBytes } };
    const pages = Array.from({ length: 6 }, (_value, pageIndex) => ({
      pageIndex,
      remoteUrl: `https://uploads.mangadex.org/rate-limited-${pageIndex}.jpg`,
    }));

    const outcome = await prefetchChapterPages({ db, adapter, ...CHAPTER, pages });

    // The parked host is not asked for pages 4/5, and the 3 queued workers were
    // refused fast rather than left waiting on a timer.
    expect(fetchBytes).toHaveBeenCalledTimes(1);
    expect(outcome).toMatchObject({ failedPages: 4, rateLimited: true, retryAfterMs: 15_000 });
    expect(outcome.failures.every((failure) => failure.code === 'network')).toBe(true);
  });

  it('Given a fetch that returns no bytes, When prefetching or resolving, Then the page fails with the network message', async () => {
    const { db } = await createSqlJsHarness();
    const base = createPageAdapter();
    const adapter: PlatformAdapter = {
      ...base.adapter,
      network: { fetchBytes: async () => ok(undefined) },
    };

    const outcome = await prefetchChapterPages({
      db,
      adapter,
      ...CHAPTER,
      pages: [{ pageIndex: 0, remoteUrl: 'https://uploads.mangadex.org/empty.jpg' }],
    });
    expect(outcome.failures).toEqual([{ pageIndex: 0, code: 'network' }]);

    const resolved = await resolvePageObjectUrl({
      db,
      adapter,
      ...CHAPTER,
      pageIndex: 1,
      remoteUrl: 'https://uploads.mangadex.org/empty-2.jpg',
    });
    expect(resolved).toBeUndefined();
    expect(await listCachedChapterPageIndexes(db, CHAPTER)).toEqual([]);
  });

  it('Given normal-retention pages, When marking the chapter read, Then each row becomes read retention with metadata intact', async () => {
    const { db } = await createSqlJsHarness();
    const base = createPageAdapter();
    await prefetchChapterPages({
      db,
      adapter: base.adapter,
      ...CHAPTER,
      pages: [
        { pageIndex: 0, remoteUrl: 'https://uploads.mangadex.org/read0.jpg' },
        { pageIndex: 1, remoteUrl: 'https://uploads.mangadex.org/read1.jpg' },
      ],
    });

    await markChapterPagesAsRead(db, CHAPTER);
    const entries = await listCacheEntriesForManga(db, CHAPTER.providerId, CHAPTER.mangaId);

    expect(entries).toHaveLength(2);
    for (const entry of entries) {
      expect(entry.metadata?.retention).toBe(CACHE_RETENTION_READ);
      expect(entry.metadata?.pageIndex).toEqual(expect.any(Number));
      expect(entry.blobKey).toBeDefined();
    }
  });

  it('Given two concurrent page resolves, When the network fetch is in flight, Then only one request is issued', async () => {
    const { db } = await createSqlJsHarness();
    const base = createPageAdapter();
    let fetches = 0;
    let release!: () => void;
    let started!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const fetchStarted = new Promise<void>((resolve) => {
      started = resolve;
    });
    const fetchBytes = vi.fn<
      (_url: string) => Promise<AppResult<{ data: ArrayBuffer; mimeType: string }>>
    >(async () => {
      fetches += 1;
      started();
      await gate;
      return ok({ data: jpegBytes(), mimeType: 'image/jpeg' });
    });
    const adapter: PlatformAdapter = { ...base.adapter, network: { fetchBytes } };
    const input = {
      db,
      adapter,
      ...CHAPTER,
      pageIndex: 0,
      remoteUrl: 'https://uploads.mangadex.org/shared.jpg',
    };

    const first = resolvePageObjectUrl(input);
    await fetchStarted;
    const second = resolvePageObjectUrl(input);
    release();
    const [a, b] = await Promise.all([first, second]);

    expect(fetches).toBe(1);
    expect(a?.objectUrl).toBeDefined();
    expect(b?.objectUrl).toBeDefined();
    expect(await resolvePageObjectUrl(input)).toMatchObject({ fromCache: true });
  });

  it('Given two concurrent main-side stores for one page, When resolving, Then main is called once and both share the result', async () => {
    const { db } = await createSqlJsHarness();
    const store = createMainStoreAdapter();
    let calls = 0;
    let release!: () => void;
    let started!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const storeStarted = new Promise<void>((resolve) => {
      started = resolve;
    });
    Object.assign(store.adapter.providerNetwork, {
      fetchAndStore: async (input: { url: string; key: string }) => {
        calls += 1;
        store.files.set(input.key, {
          data: new Uint8Array([0xff, 0xd8, 0xff]).buffer,
          mimeType: 'image/jpeg',
        });
        started();
        await gate;
        return ok({
          url: `page://store/${input.key.length}`,
          mimeType: 'image/jpeg',
          byteSize: 3,
        });
      },
    });
    const input = {
      db,
      adapter: store.adapter,
      ...CHAPTER,
      pageIndex: 0,
      remoteUrl: 'https://uploads.mangadex.org/main-shared.jpg',
    };

    const first = resolvePageObjectUrl(input);
    await storeStarted;
    const second = resolvePageObjectUrl(input);
    release();
    const [a, b] = await Promise.all([first, second]);

    expect(calls).toBe(1);
    expect(a).toMatchObject({ fromCache: false, byteSize: 3 });
    expect(b).toEqual(a);
    expect(await resolvePageObjectUrl(input)).toEqual({ ...a, fromCache: true });
    expect(calls).toBe(1);
  });

  it('Given main returns an error while storing, When prefetching and resolving, Then the typed failure is reported without a row', async () => {
    const { db } = await createSqlJsHarness();
    const store = createMainStoreAdapter();
    Object.assign(store.adapter.providerNetwork, {
      fetchAndStore: async () => err({ code: 'platform.storage-full', message: 'Disk full' }),
    });

    const outcome = await prefetchChapterPages({
      db,
      adapter: store.adapter,
      ...CHAPTER,
      pages: [{ pageIndex: 0, remoteUrl: 'https://uploads.mangadex.org/main-full.jpg' }],
    });
    expect(outcome.failures).toEqual([{ pageIndex: 0, code: 'storage-full' }]);

    expect(
      await resolvePageObjectUrl({
        db,
        adapter: store.adapter,
        ...CHAPTER,
        pageIndex: 1,
        remoteUrl: 'https://uploads.mangadex.org/main-full-2.jpg',
      }),
    ).toBeUndefined();
    expect(await listCachedChapterPageIndexes(db, CHAPTER)).toEqual([]);
  });

  it('Given a cached row whose blob disappeared, When reading cached or storing fresh, Then failures return undefined', async () => {
    const { db } = await createSqlJsHarness();
    const base = createPageAdapter();
    const adapter = base.adapter;
    const input = {
      db,
      adapter,
      ...CHAPTER,
      pageIndex: 0,
      remoteUrl: 'https://uploads.mangadex.org/blob-gone.jpg',
    };
    await resolvePageObjectUrl(input);

    const originalGet = adapter.blobStorage.get.bind(adapter.blobStorage);
    adapter.blobStorage.get = async () => ok(undefined);
    expect(await getCachedPageObjectUrl(input)).toBeUndefined();
    adapter.blobStorage.get = async () => err({ code: 'blob.read_failed', message: 'read failed' });
    expect(await getCachedPageObjectUrl(input)).toBeUndefined();
    adapter.blobStorage.get = originalGet;

    const putFail = createPageAdapter();
    putFail.adapter.blobStorage.put = async () =>
      err({ code: 'platform.storage-full', message: 'Disk full' });
    expect(
      await storePageInCache({
        ...input,
        db,
        adapter: putFail.adapter,
        data: jpegBytes(),
        mimeType: 'image/jpeg',
      }),
    ).toBeUndefined();
    expect(await listCachedChapterPageIndexes(db, { ...CHAPTER, chapterId: 'missing' })).toEqual(
      [],
    );

    const urlFail = createPageAdapter();
    urlFail.adapter.blobStorage.createObjectUrl = async () =>
      err({ code: 'blob.no_url', message: 'no object URL' });
    expect(
      await storePageInCache({
        db,
        adapter: urlFail.adapter,
        ...CHAPTER,
        chapterId: 'url-fail',
        pageIndex: 0,
        remoteUrl: 'https://uploads.mangadex.org/url-fail.jpg',
        data: jpegBytes(),
        mimeType: 'image/jpeg',
      }),
    ).toBeUndefined();
    expect(
      await getCachedPageObjectUrl({
        db,
        adapter: urlFail.adapter,
        ...CHAPTER,
        chapterId: 'url-fail',
        pageIndex: 0,
        remoteUrl: 'https://uploads.mangadex.org/url-fail.jpg',
      }),
    ).toBeUndefined();
  });

  it('Given a URL-serving store, When listing cached pages, Then resolveUrl verifies stored files and missing files are excluded', async () => {
    const { db } = await createSqlJsHarness();
    const store = createUrlServingAdapter();
    await resolvePageObjectUrl({
      db,
      adapter: store.adapter,
      ...CHAPTER,
      pageIndex: 0,
      remoteUrl: 'https://uploads.mangadex.org/served.jpg',
    });
    expect(await listCachedChapterPageIndexes(db, { ...CHAPTER, adapter: store.adapter })).toEqual([
      0,
    ]);

    store.files.clear();
    expect(await listCachedChapterPageIndexes(db, { ...CHAPTER, adapter: store.adapter })).toEqual(
      [],
    );

    store.adapter.blobStorage.resolveUrl = async () =>
      err({ code: 'page.missing', message: 'gone' });
    expect(await listCachedChapterPageIndexes(db, { ...CHAPTER, adapter: store.adapter })).toEqual(
      [],
    );
  });

  it('Given malformed page rows, When listing cached pages, Then rows missing an index or blob key are ignored', async () => {
    const { db } = await createSqlJsHarness();
    const base = {
      providerId: CHAPTER.providerId,
      mangaId: CHAPTER.mangaId,
      chapterId: CHAPTER.chapterId,
      cacheKind: PAGE_CACHE_KIND,
      byteSize: 1,
    };
    await upsertCacheEntry(db, {
      ...base,
      id: 'missing-index',
      blobKey: 'page:missing-index',
    });
    await upsertCacheEntry(db, {
      ...base,
      id: 'string-index',
      blobKey: 'page:string-index',
      metadata: { pageIndex: '1' },
    });
    await upsertCacheEntry(db, {
      ...base,
      id: 'no-key',
      metadata: { pageIndex: 2 },
    });
    await upsertCacheEntry(db, {
      ...base,
      id: 'empty-key',
      blobKey: '',
      metadata: { pageIndex: 3 },
    });
    await upsertCacheEntry(db, {
      ...base,
      id: 'valid',
      blobKey: 'page:valid',
      metadata: { pageIndex: 4 },
    });

    expect(await listCachedChapterPageIndexes(db, CHAPTER)).toEqual([4]);
  });

  it('Given mixed retention rows, When summarizing downloads, Then only download rows with a chapter count', async () => {
    const { db } = await createSqlJsHarness();
    const base = {
      providerId: CHAPTER.providerId,
      mangaId: CHAPTER.mangaId,
      chapterId: CHAPTER.chapterId,
      cacheKind: PAGE_CACHE_KIND,
    };
    await upsertCacheEntry(db, {
      ...base,
      id: 'downloadable-normal',
      byteSize: 5,
      blobKey: 'page:normal',
      metadata: { pageIndex: 0, retention: 'normal' },
    });
    await upsertCacheEntry(db, {
      ...base,
      id: 'downloadable-read',
      byteSize: 5,
      blobKey: 'page:read',
      metadata: { pageIndex: 1, retention: 'read' },
    });
    await upsertCacheEntry(db, {
      id: 'downloadable-no-chapter',
      providerId: CHAPTER.providerId,
      mangaId: CHAPTER.mangaId,
      cacheKind: PAGE_CACHE_KIND,
      byteSize: 9,
      blobKey: 'page:no-chapter',
      metadata: { pageIndex: 2, retention: 'download' },
    });
    await upsertCacheEntry(db, {
      ...base,
      id: 'downloadable-chapter',
      chapterId: 'downloaded-chapter',
      byteSize: 7,
      blobKey: 'page:downloaded',
      metadata: { pageIndex: 0, retention: 'download' },
    });

    expect(await summarizeDownloadCache(db)).toEqual({
      pages: 1,
      bytes: 7,
      byChapter: [
        {
          chapterId: 'downloaded-chapter',
          providerId: CHAPTER.providerId,
          mangaId: CHAPTER.mangaId,
          pages: 1,
          bytes: 7,
        },
      ],
    });
  });

  it('Given legacy rows without optional fields, When marking read and downloaded, Then retention updates without inventing fields', async () => {
    const { db } = await createSqlJsHarness();
    await upsertCacheEntry(db, {
      id: 'legacy-download',
      providerId: CHAPTER.providerId,
      mangaId: CHAPTER.mangaId,
      chapterId: CHAPTER.chapterId,
      cacheKind: PAGE_CACHE_KIND,
      byteSize: 4,
    });
    expect(await markChapterPagesDownloaded(db, CHAPTER)).toBe(1);
    await upsertCacheEntry(db, {
      id: 'legacy-read',
      providerId: CHAPTER.providerId,
      mangaId: CHAPTER.mangaId,
      chapterId: CHAPTER.chapterId,
      cacheKind: PAGE_CACHE_KIND,
      byteSize: 6,
    });
    await markChapterPagesAsRead(db, CHAPTER);

    const entries = await listCacheEntriesForManga(db, CHAPTER.providerId, CHAPTER.mangaId);
    const download = entries.find((entry) => entry.id === 'legacy-download');
    const read = entries.find((entry) => entry.id === 'legacy-read');
    expect(download?.metadata?.retention).toBe(CACHE_RETENTION_DOWNLOAD);
    expect(download?.sourceUrl).toBeUndefined();
    expect(download?.mimeType).toBeUndefined();
    expect(download?.blobKey).toBeUndefined();
    expect(read?.metadata?.retention).toBe(CACHE_RETENTION_READ);
    expect(read?.sourceUrl).toBeUndefined();
  });

  it('Given a row re-created while removal waits for its blob lock, When removal runs, Then the blob is kept', async () => {
    const { db } = await createSqlJsHarness();
    const base = createPageAdapter();
    const adapter = base.adapter;
    const originalDelete = adapter.blobStorage.delete.bind(adapter.blobStorage);
    const deleteSpy = vi.fn<typeof adapter.blobStorage.delete>(originalDelete);
    adapter.blobStorage.delete = deleteSpy;
    await storePageInCache({
      db,
      adapter,
      ...CHAPTER,
      pageIndex: 0,
      remoteUrl: 'https://uploads.mangadex.org/recreated.jpg',
      data: jpegBytes(10),
      mimeType: 'image/jpeg',
    });
    const key = buildPageBlobKey(CHAPTER.providerId, CHAPTER.mangaId, CHAPTER.chapterId, 0);
    const fakeLocks = installFakeWebLocks();
    const releaseWriter = fakeLocks.fake.hold(blobLockName(key));
    try {
      const removal = removeChapterPageEntries(db, adapter, CHAPTER);
      await vi.waitFor(async () => {
        expect((await fakeLocks.fake.locks.query()).pending).toContainEqual({
          name: blobLockName(key),
          mode: 'exclusive',
        });
      });
      await upsertCacheEntry(db, {
        id: key,
        providerId: CHAPTER.providerId,
        mangaId: CHAPTER.mangaId,
        chapterId: CHAPTER.chapterId,
        cacheKind: PAGE_CACHE_KIND,
        byteSize: 10,
        blobKey: key,
        metadata: { pageIndex: 0, retention: 'normal' },
      });
      releaseWriter();
      await removal;

      expect(deleteSpy).not.toHaveBeenCalled();
      const entries = await listCacheEntriesForManga(db, CHAPTER.providerId, CHAPTER.mangaId);
      expect(entries.map((entry) => entry.id)).toEqual([key]);
    } finally {
      fakeLocks.restore();
    }
  });

  it('Given a blob write is in flight, When its chapter is removed, Then the in-flight blob is not deleted', async () => {
    const { db } = await createSqlJsHarness();
    const base = createPageAdapter();
    const adapter = base.adapter;
    const originalDelete = adapter.blobStorage.delete.bind(adapter.blobStorage);
    const deleteSpy = vi.fn<typeof adapter.blobStorage.delete>(originalDelete);
    adapter.blobStorage.delete = deleteSpy;
    await storePageInCache({
      db,
      adapter,
      ...CHAPTER,
      pageIndex: 0,
      remoteUrl: 'https://uploads.mangadex.org/inflight.jpg',
      data: jpegBytes(10),
      mimeType: 'image/jpeg',
    });
    const key = buildPageBlobKey(CHAPTER.providerId, CHAPTER.mangaId, CHAPTER.chapterId, 0);
    const fakeLocks = installFakeWebLocks();
    let releaseWrite!: () => void;
    const gate = new Promise<void>((resolve) => {
      releaseWrite = resolve;
    });
    try {
      const write = withBlobWrite(key, async () => {
        await gate;
      });
      const removal = removeChapterPageEntries(db, adapter, CHAPTER);
      await vi.waitFor(async () => {
        expect((await fakeLocks.fake.locks.query()).pending).toContainEqual({
          name: blobLockName(key),
          mode: 'exclusive',
        });
      });
      releaseWrite();
      await write;
      await removal;

      expect(deleteSpy).not.toHaveBeenCalled();
    } finally {
      fakeLocks.restore();
    }
  });

  it('Given resolvePageUrl, When a page resolves or fails, Then only the local object URL is returned', async () => {
    const { db } = await createSqlJsHarness();
    const base = createPageAdapter();
    const adapter = base.adapter;
    const input = {
      db,
      adapter,
      ...CHAPTER,
      pageIndex: 0,
      remoteUrl: 'https://uploads.mangadex.org/resolve-url.jpg',
    };
    expect(await resolvePageUrl(input)).toMatch(/^blob:page-/);

    adapter.network.fetchBytes = async () => ok(undefined);
    expect(
      await resolvePageUrl({
        ...input,
        pageIndex: 1,
        remoteUrl: 'https://uploads.mangadex.org/resolve-url-fail.jpg',
      }),
    ).toBeUndefined();
  });
});

describe('page cache image codec gate', () => {
  const RAW_JXL = new Uint8Array([0xff, 0x0a, 0x00, 0x01, 0x02]);
  const BOXED_JXL = new Uint8Array([
    0x00, 0x00, 0x00, 0x0c, 0x4a, 0x58, 0x4c, 0x20, 0x0d, 0x0a, 0x87, 0x0a,
  ]);
  const AVIF_HEADER = new Uint8Array([
    0x00, 0x00, 0x00, 0x1c, 0x66, 0x74, 0x79, 0x70, 0x61, 0x76, 0x69, 0x66, 0x00, 0x00, 0x00, 0x00,
    0x61, 0x76, 0x69, 0x66,
  ]);
  const DESKTOP_PROFILE = {
    jpeg: true,
    png: true,
    gif: true,
    webp: true,
    avif: true,
    jxl: false,
  } as const;
  const NO_AVIF_PROFILE = { ...DESKTOP_PROFILE, avif: false } as const;

  function fetchAdapter(bytes: Uint8Array, mimeType: string) {
    const base = createPageAdapter();
    const calls = { fetch: 0, put: 0, objectUrl: 0 };
    const originalPut = base.adapter.blobStorage.put.bind(base.adapter.blobStorage);
    base.adapter.blobStorage.put = async (key, data, mime) => {
      calls.put += 1;
      return originalPut(key, data, mime);
    };
    const originalObjectUrl = base.adapter.blobStorage.createObjectUrl.bind(
      base.adapter.blobStorage,
    );
    base.adapter.blobStorage.createObjectUrl = async (data, mime) => {
      calls.objectUrl += 1;
      return originalObjectUrl(data, mime);
    };
    base.adapter.network.fetchBytes = async () => {
      calls.fetch += 1;
      const copy = new Uint8Array(new ArrayBuffer(bytes.byteLength));
      copy.set(bytes);
      return ok({ data: copy.buffer, mimeType });
    };
    return { adapter: base.adapter, calls };
  }

  it('Given raw JXL declared image/jpeg, When resolved, Then it fails typed mime-mismatch before any store or URL', async () => {
    const { db } = await createSqlJsHarness();
    const { adapter, calls } = fetchAdapter(RAW_JXL, 'image/jpeg');

    const outcome = await resolvePageObjectUrlOutcome({
      db,
      adapter,
      ...CHAPTER,
      pageIndex: 0,
      remoteUrl: 'https://uploads.mangadex.org/jxl.jpg',
    });

    expect(outcome).toMatchObject({
      kind: 'failed',
      failure: { code: 'mime-mismatch', format: 'jxl' },
    });
    expect(calls).toEqual({ fetch: 1, put: 0, objectUrl: 0 });
  });

  it('Given declared image/jxl, When prefetched, Then the download fails unsupported-format with nothing stored', async () => {
    const { db } = await createSqlJsHarness();
    const { adapter, calls } = fetchAdapter(RAW_JXL, 'image/jxl');

    const outcome = await prefetchChapterPages({
      db,
      adapter,
      ...CHAPTER,
      pages: [{ pageIndex: 0, remoteUrl: 'https://uploads.mangadex.org/page.jxl' }],
      retention: CACHE_RETENTION_DOWNLOAD,
    });

    expect(outcome).toMatchObject({
      failedPages: 1,
      failures: [{ pageIndex: 0, code: 'unsupported-format' }],
    });
    expect(calls.put).toBe(0);
    expect(await listCachedChapterPageIndexes(db, CHAPTER)).toEqual([]);
  });

  it('Given boxed JXL even declared generic octet-stream, When prefetched, Then it is refused unsupported-format', async () => {
    const { db } = await createSqlJsHarness();
    const { adapter } = fetchAdapter(BOXED_JXL, 'application/octet-stream');

    const outcome = await prefetchChapterPages({
      db,
      adapter,
      ...CHAPTER,
      pages: [{ pageIndex: 0, remoteUrl: 'https://uploads.mangadex.org/page.bin' }],
    });

    expect(outcome.failures).toEqual([{ pageIndex: 0, code: 'unsupported-format' }]);
  });

  it('Given unrecognized or truncated bytes declared image/png, When resolved, Then it fails typed unrecognized-format', async () => {
    const { db } = await createSqlJsHarness();
    for (const bytes of [new TextEncoder().encode('<html>'), new Uint8Array([0x89, 0x50])]) {
      const { adapter } = fetchAdapter(bytes, 'image/png');
      const outcome = await resolvePageObjectUrlOutcome({
        db,
        adapter,
        ...CHAPTER,
        pageIndex: 0,
        remoteUrl: 'https://uploads.mangadex.org/broken.png',
      });
      expect(outcome).toMatchObject({
        kind: 'failed',
        failure: { code: 'unrecognized-format' },
      });
    }
  });

  it('Given AVIF bytes, When the runtime profile lacks AVIF, Then it is unsupported; when it has AVIF, it stores', async () => {
    const { db } = await createSqlJsHarness();
    const unsupported = await storePageInCache({
      db,
      adapter: createPageAdapter().adapter,
      ...CHAPTER,
      pageIndex: 0,
      remoteUrl: 'https://uploads.mangadex.org/page.avif',
      data: (() => {
        const copy = new Uint8Array(new ArrayBuffer(AVIF_HEADER.byteLength));
        copy.set(AVIF_HEADER);
        return copy.buffer;
      })(),
      mimeType: 'image/avif',
      imageCapabilities: NO_AVIF_PROFILE,
    });
    expect(unsupported).toBeUndefined();

    const { adapter, calls } = fetchAdapter(AVIF_HEADER, 'image/avif');
    const outcome = await resolvePageObjectUrlOutcome({
      db,
      adapter,
      ...CHAPTER,
      pageIndex: 1,
      remoteUrl: 'https://uploads.mangadex.org/page.avif',
      imageCapabilities: DESKTOP_PROFILE,
    });
    expect(outcome).toMatchObject({ kind: 'resolved', result: { fromCache: false } });
    expect(calls.objectUrl).toBe(1);
  });

  it('Given a legacy cached JXL blob, When resolved, Then it fails typed and creates no object URL', async () => {
    const { db } = await createSqlJsHarness();
    const { adapter, calls } = fetchAdapter(RAW_JXL, 'image/jxl');
    const blobKey = buildPageBlobKey(CHAPTER.providerId, CHAPTER.mangaId, CHAPTER.chapterId, 0);
    const jxlCopy = new Uint8Array(new ArrayBuffer(RAW_JXL.byteLength));
    jxlCopy.set(RAW_JXL);
    await adapter.blobStorage.put(blobKey, jxlCopy.buffer, 'image/jxl');
    await upsertCacheEntry(db, {
      id: buildPageCacheEntryId(CHAPTER.providerId, CHAPTER.mangaId, CHAPTER.chapterId, 0),
      providerId: CHAPTER.providerId,
      mangaId: CHAPTER.mangaId,
      chapterId: CHAPTER.chapterId,
      cacheKind: PAGE_CACHE_KIND,
      sourceUrl: 'https://uploads.mangadex.org/legacy.jxl',
      mimeType: 'image/jxl',
      byteSize: RAW_JXL.byteLength,
      blobKey,
      metadata: { pageIndex: 0, retention: 'read' },
    });
    const before = calls;

    const outcome = await getCachedPageObjectUrlOutcome({
      db,
      adapter,
      ...CHAPTER,
      pageIndex: 0,
      remoteUrl: 'https://uploads.mangadex.org/legacy.jxl',
    });

    expect(outcome).toMatchObject({
      kind: 'failed',
      failure: { code: 'unsupported-format', format: 'jxl' },
    });
    expect(calls).toEqual(before);
  });
});

describe('legacy page rows and completion semantics', () => {
  const RAW_JXL = new Uint8Array([0xff, 0x0a, 0x00, 0x01, 0x02]);
  const BOXED_JXL = new Uint8Array([
    0x00, 0x00, 0x00, 0x0c, 0x4a, 0x58, 0x4c, 0x20, 0x0d, 0x0a, 0x87, 0x0a,
  ]);

  function copyBuffer(bytes: Uint8Array): ArrayBuffer {
    const copy = new Uint8Array(new ArrayBuffer(bytes.byteLength));
    copy.set(bytes);
    return copy.buffer;
  }

  async function seedLegacyRow(
    db: Awaited<ReturnType<typeof createSqlJsHarness>>['db'],
    adapter: PlatformAdapter,
    input: {
      readonly pageIndex?: number;
      readonly recordedMimeType: string;
      readonly blobMimeType: string;
      readonly bytes: Uint8Array;
      readonly blobKey?: string;
    },
  ) {
    const pageIndex = input.pageIndex ?? 0;
    const blobKey =
      input.blobKey ??
      buildPageBlobKey(CHAPTER.providerId, CHAPTER.mangaId, CHAPTER.chapterId, pageIndex);
    const put = await adapter.blobStorage.put(blobKey, copyBuffer(input.bytes), input.blobMimeType);
    expect(put.ok).toBe(true);
    await upsertCacheEntry(db, {
      id: buildPageCacheEntryId(CHAPTER.providerId, CHAPTER.mangaId, CHAPTER.chapterId, pageIndex),
      providerId: CHAPTER.providerId,
      mangaId: CHAPTER.mangaId,
      chapterId: CHAPTER.chapterId,
      cacheKind: PAGE_CACHE_KIND,
      sourceUrl: `https://uploads.mangadex.org/legacy-${pageIndex}.jpg`,
      mimeType: input.recordedMimeType,
      byteSize: input.bytes.byteLength,
      blobKey,
      metadata: { pageIndex, retention: 'read' },
    });
    return blobKey;
  }

  it('Given a desktop legacy row with jpeg metadata but JXL bytes, When resolving, Then the serve gate refusal is typed and no URL is issued', async () => {
    const { db } = await createSqlJsHarness();
    const base = createPageAdapter();
    const adapter = {
      ...base.adapter,
      blobStorage: {
        ...base.adapter.blobStorage,
        resolveUrl: async () => ({
          ok: false as const,
          error: {
            code: 'image.mime-mismatch',
            message: "This image doesn't match the type its source declared.",
            retryable: false,
            details: { format: 'jxl', declaredMimeType: 'image/jpeg' },
          },
        }),
      },
    } as unknown as PlatformAdapter;
    await seedLegacyRow(db, base.adapter, {
      recordedMimeType: 'image/jpeg',
      blobMimeType: 'image/jpeg',
      bytes: RAW_JXL,
    });

    const outcome = await getCachedPageObjectUrlOutcome({
      db,
      adapter,
      ...CHAPTER,
      pageIndex: 0,
      remoteUrl: 'https://uploads.mangadex.org/legacy-0.jpg',
    });

    expect(outcome).toMatchObject({
      kind: 'failed',
      failure: { code: 'mime-mismatch', format: 'jxl' },
    });
    expect(base.calls.createObjectUrl()).toBe(0);
  });

  it('Given a supported legacy desktop row, When resolving, Then its page:// URL still resolves', async () => {
    const { db } = await createSqlJsHarness();
    const base = createPageAdapter();
    const adapter = {
      ...base.adapter,
      blobStorage: {
        ...base.adapter.blobStorage,
        resolveUrl: async () => ({ ok: true as const, value: 'page://store/legacy-ok' }),
      },
    } as unknown as PlatformAdapter;
    await seedLegacyRow(db, base.adapter, {
      recordedMimeType: 'image/jpeg',
      blobMimeType: 'image/jpeg',
      bytes: new Uint8Array(jpegBytes()),
    });

    const outcome = await getCachedPageObjectUrlOutcome({
      db,
      adapter,
      ...CHAPTER,
      pageIndex: 0,
      remoteUrl: 'https://uploads.mangadex.org/legacy-0.jpg',
    });

    expect(outcome).toMatchObject({
      kind: 'resolved',
      result: { objectUrl: 'page://store/legacy-ok', fromCache: true },
    });
  });

  it('Given a web legacy row with jpeg metadata but JXL bytes, When reading cached bytes, Then it fails typed mismatch', async () => {
    const { db } = await createSqlJsHarness();
    const { adapter, calls } = createPageAdapter();
    await seedLegacyRow(db, adapter, {
      recordedMimeType: 'image/jpeg',
      blobMimeType: 'image/jpeg',
      bytes: BOXED_JXL,
    });

    const outcome = await getCachedPageObjectUrlOutcome({
      db,
      adapter,
      ...CHAPTER,
      pageIndex: 0,
      remoteUrl: 'https://uploads.mangadex.org/legacy-0.jpg',
    });

    expect(outcome).toMatchObject({
      kind: 'failed',
      failure: { code: 'mime-mismatch', format: 'jxl' },
    });
    expect(calls.createObjectUrl()).toBe(0);
  });

  it('Given a legacy row recorded as unsupported image/jxl, When listing with or without the adapter, Then it is never counted cached', async () => {
    const { db } = await createSqlJsHarness();
    const { adapter } = createPageAdapter();
    await seedLegacyRow(db, adapter, {
      recordedMimeType: 'image/jxl',
      blobMimeType: 'image/jxl',
      bytes: RAW_JXL,
    });

    expect(await listCachedChapterPageIndexes(db, CHAPTER)).toEqual([]);
    expect(await listCachedChapterPageIndexes(db, { ...CHAPTER, adapter })).toEqual([]);
  });

  it('Given a legacy image/jxl row, When verified prefetch runs, Then it excludes it and re-fetches through admission to replace it', async () => {
    const { db } = await createSqlJsHarness();
    const { adapter, calls } = createPageAdapter();
    await seedLegacyRow(db, adapter, {
      recordedMimeType: 'image/jxl',
      blobMimeType: 'image/jxl',
      bytes: RAW_JXL,
    });

    const outcome = await prefetchChapterPages({
      db,
      adapter,
      ...CHAPTER,
      pages: [{ pageIndex: 0, remoteUrl: 'https://uploads.mangadex.org/legacy-0.jpg' }],
      verifyCachedBlobs: true,
    });

    expect(outcome).toMatchObject({ cachedPages: 0, fetchedPages: 1, failedPages: 0 });
    expect(calls.fetch()).toBe(1);
    expect(await listCachedChapterPageIndexes(db, { ...CHAPTER, adapter })).toEqual([0]);
    const entries = await listCacheEntriesForManga(db, CHAPTER.providerId, CHAPTER.mangaId);
    expect(entries[0]?.mimeType).toBe('image/jpeg');
  });

  it('Given a legacy unsupported row whose source still serves JXL, When verified prefetch runs, Then it fails typed and stays uncounted', async () => {
    const { db } = await createSqlJsHarness();
    const { adapter } = createPageAdapter();
    adapter.network.fetchBytes = async () =>
      ok({ data: copyBuffer(RAW_JXL), mimeType: 'image/jxl' });
    await seedLegacyRow(db, adapter, {
      recordedMimeType: 'image/jxl',
      blobMimeType: 'image/jxl',
      bytes: RAW_JXL,
    });

    const outcome = await prefetchChapterPages({
      db,
      adapter,
      ...CHAPTER,
      pages: [{ pageIndex: 0, remoteUrl: 'https://uploads.mangadex.org/legacy-0.jpg' }],
      verifyCachedBlobs: true,
    });

    expect(outcome).toMatchObject({
      fetchedPages: 0,
      failedPages: 1,
      failures: [{ pageIndex: 0, code: 'unsupported-format' }],
    });
    expect(await listCachedChapterPageIndexes(db, { ...CHAPTER, adapter })).toEqual([]);
  });

  it('Given a lying-metadata web row with JXL bytes, When listing with the adapter, Then it is excluded and verified prefetch re-fetches and replaces it', async () => {
    const { db } = await createSqlJsHarness();
    const { adapter, calls } = createPageAdapter();
    await seedLegacyRow(db, adapter, {
      recordedMimeType: 'image/jpeg',
      blobMimeType: 'image/jpeg',
      bytes: RAW_JXL,
    });

    // Without an adapter the listing is only a metadata hint.
    expect(await listCachedChapterPageIndexes(db, CHAPTER)).toEqual([0]);
    expect(await listCachedChapterPageIndexes(db, { ...CHAPTER, adapter })).toEqual([]);

    const outcome = await prefetchChapterPages({
      db,
      adapter,
      ...CHAPTER,
      pages: [{ pageIndex: 0, remoteUrl: 'https://uploads.mangadex.org/legacy-0.jpg' }],
      verifyCachedBlobs: true,
    });

    expect(outcome).toMatchObject({ cachedPages: 0, fetchedPages: 1, failedPages: 0 });
    expect(calls.fetch()).toBe(1);
    expect(await listCachedChapterPageIndexes(db, { ...CHAPTER, adapter })).toEqual([0]);
    const entries = await listCacheEntriesForManga(db, CHAPTER.providerId, CHAPTER.mangaId);
    expect(entries[0]?.mimeType).toBe('image/jpeg');
  });

  it('Given a lying-metadata desktop row whose serve gate refuses, When listing with the adapter, Then it is excluded and verified prefetch re-fetches', async () => {
    const { db } = await createSqlJsHarness();
    const { adapter } = createPageAdapter();
    let refused = true;
    adapter.blobStorage.resolveUrl = async () =>
      refused
        ? err({
            code: 'image.mime-mismatch',
            message: "This image doesn't match the type its source declared.",
            details: { format: 'jxl', declaredMimeType: 'image/jpeg' },
          })
        : ok('page://store/replaced');
    await seedLegacyRow(db, adapter, {
      recordedMimeType: 'image/jpeg',
      blobMimeType: 'image/jpeg',
      bytes: RAW_JXL,
    });

    expect(await listCachedChapterPageIndexes(db, { ...CHAPTER, adapter })).toEqual([]);
    const outcome = await prefetchChapterPages({
      db,
      adapter,
      ...CHAPTER,
      pages: [{ pageIndex: 0, remoteUrl: 'https://uploads.mangadex.org/legacy-0.jpg' }],
      verifyCachedBlobs: true,
    });
    expect(outcome).toMatchObject({ cachedPages: 0, fetchedPages: 1, failedPages: 0 });
    refused = false;
    expect(await listCachedChapterPageIndexes(db, { ...CHAPTER, adapter })).toEqual([0]);
  });

  it('Given a lying-metadata desktop row whose source still lies, When resolving after re-fetch, Then the serve gate still refuses typed', async () => {
    const { db } = await createSqlJsHarness();
    const base = createPageAdapter();
    base.adapter.network.fetchBytes = async () =>
      ok({ data: copyBuffer(RAW_JXL), mimeType: 'image/jpeg' });
    const adapter = {
      ...base.adapter,
      blobStorage: {
        ...base.adapter.blobStorage,
        resolveUrl: async () => ({
          ok: false as const,
          error: {
            code: 'image.mime-mismatch',
            message: "This image doesn't match the type its source declared.",
            details: { format: 'jxl', declaredMimeType: 'image/jpeg' },
          },
        }),
      },
    } as unknown as PlatformAdapter;
    await seedLegacyRow(db, base.adapter, {
      recordedMimeType: 'image/jpeg',
      blobMimeType: 'image/jpeg',
      bytes: RAW_JXL,
    });

    const outcome = await prefetchChapterPages({
      db,
      adapter,
      ...CHAPTER,
      pages: [{ pageIndex: 0, remoteUrl: 'https://uploads.mangadex.org/legacy-0.jpg' }],
      verifyCachedBlobs: true,
    });
    expect(outcome).toMatchObject({
      fetchedPages: 0,
      failedPages: 1,
      failures: [{ pageIndex: 0, code: 'mime-mismatch' }],
    });
    const resolved = await resolvePageObjectUrlOutcome({
      db,
      adapter,
      ...CHAPTER,
      pageIndex: 0,
      remoteUrl: 'https://uploads.mangadex.org/legacy-0.jpg',
    });
    expect(resolved).toMatchObject({
      kind: 'failed',
      failure: { code: 'mime-mismatch', format: 'jxl' },
    });
  });
});

describe('expired page locator refresh', () => {
  const OLD_URL = 'https://old.example/0.jpg';
  const NEW_URL = 'https://new.example/0.jpg';
  const EXPIRED = new Date(Date.now() - 60_000).toISOString();
  const FRESH = new Date(Date.now() + 600_000).toISOString();
  const PAGE_ID = toChapterPageId('stable-page-0');
  const CHAPTER_ID = toChapterId('chapter-locator');

  async function seedExpiredPage(expiresAt = EXPIRED) {
    const { db } = await createSqlJsHarness();
    const created = await createMangaIdentityWithInitialMapping(db, {
      canonicalTitle: 'Locator cache',
      status: 'ongoing',
      contentRating: 'safe',
      providerId: toProviderId('prov-l'),
      providerMangaId: 'locator-cache-1',
    });
    if (!created.ok) throw new Error(created.error.message);
    const mapped = await upsertChapterWithPages(db, {
      chapterId: CHAPTER_ID,
      mangaId: created.value.mangaId,
      providerMappingId: created.value.mappingId,
      providerId: 'prov-l',
      providerChapterId: 'release-locator',
      releaseId: 'release-locator',
      title: 'Chapter 1',
      index: 1,
      pages: [
        {
          id: PAGE_ID,
          index: 0,
          image: { url: OLD_URL, locatorExpiresAt: expiresAt, width: 800, height: 1200 },
        },
      ],
    });
    if (!mapped.ok) throw new Error(mapped.error.message);
    const base = createPageAdapter();
    const fetchedUrls: string[] = [];
    base.adapter.network.fetchBytes = async (url: string) => {
      fetchedUrls.push(url);
      return ok({ data: jpegBytes(), mimeType: 'image/jpeg' });
    };
    return {
      db,
      adapter: base.adapter,
      calls: base.calls,
      fetchedUrls,
      providerId: 'prov-l',
      mangaId: created.value.mangaId,
      chapterId: CHAPTER_ID,
    };
  }

  it('Given an expired locator, When resolving, Then one refresh updates the stable row, gated bytes are stored and served', async () => {
    const seeded = await seedExpiredPage();
    const refresh = vi.fn<
      (input: {
        pageIndex: number;
        staleUrl: string;
      }) => Promise<ReturnType<typeof ok<{ url: string; locatorExpiresAt: string }>>>
    >(async (input) => {
      const replaced = await replaceChapterPageLocators(seeded.db, seeded.chapterId, [
        {
          pageIndex: input.pageIndex,
          pageId: PAGE_ID,
          url: NEW_URL,
          locatorExpiresAt: FRESH,
        },
      ]);
      if (!replaced.ok) throw new Error(replaced.error.message);
      return ok({ url: NEW_URL, locatorExpiresAt: FRESH });
    });

    const outcome = await resolvePageObjectUrlOutcome({
      db: seeded.db,
      adapter: seeded.adapter,
      providerId: seeded.providerId,
      mangaId: seeded.mangaId,
      chapterId: seeded.chapterId,
      pageIndex: 0,
      remoteUrl: OLD_URL,
      refreshPageLocator: createPageLocatorRefreshSession(refresh),
    });

    expect(outcome).toMatchObject({ kind: 'resolved', result: { fromCache: false } });
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(refresh.mock.calls[0]?.[0]).toMatchObject({
      pageIndex: 0,
      staleUrl: OLD_URL,
      providerId: 'prov-l',
      chapterId: CHAPTER_ID,
    });
    expect(seeded.fetchedUrls).toEqual([NEW_URL]);
    const storedLocator = await getChapterPageLocator(seeded.db, seeded.chapterId, 0);
    expect(storedLocator).toEqual({
      pageId: PAGE_ID,
      pageIndex: 0,
      url: NEW_URL,
      locatorExpiresAt: FRESH,
    });
    const entries = await listCacheEntriesForManga(seeded.db, 'prov-l', seeded.mangaId);
    expect(entries).toHaveLength(1);
    expect(entries[0]?.sourceUrl).toBe(NEW_URL);

    // Once the page bytes are cached, a stale locator never re-resolves.
    await replaceChapterPageLocators(seeded.db, seeded.chapterId, [
      { pageIndex: 0, pageId: PAGE_ID, url: NEW_URL, locatorExpiresAt: EXPIRED },
    ]);
    const cached = await resolvePageObjectUrlOutcome({
      db: seeded.db,
      adapter: seeded.adapter,
      providerId: seeded.providerId,
      mangaId: seeded.mangaId,
      chapterId: seeded.chapterId,
      pageIndex: 0,
      remoteUrl: OLD_URL,
      refreshPageLocator: createPageLocatorRefreshSession(refresh),
    });
    expect(cached).toMatchObject({ kind: 'resolved', result: { fromCache: true } });
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(seeded.fetchedUrls).toEqual([NEW_URL]);
  });

  it('Given an expired locator whose refresh fails, Then no stale URL is fetched and the typed page failure surfaces', async () => {
    const seeded = await seedExpiredPage();
    const refresh = vi.fn<PageLocatorRefreshHandler>(async () =>
      err({ code: 'extensions.recipe.rpc.stale', message: 'This recipe was replaced.' }),
    );
    const outcome = await resolvePageObjectUrlOutcome({
      db: seeded.db,
      adapter: seeded.adapter,
      providerId: seeded.providerId,
      mangaId: seeded.mangaId,
      chapterId: seeded.chapterId,
      pageIndex: 0,
      remoteUrl: OLD_URL,
      refreshPageLocator: refresh,
    });
    expect(outcome).toMatchObject({ kind: 'failed', failure: { code: 'network' } });
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(seeded.fetchedUrls).toEqual([]);
  });

  it('Given refreshed bytes fail the S14c image gate, Then they are refused typed and never stored', async () => {
    const seeded = await seedExpiredPage();
    seeded.adapter.network.fetchBytes = async () =>
      ok({ data: new Uint8Array([0xff, 0x0a, 0x00, 0x01]).buffer, mimeType: 'image/jpeg' });
    const refresh = vi.fn<PageLocatorRefreshHandler>(async () =>
      ok({ url: NEW_URL, locatorExpiresAt: FRESH }),
    );
    const outcome = await resolvePageObjectUrlOutcome({
      db: seeded.db,
      adapter: seeded.adapter,
      providerId: seeded.providerId,
      mangaId: seeded.mangaId,
      chapterId: seeded.chapterId,
      pageIndex: 0,
      remoteUrl: OLD_URL,
      refreshPageLocator: refresh,
    });
    expect(outcome).toMatchObject({
      kind: 'failed',
      failure: { code: 'mime-mismatch', format: 'jxl' },
    });
    expect(seeded.calls.put()).toBe(0);
    expect(await listCacheEntriesForManga(seeded.db, 'prov-l', seeded.mangaId)).toEqual([]);
  });

  it('Given an expired locator and no reader-session handler, Then the stale URL is tried once without a refresh loop', async () => {
    const seeded = await seedExpiredPage();
    const outcome = await resolvePageObjectUrlOutcome({
      db: seeded.db,
      adapter: seeded.adapter,
      providerId: seeded.providerId,
      mangaId: seeded.mangaId,
      chapterId: seeded.chapterId,
      pageIndex: 0,
      remoteUrl: OLD_URL,
    });
    expect(outcome).toMatchObject({ kind: 'resolved' });
    expect(seeded.fetchedUrls).toEqual([OLD_URL]);
  });

  it('Given an expired locator whose refresh returns a referer, Then the fetched page carries it', async () => {
    const seeded = await seedExpiredPage();
    const seen: Array<{ providerId?: string; referer?: string } | undefined> = [];
    const originalFetch = seeded.adapter.network.fetchBytes.bind(seeded.adapter.network);
    seeded.adapter.network.fetchBytes = async (url, options) => {
      seen.push(options);
      return originalFetch(url, options);
    };
    const refresh = vi.fn<PageLocatorRefreshHandler>(async () =>
      ok({
        url: NEW_URL,
        referer: 'https://www.mangagoku.com/',
        locatorExpiresAt: FRESH,
      }),
    );
    const outcome = await resolvePageObjectUrlOutcome({
      db: seeded.db,
      adapter: seeded.adapter,
      providerId: seeded.providerId,
      mangaId: seeded.mangaId,
      chapterId: seeded.chapterId,
      pageIndex: 0,
      remoteUrl: OLD_URL,
      refreshPageLocator: createPageLocatorRefreshSession(refresh),
    });
    expect(outcome).toMatchObject({ kind: 'resolved', result: { fromCache: false } });
    expect(seen).toEqual([
      { providerId: 'prov-l', referer: 'https://www.mangagoku.com/', operation: 'page' },
    ]);
  });

  it('Given prefetch of an expired locator, Then the refresh URL is fetched and cached through the same gate', async () => {
    const seeded = await seedExpiredPage();
    const refresh = vi.fn<PageLocatorRefreshHandler>(async () =>
      ok({ url: NEW_URL, locatorExpiresAt: FRESH }),
    );
    const outcome = await prefetchChapterPages({
      db: seeded.db,
      adapter: seeded.adapter,
      providerId: seeded.providerId,
      mangaId: seeded.mangaId,
      chapterId: seeded.chapterId,
      pages: [{ pageIndex: 0, remoteUrl: OLD_URL }],
      refreshPageLocator: createPageLocatorRefreshSession(refresh),
    });
    expect(outcome).toMatchObject({ fetchedPages: 1, failedPages: 0 });
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(seeded.fetchedUrls).toEqual([NEW_URL]);
  });
});

describe('a page that comes on screen while the chapter loads in the background', () => {
  /** One download at a time; the first one is held until `release`. */
  async function crowdedChapter() {
    const { db } = await createSqlJsHarness();
    configureByteFetchScheduler({ minSpacingMs: 0, maxConcurrentPerHost: 1 });
    const base = createPageAdapter();
    const asked: string[] = [];
    let release!: () => void;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    const adapter: PlatformAdapter = {
      ...base.adapter,
      network: {
        fetchBytes: async (url) => {
          asked.push(new URL(url).pathname);
          if (asked.length === 1) await held;
          return ok({ data: jpegBytes(), mimeType: 'image/jpeg' });
        },
      },
    };
    const page = (pageIndex: number) => ({
      pageIndex,
      remoteUrl: `https://pages.test/${pageIndex}`,
    });
    return { db, adapter, asked, release, page };
  }

  it('Then it goes to the front, and the page turn that cancels the background work does not cancel it', async () => {
    const { db, adapter, asked, release, page } = await crowdedChapter();
    const turn = new AbortController();
    const sweep = prefetchChapterPages({
      db,
      adapter,
      ...CHAPTER,
      pages: [0, 1, 2, 3].map(page),
      signal: turn.signal,
    });
    await vi.waitFor(() => expect(asked).toEqual(['/0']));

    const visible = resolvePageObjectUrlOutcome({ db, adapter, ...CHAPTER, ...page(3) });
    await new Promise((resolve) => setTimeout(resolve, 20));
    turn.abort();
    release();

    expect((await visible).kind).toBe('resolved');
    await sweep;
    expect(asked).toEqual(['/0', '/3']);
  });

  it('Then a download of the chapter still gets that page, with one request for it', async () => {
    const { db, adapter, asked, release, page } = await crowdedChapter();
    const download = prefetchChapterPages({
      db,
      adapter,
      ...CHAPTER,
      pages: [0, 1, 2, 3].map(page),
    });
    await vi.waitFor(() => expect(asked).toEqual(['/0']));
    const visible = resolvePageObjectUrlOutcome({ db, adapter, ...CHAPTER, ...page(3) });
    await new Promise((resolve) => setTimeout(resolve, 20));
    release();

    expect((await visible).kind).toBe('resolved');
    expect(await download).toMatchObject({ fetchedPages: 4, failedPages: 0 });
    expect(asked).toEqual(['/0', '/3', '/1', '/2']);
  });
});

// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  err,
  ok,
  type AppResult,
  toChapterId,
  toChapterPageId,
  toMangaId,
  toProviderId,
} from '@app/shared';
import { platformStorageFull } from '@app/platform';
import {
  configureByteFetchScheduler,
  listCachedChapterPageIndexes,
  prefetchChapterPages,
  resetByteFetchScheduler,
  CACHE_RETENTION_DOWNLOAD,
} from '@app/cache';
import type { PlatformAdapter } from '@app/platform';
import type { Chapter } from '@app/shared';
import {
  createSqlJsHarness,
  getDownload,
  listDownloads,
  summarizeCacheStorage,
  upsertDownload,
} from '@/data/testing';

import {
  createDownloadEngine,
  DOWNLOAD_SELECTION_POLICY,
  type DownloadChapterSource,
} from '../download-engine.js';

const MANGA_ID = toMangaId('manga-1');
const CHAPTER_ID = toChapterId('chapter-1');
const PROVIDER_ID = toProviderId('mangadex');

function chapter(pageCount: number): Chapter {
  return {
    id: CHAPTER_ID,
    mangaId: MANGA_ID,
    providerId: PROVIDER_ID,
    title: 'Chapter 1',
    index: 1,
    pages: Array.from({ length: pageCount }, (_value, index) => ({
      id: toChapterPageId(`page-${index}`),
      index,
      image: { url: `https://example.com/pages/${index}.jpg` },
    })),
  };
}

interface AdapterOptions {
  readonly failPutAt?: number;
  readonly failFetchFor?: (url: string) => boolean;
  readonly rateLimitFetchFor?: (url: string) => boolean;
  readonly onFetch?: (url: string) => void;
  readonly gateFetches?: () => { readonly wait: Promise<void>; readonly release: () => void };
}

function createAdapter(options: AdapterOptions = {}): {
  adapter: PlatformAdapter;
  fetches: () => number;
  peakFetches: () => number;
  bytes: () => number;
  blobs: () => number;
} {
  const blobs = new Map<string, ArrayBuffer>();
  let fetches = 0;
  let puts = 0;
  let inFlight = 0;
  let peak = 0;
  let bytes = 0;
  const gate = options.gateFetches?.();

  return {
    adapter: {
      blobStorage: {
        put: async (key: string, data: ArrayBuffer) => {
          puts += 1;
          if (options.failPutAt !== undefined && puts === options.failPutAt) {
            return {
              ok: false as const,
              error: platformStorageFull('This device is out of storage.'),
            };
          }
          blobs.set(key, data);
          bytes += data.byteLength;
          return ok(undefined);
        },
        get: async (key: string) => {
          const data = blobs.get(key);
          return ok(data === undefined ? undefined : { data, mimeType: 'image/jpeg' });
        },
        delete: async (key: string) => {
          const data = blobs.get(key);
          if (data !== undefined) bytes -= data.byteLength;
          blobs.delete(key);
          return ok(undefined);
        },
        listKeys: async () => ok([...blobs.keys()]),
        createObjectUrl: async () => ok('blob:page'),
        revokeObjectUrl: async () => ok(undefined),
      },
      providerNetwork: {},
      network: {
        fetchBytes: async (
          url: string,
        ): Promise<AppResult<{ data: ArrayBuffer; mimeType: string }>> => {
          fetches += 1;
          inFlight += 1;
          peak = Math.max(peak, inFlight);
          options.onFetch?.(url);
          try {
            if (gate !== undefined) await gate.wait;
            await new Promise((resolve) => setTimeout(resolve, 0));
            if (options.rateLimitFetchFor?.(url) === true) {
              return err({
                code: 'platform.gateway-refused',
                message: 'The shared gateway is busy or at its limit.',
                details: { status: 429, retryAfterMs: 5_000 },
              });
            }
            if (options.failFetchFor?.(url) === true) {
              return { ok: false as const, error: { code: 'network.failed', message: 'offline' } };
            }
            return ok({ data: new Uint8Array([0xff, 0xd8, 0xff]).buffer, mimeType: 'image/jpeg' });
          } finally {
            inFlight -= 1;
          }
        },
      },
    } as unknown as PlatformAdapter,
    fetches: () => fetches,
    peakFetches: () => peak,
    bytes: () => bytes,
    blobs: () => blobs.size,
  };
}

function engineFor(
  db: Parameters<typeof getDownload>[0],
  adapter: PlatformAdapter,
  source: DownloadChapterSource,
  overrides: {
    readonly onStorageFull?: (row: { chapterId: string; status: string }, title?: string) => void;
  } = {},
) {
  const onChanged = vi.fn<() => void>();
  const onStorageFull = vi.fn<(row: { chapterId: string; status: string }, title?: string) => void>(
    overrides.onStorageFull ?? (() => {}),
  );
  const engine = createDownloadEngine({
    db,
    adapter,
    readChapter: async () => source,
    loadChapter: async () => source,
    onChanged,
    onStorageFull,
  });
  return { engine, onChanged, onStorageFull };
}

async function waitForStatus(db: Parameters<typeof getDownload>[0], status: string): Promise<void> {
  await vi.waitFor(
    async () => {
      expect((await getDownload(db, CHAPTER_ID))?.status).toBe(status);
    },
    { timeout: 5_000, interval: 10 },
  );
}

beforeEach(() => {
  resetByteFetchScheduler();
  configureByteFetchScheduler({ minSpacingMs: 0 });
});

afterEach(() => {
  resetByteFetchScheduler();
});

describe('download selection policy', () => {
  it('keeps explicit downloads continuing and stored when content selection changes', async () => {
    expect(DOWNLOAD_SELECTION_POLICY).toEqual({
      cancelInFlight: false,
      skipQueued: false,
      removeStored: false,
      continueExcluded: true,
    });
    const { db } = await createSqlJsHarness();
    const { gate, store } = gatedAdapter();
    const source = sourceFor(CHAPTER_ID, 3);
    const engine = createDownloadEngine({
      db,
      adapter: store.adapter,
      readChapter: async () => source,
      loadChapter: async () => source,
    });
    await engine.enqueue(CHAPTER_ID);
    await vi.waitFor(() => expect(store.fetches()).toBeGreaterThan(0));
    // A content-selection change is external to the explicit queue; the
    // in-flight job must finish and its stored row must remain.
    gate.release();
    await waitForStatus(db, 'complete');
    expect((await getDownload(db, CHAPTER_ID))?.status).toBe('complete');
    expect(store.fetches()).toBe(3);
  });
});

describe('download engine', () => {
  it('Given a chapter, When downloaded, Then every page is stored with the download retention and progress is complete', async () => {
    const { db } = await createSqlJsHarness();
    const store = createAdapter();
    const source = { chapter: chapter(6), providerId: PROVIDER_ID };
    const { engine, onChanged } = engineFor(db, store.adapter, source);

    await engine.enqueue(CHAPTER_ID);
    await waitForStatus(db, 'complete');

    const row = await getDownload(db, CHAPTER_ID);
    expect(row).toMatchObject({
      status: 'complete',
      pageCount: 6,
      completedPages: 6,
      failedPageIndexes: [],
      attempts: 1,
    });
    expect(row?.completedAt).toBeDefined();
    expect(
      await listCachedChapterPageIndexes(db, {
        providerId: 'mangadex',
        mangaId: 'manga-1',
        chapterId: 'chapter-1',
      }),
    ).toEqual([0, 1, 2, 3, 4, 5]);
    expect(onChanged).toHaveBeenCalled();
    // The list is told at enqueue (queued), at start (downloading) and at finish
    // (complete); the start notification is what lets the initiating screen show n/m.
    expect(onChanged.mock.calls.length).toBeGreaterThanOrEqual(3);
    // A repeated enqueue while nothing is wrong is a no-op.
    await engine.enqueue(CHAPTER_ID);
    expect((await getDownload(db, CHAPTER_ID))?.status).toBe('complete');
    expect(store.fetches()).toBe(6);
  });

  it('Given pages already stored and a downloading row, When the app reopens, Then only the missing pages are fetched', async () => {
    const { db } = await createSqlJsHarness();
    const store = createAdapter();
    const source = { chapter: chapter(10), providerId: PROVIDER_ID };
    await prefetchChapterPages({
      db,
      adapter: store.adapter,
      providerId: 'mangadex',
      mangaId: 'manga-1',
      chapterId: 'chapter-1',
      pages: chapter(10)
        .pages.slice(0, 4)
        .map((page) => ({
          pageIndex: page.index,
          remoteUrl: page.image.url,
        })),
      retention: CACHE_RETENTION_DOWNLOAD,
    });
    await upsertDownload(db, {
      chapterId: CHAPTER_ID,
      mangaId: MANGA_ID,
      providerId: PROVIDER_ID,
      status: 'downloading',
      pageCount: 10,
      completedPages: 4,
      attempts: 1,
      startedAt: '2026-01-01T00:00:00.000Z',
    });
    const before = store.fetches();
    const { engine } = engineFor(db, store.adapter, source);
    engine.start();
    await waitForStatus(db, 'complete');

    expect(store.fetches() - before).toBe(6);
    expect((await getDownload(db, CHAPTER_ID))?.completedPages).toBe(10);
    expect((await getDownload(db, CHAPTER_ID))?.attempts).toBe(2);
  });

  it('Given one page keeps failing, When attempts run out, Then it is recorded and the rest is kept', async () => {
    const { db } = await createSqlJsHarness();
    const store = createAdapter({ failFetchFor: (url) => url.endsWith('/2.jpg') });
    const source = { chapter: chapter(6), providerId: PROVIDER_ID };
    const { engine } = engineFor(db, store.adapter, source);

    await engine.enqueue(CHAPTER_ID);
    await waitForStatus(db, 'partial');

    const row = await getDownload(db, CHAPTER_ID);
    expect(row).toMatchObject({
      status: 'partial',
      pageCount: 6,
      completedPages: 5,
      failedPageIndexes: [2],
      lastErrorCode: 'network',
    });
    expect(
      await listCachedChapterPageIndexes(db, {
        providerId: 'mangadex',
        mangaId: 'manga-1',
        chapterId: 'chapter-1',
      }),
    ).toEqual([0, 1, 3, 4, 5]);
  });

  it('Given a partial download and a recovered provider, When retried, Then it keeps what it had and finishes', async () => {
    const { db } = await createSqlJsHarness();
    let fail = true;
    const store = createAdapter({ failFetchFor: (url) => fail && url.endsWith('/2.jpg') });
    const source = { chapter: chapter(6), providerId: PROVIDER_ID };
    const { engine } = engineFor(db, store.adapter, source);
    await engine.enqueue(CHAPTER_ID);
    await waitForStatus(db, 'partial');

    fail = false;
    const before = store.fetches();
    await engine.retry(CHAPTER_ID);
    await waitForStatus(db, 'complete');

    // Only the missing page was fetched on the retry.
    expect(store.fetches() - before).toBe(1);
    expect((await getDownload(db, CHAPTER_ID))?.failedPageIndexes).toEqual([]);
  });

  it('Given a running download, When the user cancels, Then it stops and keeps the pages already saved', async () => {
    const { db } = await createSqlJsHarness();
    let release!: () => void;
    const gate = {
      wait: new Promise<void>((resolve) => (release = resolve)),
      release: () => release(),
    };
    const store = createAdapter({ gateFetches: () => gate });
    const source = { chapter: chapter(12), providerId: PROVIDER_ID };
    const { engine } = engineFor(db, store.adapter, source);

    await engine.enqueue(CHAPTER_ID);
    await vi.waitFor(() => expect(store.fetches()).toBeGreaterThan(0));
    const cancelling = engine.cancel(CHAPTER_ID);
    release();
    await cancelling;

    expect((await getDownload(db, CHAPTER_ID))?.status).toBe('cancelled');
    expect((await getDownload(db, CHAPTER_ID))?.lastErrorCode).toBe('user-cancelled');
    // Nothing was requested past the pages that were already in flight.
    expect(store.fetches()).toBeLessThan(12);
  });

  it('Given a cancel while the provider page list is loading, When it returns, Then the cancel is not overwritten', async () => {
    const { db } = await createSqlJsHarness();
    const store = createAdapter();
    const source = { chapter: chapter(6), providerId: PROVIDER_ID };
    let started = false;
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const engine = createDownloadEngine({
      db,
      adapter: store.adapter,
      readChapter: async () => source,
      loadChapter: async () => {
        started = true;
        await gate;
        return source;
      },
    });

    await engine.enqueue(CHAPTER_ID);
    await vi.waitFor(() => expect(started).toBe(true));
    const cancelling = engine.cancel(CHAPTER_ID);
    release();
    await cancelling;

    expect((await getDownload(db, CHAPTER_ID))?.status).toBe('cancelled');
    expect(
      await listCachedChapterPageIndexes(db, {
        providerId: 'mangadex',
        mangaId: 'manga-1',
        chapterId: 'chapter-1',
      }),
    ).toEqual([]);
    expect(store.fetches()).toBe(0);
  });

  it('Given a full disk, When a page save fails, Then the download is failed with a storage code and every saved page is kept', async () => {
    const { db } = await createSqlJsHarness();
    const store = createAdapter({ failPutAt: 2 });
    const source = { chapter: chapter(12), providerId: PROVIDER_ID };
    const { engine, onStorageFull } = engineFor(db, store.adapter, source);

    await engine.enqueue(CHAPTER_ID);
    await waitForStatus(db, 'failed');

    const row = await getDownload(db, CHAPTER_ID);
    expect(row).toMatchObject({ status: 'failed', lastErrorCode: 'storage-full' });
    expect(row?.completedPages).toBeGreaterThan(0);
    expect(row?.completedPages).toBeLessThan(12);
    expect(row?.failedPageIndexes).toHaveLength(12 - (row?.completedPages ?? 0));
    expect(onStorageFull).toHaveBeenCalledWith(
      expect.objectContaining({
        chapterId: CHAPTER_ID,
        status: 'failed',
        lastErrorCode: 'storage-full',
      }),
      'Chapter 1',
    );
    expect(
      await listCachedChapterPageIndexes(db, {
        providerId: 'mangadex',
        mangaId: 'manga-1',
        chapterId: 'chapter-1',
      }),
    ).toHaveLength(row?.completedPages ?? 0);
  });

  it('Given a downloaded chapter, When removed, Then its pages, blobs and row are gone and the bytes are reported', async () => {
    const { db } = await createSqlJsHarness();
    const store = createAdapter();
    const source = { chapter: chapter(6), providerId: PROVIDER_ID };
    const { engine } = engineFor(db, store.adapter, source);
    await engine.enqueue(CHAPTER_ID);
    await waitForStatus(db, 'complete');

    expect(await engine.remove(CHAPTER_ID)).toEqual({ removedPages: 6, removedBytes: 18 });

    expect(await getDownload(db, CHAPTER_ID)).toBeUndefined();
    expect(await listDownloads(db)).toEqual([]);
    expect(
      await listCachedChapterPageIndexes(db, {
        providerId: 'mangadex',
        mangaId: 'manga-1',
        chapterId: 'chapter-1',
      }),
    ).toEqual([]);
    expect(store.blobs()).toBe(0);
    expect((await summarizeCacheStorage(db)).totalCount).toBe(0);
  });

  it('Given a long chapter, When downloading, Then page fetches stay bounded', async () => {
    const { db } = await createSqlJsHarness();
    const store = createAdapter();
    const source = { chapter: chapter(16), providerId: PROVIDER_ID };
    const { engine } = engineFor(db, store.adapter, source);
    await engine.enqueue(CHAPTER_ID);
    await waitForStatus(db, 'complete');
    expect(store.peakFetches()).toBeLessThanOrEqual(4);
  });

  it('Given a rate-limited provider, When downloading, Then retry passes stop instead of re-fetching the parked host', async () => {
    const { db } = await createSqlJsHarness();
    const store = createAdapter({ rateLimitFetchFor: () => true });
    const source = { chapter: chapter(6), providerId: PROVIDER_ID };
    const { engine } = engineFor(db, store.adapter, source);

    await engine.enqueue(CHAPTER_ID);
    await waitForStatus(db, 'failed');

    const row = await getDownload(db, CHAPTER_ID);
    expect(row).toMatchObject({ status: 'failed', lastErrorCode: 'network' });
    // One prefetch sweep: at most the four in-flight workers, never three passes.
    expect(store.fetches()).toBeLessThanOrEqual(4);
  });

  it('Given a transient page failure, When passes retry, Then each retry waits before fetching again', async () => {
    const { db } = await createSqlJsHarness();
    const attemptsAt: number[] = [];
    const store = createAdapter({
      failFetchFor: (url) => url.endsWith('/2.jpg'),
      onFetch: (url) => {
        if (url.endsWith('/2.jpg')) attemptsAt.push(Date.now());
      },
    });
    const source = { chapter: chapter(4), providerId: PROVIDER_ID };
    const { engine } = engineFor(db, store.adapter, source);

    await engine.enqueue(CHAPTER_ID);
    await waitForStatus(db, 'partial');

    expect(attemptsAt).toHaveLength(3);
    expect(attemptsAt[1]! - attemptsAt[0]!).toBeGreaterThanOrEqual(250);
    expect(attemptsAt[2]! - attemptsAt[1]!).toBeGreaterThanOrEqual(500);
  });
});

const CHAPTER_2_ID = toChapterId('chapter-2');

function chapterFor(
  id: typeof CHAPTER_ID,
  pageCount: number,
  overrides: Partial<Chapter> = {},
): Chapter {
  return { ...chapter(pageCount), id, title: `Title ${id}`, ...overrides };
}

function sourceFor(id: typeof CHAPTER_ID, pageCount: number, overrides: Partial<Chapter> = {}) {
  return { chapter: chapterFor(id, pageCount, overrides), providerId: PROVIDER_ID };
}

async function waitForChapterStatus(
  db: Parameters<typeof getDownload>[0],
  chapterId: typeof CHAPTER_ID,
  status: string,
): Promise<void> {
  await vi.waitFor(
    async () => {
      expect((await getDownload(db, chapterId))?.status).toBe(status);
    },
    { timeout: 5_000, interval: 10 },
  );
}

function gatedAdapter() {
  let release!: () => void;
  const gate = {
    wait: new Promise<void>((resolve) => (release = resolve)),
    release: () => release(),
  };
  return { gate, store: createAdapter({ gateFetches: () => gate }) };
}

describe('download engine queue guards', () => {
  it('Given an unknown chapter, When enqueueing, Then it rejects and stores nothing', async () => {
    const { db } = await createSqlJsHarness();
    const store = createAdapter();
    const engine = createDownloadEngine({
      db,
      adapter: store.adapter,
      readChapter: async () => undefined,
      loadChapter: async () => undefined,
    });

    await expect(engine.enqueue(CHAPTER_ID)).rejects.toThrow('Chapter not found.');
    expect(await getDownload(db, CHAPTER_ID)).toBeUndefined();
  });

  it('Given a chapter with no provider anywhere, When enqueueing, Then it rejects with the no-provider message', async () => {
    const { db } = await createSqlJsHarness();
    const store = createAdapter();
    const bare = { chapter: chapterFor(CHAPTER_ID, 3, { providerId: undefined }), providerId: '' };
    const engine = createDownloadEngine({
      db,
      adapter: store.adapter,
      readChapter: async () => bare,
      loadChapter: async () => bare,
    });

    await expect(engine.enqueue(CHAPTER_ID)).rejects.toThrow(
      'This chapter has no provider to download from.',
    );
    expect(await getDownload(db, CHAPTER_ID)).toBeUndefined();
  });

  it('Given a chapter whose own providerId is blank, When enqueueing, Then the source provider is used', async () => {
    const { db } = await createSqlJsHarness();
    const store = createAdapter();
    const source = sourceFor(CHAPTER_ID, 3, { providerId: '' as never });
    const { engine } = engineFor(db, store.adapter, source);

    await engine.enqueue(CHAPTER_ID);
    await waitForStatus(db, 'complete');

    expect((await getDownload(db, CHAPTER_ID))?.providerId).toBe('mangadex');
    expect(store.fetches()).toBe(3);
  });

  it('Given the same chapter enqueued twice while downloading, Then it runs once', async () => {
    const { db } = await createSqlJsHarness();
    const { gate, store } = gatedAdapter();
    const { engine } = engineFor(db, store.adapter, sourceFor(CHAPTER_ID, 6));

    await engine.enqueue(CHAPTER_ID);
    await vi.waitFor(() => expect(store.fetches()).toBeGreaterThan(0));
    await engine.enqueue(CHAPTER_ID);
    gate.release();
    await waitForStatus(db, 'complete');

    expect((await getDownload(db, CHAPTER_ID))?.attempts).toBe(1);
    expect(store.fetches()).toBe(6);
  });

  it('Given a completed download, When retried, Then attempts increment but cached pages are not refetched', async () => {
    const { db } = await createSqlJsHarness();
    const store = createAdapter();
    const { engine } = engineFor(db, store.adapter, sourceFor(CHAPTER_ID, 4));
    await engine.enqueue(CHAPTER_ID);
    await waitForStatus(db, 'complete');
    expect(store.fetches()).toBe(4);

    await engine.retry(CHAPTER_ID);
    await vi.waitFor(
      async () => {
        expect((await getDownload(db, CHAPTER_ID))?.attempts).toBe(2);
      },
      { timeout: 5_000, interval: 10 },
    );

    expect((await getDownload(db, CHAPTER_ID))?.status).toBe('complete');
    expect(store.fetches()).toBe(4);
  });

  it('Given an unknown chapter, When cancelling, Then it resolves without side effects', async () => {
    const { db } = await createSqlJsHarness();
    const onChanged = vi.fn<() => void>();
    const engine = createDownloadEngine({
      db,
      adapter: createAdapter().adapter,
      readChapter: async () => undefined,
      loadChapter: async () => undefined,
      onChanged,
    });

    await expect(engine.cancel(CHAPTER_ID)).resolves.toBeUndefined();
    expect(onChanged).not.toHaveBeenCalled();
  });

  it('Given an unknown chapter, When removing, Then zero pages and bytes are reported', async () => {
    const { db } = await createSqlJsHarness();
    const { engine } = engineFor(db, createAdapter().adapter, sourceFor(CHAPTER_ID, 3));

    await expect(engine.remove(CHAPTER_ID)).resolves.toEqual({ removedPages: 0, removedBytes: 0 });
  });
});

describe('download engine run failures', () => {
  it('Given the chapter vanishes before its run, When loading, Then the row fails as chapter-missing', async () => {
    const { db } = await createSqlJsHarness();
    const store = createAdapter();
    const engine = createDownloadEngine({
      db,
      adapter: store.adapter,
      readChapter: async () => sourceFor(CHAPTER_ID, 6),
      loadChapter: async () => undefined,
    });

    await engine.enqueue(CHAPTER_ID);
    await waitForStatus(db, 'failed');

    const row = await getDownload(db, CHAPTER_ID);
    expect(row).toMatchObject({ status: 'failed', lastErrorCode: 'chapter-missing', pageCount: 6 });
    expect(store.fetches()).toBe(0);
  });

  it('Given a chapter with no pages, When it runs, Then it fails as no-pages', async () => {
    const { db } = await createSqlJsHarness();
    const store = createAdapter();
    const engine = createDownloadEngine({
      db,
      adapter: store.adapter,
      readChapter: async () => sourceFor(CHAPTER_ID, 6),
      loadChapter: async () => sourceFor(CHAPTER_ID, 0),
    });

    await engine.enqueue(CHAPTER_ID);
    await waitForStatus(db, 'failed');

    expect(await getDownload(db, CHAPTER_ID)).toMatchObject({
      status: 'failed',
      lastErrorCode: 'no-pages',
      pageCount: 0,
      completedPages: 0,
      failedPageIndexes: [],
    });
  });

  it('Given a run whose provider disappears, When it runs, Then it fails as no-provider with every page failed', async () => {
    const { db } = await createSqlJsHarness();
    const store = createAdapter();
    const engine = createDownloadEngine({
      db,
      adapter: store.adapter,
      readChapter: async () => sourceFor(CHAPTER_ID, 3),
      loadChapter: async () => ({
        chapter: chapterFor(CHAPTER_ID, 3, { providerId: undefined }),
        providerId: '',
      }),
    });

    await engine.enqueue(CHAPTER_ID);
    await waitForStatus(db, 'failed');

    expect(await getDownload(db, CHAPTER_ID)).toMatchObject({
      status: 'failed',
      lastErrorCode: 'no-provider',
      pageCount: 3,
      failedPageIndexes: [0, 1, 2],
    });
    expect(store.fetches()).toBe(0);
  });

  it('Given the page loader throws, When the run fails, Then the row is marked download-failed without progress', async () => {
    const { db } = await createSqlJsHarness();
    const store = createAdapter();
    const engine = createDownloadEngine({
      db,
      adapter: store.adapter,
      readChapter: async () => sourceFor(CHAPTER_ID, 6),
      loadChapter: async () => {
        throw new Error('provider exploded');
      },
    });

    await engine.enqueue(CHAPTER_ID);
    await waitForStatus(db, 'failed');

    expect(await getDownload(db, CHAPTER_ID)).toMatchObject({
      status: 'failed',
      lastErrorCode: 'download-failed',
      completedPages: 0,
    });
  });

  it('Given a resumed row with progress, When the loader throws, Then the row becomes partial and keeps its pages', async () => {
    const { db } = await createSqlJsHarness();
    const store = createAdapter();
    await upsertDownload(db, {
      chapterId: CHAPTER_ID,
      mangaId: MANGA_ID,
      providerId: PROVIDER_ID,
      status: 'queued',
      pageCount: 6,
      completedPages: 3,
      attempts: 1,
    });
    const engine = createDownloadEngine({
      db,
      adapter: store.adapter,
      readChapter: async () => sourceFor(CHAPTER_ID, 6),
      loadChapter: async () => {
        throw new Error('provider exploded');
      },
    });

    engine.start();
    await waitForStatus(db, 'partial');

    expect(await getDownload(db, CHAPTER_ID)).toMatchObject({
      status: 'partial',
      lastErrorCode: 'download-failed',
      completedPages: 3,
    });
  });

  it('Given a cancel lands while the loader is gated, When the loader then throws, Then the cancel is preserved', async () => {
    const { db } = await createSqlJsHarness();
    const store = createAdapter();
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    let started = false;
    const engine = createDownloadEngine({
      db,
      adapter: store.adapter,
      readChapter: async () => sourceFor(CHAPTER_ID, 6),
      loadChapter: async () => {
        started = true;
        await gate;
        throw new Error('provider exploded');
      },
    });

    await engine.enqueue(CHAPTER_ID);
    await vi.waitFor(() => expect(started).toBe(true));
    const cancelling = engine.cancel(CHAPTER_ID);
    release();
    await cancelling;
    await vi.waitFor(() => expect(started).toBe(true));

    // Give the pump a turn to (not) overwrite the cancellation.
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(await getDownload(db, CHAPTER_ID)).toMatchObject({
      status: 'cancelled',
      lastErrorCode: 'user-cancelled',
    });
  });

  it('Given a cancel lands between load and start-marking, When marking starts, Then the cancel wins and nothing is fetched', async () => {
    const { db } = await createSqlJsHarness();
    const store = createAdapter();
    const source = sourceFor(CHAPTER_ID, 6);
    const engine = createDownloadEngine({
      db,
      adapter: store.adapter,
      readChapter: async () => source,
      loadChapter: async () => {
        // The cancel lands exactly in the window the engine guards against:
        // after the queue read, before the downloading write.
        await upsertDownload(db, {
          chapterId: CHAPTER_ID,
          mangaId: MANGA_ID,
          providerId: PROVIDER_ID,
          status: 'cancelled',
          pageCount: 6,
          completedPages: 0,
          attempts: 1,
          lastErrorCode: 'user-cancelled',
        });
        return source;
      },
    });

    await engine.enqueue(CHAPTER_ID);
    await vi.waitFor(
      async () => {
        expect(engine.getSnapshot().active).toBeNull();
        expect(engine.getSnapshot().revision).toBeGreaterThan(0);
      },
      { timeout: 5_000, interval: 10 },
    );

    expect(await getDownload(db, CHAPTER_ID)).toMatchObject({
      status: 'cancelled',
      attempts: 1,
    });
    expect(store.fetches()).toBe(0);
  });
});

describe('download engine queue and snapshot', () => {
  it('Given a second chapter queued mid-download, When the first finishes, Then the second runs next', async () => {
    const { db } = await createSqlJsHarness();
    const { gate, store } = gatedAdapter();
    const byId = new Map<string, ReturnType<typeof sourceFor>>([
      [CHAPTER_ID, sourceFor(CHAPTER_ID, 4)],
      [CHAPTER_2_ID, sourceFor(CHAPTER_2_ID, 3)],
    ]);
    const engine = createDownloadEngine({
      db,
      adapter: store.adapter,
      readChapter: async (id) => byId.get(id),
      loadChapter: async (id) => byId.get(id),
    });

    await engine.enqueue(CHAPTER_ID);
    await vi.waitFor(() => expect(store.fetches()).toBeGreaterThan(0));
    await engine.enqueue(CHAPTER_2_ID);
    gate.release();

    await waitForChapterStatus(db, CHAPTER_ID, 'complete');
    await waitForChapterStatus(db, CHAPTER_2_ID, 'complete');

    expect(store.fetches()).toBe(7);
    expect(store.peakFetches()).toBeLessThanOrEqual(4);
  });

  it('Given a queued second chapter, When it is cancelled, Then it never runs after the first completes', async () => {
    const { db } = await createSqlJsHarness();
    const { gate, store } = gatedAdapter();
    const byId = new Map<string, ReturnType<typeof sourceFor>>([
      [CHAPTER_ID, sourceFor(CHAPTER_ID, 4)],
      [CHAPTER_2_ID, sourceFor(CHAPTER_2_ID, 3)],
    ]);
    const engine = createDownloadEngine({
      db,
      adapter: store.adapter,
      readChapter: async (id) => byId.get(id),
      loadChapter: async (id) => byId.get(id),
    });

    await engine.enqueue(CHAPTER_ID);
    await vi.waitFor(() => expect(store.fetches()).toBeGreaterThan(0));
    await engine.enqueue(CHAPTER_2_ID);
    await engine.cancel(CHAPTER_2_ID);
    gate.release();

    await waitForChapterStatus(db, CHAPTER_ID, 'complete');
    expect((await getDownload(db, CHAPTER_2_ID))?.status).toBe('cancelled');
    expect(store.fetches()).toBe(4);
  });

  it('Given a gated download, When reading the snapshot, Then live progress shows until completion clears it', async () => {
    const { db } = await createSqlJsHarness();
    const { gate, store } = gatedAdapter();
    const { engine } = engineFor(db, store.adapter, sourceFor(CHAPTER_ID, 6));

    expect(engine.getSnapshot()).toEqual({ revision: 0, active: null });

    await engine.enqueue(CHAPTER_ID);
    await vi.waitFor(() => expect(store.fetches()).toBeGreaterThan(0));
    const mid = engine.getSnapshot();
    expect(mid.active).toMatchObject({
      chapterId: CHAPTER_ID,
      status: 'downloading',
      pageCount: 6,
    });
    expect(mid.revision).toBeGreaterThan(0);

    gate.release();
    await waitForStatus(db, 'complete');

    const done = engine.getSnapshot();
    expect(done.active).toBeNull();
    expect(done.revision).toBeGreaterThan(mid.revision);
  });

  it('Given a subscriber, When subscribing it starts the engine, and after unsubscribe it hears nothing more', async () => {
    const { db } = await createSqlJsHarness();
    const store = createAdapter();
    const { engine } = engineFor(db, store.adapter, sourceFor(CHAPTER_ID, 4));
    const listener = vi.fn<() => void>();

    const unsubscribe = engine.subscribe(listener);
    await engine.enqueue(CHAPTER_ID);
    await waitForStatus(db, 'complete');
    expect(listener.mock.calls.length).toBeGreaterThanOrEqual(2);

    unsubscribe();
    const callsAfterUnsubscribe = listener.mock.calls.length;
    await engine.retry(CHAPTER_ID);
    await vi.waitFor(
      async () => {
        expect((await getDownload(db, CHAPTER_ID))?.attempts).toBe(2);
      },
      { timeout: 5_000, interval: 10 },
    );
    expect(listener).toHaveBeenCalledTimes(callsAfterUnsubscribe);
  });

  it('Given start called twice, When resuming, Then the download runs only once', async () => {
    const { db } = await createSqlJsHarness();
    const store = createAdapter();
    const { engine } = engineFor(db, store.adapter, sourceFor(CHAPTER_ID, 4));

    engine.start();
    engine.start();
    await engine.enqueue(CHAPTER_ID);
    await waitForStatus(db, 'complete');

    expect(store.fetches()).toBe(4);
    expect((await getDownload(db, CHAPTER_ID))?.attempts).toBe(1);
  });

  it('Given a download in flight, When removing it, Then the run stops and the row and blobs are gone', async () => {
    const { db } = await createSqlJsHarness();
    const { gate, store } = gatedAdapter();
    const { engine } = engineFor(db, store.adapter, sourceFor(CHAPTER_ID, 6));

    await engine.enqueue(CHAPTER_ID);
    await vi.waitFor(() => expect(store.fetches()).toBeGreaterThan(0));
    const removing = engine.remove(CHAPTER_ID);
    gate.release();
    const result = await removing;

    expect(result.removedPages).toBeGreaterThanOrEqual(0);
    expect(result.removedPages).toBeLessThanOrEqual(6);
    expect(await getDownload(db, CHAPTER_ID)).toBeUndefined();
    expect(store.blobs()).toBe(0);
    expect(
      await listCachedChapterPageIndexes(db, {
        providerId: 'mangadex',
        mangaId: 'manga-1',
        chapterId: 'chapter-1',
      }),
    ).toEqual([]);
  });
});

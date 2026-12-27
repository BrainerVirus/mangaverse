import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { err, ok, type AppResult } from '@app/shared';
import type { PlatformAdapter } from '@app/platform';
import type { AppDrizzleDb } from '@app/db';
import { upsertCacheEntry } from '@app/db';
import { createSqlJsHarness } from '@app/db/testing';
import { jpegBytes } from './testing/image-fixtures.js';

import {
  createCacheMaintenanceScheduler,
  evictCacheToLimit,
  requestCacheMaintenance,
  runCacheMaintenance,
} from './cache-maintenance.js';
import { getCoverCacheUsage, storeCoverInCache } from './cover-cache-store.js';
import {
  coverMemoryKey,
  hasCachedCoverMemoryUrl,
  releaseCoverMemoryEntry,
  retainCoverMemoryUrl,
} from './cover-memory-cache.js';
import {
  buildCoverBlobKey,
  buildCoverCacheEntryId,
  buildPageBlobKey,
  COVER_CACHE_KIND,
} from './constants.js';
import { blobLockName, withBlobWrite } from './blob-writes.js';
import {
  getCachedPageObjectUrl,
  listCachedChapterPageIndexes,
  markChapterPagesAsRead,
  storePageInCache,
} from './page-cache-store.js';
import { READER_PRESENCE_LOCK, readerChapterLockName } from './reader-locks.js';
import { installFakeWebLocks, installNoWebLocks } from './testing/fake-web-locks.js';

const CHAPTER_1 = { providerId: 'mangadex', mangaId: 'dev-md-abc', chapterId: 'chapter-1' };
const CHAPTER_2 = { providerId: 'mangadex', mangaId: 'dev-md-abc', chapterId: 'chapter-2' };
const PAGE_BYTES = 10;

function createAdapter(
  failDelete: (key: string) => boolean = () => false,
  overrides: { readonly listKeys?: () => Promise<AppResult<readonly string[]>> } = {},
): {
  adapter: PlatformAdapter;
  blobs: Map<string, ArrayBuffer>;
  revoked: string[];
} {
  const blobs = new Map<string, ArrayBuffer>();
  const revoked: string[] = [];

  return {
    blobs,
    revoked,
    adapter: {
      blobStorage: {
        put: async (key: string, data: ArrayBuffer) => {
          blobs.set(key, data);
          return ok(undefined);
        },
        get: async (key: string) => {
          const data = blobs.get(key);
          return ok(data === undefined ? undefined : { data, mimeType: 'image/jpeg' });
        },
        delete: async (key: string) => {
          if (failDelete(key)) return err({ code: 'blob.delete_failed', message: 'delete failed' });
          blobs.delete(key);
          return ok(undefined);
        },
        listKeys: overrides.listKeys ?? (async () => ok([...blobs.keys()])),
        createObjectUrl: async () => ok('blob:mock'),
        revokeObjectUrl: async (url: string) => {
          revoked.push(url);
          return ok(undefined);
        },
      },
    } as unknown as PlatformAdapter,
  };
}

async function seedChapter(
  db: AppDrizzleDb,
  adapter: PlatformAdapter,
  chapter: typeof CHAPTER_1,
  pageCount = 6,
): Promise<void> {
  for (let pageIndex = 0; pageIndex < pageCount; pageIndex += 1) {
    await storePageInCache({
      db,
      adapter,
      ...chapter,
      pageIndex,
      remoteUrl: `https://example.com/${chapter.chapterId}/${pageIndex}.jpg`,
      data: jpegBytes(PAGE_BYTES),
      mimeType: 'image/jpeg',
    });
  }
}

async function seedCover(
  db: AppDrizzleDb,
  adapter: PlatformAdapter,
  mangaId: string,
): Promise<void> {
  await storeCoverInCache({
    db,
    adapter,
    providerId: 'mangadex',
    mangaId,
    remoteUrl: `https://example.com/${mangaId}.jpg`,
    data: jpegBytes(100),
    mimeType: 'image/jpeg',
  });
}

describe('cache maintenance', () => {
  let fakeLocks: ReturnType<typeof installFakeWebLocks>;

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    fakeLocks = installFakeWebLocks();
  });

  afterEach(() => {
    fakeLocks.restore();
    vi.useRealTimers();
  });

  it('Given pages over the limit, When sweeping, Then the oldest whole chapter is evicted', async () => {
    const { db } = await createSqlJsHarness();
    const { adapter, blobs } = createAdapter();

    vi.setSystemTime(new Date('2026-01-01T00:00:00.000Z'));
    await seedChapter(db, adapter, CHAPTER_1);
    vi.setSystemTime(new Date('2026-01-01T00:00:01.000Z'));
    await seedCover(db, adapter, 'dev-md-abc');
    vi.setSystemTime(new Date('2026-01-01T00:00:02.000Z'));
    await seedChapter(db, adapter, CHAPTER_2);

    const eviction = await evictCacheToLimit(db, adapter, { limitBytes: 200 });

    expect(eviction.evictedCount).toBe(6);
    expect(eviction.failedBlobKeys).toEqual([]);
    expect(await listCachedChapterPageIndexes(db, CHAPTER_1)).toEqual([]);
    expect(await listCachedChapterPageIndexes(db, CHAPTER_2)).toEqual([0, 1, 2, 3, 4, 5]);
    expect(blobs.has(buildPageBlobKey('mangadex', 'dev-md-abc', 'chapter-1', 0))).toBe(false);
    expect(blobs.has(buildPageBlobKey('mangadex', 'dev-md-abc', 'chapter-2', 0))).toBe(true);
    expect(blobs.has(buildCoverBlobKey('mangadex', 'dev-md-abc'))).toBe(true);
    expect((await getCoverCacheUsage(db)).totalBytes).toBe(160);
  });

  it('Given a store that serves pages by URL, When a chapter is evicted, Then its files and rows go together', async () => {
    const { db } = await createSqlJsHarness();
    const { adapter, blobs } = createAdapter();
    const served = {
      ...adapter,
      blobStorage: {
        ...adapter.blobStorage,
        resolveUrl: async (key: string) =>
          ok(blobs.has(key) ? `page://store/${key.length}` : undefined),
      },
    } as PlatformAdapter;

    vi.setSystemTime(new Date('2026-01-01T00:00:00.000Z'));
    await seedChapter(db, served, CHAPTER_1);
    vi.setSystemTime(new Date('2026-01-02T00:00:00.000Z'));
    await seedChapter(db, served, CHAPTER_2);

    const outcome = await runCacheMaintenance(db, served, 6 * PAGE_BYTES);

    expect(outcome).toMatchObject({
      evictedCount: 6,
      totalBytes: 6 * PAGE_BYTES,
      reclaimedBlobs: 0,
    });
    expect(await listCachedChapterPageIndexes(db, CHAPTER_1)).toEqual([]);
    expect([...blobs.keys()].filter((key) => key.includes(':chapter-1:'))).toEqual([]);
    expect(blobs.size).toBe(6);
    expect(
      await getCachedPageObjectUrl({
        db,
        adapter: served,
        ...CHAPTER_2,
        pageIndex: 0,
        remoteUrl: 'x',
      }),
    ).toMatchObject({ objectUrl: expect.stringMatching(/^page:/), fromCache: true });
  });

  it('Given the protected chapter is the only candidate, When sweeping, Then it stays cached and may overshoot', async () => {
    const { db } = await createSqlJsHarness();
    const { adapter, blobs } = createAdapter();

    await seedChapter(db, adapter, CHAPTER_1, 40);

    const eviction = await evictCacheToLimit(db, adapter, {
      limitBytes: 200,
      protectChapter: CHAPTER_1,
    });

    expect(eviction.evictedCount).toBe(0);
    expect(await listCachedChapterPageIndexes(db, CHAPTER_1)).toHaveLength(40);
    expect(blobs.size).toBe(40);
    // Explicit overshoot: 400 bytes cached against a 200-byte limit.
    expect((await getCoverCacheUsage(db)).totalBytes).toBe(400);
  });

  it('Given pages marked read, When sweeping, Then retention does not pin them', async () => {
    const { db } = await createSqlJsHarness();
    const { adapter } = createAdapter();

    for (let pageIndex = 0; pageIndex < 4; pageIndex += 1) {
      await storePageInCache({
        db,
        adapter,
        ...CHAPTER_1,
        pageIndex,
        remoteUrl: `https://example.com/${pageIndex}.jpg`,
        data: jpegBytes(50),
        mimeType: 'image/jpeg',
        retention: 'read',
      });
    }

    const eviction = await evictCacheToLimit(db, adapter, { limitBytes: 100 });

    expect(eviction.evictedCount).toBe(4);
    expect(await listCachedChapterPageIndexes(db, CHAPTER_1)).toEqual([]);
  });

  it('Given a failing cover blob delete, When sweeping, Then the row is still freed and the sweep stops at the cap', async () => {
    const { db } = await createSqlJsHarness();
    const failedKey = buildCoverBlobKey('mangadex', 'dev-md-abc');
    const { adapter, blobs } = createAdapter((key) => key === failedKey);

    vi.setSystemTime(new Date('2026-01-01T00:00:00.000Z'));
    await seedCover(db, adapter, 'dev-md-abc');
    vi.setSystemTime(new Date('2026-01-01T00:00:01.000Z'));
    await seedChapter(db, adapter, CHAPTER_1);

    const eviction = await evictCacheToLimit(db, adapter, { limitBytes: 100 });

    expect(eviction.evictedCount).toBe(1);
    expect(eviction.failedBlobKeys).toEqual([failedKey]);
    // The cover's orphan blob stays, but its row is gone so nothing claims it.
    expect(blobs.has(failedKey)).toBe(true);
    // Only the chapter's six pages remain in row-based accounting.
    expect((await getCoverCacheUsage(db)).totalBytes).toBe(60);
    expect(await listCachedChapterPageIndexes(db, CHAPTER_1)).toEqual([0, 1, 2, 3, 4, 5]);
  });

  it('Given one page blob delete failing, When sweeping, Then rows go first and only the blob is orphaned', async () => {
    const { db } = await createSqlJsHarness();
    const failedKey = buildPageBlobKey('mangadex', 'dev-md-abc', 'chapter-1', 2);
    const { adapter, blobs } = createAdapter((key) => key === failedKey);

    await seedChapter(db, adapter, CHAPTER_1);

    const eviction = await evictCacheToLimit(db, adapter, { limitBytes: 50 });

    expect(eviction.evictedCount).toBe(6);
    expect(eviction.failedBlobKeys).toEqual([failedKey]);
    expect(await listCachedChapterPageIndexes(db, CHAPTER_1)).toEqual([]);
    for (let pageIndex = 0; pageIndex < 6; pageIndex += 1) {
      const key = buildPageBlobKey('mangadex', 'dev-md-abc', 'chapter-1', pageIndex);
      expect(blobs.has(key)).toBe(pageIndex === 2);
    }
    expect(
      await getCachedPageObjectUrl({
        db,
        adapter,
        ...CHAPTER_1,
        pageIndex: 0,
        remoteUrl: 'https://example.com/chapter-1/0.jpg',
      }),
    ).toBeUndefined();
    // The whole candidate counts as freed, so row-based usage meets the cap.
    expect((await getCoverCacheUsage(db)).totalBytes).toBe(0);
  });

  it('Given an older cover and a newer chapter, When sweeping, Then the cover goes first and the chapter stays whole', async () => {
    const { db } = await createSqlJsHarness();
    const { adapter, blobs } = createAdapter();

    vi.setSystemTime(new Date('2026-01-01T00:00:00.000Z'));
    await seedCover(db, adapter, 'dev-md-abc');
    vi.setSystemTime(new Date('2026-01-01T00:00:01.000Z'));
    await seedChapter(db, adapter, CHAPTER_1);

    const eviction = await evictCacheToLimit(db, adapter, { limitBytes: 100 });

    expect(eviction.evictedCount).toBe(1);
    expect(blobs.has(buildCoverBlobKey('mangadex', 'dev-md-abc'))).toBe(false);
    expect(await listCachedChapterPageIndexes(db, CHAPTER_1)).toEqual([0, 1, 2, 3, 4, 5]);
    expect((await getCoverCacheUsage(db)).totalBytes).toBe(60);
  });

  it('Given a protected chapter older than the rest, When sweeping, Then newer chapters are still evicted', async () => {
    const { db } = await createSqlJsHarness();
    const { adapter } = createAdapter();

    vi.setSystemTime(new Date('2026-01-01T00:00:00.000Z'));
    await seedChapter(db, adapter, CHAPTER_1);
    vi.setSystemTime(new Date('2026-01-01T00:00:01.000Z'));
    await seedChapter(db, adapter, CHAPTER_2);

    const eviction = await evictCacheToLimit(db, adapter, {
      limitBytes: 60,
      protectChapter: CHAPTER_1,
    });

    expect(eviction.evictedCount).toBe(6);
    expect(await listCachedChapterPageIndexes(db, CHAPTER_1)).toEqual([0, 1, 2, 3, 4, 5]);
    expect(await listCachedChapterPageIndexes(db, CHAPTER_2)).toEqual([]);
  });

  it('Given storage under the limit, When maintaining, Then nothing is evicted', async () => {
    const { db } = await createSqlJsHarness();
    const { adapter } = createAdapter();

    await seedChapter(db, adapter, CHAPTER_1);

    expect(await runCacheMaintenance(db, adapter, 1000)).toEqual({
      evictedCount: 0,
      totalBytes: 60,
      failedBlobDeletes: 0,
      reclaimedBlobs: 0,
    });
  });

  it('Given a runtime without an enumerable blob store, When maintaining, Then the sweep is a no-op', async () => {
    const { db } = await createSqlJsHarness();
    const { adapter } = createAdapter(() => false, {
      listKeys: async () => err({ code: 'platform.unsupported', message: 'no blob keys' }),
    });

    await seedCover(db, adapter, 'dev-md-abc');

    expect(await runCacheMaintenance(db, adapter, 1000)).toEqual({
      evictedCount: 0,
      totalBytes: 100,
      failedBlobDeletes: 0,
      reclaimedBlobs: 0,
    });
  });

  it('Given a blob left row-less by a failed delete, When maintenance runs, Then it is reclaimed', async () => {
    const { db } = await createSqlJsHarness();
    const failedKey = buildCoverBlobKey('mangadex', 'dev-md-abc');
    let failDelete = true;
    const { adapter, blobs } = createAdapter((key) => failDelete && key === failedKey);

    await seedCover(db, adapter, 'dev-md-abc');
    await evictCacheToLimit(db, adapter, { limitBytes: 0 });
    expect(blobs.has(failedKey)).toBe(true);

    failDelete = false;
    const outcome = await runCacheMaintenance(db, adapter, 1000);

    // The cover row is gone, so the blob is an orphan only enumeration can find.
    expect(outcome.reclaimedBlobs).toBe(1);
    expect(outcome.failedBlobDeletes).toBe(0);
    expect(blobs.has(failedKey)).toBe(false);
  });

  it('Given a persistent orphan delete failure, When maintenance runs, Then the failure is reported and retried later', async () => {
    const { db } = await createSqlJsHarness();
    const failedKey = buildCoverBlobKey('mangadex', 'dev-md-abc');
    const { adapter, blobs } = createAdapter((key) => key === failedKey);

    await seedCover(db, adapter, 'dev-md-abc');
    await evictCacheToLimit(db, adapter, { limitBytes: 0 });

    // Eviction reports the first failure; the sweep retries it in the same pass.
    const outcome = await runCacheMaintenance(db, adapter, 1000);

    expect(outcome.reclaimedBlobs).toBe(0);
    expect(outcome.failedBlobDeletes).toBe(1);
    expect(blobs.has(failedKey)).toBe(true);
  });

  it('Given unrelated blobs and more orphans than one pass may delete, When maintenance runs, Then only cache keys are reclaimed and the pass is bounded', async () => {
    const { db } = await createSqlJsHarness();
    const { adapter, blobs } = createAdapter();
    blobs.set('unrelated-download', new ArrayBuffer(1));
    for (let index = 0; index < 201; index += 1) {
      blobs.set(
        buildPageBlobKey('mangadex', 'orphan-manga', 'chapter-x', index),
        new ArrayBuffer(1),
      );
    }

    const first = await runCacheMaintenance(db, adapter, 1000);

    // One pass reclaims at most 200; the remainder is retried next pass.
    expect(first.reclaimedBlobs).toBe(200);
    expect(blobs.has('unrelated-download')).toBe(true);
    expect(blobs.size).toBe(2);

    const second = await runCacheMaintenance(db, adapter, 1000);

    expect(second.reclaimedBlobs).toBe(1);
    expect(blobs.has('unrelated-download')).toBe(true);
    expect(blobs.size).toBe(1);
  });

  it('Given a background tab holding reader locks, When sweeping, Then its chapter is skipped without any message from that tab', async () => {
    const { db } = await createSqlJsHarness();
    const { adapter } = createAdapter();
    // A throttled background tab never answers a probe; it only keeps its
    // shared locks held, which `query()` reports synchronously.
    const releasePresence = fakeLocks.fake.hold(READER_PRESENCE_LOCK);
    const releaseChapter = fakeLocks.fake.hold(readerChapterLockName(CHAPTER_1));

    try {
      vi.setSystemTime(new Date('2026-01-01T00:00:00.000Z'));
      await seedChapter(db, adapter, CHAPTER_1);
      vi.setSystemTime(new Date('2026-01-01T00:00:01.000Z'));
      await seedChapter(db, adapter, CHAPTER_2);

      const eviction = await evictCacheToLimit(db, adapter, { limitBytes: 60 });

      expect(eviction.evictedCount).toBe(6);
      expect(await listCachedChapterPageIndexes(db, CHAPTER_1)).toEqual([0, 1, 2, 3, 4, 5]);
      expect(await listCachedChapterPageIndexes(db, CHAPTER_2)).toEqual([]);
    } finally {
      releaseChapter();
      releasePresence();
    }
  });

  it('Given another tab reads a chapter, When maintenance runs, Then its row-less page blob is not reclaimed', async () => {
    const { db } = await createSqlJsHarness();
    const { adapter, blobs } = createAdapter();
    const openKey = buildPageBlobKey('mangadex', 'dev-md-abc', 'chapter-1', 3);
    const orphanKey = buildPageBlobKey('mangadex', 'dev-md-orphan', 'chapter-9', 0);
    blobs.set(openKey, new ArrayBuffer(1));
    blobs.set(orphanKey, new ArrayBuffer(1));
    const releasePresence = fakeLocks.fake.hold(READER_PRESENCE_LOCK);
    const releaseChapter = fakeLocks.fake.hold(readerChapterLockName(CHAPTER_1));

    try {
      const outcome = await runCacheMaintenance(db, adapter, 1000);

      // A row-less page in the open chapter may be a put whose row has not
      // landed yet; unrelated orphans are still reclaimed.
      expect(outcome.reclaimedBlobs).toBe(1);
      expect(blobs.has(openKey)).toBe(true);
      expect(blobs.has(orphanKey)).toBe(false);
    } finally {
      releaseChapter();
      releasePresence();
    }
  });

  it('Given no Web Locks API, When sweeping over the limit, Then nothing is evicted and orphan reclaim is skipped', async () => {
    const { db } = await createSqlJsHarness();
    const { adapter, blobs } = createAdapter();
    const orphanKey = buildPageBlobKey('mangadex', 'dev-md-orphan', 'chapter-9', 0);
    blobs.set(orphanKey, new ArrayBuffer(1));
    await seedChapter(db, adapter, CHAPTER_1);

    const noLocks = installNoWebLocks();
    try {
      expect(await evictCacheToLimit(db, adapter, { limitBytes: 0 })).toEqual({
        evictedCount: 0,
        failedBlobKeys: [],
      });
      expect(await listCachedChapterPageIndexes(db, CHAPTER_1)).toEqual([0, 1, 2, 3, 4, 5]);

      const outcome = await runCacheMaintenance(db, adapter, 0);

      expect(outcome.evictedCount).toBe(0);
      expect(outcome.reclaimedBlobs).toBe(0);
      expect(blobs.has(orphanKey)).toBe(true);
    } finally {
      noLocks.restore();
    }
  });

  it('Given a lock manager that rejects the presence probe, When sweeping, Then nothing is deleted', async () => {
    const { db } = await createSqlJsHarness();
    const { adapter } = createAdapter();
    await seedChapter(db, adapter, CHAPTER_1);

    const original = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
    Object.defineProperty(globalThis, 'navigator', {
      configurable: true,
      value: {
        locks: {
          query: async () => ({ held: [] }),
          request: () => Promise.reject(new Error('locks unavailable')),
        },
      },
    });

    try {
      expect(await evictCacheToLimit(db, adapter, { limitBytes: 0 })).toEqual({
        evictedCount: 0,
        failedBlobKeys: [],
      });
      expect(await listCachedChapterPageIndexes(db, CHAPTER_1)).toHaveLength(6);
    } finally {
      if (original === undefined) Reflect.deleteProperty(globalThis, 'navigator');
      else Object.defineProperty(globalThis, 'navigator', original);
    }
  });

  it('Given a blob put whose row upsert is still pending, When maintenance runs, Then the delete waits and the blob survives', async () => {
    const { db } = await createSqlJsHarness();
    const { adapter, blobs } = createAdapter();
    const pageKey = buildPageBlobKey('mangadex', 'dev-md-abc', 'chapter-1', 0);
    const basePut = adapter.blobStorage.put.bind(adapter.blobStorage);
    let releasePut!: () => void;
    let markPutStarted!: () => void;
    const putStarted = new Promise<void>((resolve) => {
      markPutStarted = resolve;
    });
    const blocked = new Promise<void>((resolve) => {
      releasePut = resolve;
    });
    adapter.blobStorage.put = async (key, data, mimeType) => {
      const result = await basePut(key, data, mimeType);
      markPutStarted();
      await blocked;
      return result;
    };

    const storing = storePageInCache({
      db,
      adapter,
      ...CHAPTER_1,
      pageIndex: 0,
      remoteUrl: 'https://example.com/chapter-1/0.jpg',
      data: jpegBytes(PAGE_BYTES),
      mimeType: 'image/jpeg',
    });
    await putStarted;

    // The blob exists but its cache row does not. The writer holds the key's
    // shared lock, so the sweep's exclusive delete queues behind it instead of
    // testing a snapshot taken before the bytes landed.
    const maintenance = runCacheMaintenance(db, adapter, 1000);
    await vi.waitFor(async () => {
      expect((await fakeLocks.fake.locks.query()).pending).toContainEqual({
        name: blobLockName(pageKey),
        mode: 'exclusive',
      });
    });
    expect(blobs.has(pageKey)).toBe(true);

    releasePut();
    await storing;
    const outcome = await maintenance;
    expect(outcome.reclaimedBlobs).toBe(0);
    expect(blobs.has(pageKey)).toBe(true);
    expect(await listCachedChapterPageIndexes(db, CHAPTER_1)).toEqual([0]);
  });

  it('Given a delete that fails in eviction but succeeds in the sweep, When maintaining, Then it is not reported as failed', async () => {
    const { db } = await createSqlJsHarness();
    const failedKey = buildPageBlobKey('mangadex', 'dev-md-abc', 'chapter-1', 2);
    let attempts = 0;
    const { adapter, blobs } = createAdapter((key) => {
      if (key !== failedKey) return false;
      attempts += 1;
      return attempts === 1;
    });

    await seedChapter(db, adapter, CHAPTER_1);

    const outcome = await runCacheMaintenance(db, adapter, 50);

    expect(outcome.evictedCount).toBe(6);
    expect(outcome.reclaimedBlobs).toBe(1);
    expect(outcome.failedBlobDeletes).toBe(0);
    expect(blobs.has(failedKey)).toBe(false);
  });

  it('Given another tab mid-cover-write, When reclaiming, Then the blob waits for the row and survives', async () => {
    const { db } = await createSqlJsHarness();
    const { adapter, blobs } = createAdapter();
    const coverKey = buildCoverBlobKey('mangadex', 'dev-md-cross-tab');
    blobs.set(coverKey, new ArrayBuffer(1));
    // Another tab's put has landed and its row upsert is still pending: it
    // holds the shared blob lock, and this process cannot see its in-flight map.
    const releaseWriter = fakeLocks.fake.hold(blobLockName(coverKey));

    const maintenance = runCacheMaintenance(db, adapter, 1000);
    await vi.waitFor(async () => {
      expect((await fakeLocks.fake.locks.query()).pending).toContainEqual({
        name: blobLockName(coverKey),
        mode: 'exclusive',
      });
    });
    expect(blobs.has(coverKey)).toBe(true);

    // The writer's row lands, then it releases the lock. The delete must see the
    // row inside the lock and leave the bytes alone.
    await upsertCacheEntry(db, {
      id: buildCoverCacheEntryId('mangadex', 'dev-md-cross-tab'),
      providerId: 'mangadex',
      mangaId: 'dev-md-cross-tab',
      cacheKind: COVER_CACHE_KIND,
      byteSize: 1,
      blobKey: coverKey,
    });
    releaseWriter();

    const outcome = await maintenance;
    expect(outcome.reclaimedBlobs).toBe(0);
    expect(outcome.failedBlobDeletes).toBe(0);
    expect(blobs.has(coverKey)).toBe(true);
    expect((await getCoverCacheUsage(db)).totalCount).toBe(1);
  });

  it('Given another tab re-creates an evicted cover, When deleting its blob, Then the delete sees the row and skips', async () => {
    const { db } = await createSqlJsHarness();
    const coverKey = buildCoverBlobKey('mangadex', 'dev-md-abc');
    const { adapter, blobs } = createAdapter();
    await seedCover(db, adapter, 'dev-md-abc');
    const releaseWriter = fakeLocks.fake.hold(blobLockName(coverKey));

    const eviction = evictCacheToLimit(db, adapter, { limitBytes: 0 });
    await vi.waitFor(async () => {
      expect((await fakeLocks.fake.locks.query()).pending).toContainEqual({
        name: blobLockName(coverKey),
        mode: 'exclusive',
      });
    });
    // The batch deleted the row; the writer's upsert lands after it.
    await upsertCacheEntry(db, {
      id: buildCoverCacheEntryId('mangadex', 'dev-md-abc'),
      providerId: 'mangadex',
      mangaId: 'dev-md-abc',
      cacheKind: COVER_CACHE_KIND,
      byteSize: 100,
      blobKey: coverKey,
    });
    releaseWriter();

    const outcome = await eviction;
    expect(outcome.evictedCount).toBe(1);
    expect(outcome.failedBlobKeys).toEqual([]);
    expect(blobs.has(coverKey)).toBe(true);
    expect((await getCoverCacheUsage(db)).totalCount).toBe(1);
  });
  it('Given downloads over a tiny limit, When eviction runs, Then downloads survive and ordinary pages leave oldest first', async () => {
    const { db } = await createSqlJsHarness();
    const { adapter, blobs } = createAdapter();

    vi.setSystemTime(new Date('2026-01-01T00:00:00.000Z'));
    await seedChapter(db, adapter, CHAPTER_1, 3);
    vi.setSystemTime(new Date('2026-01-02T00:00:00.000Z'));
    await seedChapter(db, adapter, CHAPTER_2, 3);
    vi.setSystemTime(new Date('2026-01-03T00:00:00.000Z'));
    for (let pageIndex = 0; pageIndex < 3; pageIndex += 1) {
      await storePageInCache({
        db,
        adapter,
        providerId: 'mangadex',
        mangaId: 'dev-md-abc',
        chapterId: 'chapter-download',
        pageIndex,
        remoteUrl: `https://example.com/download/${pageIndex}.jpg`,
        data: jpegBytes(PAGE_BYTES),
        mimeType: 'image/jpeg',
        retention: 'download',
      });
    }

    const outcome = await evictCacheToLimit(db, adapter, { limitBytes: 60 });

    // Only the older ordinary chapter was a candidate; the download's bytes are
    // protected, so the store stays above the limit rather than deleting them.
    expect(outcome.evictedCount).toBe(3);
    expect(await listCachedChapterPageIndexes(db, CHAPTER_1)).toEqual([]);
    expect(await listCachedChapterPageIndexes(db, CHAPTER_2)).toHaveLength(3);
    expect(
      await listCachedChapterPageIndexes(db, {
        providerId: 'mangadex',
        mangaId: 'dev-md-abc',
        chapterId: 'chapter-download',
      }),
    ).toEqual([0, 1, 2]);
    expect([...blobs.keys()].filter((key) => key.includes('chapter-download')).length).toBe(3);

    // A second pass with only downloads and the newer chapter left takes the newer
    // chapter too, never a download page.
    await evictCacheToLimit(db, adapter, { limitBytes: 0 });
    expect(await listCachedChapterPageIndexes(db, CHAPTER_2)).toEqual([]);
    expect(
      await listCachedChapterPageIndexes(db, {
        providerId: 'mangadex',
        mangaId: 'dev-md-abc',
        chapterId: 'chapter-download',
      }),
    ).toEqual([0, 1, 2]);
  });

  it('Given a chapter read after being downloaded, When eviction runs, Then its pages stay', async () => {
    const { db } = await createSqlJsHarness();
    const { adapter } = createAdapter();
    for (let pageIndex = 0; pageIndex < 4; pageIndex += 1) {
      await storePageInCache({
        db,
        adapter,
        ...CHAPTER_1,
        pageIndex,
        remoteUrl: `https://example.com/read-download/${pageIndex}.jpg`,
        data: jpegBytes(PAGE_BYTES),
        mimeType: 'image/jpeg',
        retention: 'download',
      });
    }
    await markChapterPagesAsRead(db, CHAPTER_1);

    expect(await evictCacheToLimit(db, adapter, { limitBytes: 0 })).toEqual({
      evictedCount: 0,
      failedBlobKeys: [],
    });
    expect(await listCachedChapterPageIndexes(db, CHAPTER_1)).toEqual([0, 1, 2, 3]);
  });
});

describe('cache maintenance scheduler', () => {
  it('Given 24 cold covers, When each requests maintenance, Then only one scan runs', async () => {
    vi.useFakeTimers();
    try {
      const runs: { db: unknown; adapter: unknown; limitBytes: number }[] = [];
      const scheduler = createCacheMaintenanceScheduler(async (input) => {
        runs.push(input);
      }, 250);
      const adapter = {} as PlatformAdapter;
      const db = {} as AppDrizzleDb;

      for (let i = 0; i < 24; i++) scheduler.request({ db, adapter, limitBytes: 1000 + i });
      expect(runs).toHaveLength(0);

      await vi.advanceTimersByTimeAsync(249);
      expect(runs).toHaveLength(0);
      await vi.advanceTimersByTimeAsync(1);
      expect(runs).toHaveLength(1);
      // The latest limit wins: a settings change before the run must apply.
      expect(runs[0]?.limitBytes).toBe(1023);
    } finally {
      vi.useRealTimers();
    }
  });

  it('Given a request during a run, When it finishes, Then one trailing scan runs and they never overlap', async () => {
    vi.useFakeTimers();
    try {
      let running = 0;
      let peak = 0;
      let runs = 0;
      let release!: () => void;
      const scheduler = createCacheMaintenanceScheduler(async () => {
        runs += 1;
        running += 1;
        peak = Math.max(peak, running);
        if (runs === 1) await new Promise<void>((resolve) => (release = resolve));
        running -= 1;
      }, 250);
      const adapter = {} as PlatformAdapter;
      const db = {} as AppDrizzleDb;

      scheduler.request({ db, adapter, limitBytes: 1 });
      await vi.advanceTimersByTimeAsync(250);
      expect(runs).toBe(1);

      scheduler.request({ db, adapter, limitBytes: 2 });
      await vi.advanceTimersByTimeAsync(250);
      expect(runs).toBe(1);

      release();
      await vi.advanceTimersByTimeAsync(0);
      await vi.advanceTimersByTimeAsync(250);
      expect(runs).toBe(2);
      expect(peak).toBe(1);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('cache maintenance ordering, guards and scheduling resilience', () => {
  let fakeLocks: ReturnType<typeof installFakeWebLocks>;

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    fakeLocks = installFakeWebLocks();
  });

  afterEach(() => {
    fakeLocks.restore();
    vi.useRealTimers();
  });

  it('Given a chapter with one recently touched page, When evicting, Then the chapter is ordered by its newest page', async () => {
    const { db } = await createSqlJsHarness();
    const { adapter, blobs } = createAdapter();

    vi.setSystemTime(new Date('2026-01-01T00:00:00.000Z'));
    await seedChapter(db, adapter, CHAPTER_1);
    vi.setSystemTime(new Date('2026-01-01T00:00:01.000Z'));
    await seedCover(db, adapter, 'dev-md-abc');
    vi.setSystemTime(new Date('2026-01-01T00:00:02.000Z'));
    await resolveCachedPage(db, adapter, CHAPTER_1, 0);

    const eviction = await evictCacheToLimit(db, adapter, { limitBytes: 100 });

    // The chapter's newest access is after the cover's, so the cover goes first.
    expect(eviction.evictedCount).toBe(1);
    expect(blobs.has(buildCoverBlobKey('mangadex', 'dev-md-abc'))).toBe(false);
    expect(await listCachedChapterPageIndexes(db, CHAPTER_1)).toEqual([0, 1, 2, 3, 4, 5]);
  });

  it('Given a download-retention row outside the page filter, When evicting, Then its bytes are still protected', async () => {
    const { db } = await createSqlJsHarness();
    const { adapter, blobs } = createAdapter();
    const pinnedKey = buildCoverBlobKey('mangadex', 'pinned');
    blobs.set(pinnedKey, jpegBytes(100));
    await upsertCacheEntry(db, {
      id: buildCoverCacheEntryId('mangadex', 'pinned'),
      providerId: 'mangadex',
      mangaId: 'pinned',
      cacheKind: COVER_CACHE_KIND,
      byteSize: 100,
      blobKey: pinnedKey,
      metadata: { retention: 'download' },
    });
    await seedChapter(db, adapter, CHAPTER_1);

    const eviction = await evictCacheToLimit(db, adapter, { limitBytes: 0 });

    expect(eviction.evictedCount).toBe(6);
    expect(blobs.has(pinnedKey)).toBe(true);
    expect(await listCachedChapterPageIndexes(db, CHAPTER_1)).toEqual([]);
  });

  it('Given an in-flight cover write, When eviction reaches its blob, Then the delete skips the guarded blob', async () => {
    const { db } = await createSqlJsHarness();
    const { adapter, blobs } = createAdapter();
    const coverKey = buildCoverBlobKey('mangadex', 'dev-md-inflight');
    await seedCover(db, adapter, 'dev-md-inflight');
    const originalDelete = adapter.blobStorage.delete.bind(adapter.blobStorage);
    const deleteSpy = vi.fn<typeof adapter.blobStorage.delete>(originalDelete);
    adapter.blobStorage.delete = deleteSpy;
    let releaseWrite!: () => void;
    const gate = new Promise<void>((resolve) => {
      releaseWrite = resolve;
    });

    const write = withBlobWrite(coverKey, async () => {
      await gate;
    });
    const eviction = evictCacheToLimit(db, adapter, { limitBytes: 0 });
    await vi.waitFor(async () => {
      expect((await fakeLocks.fake.locks.query()).pending).toContainEqual({
        name: blobLockName(coverKey),
        mode: 'exclusive',
      });
    });
    releaseWrite();
    await write;
    const outcome = await eviction;

    expect(outcome).toEqual({ evictedCount: 1, failedBlobKeys: [] });
    expect(deleteSpy).not.toHaveBeenCalled();
    expect(blobs.has(coverKey)).toBe(true);
  });

  it('Given eviction and sweep both fail to delete one blob, When maintaining, Then the failure is reported', async () => {
    const { db } = await createSqlJsHarness();
    const failedKey = buildCoverBlobKey('mangadex', 'dev-md-abc');
    const { adapter, blobs } = createAdapter(() => true);
    await seedCover(db, adapter, 'dev-md-abc');

    const outcome = await runCacheMaintenance(db, adapter, 0);

    expect(outcome.evictedCount).toBe(1);
    expect(outcome.reclaimedBlobs).toBe(0);
    expect(outcome.failedBlobDeletes).toBe(1);
    expect(blobs.has(failedKey)).toBe(true);
  });

  it('Given a throwing maintenance run, When the scheduler recovers, Then the next request still runs', async () => {
    vi.useFakeTimers();
    try {
      const run = vi
        .fn<() => Promise<void>>()
        .mockRejectedValueOnce(new Error('maintenance failed'))
        .mockResolvedValueOnce(undefined);
      const scheduler = createCacheMaintenanceScheduler(run, 250);
      const adapter = {} as PlatformAdapter;
      const db = {} as AppDrizzleDb;

      scheduler.request({ db, adapter, limitBytes: 1 });
      await vi.advanceTimersByTimeAsync(250);
      expect(run).toHaveBeenCalledTimes(1);

      scheduler.request({ db, adapter, limitBytes: 2 });
      await vi.advanceTimersByTimeAsync(250);
      expect(run).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it('Given requestCacheMaintenance, When the timer fires, Then the public entry actually runs a maintenance pass', async () => {
    vi.useFakeTimers();
    try {
      const { db } = await createSqlJsHarness();
      const { adapter } = createAdapter();
      await seedCover(db, adapter, 'dev-md-requested');

      requestCacheMaintenance({ db, adapter, limitBytes: 0 });
      expect((await getCoverCacheUsage(db)).totalCount).toBe(1);

      await vi.advanceTimersByTimeAsync(250);
      await vi.waitFor(async () => {
        expect(await getCoverCacheUsage(db)).toMatchObject({ totalBytes: 0, totalCount: 0 });
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it('Given hot covers in memory, When evictCacheToLimit evicts covers, Then unreferenced ones revoke immediately, non-evicted ones stay cached, and mounted ones defer revocation until unmount', async () => {
    const { db } = await createSqlJsHarness();
    const { adapter, revoked } = createAdapter();

    vi.setSystemTime(new Date('2026-01-01T00:00:00.000Z'));
    await seedCover(db, adapter, 'cover-unreferenced');
    vi.setSystemTime(new Date('2026-01-01T00:00:01.000Z'));
    await seedCover(db, adapter, 'cover-mounted');
    vi.setSystemTime(new Date('2026-01-01T00:00:02.000Z'));
    await seedCover(db, adapter, 'cover-kept');

    const unrefKey = coverMemoryKey(
      'mangadex',
      'cover-unreferenced',
      'https://example.com/cover-unreferenced.jpg',
    );
    const mountedKey = coverMemoryKey(
      'mangadex',
      'cover-mounted',
      'https://example.com/cover-mounted.jpg',
    );
    const keptKey = coverMemoryKey('mangadex', 'cover-kept', 'https://example.com/cover-kept.jpg');

    const unrefEntry = retainCoverMemoryUrl(adapter, unrefKey, 'blob:unreferenced');
    releaseCoverMemoryEntry(adapter, unrefKey, unrefEntry);
    const mountedEntry = retainCoverMemoryUrl(adapter, mountedKey, 'blob:mounted');
    const keptEntry = retainCoverMemoryUrl(adapter, keptKey, 'blob:kept');
    releaseCoverMemoryEntry(adapter, keptKey, keptEntry);

    const eviction = await evictCacheToLimit(db, adapter, { limitBytes: 100 });
    expect(eviction.evictedCount).toBe(2);

    // Unreferenced evicted cover is detached & revoked immediately.
    expect(revoked).toEqual(['blob:unreferenced']);
    expect(
      hasCachedCoverMemoryUrl(
        adapter,
        'mangadex',
        'cover-unreferenced',
        'https://example.com/cover-unreferenced.jpg',
      ),
    ).toBe(false);

    // Non-evicted cover stays hot in memory.
    expect(
      hasCachedCoverMemoryUrl(
        adapter,
        'mangadex',
        'cover-kept',
        'https://example.com/cover-kept.jpg',
      ),
    ).toBe(true);

    // Mounted evicted cover is detached from memory cache, but defers revocation until unmount.
    expect(
      hasCachedCoverMemoryUrl(
        adapter,
        'mangadex',
        'cover-mounted',
        'https://example.com/cover-mounted.jpg',
      ),
    ).toBe(false);
    expect(mountedEntry.detached).toBe(true);
    expect(revoked).not.toContain('blob:mounted');

    releaseCoverMemoryEntry(adapter, mountedKey, mountedEntry);
    expect(revoked).toEqual(['blob:unreferenced', 'blob:mounted']);
  });
});

async function resolveCachedPage(
  db: AppDrizzleDb,
  adapter: PlatformAdapter,
  chapter: typeof CHAPTER_1,
  pageIndex: number,
): Promise<void> {
  await getCachedPageObjectUrl({
    db,
    adapter,
    ...chapter,
    pageIndex,
    remoteUrl: `https://example.com/${chapter.chapterId}/${pageIndex}.jpg`,
  });
}

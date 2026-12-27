import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { BASE_IMAGE_DECODE_CAPABILITIES, err, ok, type AppResult } from '@app/shared';
import type { PlatformAdapter } from '@app/platform';
import { loadLocalProcedures } from '@app/db';
import { createSqlJsHarness } from '@app/db/testing';

import { resetByteFetchScheduler } from './byte-fetch-scheduler.js';
import { resolveCoverObjectUrlOutcome } from './cover-cache-store.js';
import { prefetchChapterPages } from './page-cache-store.js';
import { jpegBytes } from './testing/image-fixtures.js';

const COVER_URL = 'https://uploads.mangadex.org/covers/manga.jpg';
const PAGE_URL = 'https://uploads.mangadex.org/pages/0.jpg';
const CHAPTER = {
  providerId: 'mangadex',
  mangaId: 'manga',
  chapterId: 'chapter',
  imageCapabilities: BASE_IMAGE_DECODE_CAPABILITIES,
};

function createAdapter(
  fetchBytes: (
    url: string,
    options?: { readonly providerId?: string },
  ) => Promise<AppResult<{ data: ArrayBuffer; mimeType: string } | undefined>>,
): PlatformAdapter {
  const blobs = new Map<string, { data: ArrayBuffer; mimeType: string }>();
  let objectUrl = 0;
  return {
    blobStorage: {
      put: async (key: string, data: ArrayBuffer, mimeType: string) => {
        blobs.set(key, { data, mimeType });
        return ok(undefined);
      },
      get: async (key: string) => ok(blobs.get(key)),
      delete: async (key: string) => {
        blobs.delete(key);
        return ok(undefined);
      },
      listKeys: async () => ok([...blobs.keys()]),
      createObjectUrl: async () => ok(`blob:integration-${objectUrl++}`),
      revokeObjectUrl: async () => ok(undefined),
    },
    providerNetwork: {},
    network: { fetchBytes },
  } as unknown as PlatformAdapter;
}

describe('shared cover/page byte pacing', () => {
  // Preload lazy DB procedures before fake timers start so the first routed
  // repository call does not race a dynamic import against advanceTimersByTimeAsync(0).
  beforeAll(async () => {
    await loadLocalProcedures();
  });

  beforeEach(() => {
    vi.useFakeTimers();
    resetByteFetchScheduler();
  });

  afterEach(() => {
    resetByteFetchScheduler();
    vi.useRealTimers();
  });

  it('Given a cover and page request to the same host, Then both share one spacing gate', async () => {
    const { db } = await createSqlJsHarness();
    const fetchBytes = vi.fn<() => Promise<AppResult<{ data: ArrayBuffer; mimeType: string }>>>(
      async () => ok({ data: jpegBytes(), mimeType: 'image/jpeg' }),
    );
    const adapter = createAdapter(fetchBytes);

    const cover = resolveCoverObjectUrlOutcome({
      db,
      adapter,
      providerId: 'mangadex',
      mangaId: 'manga',
      remoteUrl: COVER_URL,
      imageCapabilities: BASE_IMAGE_DECODE_CAPABILITIES,
    });
    await vi.advanceTimersByTimeAsync(0);
    expect(fetchBytes).toHaveBeenCalledTimes(1);

    const pages = prefetchChapterPages({
      db,
      adapter,
      ...CHAPTER,
      pages: [{ pageIndex: 0, remoteUrl: PAGE_URL }],
    });
    await vi.advanceTimersByTimeAsync(0);
    // Same host: the page request waits behind the cover's 25ms spacing slot.
    expect(fetchBytes).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(24);
    expect(fetchBytes).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(fetchBytes).toHaveBeenCalledTimes(2);

    expect((await cover).kind).toBe('resolved');
    expect(await pages).toMatchObject({ fetchedPages: 1, failedPages: 0 });
  });

  it('Given a short 429 cover fetch, Then the cover and a page fetch to that host both resume', async () => {
    const { db } = await createSqlJsHarness();
    const fetchBytes = vi
      .fn<
        (
          url: string,
          options?: { readonly providerId?: string },
        ) => Promise<AppResult<{ data: ArrayBuffer; mimeType: string }>>
      >()
      .mockResolvedValueOnce(
        err({
          code: 'platform.gateway-refused',
          message: 'The shared gateway is busy or at its limit.',
          details: { status: 429, retryAfterMs: 5_000 },
        }),
      )
      .mockResolvedValue(ok({ data: jpegBytes(), mimeType: 'image/jpeg' }));
    const adapter = createAdapter(fetchBytes);

    const cover = resolveCoverObjectUrlOutcome({
      db,
      adapter,
      providerId: 'mangadex',
      mangaId: 'manga',
      remoteUrl: COVER_URL,
      imageCapabilities: BASE_IMAGE_DECODE_CAPABILITIES,
    });
    await vi.advanceTimersByTimeAsync(0);
    expect(fetchBytes).toHaveBeenCalledTimes(1);

    const pendingPages = prefetchChapterPages({
      db,
      adapter,
      ...CHAPTER,
      pages: [{ pageIndex: 0, remoteUrl: PAGE_URL }],
    });
    await vi.advanceTimersByTimeAsync(4_999);
    expect(fetchBytes).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(61);
    expect(fetchBytes).toHaveBeenCalledTimes(3);
    expect((await cover).kind).toBe('resolved');
    expect(await pendingPages).toMatchObject({ fetchedPages: 1, failedPages: 0 });
  });

  it('Given a long 429 cover fetch, Then the cover waits while a page fetch refuses fast until the horizon', async () => {
    const { db } = await createSqlJsHarness();
    const fetchBytes = vi
      .fn<
        (
          url: string,
          options?: { readonly providerId?: string },
        ) => Promise<AppResult<{ data: ArrayBuffer; mimeType: string }>>
      >()
      .mockResolvedValueOnce(
        err({
          code: 'platform.gateway-refused',
          message: 'The shared gateway is busy or at its limit.',
          details: { status: 429, retryAfterMs: 15_000 },
        }),
      )
      .mockResolvedValue(ok({ data: jpegBytes(), mimeType: 'image/jpeg' }));
    const adapter = createAdapter(fetchBytes);

    const cover = resolveCoverObjectUrlOutcome({
      db,
      adapter,
      providerId: 'mangadex',
      mangaId: 'manga',
      remoteUrl: COVER_URL,
      imageCapabilities: BASE_IMAGE_DECODE_CAPABILITIES,
    });
    await vi.advanceTimersByTimeAsync(0);
    expect(fetchBytes).toHaveBeenCalledTimes(1);

    const parked = await prefetchChapterPages({
      db,
      adapter,
      ...CHAPTER,
      pages: [{ pageIndex: 0, remoteUrl: PAGE_URL }],
    });
    expect(fetchBytes).toHaveBeenCalledTimes(1);
    expect(parked).toMatchObject({ failedPages: 1 });
    expect(parked.rateLimited).toBe(true);

    await vi.advanceTimersByTimeAsync(14_999);
    const stillParked = await prefetchChapterPages({
      db,
      adapter,
      ...CHAPTER,
      pages: [{ pageIndex: 0, remoteUrl: PAGE_URL }],
    });
    expect(fetchBytes).toHaveBeenCalledTimes(1);
    expect(stillParked.rateLimited).toBe(true);

    await vi.advanceTimersByTimeAsync(1);
    expect((await cover).kind).toBe('resolved');
    const pendingPages = prefetchChapterPages({
      db,
      adapter,
      ...CHAPTER,
      pages: [{ pageIndex: 0, remoteUrl: PAGE_URL }],
    });
    await vi.advanceTimersByTimeAsync(60);
    expect(await pendingPages).toMatchObject({ fetchedPages: 1, failedPages: 0 });
    expect(fetchBytes).toHaveBeenCalledTimes(3);
  });
});

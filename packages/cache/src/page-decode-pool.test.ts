import { describe, expect, it, vi, beforeEach } from 'vitest';
import { createPageDecodePool, type DecodedPage } from './page-decode-pool.js';
import type * as RegistryModule from './page-object-url-registry.js';
import {
  acquirePageObjectUrl,
  releasePageObjectUrl,
  type AcquirePageObjectUrlOptions,
  type PageObjectUrlInput,
} from './page-object-url-registry.js';
import type { PageCacheLookupOutcome } from './page-cache-store.js';

type StoredPage = { objectUrl: string; fromCache: boolean; byteSize: number };

const store = vi.hoisted(() => ({
  getCachedPageObjectUrl: vi.fn<(input: PageObjectUrlInput) => Promise<StoredPage | undefined>>(),
  resolvePageObjectUrl: vi.fn<(input: PageObjectUrlInput) => Promise<StoredPage | undefined>>(),
  getCachedOutcome: vi.fn<(input: PageObjectUrlInput) => Promise<PageCacheLookupOutcome>>(),
  resolveOutcome: vi.fn<(input: PageObjectUrlInput) => Promise<PageCacheLookupOutcome>>(),
}));

vi.mock('./page-cache-store.js', () => ({
  getCachedPageObjectUrl: store.getCachedPageObjectUrl,
  resolvePageObjectUrl: store.resolvePageObjectUrl,
  getCachedPageObjectUrlOutcome: store.getCachedOutcome,
  resolvePageObjectUrlOutcome: store.resolveOutcome,
}));

vi.mock('./page-object-url-registry.js', () => ({
  acquirePageObjectUrl: vi.fn<(input: PageObjectUrlInput) => Promise<StoredPage | undefined>>(),
  acquirePageObjectUrlOutcome:
    vi.fn<
      (
        input: PageObjectUrlInput,
        options?: AcquirePageObjectUrlOptions,
      ) => Promise<PageCacheLookupOutcome>
    >(),
  releasePageObjectUrl: vi.fn<(input: PageObjectUrlInput) => Promise<void>>(async () => {}),
}));

const acquire = vi.mocked(acquirePageObjectUrl);
const acquireOutcome = vi.mocked(
  (await import('./page-object-url-registry.js')).acquirePageObjectUrlOutcome,
);
const release = vi.mocked(releasePageObjectUrl);

const db = {} as never;
const adapter = {} as never;

function plan(...pageIndexes: number[]) {
  return pageIndexes.map((pageIndex) => ({
    pageIndex,
    remoteUrl: `https://example.com/${pageIndex}.jpg`,
  }));
}

function createPool(
  overrides: { concurrency?: number; maxEntries?: number; decode?: unknown } = {},
) {
  return createPageDecodePool({
    db,
    adapter,
    providerId: 'mangadex',
    mangaId: 'manga-1',
    chapterId: 'chapter-1',
    concurrency: overrides.concurrency ?? 2,
    maxEntries: overrides.maxEntries ?? 6,
    ...(overrides.decode === undefined
      ? {}
      : { decode: overrides.decode as (url: string) => Promise<DecodedPage | undefined> }),
  });
}

function deferredDecode() {
  const pending: {
    url: string;
    resolve: () => void;
    released: ReturnType<typeof vi.fn<() => void>>;
  }[] = [];
  const decode = vi.fn<(url: string) => Promise<DecodedPage | undefined>>(
    (url: string) =>
      new Promise<DecodedPage | undefined>((resolve) => {
        const released = vi.fn<() => void>();
        pending.push({
          url,
          released,
          resolve: () => resolve({ release: released }),
        });
      }),
  );
  return { decode, pending };
}

beforeEach(() => {
  acquire.mockReset();
  acquireOutcome.mockReset();
  release.mockReset();
  acquire.mockImplementation(async (input) => ({
    objectUrl: `blob:${input.pageIndex}`,
    fromCache: true,
    byteSize: 1,
  }));
  acquireOutcome.mockImplementation(async (input, options) => {
    const result = await acquire(input, options);
    return result === undefined ? { kind: 'miss' } : { kind: 'resolved', result };
  });
  store.getCachedOutcome.mockReset();
  store.resolveOutcome.mockReset();
  store.getCachedOutcome.mockImplementation(async (input) => {
    const result = await store.getCachedPageObjectUrl(input);
    return result === undefined ? { kind: 'miss' } : { kind: 'resolved', result };
  });
  store.resolveOutcome.mockImplementation(async (input) => {
    const result = await store.resolvePageObjectUrl(input);
    return result === undefined
      ? {
          kind: 'failed',
          failure: { code: 'unknown', message: 'The page could not be downloaded.' },
        }
      : { kind: 'resolved', result };
  });
  release.mockResolvedValue(undefined);
});

describe('createPageDecodePool', () => {
  it('Given a plan larger than the window, When planned, Then only maxEntries pages are acquired', async () => {
    const pool = createPool({ maxEntries: 3 });
    pool.setPlan(plan(0, 1, 2, 3, 4, 5));
    await vi.waitFor(() => expect(acquire).toHaveBeenCalledTimes(3));

    expect(acquire.mock.calls.map(([input]) => input.pageIndex)).toEqual([0, 1, 2]);
    pool.dispose();
  });

  it('Given concurrency two, When six pages are planned, Then only two decodes run at once', async () => {
    const { decode, pending } = deferredDecode();
    const pool = createPool({ concurrency: 2, maxEntries: 6, decode });
    pool.setPlan(plan(0, 1, 2));
    await vi.waitFor(() => expect(decode).toHaveBeenCalledTimes(2));

    // The third waits for a worker rather than fanning out with the burst.
    expect(pending).toHaveLength(2);
    pending[0]!.resolve();
    await vi.waitFor(() => expect(decode).toHaveBeenCalledTimes(3));
    expect(pool.snapshot().decoded).toBe(1);
    pool.dispose();
  });

  it('Given a decoded page leaves the plan, When re-planned, Then its bitmap and URL reference are released', async () => {
    const { decode, pending } = deferredDecode();
    const pool = createPool({ concurrency: 1, maxEntries: 4, decode });
    pool.setPlan(plan(1, 2));
    await vi.waitFor(() => expect(decode).toHaveBeenCalledTimes(1));
    pending[0]!.resolve();
    await vi.waitFor(() => expect(pool.snapshot().decoded).toBe(1));
    const image = pool.snapshot().decoded;
    expect(image).toBe(1);

    pool.setPlan(plan(2));
    await vi.waitFor(() => expect(release).toHaveBeenCalled());
    expect(release.mock.calls[0]?.[0]).toMatchObject({ pageIndex: 1 });
    pool.dispose();
  });

  it('Given a decode finishes after its page left the plan, When it settles, Then the bitmap is dropped, not cached', async () => {
    const { decode, pending } = deferredDecode();
    const pool = createPool({ concurrency: 1, maxEntries: 4, decode });
    pool.setPlan(plan(1));
    await vi.waitFor(() => expect(decode).toHaveBeenCalledTimes(1));

    // The turn moves on before the decode lands.
    pool.setPlan(plan(2));
    expect(release).toHaveBeenCalledWith(expect.objectContaining({ pageIndex: 1 }));

    pending[0]!.resolve();
    await vi.waitFor(() => expect(pending[0]!.released).toHaveBeenCalledTimes(1));
    // The late decode released its own handle and did not enter the window.
    expect(pool.snapshot().decoded).toBe(0);
    pool.dispose();
  });

  it('Given a page is not cached yet, When the plan is set again, Then the same page is retried', async () => {
    const { decode } = deferredDecode();
    acquire.mockImplementationOnce(async () => undefined);
    const pool = createPool({ concurrency: 1, maxEntries: 4, decode });
    pool.setPlan(plan(7));
    await vi.waitFor(() => expect(acquire).toHaveBeenCalledTimes(1));
    await vi.waitFor(() => expect(pool.snapshot().pending).toBe(0));
    expect(decode).not.toHaveBeenCalled();

    // A later sweep cached the page; re-planning picks it up.
    pool.setPlan(plan(7));
    await vi.waitFor(() => expect(acquire).toHaveBeenCalledTimes(2));
    await vi.waitFor(() => expect(decode).toHaveBeenCalledTimes(1));
    pool.dispose();
  });

  it('Given a decoded window, When the pool is disposed, Then every page is released', async () => {
    acquire.mockImplementation(async (input) => ({
      objectUrl: `blob:${input.pageIndex}`,
      fromCache: true,
      byteSize: 1,
    }));
    const decode = vi.fn<() => Promise<DecodedPage | undefined>>(async () => ({
      release: vi.fn<() => void>(),
    }));
    const pool = createPool({ concurrency: 2, maxEntries: 3, decode });
    pool.setPlan(plan(0, 1, 2));
    await vi.waitFor(() => expect(pool.snapshot().decoded).toBe(3));

    pool.dispose();
    expect(release.mock.calls.map(([input]) => input.pageIndex).sort((a, b) => a - b)).toEqual([
      0, 1, 2,
    ]);
    expect(pool.snapshot().decoded).toBe(0);
  });

  it('Given a decode failure, When the pool settles, Then the page is not counted and its URL is released', async () => {
    const decode = vi.fn<() => Promise<DecodedPage | undefined>>(async () => undefined);
    const pool = createPool({ concurrency: 1, maxEntries: 2, decode });
    pool.setPlan(plan(3));
    await vi.waitFor(() => expect(pool.snapshot().failures).toBe(1));
    expect(pool.snapshot().decoded).toBe(0);
    expect(release).toHaveBeenCalledWith(expect.objectContaining({ pageIndex: 3 }));
    pool.dispose();
  });
});

describe('createPageDecodePool URL ownership (real registry)', () => {
  const revokeObjectUrl = vi.fn<(url: string) => Promise<{ ok: true; value: undefined }>>(
    async () => ({ ok: true as const, value: undefined }),
  );
  const webAdapter = { blobStorage: { revokeObjectUrl } } as never;

  function holderInput(pageIndex: number) {
    return {
      db,
      adapter: webAdapter,
      providerId: 'mangadex',
      mangaId: 'manga-1',
      chapterId: 'chapter-1',
      pageIndex,
      remoteUrl: `https://example.com/${pageIndex}.jpg`,
      retention: 'read' as const,
    };
  }

  function createWebPool(decode: (url: string) => Promise<DecodedPage | undefined>) {
    return createPageDecodePool({
      db,
      adapter: webAdapter,
      providerId: 'mangadex',
      mangaId: 'manga-1',
      chapterId: 'chapter-1',
      concurrency: 1,
      maxEntries: 6,
      decode,
    });
  }

  beforeEach(async () => {
    const actual = await vi.importActual<typeof RegistryModule>('./page-object-url-registry.js');
    acquire.mockImplementation(actual.acquirePageObjectUrl);
    acquireOutcome.mockImplementation(actual.acquirePageObjectUrlOutcome);
    release.mockImplementation(actual.releasePageObjectUrl);
    revokeObjectUrl.mockClear();
    store.getCachedPageObjectUrl.mockReset();
    store.resolvePageObjectUrl.mockReset();
    const resolveUrl = async (input: PageObjectUrlInput) => ({
      objectUrl: `blob:page-${input.pageIndex}`,
      fromCache: true,
      byteSize: 1,
    });
    store.getCachedPageObjectUrl.mockImplementation(resolveUrl);
    store.resolvePageObjectUrl.mockImplementation(resolveUrl);
  });

  it('Given a queued page is mounted by another holder, When a plan shrink drops it, Then the holder keeps its URL', async () => {
    const { decode, pending } = deferredDecode();
    const holder = await acquirePageObjectUrl(holderInput(11));
    expect(holder?.objectUrl).toBe('blob:page-11');

    const pool = createWebPool(decode);
    // Page 12 occupies the only worker, so page 11 stays queued and owns nothing.
    pool.setPlan(plan(12, 11));
    await vi.waitFor(() => expect(decode).toHaveBeenCalledTimes(1));

    pool.setPlan(plan(12));
    expect(revokeObjectUrl).not.toHaveBeenCalled();
    const still = await acquirePageObjectUrl(holderInput(11), { cachedOnly: true });
    expect(still?.objectUrl).toBe('blob:page-11');

    pending[0]!.resolve();
    await vi.waitFor(() => expect(pool.snapshot().decoded).toBe(1));
    pool.dispose();
    await vi.waitFor(() => expect(revokeObjectUrl).toHaveBeenCalledWith('blob:page-12'));

    // Both of this test's references on page 11 are still live: two releases.
    await releasePageObjectUrl(holderInput(11));
    expect(revokeObjectUrl).not.toHaveBeenCalledWith('blob:page-11');
    await releasePageObjectUrl(holderInput(11));
    expect(revokeObjectUrl).toHaveBeenCalledWith('blob:page-11');
  });

  it('Given a decoded page leaves the plan, When it is dropped, Then it releases exactly its own reference', async () => {
    const holder = await acquirePageObjectUrl(holderInput(21));
    expect(holder).toBeDefined();
    const decode = vi.fn<() => Promise<DecodedPage | undefined>>(async () => ({
      release: vi.fn<() => void>(),
    }));
    const pool = createWebPool(decode);
    pool.setPlan(plan(21));
    await vi.waitFor(() => expect(pool.snapshot().decoded).toBe(1));

    pool.setPlan([]);
    // The pool gave its reference back; the holder's still keeps the URL alive.
    await vi.waitFor(() => expect(pool.snapshot().decoded).toBe(0));
    expect(revokeObjectUrl).not.toHaveBeenCalled();

    await releasePageObjectUrl(holderInput(21));
    expect(revokeObjectUrl).toHaveBeenCalledTimes(1);
    expect(revokeObjectUrl).toHaveBeenCalledWith('blob:page-21');
    pool.dispose();
  });

  it('Given a typed gate refusal from the cached lookup, When planned, Then no decode runs and the slot holds no URL or bitmap', async () => {
    const { decode } = deferredDecode();
    store.getCachedOutcome.mockResolvedValueOnce({
      kind: 'failed',
      failure: {
        code: 'unsupported-format',
        message: "This image uses a format this device can't display.",
        format: 'jxl',
      },
    });
    const pool = createWebPool(decode);
    pool.setPlan(plan(31));

    await vi.waitFor(() => expect(pool.snapshot().failures).toBe(1));
    expect(decode).not.toHaveBeenCalled();
    expect(revokeObjectUrl).not.toHaveBeenCalled();
    expect(pool.snapshot()).toMatchObject({ decoded: 0, pending: 0, failures: 1 });
    pool.dispose();
  });
});

describe('createPageDecodePool failure and replacement semantics', () => {
  it('Given default options, When a large plan is set, Then at most six pages are warmed two at a time', async () => {
    let active = 0;
    let peak = 0;
    const decode = vi.fn<(url: string) => Promise<DecodedPage | undefined>>(async () => {
      active += 1;
      peak = Math.max(peak, active);
      await Promise.resolve();
      active -= 1;
      return { release: vi.fn<() => void>() };
    });
    const pool = createPageDecodePool({
      db,
      adapter,
      providerId: 'mangadex',
      mangaId: 'manga-1',
      chapterId: 'chapter-1',
      decode,
    });

    pool.setPlan(plan(0, 1, 2, 3, 4, 5, 6, 7));
    await vi.waitFor(() => expect(pool.snapshot().decoded).toBe(6));

    expect(acquire.mock.calls.map(([input]) => input.pageIndex)).toEqual([0, 1, 2, 3, 4, 5]);
    expect(peak).toBe(2);
    pool.dispose();
  });

  it('Given zero concurrency and window size, When planned, Then both clamp to one page', async () => {
    const decode = vi.fn<(url: string) => Promise<DecodedPage | undefined>>(async () => ({
      release: vi.fn<() => void>(),
    }));
    const pool = createPool({ concurrency: 0, maxEntries: 0, decode });
    pool.setPlan(plan(0, 1, 2));
    await vi.waitFor(() => expect(pool.snapshot().decoded).toBe(1));

    expect(acquire).toHaveBeenCalledTimes(1);
    expect(decode).toHaveBeenCalledTimes(1);
    pool.dispose();
  });

  it('Given a reader asks for pages out of order, When planned, Then decode follows the plan order', async () => {
    const { decode, pending } = deferredDecode();
    const pool = createPool({ concurrency: 1, maxEntries: 4, decode });
    pool.setPlan(plan(2, 0, 1));

    await vi.waitFor(() => expect(decode).toHaveBeenCalledTimes(1));
    expect(pending[0]?.url).toBe('blob:2');
    pending[0]!.resolve();
    await vi.waitFor(() => expect(decode).toHaveBeenCalledTimes(2));
    expect(pending[1]?.url).toBe('blob:0');
    pending[1]!.resolve();
    await vi.waitFor(() => expect(decode).toHaveBeenCalledTimes(3));
    expect(pending[2]?.url).toBe('blob:1');
    pending[2]!.resolve();
    await vi.waitFor(() => expect(pool.snapshot().decoded).toBe(3));
    pool.dispose();
  });

  it('Given duplicate page indexes, When planned, Then only the first entry is warmed', async () => {
    const pool = createPool({ concurrency: 2, maxEntries: 4 });
    pool.setPlan([
      { pageIndex: 1, remoteUrl: 'https://example.com/first.jpg' },
      { pageIndex: 1, remoteUrl: 'https://example.com/duplicate.jpg' },
      { pageIndex: 2, remoteUrl: 'https://example.com/2.jpg' },
    ]);

    await vi.waitFor(() => expect(acquire).toHaveBeenCalledTimes(2));
    expect(acquire.mock.calls.map(([input]) => input.remoteUrl)).toEqual([
      'https://example.com/first.jpg',
      'https://example.com/2.jpg',
    ]);
    pool.dispose();
  });

  it('Given a decode already cached, When the same plan is set again, Then it is neither acquired nor decoded again', async () => {
    const decode = vi.fn<(url: string) => Promise<DecodedPage | undefined>>(async () => ({
      release: vi.fn<() => void>(),
    }));
    const pool = createPool({ concurrency: 1, maxEntries: 2, decode });
    pool.setPlan(plan(0));
    await vi.waitFor(() => expect(pool.snapshot().decoded).toBe(1));

    pool.setPlan(plan(0));
    await Promise.resolve();
    expect(acquire).toHaveBeenCalledTimes(1);
    expect(decode).toHaveBeenCalledTimes(1);
    expect(pool.snapshot().decoded).toBe(1);
    pool.dispose();
  });

  it('Given a page whose source URL changed, When re-planned, Then the old bitmap is released and the new URL is decoded', async () => {
    const firstRelease = vi.fn<() => void>();
    const secondRelease = vi.fn<() => void>();
    const decode = vi
      .fn<(url: string) => Promise<DecodedPage | undefined>>()
      .mockResolvedValueOnce({ release: firstRelease })
      .mockResolvedValueOnce({ release: secondRelease });
    const pool = createPool({ concurrency: 1, maxEntries: 2, decode });

    pool.setPlan([{ pageIndex: 0, remoteUrl: 'https://example.com/old.jpg' }]);
    await vi.waitFor(() => expect(pool.snapshot().decoded).toBe(1));
    pool.setPlan([{ pageIndex: 0, remoteUrl: 'https://example.com/new.jpg' }]);
    await vi.waitFor(() => expect(pool.snapshot().decoded).toBe(1));

    expect(firstRelease).toHaveBeenCalledTimes(1);
    expect(secondRelease).not.toHaveBeenCalled();
    expect(decode.mock.calls.map(([url]) => url)).toEqual(['blob:0', 'blob:0']);
    expect(acquire).toHaveBeenCalledTimes(2);
    pool.dispose();
    expect(secondRelease).toHaveBeenCalledTimes(1);
  });

  it('Given the pool is disposed, When setPlan is called, Then nothing is acquired', async () => {
    const pool = createPool({ concurrency: 1, maxEntries: 2 });
    pool.dispose();
    pool.setPlan(plan(0, 1));

    await Promise.resolve();
    expect(acquire).not.toHaveBeenCalled();
    expect(pool.snapshot().pending).toBe(0);
  });

  it('Given the cache lookup rejects, When the attempt fails, Then it is not held against the page and a later plan retries', async () => {
    acquire.mockRejectedValueOnce(new Error('registry unavailable'));
    const decode = vi.fn<(url: string) => Promise<DecodedPage | undefined>>(async () => ({
      release: vi.fn<() => void>(),
    }));
    const pool = createPool({ concurrency: 1, maxEntries: 2, decode });
    pool.setPlan(plan(5));

    await vi.waitFor(() => expect(pool.snapshot().failures).toBe(1));
    expect(release).not.toHaveBeenCalled();
    expect(decode).not.toHaveBeenCalled();

    pool.setPlan(plan(5));
    await vi.waitFor(() => expect(pool.snapshot().decoded).toBe(1));
    expect(acquire).toHaveBeenCalledTimes(2);
    pool.dispose();
  });

  it('Given the decoder rejects, When the attempt fails, Then its URL reference is given back', async () => {
    const decode = vi
      .fn<(url: string) => Promise<DecodedPage | undefined>>()
      .mockRejectedValueOnce(new Error('decode crashed'))
      .mockResolvedValue({ release: vi.fn<() => void>() });
    const pool = createPool({ concurrency: 1, maxEntries: 2, decode });
    pool.setPlan(plan(6));

    await vi.waitFor(() => expect(pool.snapshot().failures).toBe(1));
    expect(release).toHaveBeenCalledWith(expect.objectContaining({ pageIndex: 6 }));
    expect(pool.snapshot().decoded).toBe(0);

    pool.setPlan(plan(6));
    await vi.waitFor(() => expect(pool.snapshot().decoded).toBe(1));
    pool.dispose();
  });

  it('Given the decode observer throws, When a bitmap is ready, Then the bitmap and URL are released instead of leaked', async () => {
    const bitmapRelease = vi.fn<() => void>();
    const decode = vi.fn<() => Promise<DecodedPage | undefined>>(async () => ({
      release: bitmapRelease,
    }));
    const pool = createPageDecodePool({
      db,
      adapter,
      providerId: 'mangadex',
      mangaId: 'manga-1',
      chapterId: 'chapter-1',
      concurrency: 1,
      maxEntries: 2,
      decode,
      onDecoded: () => {
        throw new Error('metrics sink failed');
      },
    });
    pool.setPlan(plan(8));

    await vi.waitFor(() => expect(pool.snapshot().failures).toBe(1));
    expect(bitmapRelease).toHaveBeenCalledTimes(1);
    expect(release).toHaveBeenCalledWith(expect.objectContaining({ pageIndex: 8 }));
    expect(pool.snapshot().decoded).toBe(0);
    pool.dispose();
  });

  it('Given the pool is disposed while a decode is in flight, When it settles, Then the bitmap is discarded and the URL reference returned', async () => {
    const { decode, pending } = deferredDecode();
    const pool = createPool({ concurrency: 1, maxEntries: 2, decode });
    pool.setPlan(plan(9));
    await vi.waitFor(() => expect(decode).toHaveBeenCalledTimes(1));
    pool.dispose();

    pending[0]!.resolve();
    await vi.waitFor(() => expect(pending[0]!.released).toHaveBeenCalledTimes(1));
    expect(release).toHaveBeenCalledWith(expect.objectContaining({ pageIndex: 9 }));
    expect(pool.snapshot().decoded).toBe(0);
  });
});

describe('createPageDecodePool default image decoder', () => {
  it('Given no Image constructor, When warming a page, Then the page counts as failed and releases its URL', async () => {
    vi.stubGlobal('Image', undefined);
    try {
      const pool = createPool({ concurrency: 1, maxEntries: 2 });
      pool.setPlan(plan(4));
      await vi.waitFor(() => expect(pool.snapshot().failures).toBe(1));
      expect(pool.snapshot().decoded).toBe(0);
      expect(release).toHaveBeenCalledWith(expect.objectContaining({ pageIndex: 4 }));
      pool.dispose();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('Given a detached image that decodes asynchronously, When warmed and released, Then the element keeps the bitmap until its source is cleared', async () => {
    const instances: { decoding: string; src: string }[] = [];
    class DecodingImage {
      decoding = '';
      src = '';
      constructor() {
        instances.push(this);
      }
      decode(): Promise<void> {
        return Promise.resolve();
      }
    }
    vi.stubGlobal('Image', DecodingImage);
    try {
      const pool = createPool({ concurrency: 1, maxEntries: 2 });
      pool.setPlan(plan(1));
      await vi.waitFor(() => expect(pool.snapshot().decoded).toBe(1));

      expect(instances).toHaveLength(1);
      expect(instances[0]?.decoding).toBe('async');
      expect(instances[0]?.src).toBe('blob:1');

      pool.setPlan([]);
      expect(pool.snapshot().decoded).toBe(0);
      expect(instances[0]?.src).toBe('');
      pool.dispose();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('Given an image without decode(), When it loads, Then the warmed page is kept', async () => {
    const instances: { src: string; onload?: () => void; onerror?: (error: unknown) => void }[] =
      [];
    class LoadImage {
      decoding = '';
      src = '';
      onload?: () => void;
      onerror?: (error: unknown) => void;
      constructor() {
        instances.push(this);
        queueMicrotask(() => this.onload?.());
      }
    }
    vi.stubGlobal('Image', LoadImage);
    try {
      const pool = createPool({ concurrency: 1, maxEntries: 2 });
      pool.setPlan(plan(2));
      await vi.waitFor(() => expect(pool.snapshot().decoded).toBe(1));

      expect(instances[0]?.src).toBe('blob:2');
      pool.setPlan([]);
      expect(instances[0]?.src).toBe('');
      pool.dispose();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('Given an image without decode(), When loading errors, Then the page counts as failed and its URL is released', async () => {
    class BrokenImage {
      decoding = '';
      src = '';
      onload?: () => void;
      onerror?: (error: unknown) => void;
      constructor() {
        queueMicrotask(() => this.onerror?.(new Error('page image failed')));
      }
    }
    vi.stubGlobal('Image', BrokenImage);
    try {
      const pool = createPool({ concurrency: 1, maxEntries: 2 });
      pool.setPlan(plan(3));
      await vi.waitFor(() => expect(pool.snapshot().failures).toBe(1));
      expect(pool.snapshot().decoded).toBe(0);
      expect(release).toHaveBeenCalledWith(expect.objectContaining({ pageIndex: 3 }));
      pool.dispose();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('Given Image.decode() rejects, When warming, Then the page counts as failed and releases its URL', async () => {
    class RejectingImage {
      decoding = '';
      src = '';
      decode(): Promise<void> {
        return Promise.reject(new Error('decode failed'));
      }
    }
    vi.stubGlobal('Image', RejectingImage);
    try {
      const pool = createPool({ concurrency: 1, maxEntries: 2 });
      pool.setPlan(plan(5));
      await vi.waitFor(() => expect(pool.snapshot().failures).toBe(1));
      expect(pool.snapshot().decoded).toBe(0);
      expect(release).toHaveBeenCalledWith(expect.objectContaining({ pageIndex: 5 }));
      pool.dispose();
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

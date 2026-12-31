// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { createRoot } from 'react-dom/client';
import { act } from 'react';
import { getDefaultReaderSettings, toChapterPageId } from '@app/shared';
import type { CoverCacheContextValue } from '@app/cache';

import { useChapterPrefetch } from './use-chapter-cache.js';
import { toReaderEngineSettings } from '../core/to-reader-engine-settings.js';
import type { ReaderPageData } from '../core/reader-page-data.js';

const mocks = vi.hoisted(() => ({
  holdReaderLocks: vi.fn<(chapter: unknown) => () => void>(() => vi.fn<() => void>()),
  prefetchChapterPages: vi.fn<(input: { signal?: AbortSignal }) => Promise<void>>(async () => {}),
  markChapterPagesAsRead: vi.fn<() => Promise<void>>(async () => {}),
  evictCacheToLimit: vi.fn<() => Promise<{ evictedCount: number; failedBlobKeys: string[] }>>(
    async () => ({ evictedCount: 0, failedBlobKeys: [] }),
  ),
  listCachedChapterPageIndexes: vi.fn<() => Promise<number[]>>(async () => []),
}));

vi.mock('@app/cache', () => mocks);

function buildData(
  pageCount = 2,
  overrides: Partial<ReturnType<typeof getDefaultReaderSettings>> = {},
): ReaderPageData {
  const settings = { ...getDefaultReaderSettings(), ...overrides };
  const pages = Array.from({ length: pageCount }, (_value, index) => ({
    id: toChapterPageId(`page-${index}`),
    index,
    image: { url: `https://example.com/${index}.jpg` },
  }));
  return {
    chapter: {
      id: 'chapter-1',
      mangaId: 'manga-1',
      title: 'Chapter 1',
      pages,
      pageCount: pages.length,
    },
    mangaId: 'manga-1' as ReaderPageData['mangaId'],
    chapterId: 'chapter-1' as ReaderPageData['chapterId'],
    providerId: 'mangadex',
    initialPageIndex: 0,
    settings,
    engineSettings: toReaderEngineSettings(settings),
  };
}

function Probe({
  data,
  context,
  activePageIndex,
  onPrefetchMetric,
  onWarmNextChapter,
}: {
  readonly data: ReaderPageData;
  readonly context: CoverCacheContextValue;
  readonly activePageIndex?: number;
  readonly onPrefetchMetric?: (metric: {
    readonly pages: number;
    readonly failures: number;
    readonly bytes: number;
    readonly durationMs: number;
  }) => void;
  readonly onWarmNextChapter?: (nextChapterId: ReaderPageData['chapterId']) => void;
}) {
  useChapterPrefetch(
    data,
    context,
    activePageIndex === undefined ? data.initialPageIndex : activePageIndex,
    onPrefetchMetric,
    undefined,
    onWarmNextChapter,
  );
  return null;
}

interface Deferred {
  readonly promise: Promise<void>;
  readonly resolve: () => void;
  readonly signal: () => AbortSignal | undefined;
}

/** One controllable prefetch sweep, so a test can settle them out of order. */
function deferredPrefetch(): Deferred {
  let resolve!: () => void;
  let signal: AbortSignal | undefined;
  const promise = new Promise<void>((settle) => {
    resolve = settle;
  });
  mocks.prefetchChapterPages.mockImplementationOnce((input) => {
    signal = input.signal;
    return promise;
  });
  return { promise, resolve, signal: () => signal };
}

describe('useChapterPrefetch cache sweep', () => {
  it('prefetches only upcoming pages and stops when preload is disabled', async () => {
    mocks.prefetchChapterPages.mockClear();
    const context = {
      db: {} as CoverCacheContextValue['db'],
      adapter: {} as CoverCacheContextValue['adapter'],
      cacheLimitBytes: 1024,
    };
    const data = buildData();
    const container = document.createElement('div');
    const root = createRoot(container);
    await act(async () => root.render(<Probe data={data} context={context} />));
    expect(mocks.prefetchChapterPages.mock.calls[0]?.[0]).toMatchObject({
      pages: [{ pageIndex: 1, remoteUrl: 'https://example.com/1.jpg' }],
    });
    mocks.prefetchChapterPages.mockClear();
    await act(async () =>
      root.render(
        <Probe
          data={{ ...data, settings: { ...data.settings, lowMemoryMode: true, preloadAhead: 0 } }}
          context={context}
        />,
      ),
    );
    expect(mocks.prefetchChapterPages).not.toHaveBeenCalled();
    act(() => root.unmount());
  });

  it('Given data saver, When the chapter opens or a page turns, Then no page is prefetched', async () => {
    mocks.prefetchChapterPages.mockClear();
    const context = {
      db: {} as CoverCacheContextValue['db'],
      adapter: {} as CoverCacheContextValue['adapter'],
      cacheLimitBytes: 1024,
    };
    const data = buildData(8, { dataSaver: true, preloadAhead: 4, preloadBehind: 2 });
    const root = createRoot(document.createElement('div'));
    await act(async () => root.render(<Probe data={data} context={context} activePageIndex={2} />));
    await act(async () => root.render(<Probe data={data} context={context} activePageIndex={3} />));
    expect(mocks.prefetchChapterPages).not.toHaveBeenCalled();

    // Turning it off restores the sweep.
    const off = { ...data, settings: { ...data.settings, dataSaver: false } };
    await act(async () => root.render(<Probe data={off} context={context} activePageIndex={3} />));
    expect(mocks.prefetchChapterPages).toHaveBeenCalled();
    act(() => root.unmount());
  });

  it('Given preloadBehind, When the sweep plans mid-chapter, Then it warms that many pages behind', async () => {
    const context = {
      db: {} as CoverCacheContextValue['db'],
      adapter: {} as CoverCacheContextValue['adapter'],
      cacheLimitBytes: 1024,
    };
    const planned = async (preloadBehind: number) => {
      mocks.prefetchChapterPages.mockClear();
      const root = createRoot(document.createElement('div'));
      const data = buildData(8, { preloadAhead: 1, preloadBehind });
      await act(async () =>
        root.render(<Probe data={data} context={context} activePageIndex={5} />),
      );
      const call = mocks.prefetchChapterPages.mock.calls[0]?.[0] as unknown as {
        pages: { pageIndex: number }[];
      };
      act(() => root.unmount());
      return call.pages.map((page) => page.pageIndex);
    };

    expect(await planned(2)).toEqual([4, 6, 3]);
    expect(await planned(0)).toEqual([6]);
  });
  it('Given a prefetched chapter, When maintenance runs, Then it protects the open chapter with the reader limit', async () => {
    const db = { id: 'db' } as unknown as CoverCacheContextValue['db'];
    const adapter = {} as unknown as CoverCacheContextValue['adapter'];
    const data = buildData();
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);

    await act(async () => {
      root.render(<Probe data={data} context={{ db, adapter, cacheLimitBytes: 1024 }} />);
    });

    await vi.waitFor(() => expect(mocks.evictCacheToLimit).toHaveBeenCalledTimes(1));
    expect(mocks.markChapterPagesAsRead).toHaveBeenCalledWith(db, {
      providerId: 'mangadex',
      mangaId: 'manga-1',
      chapterId: 'chapter-1',
    });
    expect(mocks.evictCacheToLimit).toHaveBeenCalledWith(db, adapter, {
      limitBytes: 1024,
      protectChapter: {
        providerId: 'mangadex',
        mangaId: 'manga-1',
        chapterId: 'chapter-1',
      },
    });
    expect(mocks.holdReaderLocks).toHaveBeenCalledWith(
      {
        providerId: 'mangadex',
        mangaId: 'manga-1',
        chapterId: 'chapter-1',
      },
      expect.any(Function),
    );
    const releaseLocks = mocks.holdReaderLocks.mock.results[0]?.value;

    act(() => root.unmount());
    expect(releaseLocks).toHaveBeenCalledTimes(1);
    container.remove();
  });

  it('Given a settings change, When the same chapter rerenders, Then prefetch does not run twice and the locks stay held', async () => {
    mocks.prefetchChapterPages.mockClear();
    mocks.markChapterPagesAsRead.mockClear();
    mocks.evictCacheToLimit.mockClear();
    mocks.holdReaderLocks.mockClear();
    const db = { id: 'db' } as unknown as CoverCacheContextValue['db'];
    const adapter = {} as unknown as CoverCacheContextValue['adapter'];
    const context = { db, adapter, cacheLimitBytes: 1024 };
    const data = buildData();
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);

    await act(async () => root.render(<Probe data={data} context={context} />));
    await vi.waitFor(() => expect(mocks.evictCacheToLimit).toHaveBeenCalledTimes(1));

    // A settings toggle replaces the query data object but keeps the page array.
    const changed = { ...data, settings: { ...data.settings, tapZoneLayout: 'grid' as const } };
    await act(async () => root.render(<Probe data={changed} context={context} />));

    expect(mocks.prefetchChapterPages).toHaveBeenCalledTimes(1);
    expect(mocks.holdReaderLocks).toHaveBeenCalledTimes(1);
    act(() => root.unmount());
    container.remove();
  });

  it('Given a prefetch budget change, When the chapter rerenders, Then prefetch runs with the new budget', async () => {
    mocks.prefetchChapterPages.mockClear();
    mocks.evictCacheToLimit.mockClear();
    const db = { id: 'db' } as unknown as CoverCacheContextValue['db'];
    const adapter = {} as unknown as CoverCacheContextValue['adapter'];
    const context = { db, adapter, cacheLimitBytes: 1024 };
    const data = buildData();
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);

    await act(async () => root.render(<Probe data={data} context={context} />));
    await vi.waitFor(() => expect(mocks.evictCacheToLimit).toHaveBeenCalledTimes(1));

    const changed = {
      ...data,
      settings: { ...data.settings, prefetchBudgetBytes: data.settings.prefetchBudgetBytes + 1 },
    };
    await act(async () => root.render(<Probe data={changed} context={context} />));

    expect(mocks.prefetchChapterPages).toHaveBeenCalledTimes(2);
    expect(mocks.prefetchChapterPages.mock.calls[1]?.[0]).toMatchObject({
      budgetBytes: data.settings.prefetchBudgetBytes + 1,
    });
    act(() => root.unmount());
    container.remove();
  });

  it('Given an unmount, When the prefetch resolves, Then cleanup is skipped and the sweep is aborted', async () => {
    mocks.prefetchChapterPages.mockClear();
    mocks.markChapterPagesAsRead.mockClear();
    mocks.evictCacheToLimit.mockClear();
    let resolvePrefetch!: () => void;
    mocks.prefetchChapterPages.mockImplementation(
      () => new Promise<void>((resolve) => (resolvePrefetch = resolve)),
    );
    const db = { id: 'db' } as unknown as CoverCacheContextValue['db'];
    const adapter = {} as unknown as CoverCacheContextValue['adapter'];
    const data = buildData();
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);

    await act(async () => {
      root.render(<Probe data={data} context={{ db, adapter, cacheLimitBytes: 1024 }} />);
    });
    await vi.waitFor(() => expect(mocks.prefetchChapterPages).toHaveBeenCalledTimes(1));
    const signal = mocks.prefetchChapterPages.mock.calls[0]?.[0].signal;

    act(() => root.unmount());
    expect(signal?.aborted).toBe(true);
    await act(async () => resolvePrefetch());

    expect(mocks.markChapterPagesAsRead).not.toHaveBeenCalled();
    expect(mocks.evictCacheToLimit).not.toHaveBeenCalled();
    container.remove();
  });

  it('Given a rate-limited prefetch sweep, When it settles, Then failures are reported without another sweep', async () => {
    mocks.prefetchChapterPages.mockClear();
    mocks.markChapterPagesAsRead.mockClear();
    mocks.evictCacheToLimit.mockClear();
    mocks.prefetchChapterPages.mockResolvedValueOnce({
      downloadedBytes: 0,
      cachedPages: 0,
      fetchedPages: 0,
      failedPages: 1,
      failures: [{ pageIndex: 1, code: 'network' }],
      rateLimited: true,
      retryAfterMs: 5_000,
    } as never);
    const onPrefetchMetric = vi.fn<(metric: { failures: number }) => void>();
    const db = { id: 'db' } as unknown as CoverCacheContextValue['db'];
    const adapter = {} as unknown as CoverCacheContextValue['adapter'];
    const data = buildData(3);
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);

    await act(async () => {
      root.render(
        <Probe
          data={data}
          context={{ db, adapter, cacheLimitBytes: 1024 }}
          onPrefetchMetric={onPrefetchMetric}
        />,
      );
    });
    await vi.waitFor(() => expect(mocks.evictCacheToLimit).toHaveBeenCalledTimes(1));

    expect(onPrefetchMetric).toHaveBeenCalledWith(
      expect.objectContaining({ failures: 1, bytes: 0 }),
    );
    expect(mocks.prefetchChapterPages).toHaveBeenCalledTimes(1);
    expect(mocks.evictCacheToLimit).toHaveBeenCalledTimes(1);
    act(() => root.unmount());
    container.remove();
  });
});

describe('useChapterPrefetch page-turn plans', () => {
  const context = {
    db: {} as CoverCacheContextValue['db'],
    adapter: {} as CoverCacheContextValue['adapter'],
    cacheLimitBytes: 1024,
  };

  function mountProbe(data: ReaderPageData) {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    return {
      container,
      root,
      render: (activePageIndex: number) =>
        root.render(<Probe data={data} context={context} activePageIndex={activePageIndex} />),
      unmount: () => {
        act(() => root.unmount());
        container.remove();
      },
    };
  }

  it('Given a page turn, When the old sweep resolves late, Then its queued-away plan never writes maintenance', async () => {
    mocks.prefetchChapterPages.mockReset();
    mocks.markChapterPagesAsRead.mockClear();
    mocks.evictCacheToLimit.mockClear();
    const data = buildData(6);
    const first = deferredPrefetch();
    const second = deferredPrefetch();
    const probe = mountProbe(data);

    await act(async () => probe.render(0));
    expect(first.signal()?.aborted).toBe(false);

    await act(async () => probe.render(3));
    // The turn cancelled the previous plan before issuing the new one.
    expect(first.signal()?.aborted).toBe(true);
    expect(second.signal()?.aborted).toBe(false);
    expect(mocks.prefetchChapterPages.mock.calls[1]?.[0]).toMatchObject({
      pages: [
        { pageIndex: 2, remoteUrl: 'https://example.com/2.jpg' },
        { pageIndex: 4, remoteUrl: 'https://example.com/4.jpg' },
        { pageIndex: 5, remoteUrl: 'https://example.com/5.jpg' },
      ],
    });

    // The final page's sweep settles first.
    await act(async () => second.resolve());
    await vi.waitFor(() => expect(mocks.evictCacheToLimit).toHaveBeenCalledTimes(1));

    // The stale sweep settling afterwards is ignored, so no older plan can
    // rewrite read state or evict against the page the reader is on.
    await act(async () => first.resolve());
    expect(mocks.markChapterPagesAsRead).toHaveBeenCalledTimes(1);
    expect(mocks.evictCacheToLimit).toHaveBeenCalledTimes(1);

    probe.unmount();
  });

  it('Given rapid page turns, When each settles, Then every older sweep is aborted and only the last one writes', async () => {
    mocks.prefetchChapterPages.mockReset();
    mocks.markChapterPagesAsRead.mockClear();
    mocks.evictCacheToLimit.mockClear();
    const data = buildData(6);
    const sweeps = [deferredPrefetch(), deferredPrefetch(), deferredPrefetch(), deferredPrefetch()];
    const probe = mountProbe(data);

    for (const [turn, sweep] of sweeps.entries()) {
      await act(async () => probe.render(turn));
      expect(sweep.signal()?.aborted).toBe(false);
      // Every earlier plan is cancelled by the turn that replaced it.
      for (const earlier of sweeps.slice(0, turn)) {
        expect(earlier.signal()?.aborted).toBe(true);
      }
    }

    // Settle out of order: newest first, then the stale ones oldest last.
    await act(async () => sweeps[3]!.resolve());
    await vi.waitFor(() => expect(mocks.evictCacheToLimit).toHaveBeenCalledTimes(1));
    for (const stale of [sweeps[0]!, sweeps[1]!, sweeps[2]!]) {
      await act(async () => stale.resolve());
    }
    expect(mocks.markChapterPagesAsRead).toHaveBeenCalledTimes(1);
    expect(mocks.evictCacheToLimit).toHaveBeenCalledTimes(1);
    // Only the last turn goes on to the rest of the chapter.
    expect(mocks.prefetchChapterPages.mock.calls.slice(3).map(([input]) => input)).toMatchObject([
      { pages: [{ pageIndex: 2 }, { pageIndex: 4 }, { pageIndex: 5 }] },
      { pages: [{ pageIndex: 1 }, { pageIndex: 0 }], concurrency: 2 },
    ]);

    probe.unmount();
  });

  it('Given sequential page turns in one chapter, When fewer than 10 pages are fetched, Then eviction is debounced until 10 fetched pages accumulate', async () => {
    mocks.prefetchChapterPages.mockReset();
    mocks.markChapterPagesAsRead.mockClear();
    mocks.evictCacheToLimit.mockClear();
    // Four new pages around each turn, and nothing new in the rest of the chapter.
    mocks.prefetchChapterPages.mockImplementation(
      async (input) =>
        ({
          downloadedBytes: 100,
          cachedPages: 0,
          fetchedPages: 'concurrency' in input ? 0 : 4,
          failedPages: 0,
          failures: [],
        }) as never,
    );
    const data = buildData(20);
    const probe = mountProbe(data);

    // First settled sweep for the chapter runs eviction once.
    await act(async () => probe.render(0));
    await vi.waitFor(() => expect(mocks.evictCacheToLimit).toHaveBeenCalledTimes(1));

    // Second turn fetches 4 pages (total 4 < 10 since last eviction): skips eviction.
    await act(async () => probe.render(1));
    await vi.waitFor(() => expect(mocks.prefetchChapterPages).toHaveBeenCalledTimes(4));
    expect(mocks.evictCacheToLimit).toHaveBeenCalledTimes(1);

    // Third turn fetches 4 more (total 8 < 10): still skips eviction.
    await act(async () => probe.render(2));
    await vi.waitFor(() => expect(mocks.prefetchChapterPages).toHaveBeenCalledTimes(6));
    expect(mocks.evictCacheToLimit).toHaveBeenCalledTimes(1);

    // Fourth turn fetches 4 more (total 12 >= 10): triggers eviction again.
    await act(async () => probe.render(3));
    await vi.waitFor(() => expect(mocks.evictCacheToLimit).toHaveBeenCalledTimes(2));

    probe.unmount();
  });

  it('Given the near pages are here, Then the rest of the chapter follows, except with a spent budget, a rate limit or low memory', async () => {
    const asked = async (
      outcome: { readonly downloadedBytes: number; readonly rateLimited?: boolean },
      settings: Parameters<typeof buildData>[1] = {},
    ) => {
      mocks.prefetchChapterPages.mockReset();
      mocks.prefetchChapterPages.mockResolvedValue(outcome as never);
      const probe = mountProbe(buildData(9, { preloadAhead: 2, preloadBehind: 1, ...settings }));
      await act(async () => probe.render(3));
      probe.unmount();
      return mocks.prefetchChapterPages.mock.calls.map(([input]) => {
        const { pages, budgetBytes } = input as unknown as {
          pages: { pageIndex: number }[];
          budgetBytes: number;
        };
        return [pages.map((page) => page.pageIndex), budgetBytes];
      });
    };
    const near = [2, 4, 5];
    const rest = [6, 7, 8, 1, 0];
    expect(await asked({ downloadedBytes: 30 }, { prefetchBudgetBytes: 100 })).toEqual([
      [near, 100],
      [rest, 70],
    ]);
    expect(await asked({ downloadedBytes: 30 }, { prefetchBudgetBytes: 0 })).toEqual([
      [near, 0],
      [rest, 0],
    ]);
    expect(await asked({ downloadedBytes: 100 }, { prefetchBudgetBytes: 100 })).toHaveLength(1);
    expect(await asked({ downloadedBytes: 0, rateLimited: true })).toHaveLength(1);
    expect(await asked({ downloadedBytes: 0 }, { lowMemoryMode: true })).toHaveLength(1);
  });

  it('Given pages that failed, When the reader turns, Then the next sweeps leave them out and the chapter has one budget', async () => {
    mocks.prefetchChapterPages.mockReset();
    const swept: { pages: number[]; budget: number }[] = [];
    mocks.prefetchChapterPages.mockImplementation((async (input: {
      pages: { pageIndex: number }[];
      budgetBytes: number;
      onPage: (page: { pageIndex: number }, outcome: unknown) => void;
    }) => {
      swept.push({
        pages: input.pages.map((page) => page.pageIndex),
        budget: input.budgetBytes,
      });
      let downloadedBytes = 0;
      for (const page of input.pages) {
        const gone = page.pageIndex % 2 === 1;
        if (!gone) downloadedBytes += 10;
        input.onPage(
          page,
          gone
            ? { status: 'failed', failure: { code: 'network', message: '', gone: true } }
            : { status: 'fetched', byteSize: 10 },
        );
      }
      return { downloadedBytes, cachedPages: 0, fetchedPages: 0, failedPages: 0, failures: [] };
    }) as never);
    const data = buildData(8, { preloadAhead: 1, preloadBehind: 0, prefetchBudgetBytes: 100 });
    const root = createRoot(document.createElement('div'));
    await act(async () => root.render(<Probe data={data} context={context} activePageIndex={0} />));
    await vi.waitFor(() => expect(swept).toHaveLength(2));
    expect(swept).toEqual([
      { pages: [1], budget: 100 },
      { pages: [2, 3, 4, 5, 6, 7], budget: 100 },
    ]);
    await act(async () => root.render(<Probe data={data} context={context} activePageIndex={2} />));
    await vi.waitFor(() => expect(swept).toHaveLength(4));
    // Page 3 is gone, and 30 of the 100 bytes went to the first turn.
    expect(swept[2]).toEqual({ pages: [], budget: 100 });
    expect(swept[3]?.budget).toBe(70);
    expect(swept[3]?.pages.filter((page) => page % 2 === 1)).toEqual([]);

    // Each sweep keeps what is on its way over a page turn, and stops when the site is down.
    const { keepStarted, paused, onPage } = mocks.prefetchChapterPages.mock.lastCall![0] as {
      keepStarted?: boolean;
      paused?: () => boolean;
      onPage?: (page: { pageIndex: number }, outcome: unknown) => void;
    };
    expect(keepStarted).toBe(true);
    expect(paused?.()).toBe(false);
    for (const pageIndex of [2, 4, 6]) {
      onPage?.({ pageIndex }, { status: 'failed', failure: { code: 'network', message: '' } });
    }
    expect(paused?.()).toBe(true);
    act(() => root.unmount());
  });

  it('Given a chapter that is all here, When its first page is still open, Then the next one warms, except with missing pages, an uncached open page, a rate limit, a spent budget or low memory', async () => {
    const nextChapterId = 'chapter-2' as ReaderPageData['chapterId'];
    /** How often the next chapter warmed, when each sweep brings all its pages but `missing`. */
    const warmed = async (
      { missing = 0, pages = 9, bytes = 10, openCached = true, ...outcome },
      settings: Parameters<typeof buildData>[1] = {},
    ) => {
      mocks.prefetchChapterPages.mockReset();
      mocks.listCachedChapterPageIndexes.mockReset();
      mocks.listCachedChapterPageIndexes.mockResolvedValue(
        openCached
          ? Array.from({ length: pages }, (_value, index) => index)
          : [1, 2, 3, 4, 5, 6, 7, 8],
      );
      mocks.prefetchChapterPages.mockImplementation((async (input: {
        pages: readonly unknown[];
      }) => ({
        downloadedBytes: bytes,
        cachedPages: 1,
        fetchedPages: input.pages.length - 1 - missing,
        failedPages: missing,
        failures: [],
        ...outcome,
      })) as never);
      const onWarmNextChapter = vi.fn<(id: ReaderPageData['chapterId']) => void>();
      const root = createRoot(document.createElement('div'));
      const data = { ...buildData(pages, { preloadAhead: 2, ...settings }), nextChapterId };
      for (const activePageIndex of [0, 1]) {
        await act(async () =>
          root.render(<Probe {...{ data, context, activePageIndex, onWarmNextChapter }} />),
        );
      }
      act(() => root.unmount());
      return onWarmNextChapter.mock.calls.length;
    };
    expect(await warmed({})).toBe(1);
    expect(await warmed({ missing: 1 })).toBe(0);
    expect(await warmed({ openCached: false })).toBe(0);
    expect(await warmed({ rateLimited: true })).toBe(0);
    expect(await warmed({ bytes: 100 }, { prefetchBudgetBytes: 100 })).toBe(0);
    expect(await warmed({}, { lowMemoryMode: true })).toBe(0);
    // The last pages of the chapter used up what was left of the budget.
    expect(await warmed({ bytes: 60 }, { prefetchBudgetBytes: 100 })).toBe(0);
  });

  it.each([
    ['next to the open one', 1],
    ['further on', 7],
  ])(
    'Given a page %s that the site does not have, When the reader turns onto and past it, Then the next chapter waits for the last 25%%',
    async (_where, broken) => {
      mocks.prefetchChapterPages.mockReset();
      mocks.listCachedChapterPageIndexes.mockReset();
      mocks.listCachedChapterPageIndexes.mockResolvedValue(
        Array.from({ length: 12 }, (_value, index) => index).filter((index) => index !== broken),
      );
      mocks.prefetchChapterPages.mockImplementation((async (input: {
        pages: { pageIndex: number }[];
        onPage: (page: { pageIndex: number }, outcome: unknown) => void;
      }) => {
        const failed = input.pages.filter((page) => page.pageIndex === broken);
        const gone = { code: 'network', message: '', gone: true };
        for (const page of failed) input.onPage(page, { status: 'failed', failure: gone });
        return {
          downloadedBytes: 0,
          cachedPages: 0,
          fetchedPages: input.pages.length - failed.length,
          failedPages: failed.length,
          failures: [],
        };
      }) as never);
      const onWarmNextChapter = vi.fn<(id: ReaderPageData['chapterId']) => void>();
      const nextChapterId = 'chapter-2' as ReaderPageData['chapterId'];
      const data = { ...buildData(12, { preloadAhead: 2 }), nextChapterId };
      const root = createRoot(document.createElement('div'));
      const open = (activePageIndex: number) =>
        act(async () =>
          root.render(<Probe {...{ data, context, activePageIndex, onWarmNextChapter }} />),
        );
      for (const page of [0, broken, 2, 4]) await open(page);
      expect(onWarmNextChapter).not.toHaveBeenCalled();
      await open(8);
      expect(onWarmNextChapter).toHaveBeenCalledTimes(1);
      act(() => root.unmount());
    },
  );

  it('Given a chapter with nextChapterId, When reaching the last 25%, Then onWarmNextChapter fires once and respects dataSaver', async () => {
    mocks.prefetchChapterPages.mockReset();
    mocks.prefetchChapterPages.mockResolvedValue(undefined);
    const onWarmNextChapter = vi.fn<(id: ReaderPageData['chapterId']) => void>();
    const nextChapterId = 'chapter-2' as ReaderPageData['chapterId'];
    const data: ReaderPageData = { ...buildData(8), nextChapterId };

    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);

    // Pages 0..4 are below 75% (5/8 = 0.625): must not warm yet.
    await act(async () =>
      root.render(
        <Probe
          data={data}
          context={context}
          activePageIndex={4}
          onWarmNextChapter={onWarmNextChapter}
        />,
      ),
    );
    expect(onWarmNextChapter).not.toHaveBeenCalled();

    // Page 5 is 6/8 = 0.75: warms nextChapterId once.
    await act(async () =>
      root.render(
        <Probe
          data={data}
          context={context}
          activePageIndex={5}
          onWarmNextChapter={onWarmNextChapter}
        />,
      ),
    );
    expect(onWarmNextChapter).toHaveBeenCalledTimes(1);
    expect(onWarmNextChapter).toHaveBeenCalledWith(nextChapterId);

    // Turning further to page 6 does not fire again for the same chapter pair.
    await act(async () =>
      root.render(
        <Probe
          data={data}
          context={context}
          activePageIndex={6}
          onWarmNextChapter={onWarmNextChapter}
        />,
      ),
    );
    expect(onWarmNextChapter).toHaveBeenCalledTimes(1);

    // Data saver skips next-chapter warm-up even on the last page.
    const onWarmDataSaver = vi.fn<(id: ReaderPageData['chapterId']) => void>();
    const saverData: ReaderPageData = {
      ...buildData(8, { dataSaver: true }),
      chapterId: 'chapter-3' as ReaderPageData['chapterId'],
      nextChapterId: 'chapter-4' as ReaderPageData['chapterId'],
    };
    await act(async () =>
      root.render(
        <Probe
          data={saverData}
          context={context}
          activePageIndex={7}
          onWarmNextChapter={onWarmDataSaver}
        />,
      ),
    );
    expect(onWarmDataSaver).not.toHaveBeenCalled();

    act(() => root.unmount());
    container.remove();
  });
});

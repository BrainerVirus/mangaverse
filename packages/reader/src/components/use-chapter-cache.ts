import { useEffect, useEffectEvent, useRef, useState } from 'react';
import {
  evictCacheToLimit,
  holdReaderLocks,
  listCachedChapterPageIndexes,
  markChapterPagesAsRead,
  prefetchChapterPages,
  type CoverCacheContextValue,
} from '@app/cache';
import { useStateReducer } from '@app/design-system';
import type { ChapterId } from '@app/shared';
import { createPreloadPlan } from '../core/preload.js';
import type { ReaderPageData } from '../core/reader-page-data.js';
import { resolveScrollPreloadAhead } from '../core/scroll-layout.js';
import { createPrefetchMemory, type PrefetchMemory } from './prefetch-memory.js';

/** Run cache eviction once on chapter open and after every N newly fetched pages. */
const EVICT_EVERY_FETCHED_PAGES = 10;
/** The rest of the chapter comes a little slower, so the page being read always has a free slot. */
const REST_CONCURRENCY = 2;
/**
 * Fraction through a chapter where the next chapter starts warming in the background, when the pages
 * of this one are not all here before that.
 */
const NEXT_CHAPTER_WARM_PROGRESS = 0.75;

/**
 * A rejected reader lock leaves this tab invisible to other tabs' eviction
 * probes, so the chapter it is reading can be reclaimed underneath it. Reading
 * cannot block on the lock, so the failure is surfaced instead of swallowed.
 */
function reportReaderLocksUnavailable(): void {
  // oxlint-disable-next-line no-console -- ruling: web-console-diagnostics: a missing reader lock is non-fatal and has no UI state; this warn is the only signal that another tab cannot see this open chapter.
  // react-doctor-disable-next-line eslint/no-console -- ruling: web-console-diagnostics: a missing reader lock is non-fatal and has no UI state; this warn is the only signal that another tab cannot see this open chapter.
  console.warn('[reader] Web Locks unavailable; another tab may evict this open chapter.');
}

/**
 * Warms the chapter's pages into the blob cache and marks them read: the ones around the active
 * page first, then the rest of the chapter, so a fast scroll lands on pages that are already here.
 * Low-memory mode and data saver stay with the near pages.
 */
export function useChapterPrefetch(
  data: ReaderPageData | undefined,
  cacheContext: CoverCacheContextValue | null,
  activePageIndex = data?.initialPageIndex ?? 0,
  onPrefetchMetric?: (metric: {
    readonly pages: number;
    readonly failures: number;
    readonly bytes: number;
    readonly durationMs: number;
  }) => void,
  /** Fires after a sweep settles, so decode-ahead can warm newly cached pages. */
  onSweepComplete?: () => void,
  /** Fires once, when this chapter is all here or reading enters its last ~25%, so N+1 can warm. */
  onWarmNextChapter?: (nextChapterId: ChapterId) => void,
): void {
  // Depend on the chapter's page array, ids, and budget — not on `data`, which
  // is replaced whenever a reader setting changes. A settings toggle must not
  // re-run the whole prefetch sweep.
  const pages = data?.chapter.pages;
  const providerId = data?.providerId;
  const mangaId = data?.mangaId;
  const chapterId = data?.chapterId;
  const nextChapterId = data?.nextChapterId;
  const budgetBytes = data?.settings.prefetchBudgetBytes ?? 0;
  const preloadAhead = data?.settings.preloadAhead ?? 0;
  const preloadBehind = data?.engineSettings.preloadBehind ?? 1;
  const lowMemoryMode = data?.settings.lowMemoryMode ?? false;
  const dataSaver = data?.settings.dataSaver ?? false;
  // Data saver resolves to no look-ahead, which also skips the sweep below.
  const preloadCount = resolveScrollPreloadAhead({
    pages: pages ?? [],
    preloadAhead,
    lowMemoryMode,
    longStripOptimization: data?.settings.longStripOptimization ?? false,
    dataSaver,
  });
  const onPrefetchMetricRef = useEffectEvent(
    (metric: {
      readonly pages: number;
      readonly failures: number;
      readonly bytes: number;
      readonly durationMs: number;
    }) => {
      onPrefetchMetric?.(metric);
    },
  );
  const onSweepCompleteRef = useEffectEvent(() => {
    onSweepComplete?.();
  });
  const onWarmNextChapterRef = useEffectEvent((targetChapterId: ChapterId) => {
    onWarmNextChapter?.(targetChapterId);
  });
  const evictionRef = useRef<{
    chapterKey: string;
    evictedOnce: boolean;
    fetchedSinceEvict: number;
  }>({ chapterKey: '', evictedOnce: false, fetchedSinceEvict: 0 });
  const memoryRef = useRef<{ chapterKey: string; memory: PrefetchMemory } | undefined>(undefined);
  const warmedNextRef = useRef<string | undefined>(undefined);

  // The locks live as long as this chapter is open, not as long as one prefetch
  // sweep: a settings change releases and re-runs the sweep below, and a gap
  // there would let another tab evict the chapter being read.
  // react-doctor-disable-next-line team-conventions/no-use-effect -- external boundary: Web Locks presence must be held until the reader unmounts
  useEffect(() => {
    if (providerId === undefined || mangaId === undefined || chapterId === undefined) {
      return;
    }
    return holdReaderLocks({ providerId, mangaId, chapterId }, reportReaderLocksUnavailable);
  }, [chapterId, mangaId, providerId]);

  // react-doctor-disable-next-line team-conventions/no-use-effect -- external boundary: prefetching writes to the DB and blob storage
  useEffect(() => {
    if (
      pages === undefined ||
      providerId === undefined ||
      mangaId === undefined ||
      chapterId === undefined ||
      cacheContext === null ||
      preloadCount === 0
    ) {
      return;
    }

    const warmNextChapter = () => {
      if (nextChapterId === undefined) return;
      const warmKey = `${chapterId}\u0000${nextChapterId}`;
      if (warmedNextRef.current === warmKey) return;
      warmedNextRef.current = warmKey;
      onWarmNextChapterRef(nextChapterId);
    };
    if (pages.length > 0 && (activePageIndex + 1) / pages.length >= NEXT_CHAPTER_WARM_PROGRESS) {
      warmNextChapter();
    }

    const chapterKey = `${providerId}\u0000${mangaId}\u0000${chapterId}`;
    if (memoryRef.current?.chapterKey !== chapterKey) {
      memoryRef.current = { chapterKey, memory: createPrefetchMemory() };
    }
    const { memory } = memoryRef.current;
    const controller = new AbortController();
    const startedAt = performance.now();
    // The active page is already loading through its mounted image, so the
    // sweep spends its first slots on the two neighbours and only then ahead.
    // Rebuilding the plan on every turn (the dependency below) is what makes a
    // turn cancel the previous plan instead of racing it.
    const plan = (ahead: number, behind: number) =>
      createPreloadPlan(pages, activePageIndex, ahead, lowMemoryMode, {
        includeActive: false,
        preloadBehind: behind,
      }).items.map((item) => ({ pageIndex: item.pageIndex, remoteUrl: item.url }));
    const planned = plan(preloadCount, preloadBehind);
    if (planned.length === 0) return;
    const near = new Set(planned.map((page) => page.pageIndex));
    const nearPages = planned.filter((page) => memory.mayAsk(page.pageIndex));
    const restPlanned = lowMemoryMode
      ? []
      : plan(pages.length, pages.length).filter((page) => !near.has(page.pageIndex));
    const restPages = restPlanned.filter((page) => memory.mayAsk(page.pageIndex));
    // A page that failed is not asked again for a while, and is still missing.
    const allAsked =
      memory.mayAsk(activePageIndex) &&
      nearPages.length + restPages.length === planned.length + restPlanned.length;

    const sweep = (sweepPages: typeof nearPages, budget: number, concurrency?: number) =>
      prefetchChapterPages({
        db: cacheContext.db,
        adapter: cacheContext.adapter,
        providerId,
        mangaId,
        chapterId,
        pages: sweepPages,
        retention: 'read',
        budgetBytes: budget,
        signal: controller.signal,
        // A page turn cancels what is still in line; what is on its way is this chapter's anyway.
        keepStarted: true,
        paused: memory.sourceDown,
        onPage: (page, outcome) => memory.note(page.pageIndex, outcome),
        ...(concurrency !== undefined ? { concurrency } : {}),
        ...(cacheContext.refreshPageLocator !== undefined
          ? { refreshPageLocator: cacheContext.refreshPageLocator }
          : {}),
      });

    /** Marks what a sweep brought as read, and keeps the cache under its limit. */
    const settle = async (fetchedPages: number): Promise<void> => {
      if (evictionRef.current.chapterKey !== chapterKey) {
        evictionRef.current = { chapterKey, evictedOnce: false, fetchedSinceEvict: 0 };
      }
      const isFirstSweepForChapter = !evictionRef.current.evictedOnce;
      if (isFirstSweepForChapter || fetchedPages > 0) {
        await markChapterPagesAsRead(cacheContext.db, { providerId, mangaId, chapterId });
        if (controller.signal.aborted) return;
      }

      evictionRef.current.fetchedSinceEvict += fetchedPages;
      if (
        isFirstSweepForChapter ||
        evictionRef.current.fetchedSinceEvict >= EVICT_EVERY_FETCHED_PAGES
      ) {
        evictionRef.current.evictedOnce = true;
        evictionRef.current.fetchedSinceEvict = 0;
        await evictCacheToLimit(cacheContext.db, cacheContext.adapter, {
          limitBytes: cacheContext.cacheLimitBytes,
          // The chapter being read stays cached even when it alone is over budget.
          protectChapter: { providerId, mangaId, chapterId },
        });
      }
    };

    void sweep(nearPages, budgetBytes).then(async (outcome) => {
      // Unmounting cancels the sweep; the rows it already wrote are still a
      // valid prefetch, but no cleanup may run against a route that is gone.
      if (controller.signal.aborted) return;
      const fetchedPages = outcome?.fetchedPages ?? 0;
      const downloadedBytes = outcome?.downloadedBytes ?? 0;
      onPrefetchMetricRef({
        pages: (outcome?.cachedPages ?? 0) + fetchedPages + (outcome?.failedPages ?? 0),
        failures: outcome?.failedPages ?? 0,
        bytes: downloadedBytes,
        durationMs: performance.now() - startedAt,
      });
      await settle(fetchedPages);
      if (controller.signal.aborted) return;
      onSweepCompleteRef();

      // The rest of the chapter has one budget, however many turns it takes. A budget of 0 means no
      // limit, so a spent one stops here instead of turning into it.
      const budgetAfter = (bytes: number) =>
        budgetBytes - Math.max(bytes, memory.downloadedBytes());
      const isSpent = (budgetLeft: number) => budgetBytes > 0 && budgetLeft <= 0;
      const budgetLeft = budgetAfter(downloadedBytes);
      if (isSpent(budgetLeft) || outcome?.rateLimited === true) return;
      const cameWhole = (swept: typeof outcome, asked: number) =>
        (swept?.cachedPages ?? 0) + (swept?.fetchedPages ?? 0) >= asked;
      let whole = allAsked && !lowMemoryMode && cameWhole(outcome, nearPages.length);
      if (restPages.length > 0) {
        const rest = await sweep(restPages, budgetBytes > 0 ? budgetLeft : 0, REST_CONCURRENCY);
        if (controller.signal.aborted) return;
        await settle(rest?.fetchedPages ?? 0);
        if (controller.signal.aborted) return;
        whole &&=
          cameWhole(rest, restPages.length) &&
          !isSpent(budgetAfter(downloadedBytes + (rest?.downloadedBytes ?? 0)));
      }
      // Nothing of this chapter is left to load, so the line is free for the next one. The active
      // page loads on its own (includeActive: false), so confirm every page is in the cache first.
      if (whole && nextChapterId !== undefined) {
        const cached = await listCachedChapterPageIndexes(cacheContext.db, {
          providerId,
          mangaId,
          chapterId,
        }).catch((): number[] => []);
        if (controller.signal.aborted) return;
        const cachedSet = new Set(cached);
        if (pages.every((page) => cachedSet.has(page.index))) warmNextChapter();
      }
    });

    return () => {
      controller.abort();
    };
  }, [
    activePageIndex,
    budgetBytes,
    cacheContext,
    chapterId,
    lowMemoryMode,
    mangaId,
    nextChapterId,
    pages,
    preloadBehind,
    preloadCount,
    providerId,
  ]);
}

/**
 * Brief settle window on first chapter open so filmstrip thumbnail reads never compete with
 * the opening transition or the active page decode on mobile Safari.
 */
const INITIAL_THUMBNAIL_SETTLE_MS = 180;

/**
 * The pages already on this device, for pictures that must never start a download (the phone
 * filmstrip). Read when `enabled` turns on and after each turn, which is when more arrive.
 */
export function useCachedPageIndexes({
  data,
  cacheContext,
  activePageIndex,
  enabled,
}: {
  readonly data: ReaderPageData;
  readonly cacheContext: CoverCacheContextValue | null;
  readonly activePageIndex: number;
  readonly enabled: boolean;
}): ReadonlySet<number> {
  const [cached, setCached] = useStateReducer<ReadonlySet<number>, ReadonlySet<number>>(
    (current, next) =>
      current.size === next.size && [...next].every((index) => current.has(index)) ? current : next,
    () => new Set<number>(),
  );
  const settledChapterRef = useRef<string | null>(null);
  const { providerId, mangaId, chapterId } = data;

  // react-doctor-disable-next-line team-conventions/no-use-effect -- external boundary: the cached-page lookup is a DB read
  useEffect(() => {
    if (!enabled || cacheContext === null) return;
    let cancelled = false;
    const chapterKey = `${String(providerId)}\u0000${String(mangaId)}\u0000${String(chapterId)}`;
    const runLookup = () => {
      settledChapterRef.current = chapterKey;
      // Metadata only: verifying every blob on each turn would read whole pages back.
      void listCachedChapterPageIndexes(cacheContext.db, { providerId, mangaId, chapterId }).then(
        (indexes) => {
          if (!cancelled) setCached(new Set(indexes));
        },
        // The filmstrip keeps its numbered frames; reading does not depend on it.
        () => undefined,
      );
    };
    if (settledChapterRef.current === chapterKey) {
      runLookup();
      return () => {
        cancelled = true;
      };
    }
    // Drop the prior chapter's cached badges right away before the settle timer runs.
    setCached(new Set());
    const timer = setTimeout(runLookup, INITIAL_THUMBNAIL_SETTLE_MS);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [activePageIndex, cacheContext, chapterId, enabled, mangaId, providerId, setCached]);

  return cached;
}

/**
 * Offline, a partially cached chapter renders its cached pages and blanks the
 * rest. Naming the missing ones is the difference between "readable offline"
 * and a truthful report of what the cache actually holds.
 */
function formatOfflinePagesNote(missingPages: readonly number[]): string {
  const plural = missingPages.length === 1;
  const list =
    missingPages.length === 1
      ? String(missingPages[0])
      : `${missingPages.slice(0, -1).join(', ')} and ${missingPages[missingPages.length - 1]}`;
  return `Offline: ${plural ? 'page' : 'pages'} ${list} ${
    plural ? 'is' : 'are'
  } not saved locally.`;
}

export function useOfflinePagesNote(
  data: ReaderPageData | undefined,
  cacheContext: CoverCacheContextValue | null,
  isOffline: boolean,
  formatOfflinePages: (missingPages: readonly number[]) => string = formatOfflinePagesNote,
): string | null {
  // Keyed by chapter so a note resolved for the previous chapter can never be
  // rendered for the next one while the lookup below is in flight.
  const [offlinePages, setOfflinePages] = useState<{ key: string; note: string | null }>({
    key: '',
    note: null,
  });

  // react-doctor-disable-next-line team-conventions/no-use-effect -- external boundary: the cached-page lookup is a DB read
  useEffect(() => {
    if (!isOffline || !data || cacheContext === null) return;

    const key = `${data.providerId}:${data.mangaId}:${data.chapterId}`;
    let cancelled = false;

    void listCachedChapterPageIndexes(cacheContext.db, {
      providerId: data.providerId,
      mangaId: data.mangaId,
      chapterId: data.chapterId,
      adapter: cacheContext.adapter,
    }).then((cached) => {
      if (cancelled) return;
      const cachedIndexes = new Set(cached);
      const missingPages = data.chapter.pages
        .map((page) => page.index)
        .filter((index) => !cachedIndexes.has(index))
        .map((index) => index + 1)
        .sort((left, right) => left - right);
      setOfflinePages({
        key,
        note: missingPages.length === 0 ? null : formatOfflinePages(missingPages),
      });
    });

    return () => {
      cancelled = true;
    };
  }, [cacheContext, data, formatOfflinePages, isOffline]);

  if (!isOffline || !data) return null;
  const key = `${data.providerId}:${data.mangaId}:${data.chapterId}`;
  return offlinePages.key === key ? offlinePages.note : null;
}

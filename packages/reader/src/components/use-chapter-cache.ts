import { useEffect, useEffectEvent, useState } from 'react';
import {
  evictCacheToLimit,
  holdReaderLocks,
  listCachedChapterPageIndexes,
  markChapterPagesAsRead,
  prefetchChapterPages,
  type CoverCacheContextValue,
} from '@app/cache';
import { createPreloadPlan } from '../core/preload.js';
import type { ReaderPageData } from '../core/reader-page-data.js';
import { resolveScrollPreloadAhead } from '../core/scroll-layout.js';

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

/** Warms the chapter's pages into the blob cache and marks them read. */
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
): void {
  // Depend on the chapter's page array, ids, and budget — not on `data`, which
  // is replaced whenever a reader setting changes. A settings toggle must not
  // re-run the whole prefetch sweep.
  const pages = data?.chapter.pages;
  const providerId = data?.providerId;
  const mangaId = data?.mangaId;
  const chapterId = data?.chapterId;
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

    const controller = new AbortController();
    const startedAt = performance.now();
    // The active page is already loading through its mounted image, so the
    // sweep spends its first slots on the two neighbours and only then ahead.
    // Rebuilding the plan on every turn (the dependency below) is what makes a
    // turn cancel the previous plan instead of racing it.
    const prefetchPages = createPreloadPlan(pages, activePageIndex, preloadCount, lowMemoryMode, {
      includeActive: false,
      preloadBehind,
    }).items.map((item) => ({
      pageIndex: item.pageIndex,
      remoteUrl: item.url,
    }));
    if (prefetchPages.length === 0) return;

    void prefetchChapterPages({
      db: cacheContext.db,
      adapter: cacheContext.adapter,
      providerId,
      mangaId,
      chapterId,
      pages: prefetchPages,
      retention: 'read',
      budgetBytes,
      signal: controller.signal,
      ...(cacheContext.refreshPageLocator !== undefined
        ? { refreshPageLocator: cacheContext.refreshPageLocator }
        : {}),
    }).then(async (outcome) => {
      // Unmounting cancels the sweep; the rows it already wrote are still a
      // valid prefetch, but no cleanup may run against a route that is gone.
      if (controller.signal.aborted) return;
      onPrefetchMetricRef({
        pages:
          (outcome?.cachedPages ?? 0) + (outcome?.fetchedPages ?? 0) + (outcome?.failedPages ?? 0),
        failures: outcome?.failedPages ?? 0,
        bytes: outcome?.downloadedBytes ?? 0,
        durationMs: performance.now() - startedAt,
      });
      await markChapterPagesAsRead(cacheContext.db, { providerId, mangaId, chapterId });
      if (controller.signal.aborted) return;
      await evictCacheToLimit(cacheContext.db, cacheContext.adapter, {
        limitBytes: cacheContext.cacheLimitBytes,
        // The chapter being read stays cached even when it alone is over budget.
        protectChapter: { providerId, mangaId, chapterId },
      });
      if (controller.signal.aborted) return;
      onSweepCompleteRef();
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
    pages,
    preloadBehind,
    preloadCount,
    providerId,
  ]);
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

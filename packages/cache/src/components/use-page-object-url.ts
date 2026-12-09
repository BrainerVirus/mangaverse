import { useEffect, useEffectEvent, useRef, useState } from 'react';
import type { ChapterId, MangaId, ProviderId } from '@app/shared';

import { resolvePageObjectUrl } from '../page-cache-store.js';
import {
  acquirePageObjectUrl,
  releasePageObjectUrl,
  type PageObjectUrlInput as RegistryPageObjectUrlInput,
} from '../page-object-url-registry.js';
import type { CoverCacheContextValue } from './CoverCacheProvider.js';
export interface CachedPageImageMetric {
  readonly status: 'loaded' | 'failed';
  /** From the cache/network lookup to the decoded image (or its failure). */
  readonly durationMs: number;
  readonly fromCache: boolean;
  readonly byteSize: number;
}

export interface PageObjectUrlInput {
  readonly context: CoverCacheContextValue | null;
  readonly providerId: ProviderId | string;
  readonly mangaId: MangaId | string;
  readonly chapterId: ChapterId | string;
  readonly pageIndex: number;
  readonly remoteUrl: string;
  readonly retention: 'read' | 'normal';
  /** Display downscale cap in pixels; absent shows the stored page as is. */
  readonly maxDisplayEdge?: number | undefined;
  readonly onMetric?: ((metric: CachedPageImageMetric) => void) | undefined;
}

interface PageLoadState {
  startedAt: number;
  fromCache: boolean;
  byteSize: number;
  reported: boolean;
}

/**
 * Page-load failures that outlive a page box. Paged reading unmounts the page that
 * scrolls out of view; a later remount must show the same failure alert and wait for
 * Retry instead of silently re-fetching. The Worker host's async cache read made that
 * remount re-fetch deterministic, which is why the alert vanished (the PR #467 reader
 * regression). Successful loads and Retry clear the entry, and the map is bounded.
 */
const PAGE_FAILURE_LIMIT = 256;
const failedPages = new Map<string, true>();

function rememberPageFailure(key: string): void {
  failedPages.set(key, true);
  while (failedPages.size > PAGE_FAILURE_LIMIT) {
    const oldest = failedPages.keys().next().value;
    if (oldest === undefined) break;
    failedPages.delete(oldest);
  }
}

function forgetPageFailure(key: string): void {
  failedPages.delete(key);
}

/** Builds at most one metric per load attempt; retries reset the state. */
function takePageMetric(
  state: PageLoadState,
  status: 'loaded' | 'failed',
): CachedPageImageMetric | undefined {
  if (state.reported) return undefined;
  state.reported = true;
  return {
    status,
    durationMs: Math.max(0, performance.now() - state.startedAt),
    fromCache: status === 'loaded' ? state.fromCache : false,
    byteSize: status === 'loaded' ? state.byteSize : 0,
  };
}

/**
 * Resolves the page blob and owns its object URL. Extracted from the image
 * component so the cache/network/retry branches stay independently readable.
 */
export function usePageObjectUrl(input: PageObjectUrlInput): {
  readonly src: string | undefined;
  readonly failed: boolean;
  readonly retry: () => void;
  readonly reportLoaded: () => void;
  readonly reportFailed: () => void;
} {
  const context = input.context;
  const requestKey = `${String(input.providerId)}\u0000${String(input.mangaId)}\u0000${String(input.chapterId)}\u0000${String(input.pageIndex)}\u0000${input.remoteUrl}\u0000${input.retention}\u0000${String(input.maxDisplayEdge)}`;
  // The ref is what the fetch effect reads; the state only paints the alert. Keeping
  // them separate stops a failed attempt from re-running the effect into a retry loop.
  const failedRef = useRef(failedPages.has(requestKey));
  const [src, setSrc] = useState<string | undefined>(undefined);
  const [failed, setFailed] = useState(failedRef.current);
  const [attempt, setAttempt] = useState(0);
  const loadRef = useRef<PageLoadState>({
    startedAt: 0,
    fromCache: false,
    byteSize: 0,
    reported: false,
  });
  const [resetKey, setResetKey] = useState<{ readonly context: unknown; readonly request: string }>(
    {
      context,
      request: requestKey,
    },
  );
  if (resetKey.context !== context || resetKey.request !== requestKey) {
    setResetKey({ context, request: requestKey });
    failedRef.current = failedPages.has(requestKey);
    setFailed(failedRef.current);
  }

  const emitFailure = useEffectEvent(() => {
    const metric = takePageMetric(loadRef.current, 'failed');
    if (metric !== undefined) input.onMetric?.(metric);
  });

  // react-doctor-disable-next-line team-conventions/no-use-effect -- external boundary: resolving the page blob is an IndexedDB + network call keyed by props, with cancellation on cleanup; no event or derived value can start it
  useEffect(() => {
    if (context === null) return;
    let cancelled = false;

    const recoverOnline = () => {
      if (cancelled || !failedRef.current) return;
      failedRef.current = false;
      forgetPageFailure(requestKey);
      setFailed(false);
      setSrc(undefined);
      setAttempt((current) => current + 1);
    };
    window.addEventListener('online', recoverOnline);

    // A remembered failure waits for an explicit Retry (or the online event), so a
    // page that scrolls out of view and remounts cannot silently re-fetch.
    if (failedRef.current) {
      return () => {
        cancelled = true;
        window.removeEventListener('online', recoverOnline);
      };
    }

    loadRef.current = {
      startedAt: performance.now(),
      fromCache: false,
      byteSize: 0,
      reported: false,
    };

    // A retry asks the network for fresh bytes, so it owns a private URL; every
    // normal mount shares the page's registered URL with the decode pool and
    // with any other holder, and releases its reference on unmount.
    const isRetry = attempt > 0 && navigator.onLine;
    let release: (() => void) | undefined;

    void (async () => {
      const pageInput: RegistryPageObjectUrlInput = {
        db: context.db,
        adapter: context.adapter,
        providerId: input.providerId,
        mangaId: input.mangaId,
        chapterId: input.chapterId,
        pageIndex: input.pageIndex,
        remoteUrl: input.remoteUrl,
        retention: input.retention,
        maxDisplayEdge: input.maxDisplayEdge,
      };
      const result = isRetry
        ? await resolvePageObjectUrl({ ...pageInput, refresh: true })
        : await acquirePageObjectUrl(pageInput);

      if (cancelled) {
        if (result !== undefined) {
          if (isRetry) void context.adapter.blobStorage.revokeObjectUrl(result.objectUrl);
          else void releasePageObjectUrl(pageInput);
        }
        return;
      }

      if (result === undefined) {
        failedRef.current = true;
        rememberPageFailure(requestKey);
        setFailed(true);
        setSrc(undefined);
        emitFailure();
        return;
      }

      release = isRetry
        ? () => {
            void context.adapter.blobStorage.revokeObjectUrl(result.objectUrl);
          }
        : () => {
            void releasePageObjectUrl(pageInput);
          };

      forgetPageFailure(requestKey);
      failedRef.current = false;
      loadRef.current.fromCache = result.fromCache;
      loadRef.current.byteSize = result.byteSize;
      setSrc(result.objectUrl);
    })().catch(() => {
      if (!cancelled) {
        failedRef.current = true;
        rememberPageFailure(requestKey);
        setFailed(true);
        setSrc(undefined);
        emitFailure();
      }
    });

    return () => {
      cancelled = true;
      window.removeEventListener('online', recoverOnline);
      release?.();
      release = undefined;
    };
  }, [
    attempt,
    context,
    requestKey,
    input.chapterId,
    input.mangaId,
    input.maxDisplayEdge,
    input.pageIndex,
    input.providerId,
    input.remoteUrl,
    input.retention,
  ]);

  return {
    src,
    failed,
    retry: () => {
      failedRef.current = false;
      forgetPageFailure(requestKey);
      setFailed(false);
      setSrc(undefined);
      setAttempt((value) => value + 1);
    },
    reportLoaded: () => {
      failedRef.current = false;
      forgetPageFailure(requestKey);
      const metric = takePageMetric(loadRef.current, 'loaded');
      if (metric !== undefined) input.onMetric?.(metric);
    },
    reportFailed: () => {
      failedRef.current = true;
      rememberPageFailure(requestKey);
      setFailed(true);
      const metric = takePageMetric(loadRef.current, 'failed');
      if (metric !== undefined) input.onMetric?.(metric);
    },
  };
}

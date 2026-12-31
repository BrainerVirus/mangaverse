import { useEffect, useEffectEvent, useRef, useState } from 'react';
import type { ChapterId, MangaId, ProviderId } from '@app/shared';

import { waitForCoverRecovery } from '../cover-recovery.js';
import { isImageFormatFailureCode, type PageCacheFailure } from '../image-codec.js';
import { resolvePageObjectUrlOutcome, type PageCacheStoreResult } from '../page-cache-store.js';
import {
  acquirePageObjectUrlOutcome,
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
  /** Only shows a page already on this device: a miss stays empty and never reaches the network. */
  readonly cachedOnly?: boolean | undefined;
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
const GENERIC_PAGE_FAILURE: PageCacheFailure = {
  code: 'unknown',
  message: 'The page could not be loaded.',
};
const failedPages = new Map<string, PageCacheFailure>();

function rememberPageFailure(key: string, failure: PageCacheFailure): void {
  failedPages.set(key, failure);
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
  /** Typed refusal for the failed box (unsupported/mismatch vs generic). */
  readonly failure: PageCacheFailure | undefined;
  readonly retry: () => void;
  readonly reportLoaded: () => void;
  readonly reportFailed: () => void;
} {
  const context = input.context;
  const cachedOnly = input.cachedOnly === true;
  const requestKey = `${String(input.providerId)}\u0000${String(input.mangaId)}\u0000${String(input.chapterId)}\u0000${String(input.pageIndex)}\u0000${input.remoteUrl}\u0000${input.retention}\u0000${String(input.maxDisplayEdge)}\u0000${String(cachedOnly)}`;
  const [src, setSrc] = useState<string | undefined>(undefined);
  const [failure, setFailure] = useState<PageCacheFailure | undefined>(() =>
    failedPages.get(requestKey),
  );
  const failed = failure !== undefined;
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
    setFailure(failedPages.get(requestKey));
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
      if (cancelled || !failedPages.has(requestKey)) return;
      forgetPageFailure(requestKey);
      setFailure(undefined);
      setSrc(undefined);
      setAttempt((current) => current + 1);
    };
    window.addEventListener('online', recoverOnline);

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
      ...(context.refreshPageLocator !== undefined
        ? { refreshPageLocator: context.refreshPageLocator }
        : {}),
    };
    let release: (() => void) | undefined;
    let stopWaiting: (() => void) | undefined;

    const show = (result: PageCacheStoreResult, giveBack: () => void) => {
      release = giveBack;
      forgetPageFailure(requestKey);
      setFailure(undefined);
      loadRef.current.fromCache = result.fromCache;
      loadRef.current.byteSize = result.byteSize;
      setSrc(result.objectUrl);
    };

    /**
     * A page that failed comes back by itself, on the thin schedule its host shares with the
     * covers. Retry stays there for a reader who does not want to wait.
     */
    const recoverLater = (reason: PageCacheFailure) => {
      if (isImageFormatFailureCode(reason.code) || reason.gone === true) return;
      if (reason.code === 'storage-full') return;
      stopWaiting = waitForCoverRecovery({
        remoteUrl: input.remoteUrl,
        retryAfterMs: reason.retryAfterMs,
        retry: async () => {
          const outcome = await acquirePageObjectUrlOutcome(pageInput);
          if (outcome.kind !== 'resolved') {
            const reply = outcome.kind === 'failed' ? outcome.failure : undefined;
            // A site that says a page is gone is answering, and need not be asked again, nor when
            // the page scrolls back into view.
            if (reply?.gone === true) rememberPageFailure(requestKey, reply);
            return { answered: reply?.gone === true, retryAfterMs: reply?.retryAfterMs };
          }
          if (cancelled) void releasePageObjectUrl(pageInput);
          else show(outcome.result, () => void releasePageObjectUrl(pageInput));
          return { answered: true };
        },
      });
    };

    // A remembered failure waits for its host, an explicit Retry or the online event, so a
    // page that scrolls out of view and remounts cannot re-fetch on every pass.
    const remembered = failedPages.get(requestKey);
    if (remembered !== undefined) {
      if (!cachedOnly) recoverLater(remembered);
      return () => {
        cancelled = true;
        stopWaiting?.();
        window.removeEventListener('online', recoverOnline);
        release?.();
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
    const isRetry = !cachedOnly && attempt > 0 && navigator.onLine;

    void (async () => {
      const outcome = isRetry
        ? await resolvePageObjectUrlOutcome({ ...pageInput, refresh: true })
        : await acquirePageObjectUrlOutcome(pageInput, { cachedOnly });

      if (cancelled) {
        if (outcome.kind === 'resolved') {
          if (isRetry) void context.adapter.blobStorage.revokeObjectUrl(outcome.result.objectUrl);
          else void releasePageObjectUrl(pageInput);
        }
        return;
      }

      if (outcome.kind !== 'resolved') {
        // Not on this device yet is no failure to remember: the page may be saved later.
        if (cachedOnly) {
          setSrc(undefined);
          return;
        }
        const nextFailure = outcome.kind === 'failed' ? outcome.failure : GENERIC_PAGE_FAILURE;
        // Transient rate-limit refusals must not be pinned in `failedPages`, so
        // scrolling away and returning can recover once the host park clears.
        if (nextFailure.rateLimited !== true) {
          rememberPageFailure(requestKey, nextFailure);
        }
        setFailure(nextFailure);
        setSrc(undefined);
        emitFailure();
        recoverLater(nextFailure);
        return;
      }

      const result = outcome.result;
      show(result, () => {
        if (isRetry) void context.adapter.blobStorage.revokeObjectUrl(result.objectUrl);
        else void releasePageObjectUrl(pageInput);
      });
    })().catch(() => {
      if (cancelled) return;
      if (cachedOnly) setSrc(undefined);
      else {
        rememberPageFailure(requestKey, GENERIC_PAGE_FAILURE);
        setFailure(GENERIC_PAGE_FAILURE);
        setSrc(undefined);
        emitFailure();
        recoverLater(GENERIC_PAGE_FAILURE);
      }
    });

    return () => {
      cancelled = true;
      stopWaiting?.();
      window.removeEventListener('online', recoverOnline);
      release?.();
      release = undefined;
    };
  }, [
    attempt,
    cachedOnly,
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
    failure,
    retry: () => {
      forgetPageFailure(requestKey);
      setFailure(undefined);
      setSrc(undefined);
      setAttempt((value) => value + 1);
    },
    reportLoaded: () => {
      forgetPageFailure(requestKey);
      setFailure(undefined);
      const metric = takePageMetric(loadRef.current, 'loaded');
      if (metric !== undefined) input.onMetric?.(metric);
    },
    reportFailed: () => {
      rememberPageFailure(requestKey, GENERIC_PAGE_FAILURE);
      setFailure(GENERIC_PAGE_FAILURE);
      const metric = takePageMetric(loadRef.current, 'failed');
      if (metric !== undefined) input.onMetric?.(metric);
    },
  };
}

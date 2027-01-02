import { useEffect, useReducer } from 'react';
import type { MangaId, ProviderId } from '@app/shared';

import type { ByteFetchPriority } from '../byte-fetch-scheduler.js';
import { resolveCoverObjectUrlOutcome } from '../cover-cache-store.js';
import {
  coverMemoryKey,
  getCachedCoverMemoryEntry,
  releaseCoverMemoryEntry,
  retainCoverMemoryUrl,
} from '../cover-memory-cache.js';
import { waitForCoverRecovery, type CoverRetryResult } from '../cover-recovery.js';
import { isImageFormatFailureCode, type CoverCacheFailure } from '../image-codec.js';
import { requestCacheMaintenance } from '../cache-maintenance.js';
import { useCoverCacheContext, type CoverCacheContextValue } from './CoverCacheProvider.js';

interface CoverObjectUrlInput {
  readonly providerId: ProviderId | string;
  readonly mangaId: MangaId | string;
  readonly remoteUrl: string;
  /** The URL is a user custom cover: main stores it without the provider allowlist. */
  readonly userProvided?: boolean;
  /**
   * Whether this card is near the viewport. False keeps the placeholder and
   * never starts the cache/network resolve; default true keeps detail heroes
   * and single covers eager.
   */
  readonly enabled?: boolean;
  /** Byte-fetch queue priority; defaults to `'foreground'`. */
  readonly priority?: ByteFetchPriority;
  /**
   * Whether a 429 rate-limit refusal is retried in the scheduler and host
   * recovery queue. Defaults to `true`; optional upgrades (such as 512px hero
   * covers) set `false` so they never starve small covers on the same host.
   */
  readonly retryOnRateLimit?: boolean;
  /** Whether the card is on screen now, not only near it. Keep it the same function every render. */
  readonly onScreen?: () => boolean;
}

interface CoverState {
  readonly context: CoverCacheContextValue | null;
  readonly request: string;
  readonly src: string | undefined;
  readonly arrived: boolean;
  readonly recovered: boolean;
  readonly failed: boolean;
  readonly failure: CoverCacheFailure | undefined;
}

type CoverEvent =
  | {
      readonly type: 'reset';
      readonly context: CoverState['context'];
      readonly request: string;
      readonly clearSrc: boolean;
    }
  | { readonly type: 'resolved'; readonly src: string; readonly arrived: boolean }
  | { readonly type: 'failed'; readonly failure: CoverCacheFailure };

const GENERIC_COVER_FAILURE: CoverCacheFailure = {
  code: 'unknown',
  message: 'The cover could not be loaded.',
};

function isRateLimitedFailure(failure: CoverCacheFailure): boolean {
  return failure.rateLimited === true || failure.retryAfterMs !== undefined;
}

/** The site answered for good: this device cannot show the image, or the site has none. */
function isFinalAnswer(failure: CoverCacheFailure): boolean {
  return isImageFormatFailureCode(failure.code) || failure.gone === true;
}

/** Trying again cannot help after a final answer, with full storage, or on an opt-out 429. */
function mayRecover(failure: CoverCacheFailure, retryOnRateLimit: boolean): boolean {
  if (isFinalAnswer(failure) || failure.code === 'storage-full') return false;
  if (!retryOnRateLimit && isRateLimitedFailure(failure)) return false;
  return true;
}

function reduceCover(state: CoverState, event: CoverEvent): CoverState {
  switch (event.type) {
    case 'reset':
      return {
        ...state,
        context: event.context,
        request: event.request,
        src: event.clearSrc ? undefined : state.src,
        recovered: false,
        failed: false,
        failure: undefined,
      };
    case 'resolved':
      // Another card brought this cover back first: its own retry must not fade it in twice,
      // and a redundant resolve for the same URL is a no-op.
      if (state.src === event.src && !state.failed) return state;
      return {
        ...state,
        src: event.src,
        arrived: event.arrived || state.failed,
        recovered: state.failed,
        failed: false,
        failure: undefined,
      };
    case 'failed':
      return { ...state, src: undefined, recovered: false, failed: true, failure: event.failure };
    default:
      return state;
  }
}

export function useCoverObjectUrl({
  providerId,
  mangaId,
  remoteUrl,
  userProvided = false,
  enabled = true,
  priority = 'foreground',
  retryOnRateLimit = true,
  onScreen,
}: CoverObjectUrlInput): {
  readonly src: string | undefined;
  /** The image replaced a visible placeholder, so it may fade in; a memory hit never does. */
  readonly arrived: boolean;
  /** The image replaced a failed cover's stand-in, which stays under it while it fades in. */
  readonly recovered: boolean;
  /** Stays true while the cover is tried again in the background. */
  readonly failed: boolean;
  /** Typed refusal for the failed cover (unsupported/mismatch vs generic). */
  readonly failure: CoverCacheFailure | undefined;
  readonly cacheReady: boolean;
} {
  const context = useCoverCacheContext();
  const memoryKey = coverMemoryKey(providerId, mangaId, remoteUrl);
  const memorySrc =
    context !== null && enabled
      ? getCachedCoverMemoryEntry(context.adapter, memoryKey)?.url
      : undefined;
  const requestKey = `${providerId}\u0000${mangaId}\u0000${remoteUrl}\u0000${enabled ? '1' : '0'}`;

  // A new source (or a new cache context) clears an earlier failure during
  // render: the effect below may only touch state from its async continuation
  // (react/set-state-in-effect), and `src` is kept so the previous image stays
  // on screen until the new one resolves. Disabling or switching cache context
  // clears it so a gated card shows the placeholder until it enters the viewport.
  const [state, dispatch] = useReducer(reduceCover, {
    context,
    request: requestKey,
    src: memorySrc,
    arrived: false,
    recovered: false,
    failed: false,
    failure: undefined,
  });
  if (state.context !== context || state.request !== requestKey) {
    dispatch({
      type: 'reset',
      context,
      request: requestKey,
      clearSrc: !enabled || state.context !== context,
    });
  }
  // A memory hit is kept in state too, so the URL survives later re-renders.
  if (memorySrc !== undefined && state.src !== memorySrc) {
    dispatch({ type: 'resolved', src: memorySrc, arrived: false });
  }

  // react-doctor-disable-next-line team-conventions/no-use-effect -- external boundary: resolving the cover blob is an IndexedDB + network call keyed by props, with cancellation on cleanup; no event or derived value can start it
  useEffect(() => {
    if (context === null || !enabled) return;
    const { adapter } = context;
    let held = getCachedCoverMemoryEntry(adapter, memoryKey);
    if (held !== undefined) {
      const entry = held;
      entry.refs += 1;
      // Another card can populate the memory cache between render and this effect;
      // dispatch so this card does not stay stuck on its placeholder. reduceCover
      // is a no-op when state.src already equals entry.url.
      dispatch({ type: 'resolved', src: entry.url, arrived: false });
      return () => releaseCoverMemoryEntry(adapter, memoryKey, entry);
    }

    let cancelled = false;
    const leaving = new AbortController();
    let stopWaiting: (() => void) | undefined;

    const load = async (): Promise<CoverRetryResult> => {
      const outcome = await resolveCoverObjectUrlOutcome({
        db: context.db,
        adapter: context.adapter,
        providerId,
        mangaId,
        remoteUrl,
        ...(userProvided ? { userProvided: true } : {}),
        ...(priority !== 'foreground' ? { priority } : {}),
        ...(!retryOnRateLimit ? { retryOnRateLimit: false } : {}),
        ...(onScreen !== undefined ? { onScreen } : {}),
        signal: leaving.signal,
      }).catch(() => ({ kind: 'failed' as const, failure: GENERIC_COVER_FAILURE }));

      let src = outcome.kind === 'resolved' ? outcome.result.objectUrl : undefined;
      if (src?.startsWith('blob:')) {
        const entry = retainCoverMemoryUrl(adapter, memoryKey, src);
        src = entry.url;
        // An unmounted consumer only warms the cache. Others sharing this fetch
        // have not retained the entry yet, so trimming waits for them.
        if (cancelled) releaseCoverMemoryEntry(adapter, memoryKey, entry, true);
        else held = entry;
      }

      if (cancelled) return { answered: false };

      if (outcome.kind !== 'resolved' || src === undefined) {
        const failure = outcome.kind === 'failed' ? outcome.failure : GENERIC_COVER_FAILURE;
        const { retryAfterMs } = failure;
        dispatch({ type: 'failed', failure });
        const giveUp =
          failure.code === 'storage-full' || (!retryOnRateLimit && isRateLimitedFailure(failure));
        if (mayRecover(failure, retryOnRateLimit)) {
          stopWaiting ??= waitForCoverRecovery({ remoteUrl, retryAfterMs, retry: load });
        } else {
          stopWaiting?.();
          stopWaiting = undefined;
        }
        return {
          answered: isFinalAnswer(failure),
          ...(giveUp ? { giveUp: true } : {}),
          retryAfterMs,
        };
      }

      dispatch({ type: 'resolved', src, arrived: true });

      if (!outcome.result.fromCache) {
        requestCacheMaintenance({
          db: context.db,
          adapter: context.adapter,
          limitBytes: context.cacheLimitBytes,
        });
      }
      return { answered: true };
    };
    void load();

    return () => {
      cancelled = true;
      // A card that scrolled away gives up its place in line to the ones on screen.
      leaving.abort();
      stopWaiting?.();
      if (held !== undefined) releaseCoverMemoryEntry(adapter, memoryKey, held);
    };
  }, [
    context,
    enabled,
    mangaId,
    memoryKey,
    onScreen,
    priority,
    providerId,
    remoteUrl,
    retryOnRateLimit,
    userProvided,
  ]);

  return {
    src: enabled ? (memorySrc ?? state.src) : undefined,
    arrived: state.arrived,
    recovered: state.recovered,
    failed: memorySrc !== undefined ? false : state.failed,
    failure: memorySrc !== undefined ? undefined : state.failure,
    cacheReady: context !== null,
  };
}

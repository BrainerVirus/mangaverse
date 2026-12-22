import { useEffect, useReducer } from 'react';
import type { PlatformAdapter } from '@app/platform';
import type { MangaId, ProviderId } from '@app/shared';

import { resolveCoverObjectUrlOutcome } from '../cover-cache-store.js';
import type { CoverCacheFailure } from '../image-codec.js';
import { requestCacheMaintenance } from '../cache-maintenance.js';
import { useCoverCacheContext, type CoverCacheContextValue } from './CoverCacheProvider.js';

/**
 * Bounded LRU cache of live cover object URLs scoped per platform adapter.
 * Keeping recently displayed covers alive across unmounts avoids IndexedDB
 * round-trips and placeholder flashes when navigating or scrolling virtualized
 * grids; only evicted entries (beyond the cap) are revoked.
 */
const COVER_MEMORY_CACHE_LIMIT = 200;
const coverMemoryByAdapter = new WeakMap<PlatformAdapter, Map<string, string>>();

function coverMemoryKey(
  providerId: ProviderId | string,
  mangaId: MangaId | string,
  remoteUrl: string,
): string {
  return `${String(providerId)}\u0000${String(mangaId)}\u0000${remoteUrl}`;
}

function getCachedCoverMemoryUrl(adapter: PlatformAdapter, key: string): string | undefined {
  const map = coverMemoryByAdapter.get(adapter);
  if (map === undefined) return undefined;
  const existing = map.get(key);
  if (existing === undefined) return undefined;
  map.delete(key);
  map.set(key, existing);
  return existing;
}

function rememberCoverMemoryUrl(adapter: PlatformAdapter, key: string, url: string): void {
  let map = coverMemoryByAdapter.get(adapter);
  if (map === undefined) {
    map = new Map<string, string>();
    coverMemoryByAdapter.set(adapter, map);
  }
  const previous = map.get(key);
  if (previous !== undefined) {
    map.delete(key);
    map.set(key, url);
    if (previous !== url) {
      void adapter.blobStorage.revokeObjectUrl(previous);
    }
    return;
  }
  map.set(key, url);
  while (map.size > COVER_MEMORY_CACHE_LIMIT) {
    const oldest = map.entries().next().value;
    if (oldest === undefined) break;
    const [oldestKey, oldestUrl] = oldest;
    map.delete(oldestKey);
    void adapter.blobStorage.revokeObjectUrl(oldestUrl);
  }
}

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
}

interface CoverState {
  readonly context: CoverCacheContextValue | null;
  readonly request: string;
  readonly src: string | undefined;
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
  | { readonly type: 'resolved'; readonly src: string }
  | { readonly type: 'failed'; readonly failure: CoverCacheFailure };

const GENERIC_COVER_FAILURE: CoverCacheFailure = {
  code: 'unknown',
  message: 'The cover could not be loaded.',
};

function reduceCover(state: CoverState, event: CoverEvent): CoverState {
  switch (event.type) {
    case 'reset':
      return {
        ...state,
        context: event.context,
        request: event.request,
        src: event.clearSrc ? undefined : state.src,
        failed: false,
        failure: undefined,
      };
    case 'resolved':
      return {
        ...state,
        src: event.src,
        failed: false,
        failure: undefined,
      };
    case 'failed':
      return { ...state, src: undefined, failed: true, failure: event.failure };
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
}: CoverObjectUrlInput): {
  readonly src: string | undefined;
  readonly failed: boolean;
  /** Typed refusal for the failed cover (unsupported/mismatch vs generic). */
  readonly failure: CoverCacheFailure | undefined;
  readonly cacheReady: boolean;
} {
  const context = useCoverCacheContext();
  const memoryKey = coverMemoryKey(providerId, mangaId, remoteUrl);
  const memorySrc =
    context !== null && enabled ? getCachedCoverMemoryUrl(context.adapter, memoryKey) : undefined;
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

  // react-doctor-disable-next-line team-conventions/no-use-effect -- external boundary: resolving the cover blob is an IndexedDB + network call keyed by props, with cancellation on cleanup; no event or derived value can start it
  useEffect(() => {
    if (context === null || !enabled) return;
    if (getCachedCoverMemoryUrl(context.adapter, memoryKey) !== undefined) return;

    let cancelled = false;

    void (async () => {
      const outcome = await resolveCoverObjectUrlOutcome({
        db: context.db,
        adapter: context.adapter,
        providerId,
        mangaId,
        remoteUrl,
        ...(userProvided ? { userProvided: true } : {}),
      });

      if (outcome.kind === 'resolved') {
        rememberCoverMemoryUrl(context.adapter, memoryKey, outcome.result.objectUrl);
      }

      if (cancelled) {
        return;
      }

      if (outcome.kind !== 'resolved') {
        dispatch({
          type: 'failed',
          failure: outcome.kind === 'failed' ? outcome.failure : GENERIC_COVER_FAILURE,
        });
        return;
      }

      const result = outcome.result;
      dispatch({ type: 'resolved', src: result.objectUrl });

      if (!result.fromCache) {
        requestCacheMaintenance({
          db: context.db,
          adapter: context.adapter,
          limitBytes: context.cacheLimitBytes,
        });
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [context, enabled, mangaId, memoryKey, providerId, remoteUrl, userProvided]);

  return {
    src: enabled ? (memorySrc ?? state.src) : undefined,
    failed: memorySrc !== undefined ? false : state.failed,
    failure: memorySrc !== undefined ? undefined : state.failure,
    cacheReady: context !== null,
  };
}

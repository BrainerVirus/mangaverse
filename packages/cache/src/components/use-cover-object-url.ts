import { useEffect, useReducer } from 'react';
import type { PlatformAdapter } from '@app/platform';
import type { MangaId, ProviderId } from '@app/shared';

import type { ByteFetchPriority } from '../byte-fetch-scheduler.js';
import { resolveCoverObjectUrlOutcome } from '../cover-cache-store.js';
import { waitForCoverRecovery, type CoverRetryResult } from '../cover-recovery.js';
import { isImageFormatFailureCode, type CoverCacheFailure } from '../image-codec.js';
import { requestCacheMaintenance } from '../cache-maintenance.js';
import { useCoverCacheContext, type CoverCacheContextValue } from './CoverCacheProvider.js';

/**
 * Bounded LRU cache of live cover `blob:` URLs scoped per platform adapter.
 * Keeping recently displayed covers alive across unmounts avoids IndexedDB
 * round-trips and placeholder flashes when navigating or scrolling virtualized
 * grids. Entries are ref-counted by the mounted hooks using them: only unused
 * entries are evicted (and revoked) beyond the cap. Other URLs (desktop
 * `page://`) name a store slot rather than the bytes, so they are never cached.
 */
const COVER_MEMORY_CACHE_LIMIT = 200;

interface CoverMemoryEntry {
  readonly url: string;
  refs: number;
}

const coverMemoryByAdapter = new WeakMap<PlatformAdapter, Map<string, CoverMemoryEntry>>();

function coverMemoryKey(
  providerId: ProviderId | string,
  mangaId: MangaId | string,
  remoteUrl: string,
): string {
  return `${String(providerId)}\u0000${String(mangaId)}\u0000${remoteUrl}`;
}

function touchCoverEntry(
  map: Map<string, CoverMemoryEntry>,
  key: string,
  entry: CoverMemoryEntry,
): void {
  map.delete(key);
  map.set(key, entry);
}

function getCachedCoverMemoryEntry(
  adapter: PlatformAdapter,
  key: string,
): CoverMemoryEntry | undefined {
  const map = coverMemoryByAdapter.get(adapter);
  const entry = map?.get(key);
  if (map === undefined || entry === undefined) return undefined;
  touchCoverEntry(map, key, entry);
  return entry;
}

function trimCoverMemory(adapter: PlatformAdapter, map: Map<string, CoverMemoryEntry>): void {
  for (const [key, entry] of map) {
    if (map.size <= COVER_MEMORY_CACHE_LIMIT) return;
    if (entry.refs > 0) continue;
    map.delete(key);
    void adapter.blobStorage.revokeObjectUrl(entry.url);
  }
}

/**
 * Takes a reference on the entry for a freshly resolved `blob:` URL. When another
 * consumer stored one first, its URL wins and the duplicate is revoked.
 */
function retainCoverMemoryUrl(
  adapter: PlatformAdapter,
  key: string,
  url: string,
): CoverMemoryEntry {
  let map = coverMemoryByAdapter.get(adapter);
  if (map === undefined) {
    map = new Map<string, CoverMemoryEntry>();
    coverMemoryByAdapter.set(adapter, map);
  }
  const existing = map.get(key);
  const entry = existing ?? { url, refs: 0 };
  if (entry.url !== url) {
    void adapter.blobStorage.revokeObjectUrl(url);
  }
  entry.refs += 1;
  touchCoverEntry(map, key, entry);
  trimCoverMemory(adapter, map);
  return entry;
}

function releaseCoverMemoryEntry(
  adapter: PlatformAdapter,
  key: string,
  entry: CoverMemoryEntry,
  deferTrim = false,
): void {
  entry.refs -= 1;
  const map = coverMemoryByAdapter.get(adapter);
  if (map?.get(key) !== entry) return;
  touchCoverEntry(map, key, entry);
  if (deferTrim) setTimeout(() => trimCoverMemory(adapter, map), 0);
  else trimCoverMemory(adapter, map);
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
  /** Byte-fetch queue priority; defaults to `'foreground'`. */
  readonly priority?: ByteFetchPriority;
  /**
   * Whether a 429 rate-limit refusal is retried in the scheduler and host
   * recovery queue. Defaults to `true`; optional upgrades (such as 512px hero
   * covers) set `false` so they never starve small covers on the same host.
   */
  readonly retryOnRateLimit?: boolean;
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

/** Trying again cannot help an image this device cannot show, full storage, or an opt-out 429. */
function mayRecover(failure: CoverCacheFailure, retryOnRateLimit: boolean): boolean {
  if (isImageFormatFailureCode(failure.code) || failure.code === 'storage-full') return false;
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
      // Another card brought this cover back first: its own retry must not fade it in twice.
      if (state.recovered && state.src === event.src) return state;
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
      return () => releaseCoverMemoryEntry(adapter, memoryKey, entry);
    }

    let cancelled = false;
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
          answered: isImageFormatFailureCode(failure.code),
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
      stopWaiting?.();
      if (held !== undefined) releaseCoverMemoryEntry(adapter, memoryKey, held);
    };
  }, [
    context,
    enabled,
    mangaId,
    memoryKey,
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

import { useEffect, useReducer, useRef } from 'react';
import type { MangaId, ProviderId } from '@app/shared';

import { resolveCoverObjectUrl } from '../cover-cache-store.js';
import { requestCacheMaintenance } from '../cache-maintenance.js';
import { useCoverCacheContext, type CoverCacheContextValue } from './CoverCacheProvider.js';

interface CoverObjectUrlInput {
  readonly providerId: ProviderId | string;
  readonly mangaId: MangaId | string;
  readonly remoteUrl: string;
  /** The URL is a user custom cover: main stores it without the provider allowlist. */
  readonly userProvided?: boolean;
}

interface CoverState {
  readonly context: CoverCacheContextValue | null;
  readonly request: string;
  readonly src: string | undefined;
  readonly failed: boolean;
}

type CoverEvent =
  | { readonly type: 'reset'; readonly context: CoverState['context']; readonly request: string }
  | { readonly type: 'resolved'; readonly src: string }
  | { readonly type: 'failed' };

function reduceCover(state: CoverState, event: CoverEvent): CoverState {
  switch (event.type) {
    case 'reset':
      return { ...state, context: event.context, request: event.request, failed: false };
    case 'resolved':
      return state.src === event.src ? state : { ...state, src: event.src };
    case 'failed':
      return { ...state, src: undefined, failed: true };
    default:
      return state;
  }
}

export function useCoverObjectUrl({
  providerId,
  mangaId,
  remoteUrl,
  userProvided = false,
}: CoverObjectUrlInput): {
  readonly src: string | undefined;
  readonly failed: boolean;
  readonly cacheReady: boolean;
} {
  const context = useCoverCacheContext();
  const objectUrlRef = useRef<string | undefined>(undefined);
  const requestKey = `${providerId}\u0000${mangaId}\u0000${remoteUrl}`;

  // A new source (or a new cache context) clears an earlier failure during
  // render: the effect below may only touch state from its async continuation
  // (react/set-state-in-effect), and `src` is kept so the previous image stays
  // on screen until the new one resolves.
  const [state, dispatch] = useReducer(reduceCover, {
    context,
    request: requestKey,
    src: undefined,
    failed: false,
  });
  if (state.context !== context || state.request !== requestKey) {
    dispatch({ type: 'reset', context, request: requestKey });
  }

  // react-doctor-disable-next-line team-conventions/no-use-effect -- external boundary: resolving the cover blob is an IndexedDB + network call keyed by props, with cancellation on cleanup; no event or derived value can start it
  useEffect(() => {
    if (context === null) return;

    let cancelled = false;

    void (async () => {
      const result = await resolveCoverObjectUrl({
        db: context.db,
        adapter: context.adapter,
        providerId,
        mangaId,
        remoteUrl,
        ...(userProvided ? { userProvided: true } : {}),
      });

      if (cancelled) {
        return;
      }

      if (result === undefined) {
        dispatch({ type: 'failed' });
        return;
      }

      if (objectUrlRef.current !== undefined && objectUrlRef.current !== result.objectUrl) {
        void context.adapter.blobStorage.revokeObjectUrl(objectUrlRef.current);
      }

      objectUrlRef.current = result.objectUrl;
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
      if (objectUrlRef.current !== undefined) {
        void context.adapter.blobStorage.revokeObjectUrl(objectUrlRef.current);
        objectUrlRef.current = undefined;
      }
    };
  }, [context, mangaId, providerId, remoteUrl, userProvided]);

  return { src: state.src, failed: state.failed, cacheReady: context !== null };
}

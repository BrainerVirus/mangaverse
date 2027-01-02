import { useGSAP } from '@gsap/react';
import { useRouter } from '@tanstack/react-router';
import { getUpdateState, subscribeToUpdateState } from '../../lib/service-worker.js';

const PRIMARY_PRELOAD_ROUTES = [
  '/discover',
  '/library',
  '/search',
  '/library/history',
  '/extensions',
  '/settings',
] as const;

/** Delay before idle preloading begins so initial paint and hydration stay uncontested. */
const IDLE_PRELOAD_FALLBACK_MS = 1_500;
const IDLE_PRELOAD_TIMEOUT_MS = 3_000;

interface NetworkInfo {
  readonly saveData?: boolean;
}

function shouldSkipPreload(): boolean {
  if (typeof navigator === 'undefined') return true;
  if (navigator.onLine === false) return true;
  // Never flood an active Service Worker with old-version chunks while an update is waiting or applying.
  if (getUpdateState() !== 'idle') return true;
  const connection = (navigator as Navigator & { readonly connection?: NetworkInfo }).connection;
  return connection?.saveData === true;
}

/**
 * Gently warms primary shell route chunks during browser idle time after first paint so
 * the first tap on any mobile tab or primary destination avoids a cold lazy-chunk stall.
 */
export function RoutePreloader() {
  const router = useRouter();

  useGSAP(() => {
    if (shouldSkipPreload() || typeof router.preloadRoute !== 'function') return undefined;
    let cancelled = false;
    const unsubscribe = subscribeToUpdateState(() => {
      if (getUpdateState() !== 'idle') cancelled = true;
    });
    const warm = () => {
      if (cancelled || shouldSkipPreload() || typeof router.preloadRoute !== 'function') return;
      void PRIMARY_PRELOAD_ROUTES.reduce<Promise<void>>(
        (chain, to) =>
          chain.then(async () => {
            if (cancelled || shouldSkipPreload()) return;
            await router.preloadRoute({ to }).catch(() => undefined);
          }),
        Promise.resolve(),
      );
    };

    const win = window as Window & {
      requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
      cancelIdleCallback?: (id: number) => void;
    };
    if (typeof win.requestIdleCallback === 'function') {
      const id = win.requestIdleCallback(warm, { timeout: IDLE_PRELOAD_TIMEOUT_MS });
      return () => {
        cancelled = true;
        unsubscribe();
        win.cancelIdleCallback?.(id);
      };
    }
    const timer = setTimeout(warm, IDLE_PRELOAD_FALLBACK_MS);
    return () => {
      cancelled = true;
      unsubscribe();
      clearTimeout(timer);
    };
  }, [router]);

  return null;
}

import { useCallback, useSyncExternalStore } from 'react';

/** DESIGN.md §6: Quick Look docks from 1280px and opens as a Sheet below it. */
export const QUICK_LOOK_DOCKED_QUERY = '(min-width: 1280px)';

function mediaQueryList(): MediaQueryList | null {
  return typeof window !== 'undefined' && typeof window.matchMedia === 'function'
    ? window.matchMedia(QUICK_LOOK_DOCKED_QUERY)
    : null;
}

/**
 * Whether Quick Look is docked (>= 1280px). The server and hydration pass answer false;
 * the pane opens only from a user action after hydration, so the client answer applies.
 */
export function useQuickLookDocked(): boolean {
  const subscribe = useCallback((onChange: () => void) => {
    const list = mediaQueryList();
    if (list === null) return () => {};
    list.addEventListener('change', onChange);
    return () => list.removeEventListener('change', onChange);
  }, []);
  const read = useCallback(() => mediaQueryList()?.matches ?? false, []);
  return useSyncExternalStore(subscribe, read, () => false);
}

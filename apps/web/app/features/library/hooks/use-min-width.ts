import { useCallback, useSyncExternalStore } from 'react';

/**
 * Whether the viewport matches `query`, a width media query (usually `(min-width: …)`). The server and
 * hydration pass answer false; a viewport answer arrives with the first client read.
 */
export function useMinWidth(query: string): boolean {
  const subscribe = useCallback(
    (onChange: () => void) => {
      if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return () => {};
      const list = window.matchMedia(query);
      list.addEventListener('change', onChange);
      return () => list.removeEventListener('change', onChange);
    },
    [query],
  );
  const read = useCallback(
    () =>
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia(query).matches,
    [query],
  );
  return useSyncExternalStore(subscribe, read, () => false);
}

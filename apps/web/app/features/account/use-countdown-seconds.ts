import { useCallback, useSyncExternalStore } from 'react';

/**
 * Seconds left until `expiresAt`, ticked once per second via `useSyncExternalStore`
 * (no `useEffect` or `useState`). Returns `null` when there is no active deadline.
 */
export function useCountdownSeconds(expiresAt: string | null): number | null {
  const subscribe = useCallback(
    (onStoreChange: () => void) => {
      if (expiresAt === null || typeof window === 'undefined') return () => undefined;
      const timer = window.setInterval(onStoreChange, 1000);
      return () => window.clearInterval(timer);
    },
    [expiresAt],
  );

  const getSnapshot = useCallback(() => {
    if (expiresAt === null) return null;
    const deadlineMs = Date.parse(expiresAt);
    if (Number.isNaN(deadlineMs)) return null;
    return Math.max(0, Math.ceil((deadlineMs - Date.now()) / 1000));
  }, [expiresAt]);

  return useSyncExternalStore(subscribe, getSnapshot, () => null);
}

/** Formats remaining seconds as `m:ss`, e.g. `4:59`. */
export function formatCountdown(seconds: number): string {
  const clamped = Math.max(0, Math.floor(seconds));
  const minutes = Math.floor(clamped / 60);
  const secs = clamped % 60;
  return `${minutes}:${String(secs).padStart(2, '0')}`;
}

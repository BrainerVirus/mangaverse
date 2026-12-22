import { useStateReducer } from '@app/design-system';
import { useRouterState } from '@tanstack/react-router';

/**
 * The history entry a page was opened in, to key the page by: a fresh entry re-seeds it from
 * the URL. The router's location moves on the moment a navigation starts, while this page stays
 * on screen until the next one is ready, so an entry of another path is ignored. Following it
 * would remount the page as it is being left, back at the top, and a quick Back would then
 * restore that instead of the reader's place.
 */
export function useOwnHistoryIndex(pathname: string): number {
  const current = useRouterState({
    select: ({ location }) =>
      location.pathname === pathname ? (location.state.__TSR_index ?? 0) : undefined,
  });
  const [held, hold] = useStateReducer((_held: number, next: number) => next, current ?? 0);
  if (current !== undefined && current !== held) hold(current);
  return current ?? held;
}

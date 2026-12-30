import { useEffect, type RefObject } from 'react';

/** Two screens ahead, so a quick scroll meets titles and not the loading frame. */
const AHEAD = '0px 0px 200% 0px';

export function useInfiniteScrollSentinel(
  sentinelRef: RefObject<Element | null>,
  onLoadMore: (() => void) | undefined,
  enabled: boolean,
): void {
  // react-doctor-disable-next-line team-conventions/no-use-effect -- external boundary: an IntersectionObserver on the sentinel node
  useEffect(() => {
    const node = sentinelRef.current;
    if (!node || !enabled || onLoadMore === undefined) {
      return;
    }

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          onLoadMore();
        }
      },
      // The shell scrolls inside `main`: the viewport's own margin does not reach through it.
      { root: node.closest('main'), rootMargin: AHEAD },
    );

    observer.observe(node);
    return () => observer.disconnect();
  }, [enabled, onLoadMore, sentinelRef]);
}

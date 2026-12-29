/**
 * A screen above and below, so a cover is there before its card is. Sideways lists clip their
 * cards themselves, and only `scrollMargin` reaches past a scroller inside the root.
 */
const NEAR: IntersectionObserverInit = { rootMargin: '100% 0px', scrollMargin: '0px 400px' };

interface Watch {
  readonly observer: IntersectionObserver;
  readonly waiting: Map<Element, () => void>;
}

const watches = new Map<Element | null, Watch>();

function watchOf(root: Element | null): Watch {
  const existing = watches.get(root);
  if (existing !== undefined) return existing;
  const waiting = new Map<Element, () => void>();
  const observer = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        if (entry.isIntersecting) waiting.get(entry.target)?.();
      }
    },
    { ...NEAR, root },
  );
  const watch = { observer, waiting };
  watches.set(root, watch);
  return watch;
}

/**
 * Calls `onNear` once, when the element is on screen or about to be. The shell scrolls inside
 * `main`, and a margin around the viewport does not reach through it, so `main` is the root. All
 * cards of a page share one observer.
 */
export function whenNearViewport(node: Element, onNear: () => void): () => void {
  const root = node.closest('main');
  const { observer, waiting } = watchOf(root);
  const stop = () => {
    if (!waiting.delete(node)) return;
    observer.unobserve(node);
    if (waiting.size > 0) return;
    observer.disconnect();
    if (watches.get(root)?.waiting === waiting) watches.delete(root);
  };
  waiting.set(node, () => {
    stop();
    onNear();
  });
  observer.observe(node);
  return stop;
}

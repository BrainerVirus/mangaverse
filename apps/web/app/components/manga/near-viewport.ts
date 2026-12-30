/**
 * A screen above and below, so a cover is there before its card is. Sideways lists clip their
 * cards themselves, and only `scrollMargin` reaches past a scroller inside the root.
 */
const NEAR: IntersectionObserverInit = { rootMargin: '100% 0px', scrollMargin: '0px 400px' };

/**
 * How long a cover that is only near waits. The ones on screen first look in the cache, and without
 * this head start the ones around them would take every free place in line meanwhile.
 */
const NEAR_WAITS_MS = 80;

interface Watch {
  readonly near: IntersectionObserver;
  readonly shown: IntersectionObserver;
  readonly waiting: Map<Element, () => void>;
  readonly watched: Set<Element>;
}

const watches = new Map<Element | null, Watch>();

/** Whether each watched element is on screen now. */
const onScreen = new WeakMap<Element, boolean>();

/** False only for an element that is watched and known to be off screen. */
export function isOnScreen(node: Element | null): boolean {
  return node === null || (onScreen.get(node) ?? true);
}

function watchOf(root: Element | null): Watch {
  const existing = watches.get(root);
  if (existing !== undefined) return existing;
  const waiting = new Map<Element, () => void>();
  // Made first, so it reports first: a cover asked for because it is near already knows its place.
  const shown = new IntersectionObserver(
    (entries) => {
      for (const { target, isIntersecting } of entries) {
        onScreen.set(target, isIntersecting);
        if (isIntersecting) waiting.get(target)?.();
      }
    },
    { root },
  );
  const near = new IntersectionObserver(
    (entries) => {
      const around: Element[] = [];
      for (const { target, isIntersecting } of entries) {
        if (!isIntersecting) continue;
        if (isOnScreen(target)) waiting.get(target)?.();
        else around.push(target);
      }
      if (around.length === 0) return;
      setTimeout(() => {
        for (const target of around) waiting.get(target)?.();
      }, NEAR_WAITS_MS);
    },
    { ...NEAR, root },
  );
  const watch = { near, shown, waiting, watched: new Set<Element>() };
  watches.set(root, watch);
  return watch;
}

/**
 * Calls `onNear` once, when the element is on screen or, a moment later, about to be, and tells `isOnScreen` about
 * it until it is let go. The shell scrolls inside `main`, and a margin around the viewport does not
 * reach through it, so `main` is the root. All cards of a page share the observers.
 */
export function whenNearViewport(node: Element, onNear: () => void): () => void {
  const root = node.closest('main');
  const watch = watchOf(root);
  const { near, shown, waiting, watched } = watch;
  const arrive = () => {
    if (waiting.delete(node)) near.unobserve(node);
  };
  waiting.set(node, () => {
    arrive();
    onNear();
  });
  watched.add(node);
  shown.observe(node);
  near.observe(node);
  return () => {
    if (!watched.delete(node)) return;
    arrive();
    shown.unobserve(node);
    onScreen.delete(node);
    if (watched.size > 0) return;
    near.disconnect();
    shown.disconnect();
    if (watches.get(root) === watch) watches.delete(root);
  };
}

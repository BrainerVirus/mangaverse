/**
 * The edge cue every horizontal scroller shares (Rail N5, ScrollTabs N6, ChipGroup N7): a 2rem
 * fade **mask** on the inline end that still has content past it (never a fill, so it works on
 * every surface and theme). It reads `data-at-x-start` / `data-at-x-end` on the element that
 * carries it: UI SDK's scroll area writes them on its root, and {@link observeScrollEdges} writes
 * the same names for a scroller that is not a scroll area (a tablist, a chip row). With nothing
 * measured yet both ends are faded; a scroller that fits carries both attributes and no mask.
 */
export const SCROLL_EDGE_CUE =
  // oxlint-disable-next-line shadcn/no-arbitrary-values -- Mask stops run from the opposite edge, so a fixed 2rem fade at the far end needs calc(); there is no token for a mask stop.
  'not-data-at-x-start:mask-l-from-[calc(100%-2rem)] not-data-at-x-end:mask-r-from-[calc(100%-2rem)]';

/**
 * Snapped and focused items stop clear of the 2rem fade (`scroll-padding-inline`), so the item a
 * keyboard user lands on, and its focus ring, never sit under the mask (DESIGN.md §6).
 */
export const SCROLL_EDGE_PADDING = 'scroll-px-8';

export interface ScrollEdges {
  readonly atStart: boolean;
  readonly atEnd: boolean;
  readonly overflow: boolean;
}

/** Where a horizontal scroller sits, in the inline direction (right-to-left reads `-scrollLeft`). */
export function readScrollEdges(scroller: HTMLElement): ScrollEdges {
  const max = scroller.scrollWidth - scroller.clientWidth;
  const offset = Math.abs(scroller.scrollLeft);
  return { atStart: offset <= 1, atEnd: offset >= max - 1, overflow: max > 1 };
}

export interface ObserveScrollEdgesOptions {
  /** The element that carries the attributes (and so the mask); the scroller by default. */
  readonly target?: HTMLElement | undefined;
  /** Runs after every measurement, for a caller that derives more from the same reads. */
  readonly onUpdate?: ((edges: ScrollEdges) => void) | undefined;
}

/**
 * Keeps `data-at-x-start`, `data-at-x-end` and `data-overflow-x` on `target` in step with
 * `scroller`: on scroll, and when the scroller or its children change size. Writes attributes only
 * (no React state per scroll frame). Returns the cleanup, so a React 19 ref callback can return it.
 */
export function observeScrollEdges(
  scroller: HTMLElement,
  { target = scroller, onUpdate }: ObserveScrollEdgesOptions = {},
): () => void {
  const update = () => {
    const edges = readScrollEdges(scroller);
    target.toggleAttribute('data-at-x-start', edges.atStart);
    target.toggleAttribute('data-at-x-end', edges.atEnd);
    target.toggleAttribute('data-overflow-x', edges.overflow);
    onUpdate?.(edges);
  };
  update();
  scroller.addEventListener('scroll', update, { passive: true });
  const resize = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(update);
  const observeChildren = () => {
    if (resize === undefined) return;
    resize.disconnect();
    resize.observe(scroller);
    for (const child of Array.from(scroller.children)) resize.observe(child);
  };
  observeChildren();
  const mutations =
    typeof MutationObserver === 'undefined'
      ? undefined
      : new MutationObserver(() => {
          observeChildren();
          update();
        });
  mutations?.observe(scroller, { childList: true });
  return () => {
    scroller.removeEventListener('scroll', update);
    resize?.disconnect();
    mutations?.disconnect();
  };
}

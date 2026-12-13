import { useStateReducer } from '../hooks/use-state-reducer.js';
import { getReducedMotionPreference } from '../motion/utils/reduced-motion-preference.js';
import { readScrollEdges } from './scroll-edge-cue.js';

/**
 * The Rail's controller, kept out of `rail.tsx` so that file exports components only. A screen
 * creates one per rail and passes the same object to `Rail` (which attaches its viewport through
 * a ref callback) and to `RailControls` (which subscribes with `useSyncExternalStore`). No prop
 * callback runs during render: the controller is plain state outside React.
 */

/** What `RailControls` reads: whether the rail overflows and can page either way. */
export interface RailSnapshot {
  readonly canPrevious: boolean;
  readonly canNext: boolean;
  readonly overflow: boolean;
}

/** The snapshot with no rail attached (and on the server). */
export const RAIL_DETACHED: RailSnapshot = { canPrevious: false, canNext: false, overflow: false };

/** Pages a {@link Rail} from controls placed anywhere, like a section header's trailing slot. */
export interface RailController {
  /** Pages back by the visible width. Returns false when there is nothing that way. */
  readonly previous: () => boolean;
  /** Pages forward by the visible width. Returns false at the end. */
  readonly next: () => boolean;
  readonly getSnapshot: () => RailSnapshot;
  readonly subscribe: (listener: () => void) => () => void;
  /** @internal The rail's viewport attaches itself; returns the detach. */
  readonly attach: (viewport: HTMLElement) => () => void;
}

/**
 * A controller for one rail; create it once per rail ({@link useRailController} in a component)
 * and pass it to `Rail` and `RailControls`.
 */
export function createRailController(): RailController {
  let viewport: HTMLElement | null = null;
  let snapshot = RAIL_DETACHED;
  const listeners = new Set<() => void>();

  const measure = () => {
    const next: RailSnapshot =
      viewport === null
        ? RAIL_DETACHED
        : (() => {
            const edges = readScrollEdges(viewport);
            return { canPrevious: !edges.atStart, canNext: !edges.atEnd, overflow: edges.overflow };
          })();
    if (
      next.canPrevious === snapshot.canPrevious &&
      next.canNext === snapshot.canNext &&
      next.overflow === snapshot.overflow
    ) {
      return;
    }
    snapshot = next;
    for (const listener of listeners) listener();
  };

  const page = (direction: 1 | -1): boolean => {
    if (viewport === null) return false;
    const edges = readScrollEdges(viewport);
    if (direction === 1 ? edges.atEnd : edges.atStart) return false;
    const style = getComputedStyle(viewport);
    // The visible width is what shows clear of the edge fades (the scroll padding), so the item
    // half under the far fade becomes the first one fully in view; snap lines it up.
    const inset =
      (Number.parseFloat(style.scrollPaddingInlineStart) || 0) +
      (Number.parseFloat(style.scrollPaddingInlineEnd) || 0);
    const distance = Math.max(viewport.clientWidth - inset, viewport.clientWidth / 2);
    const rtl = style.direction === 'rtl' ? -1 : 1;
    viewport.scrollBy({
      left: distance * direction * rtl,
      // Reduced motion (OS or in-app) jumps; otherwise the browser eases the scroll.
      behavior: getReducedMotionPreference() ? 'instant' : 'smooth',
    });
    return true;
  };

  return {
    previous: () => page(-1),
    next: () => page(1),
    getSnapshot: () => snapshot,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    attach: (element) => {
      viewport = element;
      measure();
      element.addEventListener('scroll', measure, { passive: true });
      const resize =
        typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(measure);
      resize?.observe(element);
      if (element.firstElementChild !== null) resize?.observe(element.firstElementChild);
      return () => {
        element.removeEventListener('scroll', measure);
        resize?.disconnect();
        if (viewport === element) viewport = null;
        measure();
      };
    },
  };
}

/** A rail controller that lives as long as the component that creates it. */
export function useRailController(): RailController {
  return useStateReducer<RailController, never>(
    (controller) => controller,
    createRailController,
  )[0];
}

import * as React from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import {
  ScrollArea as UiSdkScrollArea,
  ScrollAreaContent as UiSdkScrollAreaContent,
  ScrollAreaViewport as UiSdkScrollAreaViewport,
} from '@ui-sdk/react/scroll-area';
import { cn } from '../lib/cn.js';
import { useStateReducer } from '../hooks/use-state-reducer.js';
import { getReducedMotionPreference } from '../motion/utils/reduced-motion-preference.js';
import { buttonVariants } from './ui/button-variants.js';
import { readScrollEdges, SCROLL_EDGE_CUE, SCROLL_EDGE_PADDING } from './scroll-edge-cue.js';

/**
 * N5 Rail: one row of items that scrolls sideways (Discover sections, Continue reading, related
 * titles). Behavior is UI SDK's scroll area (native scrolling, edge state) with CSS scroll snap.
 * It is deliberately **not** UI SDK's carousel: a rail is a list, so Tab walks every item and
 * no slide is inert or announced as a carousel slide.
 */

export type RailSize = 'cover-sm' | 'cover-md' | 'card';

/** 132px / 148px / 280px; a phone shows about 2.4 medium covers. */
const ITEM_WIDTH: Record<RailSize, string> = {
  'cover-sm': 'w-33',
  'cover-md': 'w-37',
  card: 'w-70',
};

interface RailSnapshot {
  readonly canPrevious: boolean;
  readonly canNext: boolean;
  readonly overflow: boolean;
}

const DETACHED: RailSnapshot = { canPrevious: false, canNext: false, overflow: false };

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
  let snapshot = DETACHED;
  const listeners = new Set<() => void>();

  const measure = () => {
    const next: RailSnapshot =
      viewport === null
        ? DETACHED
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

const RailSizeContext = React.createContext<RailSize>('cover-md');

export interface RailProps {
  /** The list's accessible name, e.g. "Continue reading". */
  readonly label?: string | undefined;
  /** The id of a visible heading that names the list (wins over `label`). */
  readonly labelledBy?: string | undefined;
  /** The item width every `RailItem` takes. */
  readonly size?: RailSize | undefined;
  /** Connects `RailControls` placed elsewhere (a `SectionHeader`'s action slot). */
  readonly controller?: RailController | undefined;
  readonly className?: string | undefined;
  readonly children: React.ReactNode;
}

/**
 * The track is plain; the inline ends fade (a mask) while there is more that way. Items snap to
 * their start, clear of the fade. Focus rings get a 4px gutter the rail takes back with a
 * negative margin, so the row still lines up with the page edge.
 */
export function Rail({
  label,
  labelledBy,
  size = 'cover-md',
  controller,
  className,
  children,
}: RailProps) {
  const attach = React.useCallback(
    (viewport: HTMLDivElement | null) => {
      if (viewport === null || controller === undefined) return undefined;
      return controller.attach(viewport);
    },
    [controller],
  );
  return (
    <RailSizeContext.Provider value={size}>
      <UiSdkScrollArea
        data-rail=""
        data-size={size}
        className={cn('relative -m-1 min-w-0', SCROLL_EDGE_CUE, className)}
      >
        <UiSdkScrollAreaViewport
          ref={attach}
          data-rail-viewport=""
          className={cn(
            'snap-x snap-mandatory overflow-x-auto overscroll-x-contain scrollbar-none',
            SCROLL_EDGE_PADDING,
          )}
        >
          <UiSdkScrollAreaContent
            render={<ul />}
            {...(labelledBy !== undefined
              ? { 'aria-labelledby': labelledBy }
              : label !== undefined
                ? { 'aria-label': label }
                : {})}
            className="flex w-max gap-3 p-1"
          >
            {children}
          </UiSdkScrollAreaContent>
        </UiSdkScrollAreaViewport>
      </UiSdkScrollArea>
    </RailSizeContext.Provider>
  );
}

export interface RailItemProps extends React.LiHTMLAttributes<HTMLLIElement> {
  readonly children: React.ReactNode;
}

/** One list item: a fixed width from the rail's `size`, snapping to its start. */
export const RailItem = React.forwardRef<HTMLLIElement, RailItemProps>(function RailItem(
  { className, children, ...props },
  ref,
) {
  const size = React.useContext(RailSizeContext);
  return (
    <li
      ref={ref}
      data-slot="rail-item"
      className={cn('shrink-0 snap-start', ITEM_WIDTH[size], className)}
      {...props}
    >
      {children}
    </li>
  );
});

export interface RailControlsProps {
  readonly controller: RailController;
  /** Accessible names; the defaults read "Previous" and "Next". */
  readonly previousLabel?: string | undefined;
  readonly nextLabel?: string | undefined;
  readonly className?: string | undefined;
}

const CONTROL = cn(buttonVariants.secondary, 'size-11 rounded-badge');

/**
 * The 44px round previous/next pair, shown on a fine pointer only (touch swipes) and only while
 * the rail overflows. At an end the button stays focusable with `aria-disabled`, so focus never
 * drops to the page when Next reaches the last page.
 */
export function RailControls({
  controller,
  previousLabel = 'Previous',
  nextLabel = 'Next',
  className,
}: RailControlsProps) {
  const snapshot = React.useSyncExternalStore(
    controller.subscribe,
    controller.getSnapshot,
    () => DETACHED,
  );
  if (!snapshot.overflow) return null;
  return (
    <div data-slot="rail-controls" className={cn('hidden gap-2 pointer-fine:flex', className)}>
      <button
        type="button"
        className={CONTROL}
        aria-label={previousLabel}
        aria-disabled={!snapshot.canPrevious || undefined}
        onClick={() => controller.previous()}
      >
        <ChevronLeft aria-hidden className="rtl:-scale-x-100" />
      </button>
      <button
        type="button"
        className={CONTROL}
        aria-label={nextLabel}
        aria-disabled={!snapshot.canNext || undefined}
        onClick={() => controller.next()}
      >
        <ChevronRight aria-hidden className="rtl:-scale-x-100" />
      </button>
    </div>
  );
}

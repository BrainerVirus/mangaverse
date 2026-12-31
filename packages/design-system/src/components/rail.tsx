import * as React from 'react';
import { ChevronLeft, ChevronRight } from '../icons/index.js';
import {
  ScrollArea as UiSdkScrollArea,
  ScrollAreaContent as UiSdkScrollAreaContent,
  ScrollAreaViewport as UiSdkScrollAreaViewport,
} from '@ui-sdk/react/scroll-area';
import { cn } from '../lib/cn.js';
import { buttonVariants } from './ui/button-variants.js';
import { RAIL_DETACHED, type RailController } from './rail-controller.js';
import { SCROLL_EDGE_CUE, SCROLL_EDGE_PADDING } from './scroll-edge-cue.js';

/**
 * N5 Rail: one row of items that scrolls sideways (Discover sections, Continue reading, related
 * titles). Behavior is UI SDK's scroll area (native scrolling, edge state) with CSS scroll snap.
 * It is deliberately **not** UI SDK's carousel: a rail is a list, so Tab walks every item and
 * no slide is inert or announced as a carousel slide.
 */

export type RailSize = 'cover-sm' | 'cover-md' | 'card';

/** 132px / 148px / 280px, larger on a wide page; a phone shows about 2.4 medium covers. */
const ITEM_WIDTH: Record<RailSize, string> = {
  'cover-sm': 'rail-cover-sm',
  'cover-md': 'rail-cover-md',
  card: 'rail-card',
};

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
            className="flex w-max rail-gap p-1"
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
    () => RAIL_DETACHED,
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

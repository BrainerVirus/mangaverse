import * as React from 'react';
import { useGSAP } from '@gsap/react';
import {
  Toolbar as UiSdkToolbar,
  ToolbarButton as UiSdkToolbarButton,
} from '@ui-sdk/react/toolbar';
import { cn } from '../lib/cn.js';
import { useReducedMotion } from '../motion/index.js';
import { actionBarEnter, actionBarExit, actionBarHide } from '../motion/shell/action-bar.js';
import { GlassSurface } from './glass-surface.js';
import { Button } from './ui/button.js';
import type { buttonSizes, buttonVariants } from './ui/button-variants.js';

/*
 * ActionBar (proposal N11): floating chrome for a short set of actions about the current
 * selection or step: library bulk mode, the detail sticky CTA, the onboarding footer, the backup
 * restore preview. Each `ActionBarGroup` is a UI SDK toolbar, so a group is one tab stop and the
 * arrow keys rove inside it.
 *
 * Focus contract (DESIGN.md §6, "never covers focus"): the bar is fixed over the page, so the
 * consumer's scroll container must reserve its height while it is open. Give the scroller
 * `scroll-pb-24` (scroll padding for focus and `scrollIntoView`) and the content `pb-24` (the last
 * row can scroll clear); 6rem covers the 56px bar plus its 12px gap on every screen class. On a
 * phone the shell's bottom-nav offset already reserves the nav itself.
 */

type ActionBarPlacement = 'bottom-floating' | 'bottom-docked';

const PLACEMENT_POSITIONER: Record<ActionBarPlacement, string> = {
  'bottom-floating': 'gap-3 px-3',
  'bottom-docked': '',
};

const PLACEMENT_SURFACE: Record<ActionBarPlacement, string> = {
  // D §2.1 floating controls: the theme's edge all round, the glass radius, the second step.
  'bottom-floating': 'edge mx-auto w-full max-w-xl',
  // Full width, square, one top edge.
  'bottom-docked': 'edge w-full rounded-t-none rounded-b-none border-x-0 border-b-0',
};

interface ActionBarProps extends Omit<React.HTMLAttributes<HTMLDivElement>, 'aria-label'> {
  /** Names the bar as a region, such as "Selection actions". */
  label: string;
  /** Whether the bar is shown. It rises in and leaves downward (proposal m15). */
  open?: boolean;
  /**
   * `bottom-floating` (the default) floats 12px from the edges, above the phone bottom
   * navigation and the safe inset; `bottom-docked` spans the width with only a top edge.
   */
  placement?: ActionBarPlacement;
  /** Reserve the phone bottom navigation height (default true); chromeless layouts pass false. */
  reserveNav?: boolean;
}

/**
 * A `section` landmark named by `label` around the glass bar. It stays mounted while closed: hidden (`visibility: hidden`, so no focus and no
 * accessibility-tree entry) and inert, which lets its exit play and keeps a reopen interruptible.
 * GSAP owns its `transform`, `opacity` and `visibility`; no CSS transition touches them.
 */
const ActionBar = React.forwardRef<HTMLDivElement, ActionBarProps>(
  (
    {
      label,
      open = true,
      placement = 'bottom-floating',
      reserveNav = true,
      className,
      children,
      ...props
    },
    ref,
  ) => {
    const bar = React.useRef<HTMLDivElement | null>(null);
    const placed = React.useRef(false);
    const reducedMotion = useReducedMotion();
    const setBar = React.useCallback(
      (node: HTMLDivElement | null) => {
        bar.current = node;
        if (typeof ref === 'function') ref(node);
        else if (ref !== null) ref.current = node;
      },
      [ref],
    );

    useGSAP(
      () => {
        const node = bar.current;
        if (node === null) return;
        if (!placed.current) {
          placed.current = true;
          actionBarHide(node);
          if (!open) return;
        }
        if (open) actionBarEnter(node, { reducedMotion });
        else actionBarExit(node, { reducedMotion });
      },
      { dependencies: [open, reducedMotion], scope: bar, revertOnUpdate: false },
    );

    return (
      <section
        aria-label={label}
        inert={!open}
        data-slot="action-bar-positioner"
        className={cn(
          'pointer-events-none fixed inset-x-0 bottom-0 z-40 flex flex-col',
          PLACEMENT_POSITIONER[placement],
        )}
      >
        <GlassSurface
          ref={setBar}
          level="regular"
          edge={false}
          data-slot="action-bar"
          data-placement={placement}
          data-state={open ? 'open' : 'closed'}
          className={cn(
            'pointer-events-auto flex items-center gap-2 p-2',
            PLACEMENT_SURFACE[placement],
            className,
          )}
          {...props}
        >
          {children}
        </GlassSurface>
        {/* The reserve below the bar: the phone bottom navigation (below `md`, as the shell
            draws it) and the safe inset. */}
        <div aria-hidden="true" className="safe-area-bottom">
          {reserveNav ? <div className="h-14 md:hidden" /> : null}
        </div>
      </section>
    );
  },
);
ActionBar.displayName = 'ActionBar';

interface ActionBarGroupProps extends Omit<React.HTMLAttributes<HTMLDivElement>, 'aria-label'> {
  /** Names the group's toolbar, such as "Bulk actions". */
  label: string;
}

/** A toolbar inside the bar: one tab stop, arrow keys between its `ActionBarButton`s, Home and End to its ends. */
const ActionBarGroup = React.forwardRef<HTMLDivElement, ActionBarGroupProps>(
  ({ label, className, ...props }, ref) => (
    <UiSdkToolbar
      ref={ref}
      aria-label={label}
      data-slot="action-bar-group"
      className={cn('flex min-w-0 items-center gap-2', className)}
      {...definedProps(props)}
    />
  ),
);
ActionBarGroup.displayName = 'ActionBarGroup';

interface ActionBarButtonProps extends Omit<
  React.ButtonHTMLAttributes<HTMLButtonElement>,
  'type' | 'value' | 'defaultValue' | 'onChange'
> {
  variant?: keyof typeof buttonVariants;
  size?: keyof typeof buttonSizes;
}

/**
 * A design-system `Button` that joins its group's roving focus. A disabled one stays reachable by
 * the arrow keys with `aria-disabled`, so a tooltip can say why.
 */
const ActionBarButton = React.forwardRef<HTMLButtonElement, ActionBarButtonProps>(
  ({ variant = 'ghost', size = 'default', className, children, ...props }, ref) => (
    <UiSdkToolbarButton
      ref={ref}
      {...definedProps(props)}
      render={<Button variant={variant} size={size} className={className} />}
    >
      {children}
    </UiSdkToolbarButton>
  ),
);
ActionBarButton.displayName = 'ActionBarButton';

/**
 * The selection count, such as "3 selected", at inline-start: it pushes the groups after it to
 * inline-end. It is a polite live region, so a change is announced without moving focus.
 */
const ActionBarCount = React.forwardRef<HTMLSpanElement, React.HTMLAttributes<HTMLSpanElement>>(
  ({ className, ...props }, ref) => (
    <span
      ref={ref}
      aria-live="polite"
      aria-atomic="true"
      data-slot="action-bar-count"
      className={cn('me-auto shrink-0 px-2 type-label tabular-nums', className)}
      {...props}
    />
  ),
);
ActionBarCount.displayName = 'ActionBarCount';

/**
 * Drops `undefined` from passed-through DOM props: the engine's part props are exact optionals,
 * so an explicit `undefined` from a React HTML attribute type is not assignable.
 */
function definedProps<Props extends object>(
  props: Props,
): { [Key in keyof Props]?: Exclude<Props[Key], undefined> } {
  return Object.fromEntries(Object.entries(props).filter(([, value]) => value !== undefined)) as {
    [Key in keyof Props]?: Exclude<Props[Key], undefined>;
  };
}

export {
  ActionBar,
  ActionBarGroup,
  ActionBarButton,
  ActionBarCount,
  type ActionBarPlacement,
  type ActionBarProps,
};

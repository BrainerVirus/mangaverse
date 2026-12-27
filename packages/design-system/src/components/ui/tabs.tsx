import * as React from 'react';
import { cn } from '@design-system/lib/cn.js';
import { useStateReducer } from '../../hooks/use-state-reducer.js';
import { getReducedMotionPreference } from '../../motion/utils/reduced-motion-preference.js';
import { observeScrollEdges, SCROLL_EDGE_CUE, SCROLL_EDGE_PADDING } from '../scroll-edge-cue.js';
import { buttonSizes, buttonVariants } from './button-variants.js';
import {
  Tabs as UiSdkTabs,
  TabsIndicator as UiSdkTabsIndicator,
  TabsList as UiSdkTabsList,
  TabsPanel as UiSdkTabsPanel,
  TabsTab as UiSdkTabsTab,
} from '@ui-sdk/react/tabs';

/**
 * The only place the design system imports UI SDK's tabs entry. The public
 * `Tabs` family keeps its names, string values and class names; these behavior
 * wrappers own the behavior engine (tablist roles and ids, roving focus, activation,
 * the indicator's measured `--active-tab-*` box). A Base UI fallback or an SDK
 * bump stays a one-file change.
 */

type DivProps = Omit<
  React.HTMLAttributes<HTMLDivElement>,
  'defaultValue' | 'onChange' | 'className' | 'style' | 'children'
>;

type TabsVariant = 'pill' | 'line';

const TabsVariantContext = React.createContext<TabsVariant>('pill');

interface BehaviorTabsProps extends DivProps {
  readonly value?: string | null | undefined;
  readonly defaultValue?: string | null | undefined;
  /** Called with the newly selected tab; clearing to nothing is not reported. */
  readonly onValueChange?: ((value: string) => void) | undefined;
  readonly orientation?: 'horizontal' | 'vertical' | undefined;
  /** Automatic: arrow keys select as they move. Manual: Enter or Space selects. */
  readonly activation: 'automatic' | 'manual';
  readonly loop?: boolean | undefined;
  readonly className?: string | undefined;
  readonly style?: React.CSSProperties | undefined;
  readonly ref?: React.Ref<HTMLDivElement> | undefined;
  readonly children?: React.ReactNode;
}

function BehaviorTabs({
  id,
  value,
  defaultValue,
  onValueChange,
  orientation,
  activation,
  loop,
  className,
  style,
  children,
  ...props
}: BehaviorTabsProps) {
  return (
    <UiSdkTabs
      activation={activation}
      {...(id !== undefined ? { id } : {})}
      {...(value !== undefined ? { value } : {})}
      {...(defaultValue !== undefined ? { defaultValue } : {})}
      {...(orientation !== undefined ? { orientation } : {})}
      {...(loop !== undefined ? { loop } : {})}
      {...(onValueChange !== undefined
        ? {
            onValueChange: (next: string | null) => {
              if (next !== null) onValueChange(next);
            },
          }
        : {})}
      {...(className !== undefined ? { className } : {})}
      {...(style !== undefined ? { style } : {})}
      {...props}
    >
      {children}
    </UiSdkTabs>
  );
}

interface BehaviorTabsListProps extends Omit<
  React.HTMLAttributes<HTMLDivElement>,
  'className' | 'style'
> {
  readonly className?: string | undefined;
  readonly style?: React.CSSProperties | undefined;
  readonly ref?: React.Ref<HTMLDivElement> | undefined;
}

/** The tablist: one tab stop, arrow keys, Home and End between its tabs. */
function BehaviorTabsList({ id, className, style, children, ...props }: BehaviorTabsListProps) {
  return (
    <UiSdkTabsList
      {...(id !== undefined ? { id } : {})}
      {...(className !== undefined ? { className } : {})}
      {...(style !== undefined ? { style } : {})}
      {...props}
    >
      {children}
    </UiSdkTabsList>
  );
}

interface BehaviorTabsTabProps extends Omit<
  React.ButtonHTMLAttributes<HTMLButtonElement>,
  'type' | 'value' | 'onChange' | 'className' | 'style'
> {
  readonly value: string;
  readonly className?: string | undefined;
  readonly style?: React.CSSProperties | undefined;
  readonly ref?: React.Ref<HTMLButtonElement> | undefined;
}

/**
 * One tab. Selected tabs carry `data-selected` and `aria-selected`; a disabled
 * tab carries `data-disabled` and `aria-disabled` and stays focusable, as the
 * WAI-ARIA tabs pattern asks, but is never selected.
 */
function BehaviorTabsTab({
  id,
  value,
  disabled,
  className,
  style,
  children,
  ...props
}: BehaviorTabsTabProps) {
  return (
    <UiSdkTabsTab
      value={value}
      {...(id !== undefined ? { id } : {})}
      {...(disabled !== undefined ? { disabled } : {})}
      {...(className !== undefined ? { className } : {})}
      {...(style !== undefined ? { style } : {})}
      {...props}
    >
      {children}
    </UiSdkTabsTab>
  );
}

interface BehaviorTabsIndicatorProps {
  readonly className?: string | undefined;
}

/**
 * Measures the selected tab into `--active-tab-left/top/width/height` on itself.
 * It carries `data-visible` once measured and
 * `data-activation-direction="none"` until the first change, so the first
 * placement need not animate.
 */
function BehaviorTabsIndicator({ className }: BehaviorTabsIndicatorProps) {
  return <UiSdkTabsIndicator aria-hidden {...(className !== undefined ? { className } : {})} />;
}

interface BehaviorTabsPanelProps extends Omit<
  React.HTMLAttributes<HTMLDivElement>,
  'className' | 'style'
> {
  readonly value: string;
  readonly keepMounted?: boolean | undefined;
  readonly className?: string | undefined;
  readonly style?: React.CSSProperties | undefined;
  readonly ref?: React.Ref<HTMLDivElement> | undefined;
}

/** The panel of the tab with the same value; unmounted while another is selected. */
function BehaviorTabsPanel({
  id,
  value,
  keepMounted,
  className,
  style,
  children,
  ...props
}: BehaviorTabsPanelProps) {
  return (
    <UiSdkTabsPanel
      value={value}
      {...(id !== undefined ? { id } : {})}
      {...(keepMounted !== undefined ? { keepMounted } : {})}
      {...(className !== undefined ? { className } : {})}
      {...(style !== undefined ? { style } : {})}
      {...props}
    >
      {children}
    </UiSdkTabsPanel>
  );
}

/** What a ScrollTabs list hands its overflow control (see `TabsList`'s `renderOverflow`). */
export interface ScrollTabsOverflowState {
  /** Tabs not fully in view right now. */
  readonly hiddenCount: number;
  /** "N more", or the caller's `overflowLabel(hiddenCount)`. */
  readonly label: string;
  /**
   * The ghost `sm` button's props: spread them on the element that opens the menu of every tab
   * (a Menu trigger's `render`, or a plain button).
   */
  readonly buttonProps: {
    readonly type: 'button';
    readonly className: string;
    readonly 'aria-haspopup': 'menu';
    readonly children: string;
  };
}

type TabsListProps = Omit<BehaviorTabsListProps, 'ref'> & {
  /** Arrow keys select the tab they move to (default). `false`: Enter or Space selects. */
  activateOnFocus?: boolean | undefined;
  /**
   * `scroll` (N6 ScrollTabs): the list keeps one line and scrolls sideways, with the shared
   * edge-fade cues and a trailing "N more" control while tabs are out of view. The selected tab
   * scrolls into view on change (smoothly; at once under reduced motion). The `line` variant
   * always scrolls: its labels never wrap, so a long translation would widen the page.
   */
  overflow?: 'none' | 'scroll' | undefined;
  /**
   * Scroll only: renders the trailing overflow control while tabs are hidden, so a screen can
   * compose its own Menu of every tab. Takes precedence over `onOverflowOpen`.
   */
  renderOverflow?: ((state: ScrollTabsOverflowState) => React.ReactNode) | undefined;
  /** Scroll only: renders the default "N more" button and calls this when it is pressed. */
  onOverflowOpen?: (() => void) | undefined;
  /** Scroll only: the overflow button's text; "N more" by default. */
  overflowLabel?: ((hiddenCount: number) => string) | undefined;
};

/**
 * `activateOnFocus` is a `TabsList` prop, but the behavior engine reads the
 * activation on the root. Read it from the composed `TabsList`, through
 * wrappers, the way it is written; a list rendered by another component keeps
 * the default (automatic).
 */
function findActivateOnFocus(node: React.ReactNode): boolean | undefined {
  let found: boolean | undefined;
  React.Children.forEach(node, (child) => {
    if (found !== undefined) return;
    if (!React.isValidElement<{ children?: React.ReactNode; activateOnFocus?: unknown }>(child)) {
      return;
    }
    if (child.type === TabsList) {
      found = child.props.activateOnFocus !== false;
      return;
    }
    found = findActivateOnFocus(child.props.children);
  });
  return found;
}

type TabsProps = Omit<BehaviorTabsProps, 'activation' | 'ref'> & {
  /** `pill` (default) is the tonal sliding pill; `line` is the trackless underline tabs. */
  variant?: TabsVariant;
};

/** The tabs root; supply `defaultValue` or controlled `value` as needed. */
const Tabs = React.forwardRef<HTMLDivElement, TabsProps>(
  ({ children, variant = 'pill', ...props }, ref) => (
    <BehaviorTabs
      ref={ref}
      activation={findActivateOnFocus(children) === false ? 'manual' : 'automatic'}
      {...props}
    >
      <TabsVariantContext value={variant}>{children}</TabsVariantContext>
    </BehaviorTabs>
  ),
);
Tabs.displayName = 'Tabs';

// m3: the pill glides by transform only (`translate`, standard 220ms on `ease-ink-out`). Its width
// swaps to the new tab's at once (DESIGN.md §5: never animate width); a `scaleX` would stretch the
// theme's edge and radius, so fidelity keeps the width a swap.
const INDICATOR =
  // oxlint-disable-next-line shadcn/no-arbitrary-values -- The indicator slides by transform only; there is no token for that property list.
  'pointer-events-none absolute inset-y-1 left-0 w-(--active-tab-width) translate-x-(--active-tab-left) rounded-control edge bg-surface-raised shadow-sm transition-[translate] duration-standard ease-ink-out motion-reduce:transition-none not-data-[visible]:invisible data-[activation-direction=none]:transition-none';

const LIST = 'relative h-10 items-center rounded-control bg-muted p-1 text-muted-foreground';

// Redesign foundation: trackless line tabs (manga detail sections).
const LINE_LIST =
  'relative h-11 items-center gap-1 rounded-none border-b border-border bg-transparent p-0 text-muted-foreground';

const LINE_INDICATOR =
  // oxlint-disable-next-line shadcn/no-arbitrary-values -- The indicator slides by transform only; there is no token for that property list.
  'pointer-events-none absolute bottom-0 left-0 h-0.5 w-(--active-tab-width) translate-x-(--active-tab-left) rounded-badge bg-primary transition-[translate] duration-standard ease-ink-out motion-reduce:transition-none not-data-[visible]:invisible data-[activation-direction=none]:transition-none';

const OVERFLOW_BUTTON = cn(buttonVariants.ghost, buttonSizes.sm, 'shrink-0');

const defaultOverflowLabel = (hiddenCount: number) => `${hiddenCount} more`;

/** How many tabs are not fully inside the scroller's box right now. */
function countHiddenTabs(scroller: HTMLElement): number {
  const box = scroller.getBoundingClientRect();
  let hidden = 0;
  for (const tab of Array.from(scroller.querySelectorAll<HTMLElement>('[role="tab"]'))) {
    const rect = tab.getBoundingClientRect();
    if (rect.left < box.left - 1 || rect.right > box.right + 1) hidden += 1;
  }
  return hidden;
}

/**
 * Brings `tab` into view inside the scroller, clear of the edge fades (the scroller's scroll
 * padding), along the inline axis only, so the page itself never scrolls. Smooth unless motion
 * is reduced (OS or in-app), then an instant jump.
 */
function revealTab(
  scroller: HTMLElement,
  tab: HTMLElement | null,
  behavior: ScrollBehavior = getReducedMotionPreference() ? 'instant' : 'smooth',
): void {
  if (tab === null || scroller.scrollWidth <= scroller.clientWidth) return;
  const style = getComputedStyle(scroller);
  const padStart = Number.parseFloat(style.scrollPaddingInlineStart) || 0;
  const padEnd = Number.parseFloat(style.scrollPaddingInlineEnd) || 0;
  const box = scroller.getBoundingClientRect();
  const tabBox = tab.getBoundingClientRect();
  const start = tabBox.left - box.left + scroller.scrollLeft;
  const end = start + tabBox.width;
  let left: number | undefined;
  if (start - padStart < scroller.scrollLeft) left = start - padStart;
  else if (end + padEnd > scroller.scrollLeft + scroller.clientWidth) {
    left = end + padEnd - scroller.clientWidth;
  }
  if (left === undefined) return;
  scroller.scrollTo({ left, behavior });
}

const selectedTab = (scroller: HTMLElement) =>
  scroller.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]');

/**
 * Reveals the selected tab at once on mount and when the strip changes width (the "N more"
 * control arriving narrows it), and whenever the selection changes, however it changed (a press,
 * an arrow key, a controlled value); also the focused tab when focus moves without selecting
 * (manual activation: the behavior focuses with `preventScroll`).
 */
function observeSelection(scroller: HTMLElement): () => void {
  revealTab(scroller, selectedTab(scroller), 'instant');
  let width = scroller.clientWidth;
  const resize =
    typeof ResizeObserver === 'undefined'
      ? undefined
      : new ResizeObserver(() => {
          if (scroller.clientWidth === width) return;
          width = scroller.clientWidth;
          revealTab(scroller, selectedTab(scroller), 'instant');
        });
  resize?.observe(scroller);
  const onFocus = (event: FocusEvent) => {
    if (event.target instanceof HTMLElement && event.target.getAttribute('role') === 'tab') {
      revealTab(scroller, event.target);
    }
  };
  scroller.addEventListener('focusin', onFocus);
  const selection =
    typeof MutationObserver === 'undefined'
      ? undefined
      : new MutationObserver(() => revealTab(scroller, selectedTab(scroller)));
  selection?.observe(scroller, { subtree: true, attributeFilter: ['aria-selected'] });
  return () => {
    scroller.removeEventListener('focusin', onFocus);
    selection?.disconnect();
    resize?.disconnect();
  };
}

type ScrollTabsListProps = Omit<TabsListProps, 'activateOnFocus' | 'overflow'> & {
  readonly listRef: React.ForwardedRef<HTMLDivElement>;
  readonly variant: TabsVariant;
};

/**
 * N6 ScrollTabs: a scroller around the tablist; the selected (or focused) tab scrolls into view
 * on every change (see {@link revealTab}). The frame around it carries the edge cues; the overflow
 * control sits outside the mask.
 */
function ScrollTabsList({
  className,
  children,
  listRef,
  variant,
  renderOverflow,
  onOverflowOpen,
  overflowLabel = defaultOverflowLabel,
  ...props
}: ScrollTabsListProps) {
  const line = variant === 'line';
  const [hiddenCount, setHiddenCount] = useStateReducer((_: number, next: number) => next, 0);
  const observeFrame = React.useCallback(
    (frame: HTMLDivElement | null) => {
      const scroller = frame?.firstElementChild;
      if (!(frame && scroller instanceof HTMLElement)) return undefined;
      const stopEdges = observeScrollEdges(scroller, {
        target: frame,
        onUpdate: () => setHiddenCount(countHiddenTabs(scroller)),
      });
      const stopSelection = observeSelection(scroller);
      return () => {
        stopEdges();
        stopSelection();
      };
    },
    [setHiddenCount],
  );
  const label = overflowLabel(hiddenCount);
  const overflowState: ScrollTabsOverflowState = {
    hiddenCount,
    label,
    buttonProps: {
      type: 'button',
      className: OVERFLOW_BUTTON,
      'aria-haspopup': 'menu',
      children: label,
    },
  };
  const overflowControl =
    hiddenCount === 0 ? null : renderOverflow !== undefined ? (
      renderOverflow(overflowState)
    ) : onOverflowOpen !== undefined ? (
      <button {...overflowState.buttonProps} onClick={onOverflowOpen} />
    ) : null;
  return (
    <div data-slot="scroll-tabs" className="flex min-w-0 items-center gap-1">
      <div
        ref={observeFrame}
        data-slot="scroll-tabs-frame"
        // Line triggers have no inline padding: the 4px bleed keeps their focus ring unclipped.
        className={cn('min-w-0 flex-1', line && '-m-1', SCROLL_EDGE_CUE)}
      >
        {/* The wrapper scrolls, not the tablist: the behavior's own reveal then stands aside
            (it writes scrollLeft and scrollTop in turn, which cancels a smooth scroll), and
            `revealTab` owns the motion. */}
        <div
          data-slot="scroll-tabs-scroller"
          className={cn(
            'overflow-x-auto overscroll-x-contain scrollbar-none',
            line && 'p-1',
            SCROLL_EDGE_PADDING,
          )}
        >
          <BehaviorTabsList
            ref={listRef}
            className={cn(line ? LINE_LIST : LIST, 'flex w-max min-w-full', className)}
            {...props}
          >
            {children}
            <BehaviorTabsIndicator className={line ? LINE_INDICATOR : INDICATOR} />
          </BehaviorTabsList>
        </div>
      </div>
      {overflowControl}
    </div>
  );
}

const TabsList = React.forwardRef<HTMLDivElement, TabsListProps>(
  (
    {
      className,
      // `activateOnFocus` is read by `Tabs`; it is not a DOM attribute.
      activateOnFocus: _activateOnFocus,
      overflow = 'none',
      renderOverflow,
      onOverflowOpen,
      overflowLabel,
      children,
      ...props
    },
    ref,
  ) => {
    const variant = React.use(TabsVariantContext);
    return variant === 'line' || overflow === 'scroll' ? (
      <ScrollTabsList
        listRef={ref}
        variant={variant}
        className={className}
        renderOverflow={renderOverflow}
        onOverflowOpen={onOverflowOpen}
        overflowLabel={overflowLabel}
        {...props}
      >
        {children}
      </ScrollTabsList>
    ) : (
      <BehaviorTabsList
        ref={ref}
        className={cn(LIST, 'inline-flex justify-center', className)}
        {...props}
      >
        {children}
        {/* The raised pill is one element that slides to the active tab (the behavior measures it
            into --active-tab-left/width); transform only, no motion on its first placement, and
            none when reduced. */}
        <BehaviorTabsIndicator className={INDICATOR} />
      </BehaviorTabsList>
    );
  },
);
TabsList.displayName = 'TabsList';

const TabsTrigger = React.forwardRef<HTMLButtonElement, Omit<BehaviorTabsTabProps, 'ref'>>(
  ({ className, ...props }, ref) => {
    const variant = React.use(TabsVariantContext);
    return (
      <BehaviorTabsTab
        ref={ref}
        className={cn(
          'relative z-10 inline-flex shrink-0 items-center justify-center whitespace-nowrap rounded-control px-3 py-1.5 type-label pointer-coarse:min-w-11 ring-offset-background transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 data-[disabled]:pointer-events-none data-[disabled]:opacity-50 data-[selected]:text-foreground',
          variant === 'line' &&
            'rounded-none px-3 py-3 text-muted-foreground hover:text-foreground pointer-coarse:min-h-11 data-[selected]:text-foreground',
          className,
        )}
        {...props}
      />
    );
  },
);
TabsTrigger.displayName = 'TabsTrigger';

const TabsContent = React.forwardRef<HTMLDivElement, Omit<BehaviorTabsPanelProps, 'ref'>>(
  ({ className, ...props }, ref) => (
    <BehaviorTabsPanel
      ref={ref}
      className={cn(
        // Tabs panels swap without an exit animation: hiding `data-ending-style` immediately
        // cancels unrelated child transitions (e.g. ExpandableText) and removes the outgoing panel
        // from layout in the same frame so switching tabs never stacks panels or collapses scroll
        // under a subsequent tap (#890).
        'mt-2 ring-offset-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 data-ending-style:hidden',
        className,
      )}
      {...props}
    />
  ),
);
TabsContent.displayName = 'TabsContent';

export { Tabs, TabsList, TabsTrigger, TabsContent };

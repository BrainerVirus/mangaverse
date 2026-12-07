import * as React from 'react';
import { cn } from '@design-system/lib/cn.js';
import {
  BehaviorTabs,
  BehaviorTabsIndicator,
  BehaviorTabsList,
  BehaviorTabsPanel,
  BehaviorTabsTab,
  type BehaviorTabsListProps,
  type BehaviorTabsPanelProps,
  type BehaviorTabsProps,
  type BehaviorTabsTabProps,
} from '../../behaviors/tabs.js';

type TabsListProps = Omit<BehaviorTabsListProps, 'ref'> & {
  /** Arrow keys select the tab they move to (default). `false`: Enter or Space selects. */
  activateOnFocus?: boolean | undefined;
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

type TabsProps = Omit<BehaviorTabsProps, 'activation' | 'ref'>;

/** The tabs root; supply `defaultValue` or controlled `value` as needed. */
const Tabs = React.forwardRef<HTMLDivElement, TabsProps>(({ children, ...props }, ref) => (
  <BehaviorTabs
    ref={ref}
    activation={findActivateOnFocus(children) === false ? 'manual' : 'automatic'}
    {...props}
  >
    {children}
  </BehaviorTabs>
));
Tabs.displayName = 'Tabs';

const INDICATOR =
  // oxlint-disable-next-line shadcn/no-arbitrary-values -- The indicator slides by transform and width only; there is no token for that property list.
  'pointer-events-none absolute inset-y-1 left-0 w-(--active-tab-width) translate-x-(--active-tab-left) rounded-control bg-background shadow-sm transition-[translate,width] duration-200 ease-out motion-reduce:transition-none not-data-visible:invisible data-[activation-direction=none]:transition-none';

const TabsList = React.forwardRef<HTMLDivElement, TabsListProps>(
  // `activateOnFocus` is read by `Tabs`; it is not a DOM attribute.
  ({ className, activateOnFocus: _activateOnFocus, children, ...props }, ref) => (
    <BehaviorTabsList
      ref={ref}
      className={cn(
        'relative inline-flex h-10 items-center justify-center rounded-control bg-muted p-1 text-muted-foreground',
        className,
      )}
      {...props}
    >
      {children}
      {/* The raised pill is one element that slides to the active tab (the behavior measures it
          into --active-tab-left/width); transform and width only, no motion on its first
          placement, and none when reduced. */}
      <BehaviorTabsIndicator className={INDICATOR} />
    </BehaviorTabsList>
  ),
);
TabsList.displayName = 'TabsList';

const TabsTrigger = React.forwardRef<HTMLButtonElement, Omit<BehaviorTabsTabProps, 'ref'>>(
  ({ className, ...props }, ref) => (
    <BehaviorTabsTab
      ref={ref}
      className={cn(
        'relative z-10 inline-flex items-center justify-center whitespace-nowrap rounded-control px-3 py-1.5 type-label ring-offset-background transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 data-disabled:pointer-events-none data-disabled:opacity-50 data-selected:text-foreground',
        className,
      )}
      {...props}
    />
  ),
);
TabsTrigger.displayName = 'TabsTrigger';

const TabsContent = React.forwardRef<HTMLDivElement, Omit<BehaviorTabsPanelProps, 'ref'>>(
  ({ className, ...props }, ref) => (
    <BehaviorTabsPanel
      ref={ref}
      className={cn(
        'mt-2 ring-offset-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2',
        className,
      )}
      {...props}
    />
  ),
);
TabsContent.displayName = 'TabsContent';

export { Tabs, TabsList, TabsTrigger, TabsContent };

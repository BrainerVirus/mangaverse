import * as React from 'react';
import { cn } from '@design-system/lib/cn.js';
// oxlint-disable-next-line no-restricted-imports -- Merged adapter (design-wave2); the boundary rule moves off behaviors/ in a later slice.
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
        'relative z-10 inline-flex items-center justify-center whitespace-nowrap rounded-control px-3 py-1.5 type-label ring-offset-background transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 data-disabled:pointer-events-none data-disabled:opacity-50 data-[selected]:text-foreground',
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

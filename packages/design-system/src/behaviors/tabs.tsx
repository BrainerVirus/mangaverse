import * as React from 'react';
import {
  Tabs as UiSdkTabs,
  TabsIndicator as UiSdkTabsIndicator,
  TabsList as UiSdkTabsList,
  TabsPanel as UiSdkTabsPanel,
  TabsTab as UiSdkTabsTab,
} from '@ui-sdk/react/tabs';

/**
 * The only place the design system imports UI SDK's tabs entry. The public
 * `Tabs` family keeps its names, string values and class names; this adapter
 * owns the behavior engine (tablist roles and ids, roving focus, activation,
 * the indicator's measured `--active-tab-*` box). A Base UI fallback or an SDK
 * bump stays a one-file change.
 */

type DivProps = Omit<
  React.HTMLAttributes<HTMLDivElement>,
  'defaultValue' | 'onChange' | 'className' | 'style' | 'children'
>;

export interface BehaviorTabsProps extends DivProps {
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

export function BehaviorTabs({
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

export interface BehaviorTabsListProps extends Omit<
  React.HTMLAttributes<HTMLDivElement>,
  'className' | 'style'
> {
  readonly className?: string | undefined;
  readonly style?: React.CSSProperties | undefined;
  readonly ref?: React.Ref<HTMLDivElement> | undefined;
}

/** The tablist: one tab stop, arrow keys, Home and End between its tabs. */
export function BehaviorTabsList({
  id,
  className,
  style,
  children,
  ...props
}: BehaviorTabsListProps) {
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

export interface BehaviorTabsTabProps extends Omit<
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
export function BehaviorTabsTab({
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

export interface BehaviorTabsIndicatorProps {
  readonly className?: string | undefined;
}

/**
 * Measures the selected tab into `--active-tab-left/top/width/height` on itself.
 * It carries `data-visible` once measured and
 * `data-activation-direction="none"` until the first change, so the first
 * placement need not animate.
 */
export function BehaviorTabsIndicator({ className }: BehaviorTabsIndicatorProps) {
  return <UiSdkTabsIndicator aria-hidden {...(className !== undefined ? { className } : {})} />;
}

export interface BehaviorTabsPanelProps extends Omit<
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
export function BehaviorTabsPanel({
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

import * as React from 'react';
import { Toggle as UiSdkToggle, ToggleGroup as UiSdkToggleGroup } from '@ui-sdk/react/toggle';

/**
 * The only place the design system imports UI SDK's toggle entries. Public
 * `ToggleGroup` keeps a single-value API; this adapter speaks the SDK's array
 * value and owns the behavior engine. A Base UI fallback or an SDK bump stays
 * a one-file change.
 */

export interface BehaviorToggleGroupProps<T extends string> {
  /** The pressed values. The public single-select group passes exactly one. */
  readonly value: readonly T[];
  readonly onValueChange: (value: T[]) => void;
  readonly disabled?: boolean | undefined;
  readonly orientation?: 'horizontal' | 'vertical' | undefined;
  readonly loop?: boolean | undefined;
  readonly label?: string | undefined;
  readonly labelId?: string | undefined;
  readonly className?: string | undefined;
  readonly children: React.ReactNode;
}

export function BehaviorToggleGroup<T extends string>({
  value,
  onValueChange,
  disabled,
  orientation,
  loop,
  label,
  labelId,
  className,
  children,
}: BehaviorToggleGroupProps<T>) {
  return (
    <UiSdkToggleGroup
      // The public family is single-select; a pressed item stays pressed.
      deselectable={false}
      value={[...value]}
      onValueChange={(next) => onValueChange(next)}
      {...(disabled !== undefined ? { disabled } : {})}
      {...(orientation !== undefined ? { orientation } : {})}
      {...(loop !== undefined ? { loop } : {})}
      {...(labelId !== undefined ? { 'aria-labelledby': labelId } : {})}
      {...(labelId === undefined && label !== undefined ? { 'aria-label': label } : {})}
      {...(className !== undefined ? { className } : {})}
    >
      {children}
    </UiSdkToggleGroup>
  );
}

export interface BehaviorToggleProps extends Omit<
  React.ButtonHTMLAttributes<HTMLButtonElement>,
  'type' | 'value' | 'onChange'
> {
  readonly value: string;
  readonly ref?: React.Ref<HTMLButtonElement> | undefined;
}

/** One toggle in a group; the group owns the pressed state and roving focus. */
export function BehaviorToggle({
  value,
  ref,
  disabled,
  className,
  style,
  children,
  ...props
}: BehaviorToggleProps) {
  return (
    <UiSdkToggle
      ref={ref}
      value={value}
      {...(disabled !== undefined ? { disabled } : {})}
      {...(className !== undefined ? { className } : {})}
      {...(style !== undefined ? { style } : {})}
      {...props}
    >
      {children}
    </UiSdkToggle>
  );
}

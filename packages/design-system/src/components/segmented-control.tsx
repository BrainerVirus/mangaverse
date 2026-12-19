import * as React from 'react';
import {
  SegmentedControl as UiSdkSegmentedControl,
  SegmentedControlIndicator as UiSdkSegmentedControlIndicator,
  SegmentedControlItem as UiSdkSegmentedControlItem,
} from '@ui-sdk/react/segmented-control';
import { cn } from '../lib/cn.js';
import { buttonSizes, buttonVariants } from './ui/button-variants.js';

export interface SegmentedControlOption<T extends string> {
  value: T;
  label: string;
  icon?: React.ReactNode;
}

export interface SegmentedControlProps<T extends string> {
  /** The group's accessible name, e.g. "Library layout". */
  label: string;
  value: T;
  options: readonly SegmentedControlOption<T>[];
  onChange: (value: T) => void;
  disabled?: boolean;
  /** Keeps the options focusable but stops changes. */
  readOnly?: boolean;
  /** Which way the options run; arrow keys on both axes move between them either way. */
  orientation?: 'horizontal' | 'vertical';
  /** `stage` paints the reader-stage tones (glass plate trough, stage-selected indicator). */
  tone?: 'default' | 'stage';
  /** Full width with equal columns (the trough spans its container). */
  fill?: boolean;
  /** `sm` is the 36px toolbar trough (44px on coarse pointers) that sits beside `SelectTrigger size="sm"`. */
  size?: 'default' | 'sm';
  className?: string;
}

// m3: the pill glides by transform only (`translate`, standard 220ms on `ease-ink-out`); its size
// swaps to the new option's at once (DESIGN.md §5: never animate width or height; a `scale` would
// stretch the theme's edge and radius).
const INDICATOR_BASE =
  // oxlint-disable-next-line shadcn/no-arbitrary-values -- The indicator slides by transform only; there is no token for that property list.
  'pointer-events-none absolute left-0 top-0 h-(--segmented-control-indicator-height) w-(--segmented-control-indicator-width) translate-x-(--segmented-control-indicator-left) translate-y-(--segmented-control-indicator-top) rounded-btn transition-[translate] duration-standard ease-ink-out motion-reduce:transition-none not-data-[visible]:invisible data-[activation-direction=none]:transition-none';

const INDICATOR = cn(INDICATOR_BASE, 'edge bg-surface-raised shadow-sm');
const STAGE_INDICATOR = cn(INDICATOR_BASE, 'bg-stage-selected text-stage-selected-foreground');

const ITEM = cn(
  buttonVariants.ghost,
  buttonSizes.sm,
  'relative z-10 text-muted-foreground hover:text-foreground data-[checked]:text-foreground data-[checked]:hover:bg-transparent data-[disabled]:pointer-events-none data-[disabled]:opacity-50',
);

const STAGE_ITEM =
  'text-stage-muted-foreground hover:text-stage-foreground data-[checked]:text-stage-selected-foreground focus-visible:ring-stage-selected focus-visible:ring-offset-0';

/**
 * A tonal single-select group: one pill trough, one radio per option, and a raised
 * neutral pill that slides to the checked option, so the coral accent stays reserved
 * for primary actions. The behavior is UI SDK's segmented control: a radio group with
 * one tab stop and arrow keys between options.
 */
export function SegmentedControl<T extends string>({
  label,
  value,
  options,
  onChange,
  disabled = false,
  readOnly = false,
  orientation = 'horizontal',
  tone = 'default',
  fill = false,
  size = 'default',
  className,
}: SegmentedControlProps<T>) {
  const stage = tone === 'stage';
  return (
    <UiSdkSegmentedControl<T>
      aria-label={label}
      value={value}
      onValueChange={(next) => {
        if (next !== null) onChange(next);
      }}
      disabled={disabled}
      readOnly={readOnly}
      orientation={orientation}
      className={cn(
        'relative isolate gap-0.5 rounded-badge p-0.5 data-[orientation=vertical]:flex-col',
        fill ? 'flex w-full' : 'inline-flex',
        size === 'sm' && 'pointer-coarse:p-0',
        stage ? 'bg-glass-plate' : 'bg-muted',
        className,
      )}
    >
      <UiSdkSegmentedControlIndicator aria-hidden className={stage ? STAGE_INDICATOR : INDICATOR} />
      {options.map((option) => (
        <UiSdkSegmentedControlItem
          key={option.value}
          value={option.value}
          aria-label={option.label}
          className={cn(
            ITEM,
            size === 'sm' && 'h-8 pointer-coarse:min-h-11',
            stage && STAGE_ITEM,
            fill && 'min-w-0 flex-1',
          )}
        >
          {option.icon ?? option.label}
        </UiSdkSegmentedControlItem>
      ))}
    </UiSdkSegmentedControl>
  );
}

import type * as React from 'react';
import {
  Meter as UiSdkMeter,
  MeterIndicator,
  MeterLabel,
  MeterTrack,
  MeterValue,
} from '@ui-sdk/react/meter';
import { cn } from '@design-system/lib/cn.js';
import { useReducedMotion } from '@design-system/motion/hooks/use-reduced-motion.js';

type UiSdkMeterProps = React.ComponentProps<typeof UiSdkMeter>;

const meterSizes = {
  sm: 'h-1',
  md: 'h-2',
} as const;

interface MeterProps {
  /** The reading, between `min` and `max`. Outside them the fill is clamped; a meter always has a value. */
  value: number;
  min?: number;
  max?: number;
  /** `Intl.NumberFormat` options or a function of the value, like `{ style: 'unit', unit: 'megabyte' }`. */
  format?: NonNullable<UiSdkMeterProps['format']>;
  locale?: string;
  /** What screen readers announce when the formatted value says too little. */
  getValueLabel?: NonNullable<UiSdkMeterProps['getValueLabel']>;
  /** The visible name. Without it, name the meter with `aria-label`. */
  label?: React.ReactNode;
  /** Shows the formatted value beside the label. Hidden from screen readers, which read it from the meter. */
  showValue?: boolean;
  size?: keyof typeof meterSizes;
  className?: string;
  'aria-label'?: string;
  'aria-labelledby'?: string;
  'aria-describedby'?: string;
}

/**
 * A reading within a known range (storage used, a cache quota) on UI SDK's `meter` role. The
 * SDK sets the indicator's width from `--meter-value`; a meter has no busy or complete state,
 * so its parts carry no state attributes. Use `Progress` for a task that finishes.
 */
function Meter({ label, showValue = false, size = 'md', className, ...props }: MeterProps) {
  const reducedMotion = useReducedMotion();
  const header = label !== undefined || showValue;
  return (
    <UiSdkMeter {...props} className={cn('flex w-full min-w-0 flex-col gap-1.5', className)}>
      {header ? (
        <div className="flex min-w-0 items-baseline justify-between gap-3 text-sm">
          {label !== undefined ? (
            <MeterLabel className="min-w-0 break-words text-foreground">{label}</MeterLabel>
          ) : null}
          {showValue ? (
            <MeterValue className="ml-auto shrink-0 tabular-nums text-muted-foreground" />
          ) : null}
        </div>
      ) : null}
      <MeterTrack
        className={cn('relative w-full overflow-hidden rounded-full bg-muted', meterSizes[size])}
      >
        <MeterIndicator
          className={cn(
            'h-full rounded-full bg-primary',
            reducedMotion ? '' : 'transition-[width] duration-300 ease-out',
          )}
        />
      </MeterTrack>
    </UiSdkMeter>
  );
}

export { Meter };
export type { MeterProps };

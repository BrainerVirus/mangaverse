import type * as React from 'react';
import {
  Progress as UiSdkProgress,
  ProgressIndicator,
  ProgressLabel,
  ProgressTrack,
  ProgressValue,
} from '@ui-sdk/react/progress';
import { cn } from '@design-system/lib/cn.js';
import { useReducedMotion } from '@design-system/motion/hooks/use-reduced-motion.js';

type UiSdkProgressProps = React.ComponentProps<typeof UiSdkProgress>;

/** Track thickness: `sm` for a shelf row or a pill, `md` for a standalone task. */
const progressSizes = {
  sm: 'h-1',
  md: 'h-2',
} as const;

type ProgressSize = keyof typeof progressSizes;

interface ProgressProps {
  /** How far the task has come, between `min` and `max`; `null` while how far is unknown. */
  value: number | null;
  min?: number;
  max?: number;
  /** `Intl.NumberFormat` options or a function of the value, for the visible value and screen readers. */
  format?: NonNullable<UiSdkProgressProps['format']>;
  locale?: string;
  /** What screen readers announce when the formatted value says too little, like "3 of 12 chapters". */
  getValueLabel?: NonNullable<UiSdkProgressProps['getValueLabel']>;
  /** The visible name. Without it, name the bar with `aria-label`. */
  label?: React.ReactNode;
  /** Shows the formatted value beside the label. Hidden from screen readers, which read it from the bar. */
  showValue?: boolean;
  size?: ProgressSize;
  className?: string;
  'aria-label'?: string;
  'aria-labelledby'?: string;
  'aria-describedby'?: string;
}

/**
 * A task's progress bar on UI SDK's `progressbar`. A number fills the track (the SDK sets the
 * indicator's width from `--progress-value`'s percentage); `null` is indeterminate: a full-width
 * pulse, or a still dimmed fill under reduced motion. Every part carries `data-indeterminate`,
 * `data-progressing` or `data-complete`. Use `Meter` for a reading, like storage used.
 */
function Progress({
  value,
  label,
  showValue = false,
  size = 'md',
  className,
  ...props
}: ProgressProps) {
  const reducedMotion = useReducedMotion();
  const header = label !== undefined || showValue;
  return (
    <UiSdkProgress
      {...props}
      value={value}
      className={cn('flex w-full min-w-0 flex-col gap-1.5', className)}
    >
      {header ? (
        <div className="flex min-w-0 items-baseline justify-between gap-3 text-sm">
          {label !== undefined ? (
            <ProgressLabel className="min-w-0 break-words text-foreground">{label}</ProgressLabel>
          ) : null}
          {showValue ? (
            <ProgressValue className="ml-auto shrink-0 tabular-nums text-muted-foreground" />
          ) : null}
        </div>
      ) : null}
      <ProgressTrack
        className={cn('relative w-full overflow-hidden rounded-full bg-muted', progressSizes[size])}
      >
        <ProgressIndicator
          className={cn(
            'h-full rounded-full bg-primary data-complete:bg-success',
            reducedMotion
              ? 'data-indeterminate:w-full data-indeterminate:opacity-50'
              : 'transition-[width] duration-300 ease-out data-indeterminate:w-full data-indeterminate:animate-pulse',
          )}
        />
      </ProgressTrack>
    </UiSdkProgress>
  );
}

export { Progress };
export type { ProgressProps };

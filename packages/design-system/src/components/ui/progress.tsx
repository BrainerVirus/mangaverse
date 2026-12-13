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

/**
 * Track thickness: `xs` the 4px meta-row bar on a card (badge radius, no header), `sm` for a
 * shelf row or a pill, `md` for a standalone task.
 */
const progressSizes = {
  xs: 'h-1 rounded-badge',
  sm: 'h-1 rounded-full',
  md: 'h-2 rounded-full',
} as const;

/**
 * The progressing fill: `primary` (default) paints `--progress-fill`, the theme's primary walked
 * by the theme layer to at least 3:1 against the `--muted` track (WCAG 1.4.11), so a light
 * primary still reads as progress; `ink` paints `--foreground`.
 */
const progressTones = {
  primary: 'bg-progress-fill',
  ink: 'bg-foreground',
} as const;

type ProgressSize = keyof typeof progressSizes;
type ProgressTone = keyof typeof progressTones;

interface ProgressBaseProps {
  /** How far the task has come, between `min` and `max`; `null` while how far is unknown. */
  value: number | null;
  min?: number;
  max?: number;
  /** `Intl.NumberFormat` options or a function of the value, for the visible value and screen readers. */
  format?: NonNullable<UiSdkProgressProps['format']>;
  locale?: string;
  /** What screen readers announce when the formatted value says too little, like "3 of 12 chapters". */
  getValueLabel?: NonNullable<UiSdkProgressProps['getValueLabel']>;
  tone?: ProgressTone;
  className?: string;
  'aria-describedby'?: string;
}

interface LabelledProgressProps extends ProgressBaseProps {
  /** The visible name. Without it, name the bar with `aria-label`. */
  label?: React.ReactNode;
  /** Shows the formatted value beside the label. Hidden from screen readers, which read it from the bar. */
  showValue?: boolean;
  size?: Exclude<ProgressSize, 'xs'>;
  'aria-label'?: string;
  'aria-labelledby'?: string;
}

/** `xs` has no header, so its accessible name is required by type. */
type CompactProgressProps = ProgressBaseProps & {
  size: 'xs';
  label?: never;
  showValue?: never;
} & (
    | { 'aria-label': string; 'aria-labelledby'?: string }
    | { 'aria-label'?: string; 'aria-labelledby': string }
  );

type ProgressProps = LabelledProgressProps | CompactProgressProps;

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
  tone = 'primary',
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
        className={cn('relative w-full overflow-hidden bg-muted', progressSizes[size])}
      >
        <ProgressIndicator
          className={cn(
            // The fill steps to each value without a width transition (width is layout).
            'h-full data-complete:bg-success data-indeterminate:w-full',
            size === 'xs' ? 'rounded-badge' : 'rounded-full',
            progressTones[tone],
            reducedMotion ? 'data-indeterminate:opacity-50' : 'data-indeterminate:animate-pulse',
          )}
        />
      </ProgressTrack>
    </UiSdkProgress>
  );
}

export { Progress };
export type { ProgressProps };

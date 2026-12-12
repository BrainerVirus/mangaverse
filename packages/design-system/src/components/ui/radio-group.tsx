import * as React from 'react';
import {
  Radio as UiSdkRadio,
  RadioGroup as UiSdkRadioGroup,
  RadioIndicator,
} from '@ui-sdk/react/radio';
import { cn } from '@design-system/lib/cn.js';

type RadioGroupProps<T extends string> = Parameters<typeof UiSdkRadioGroup<T>>[0];

/**
 * One choice from a set. `value` is `T | null`; `null` checks nothing. The group is one tab stop
 * and arrow keys move and check, skipping disabled radios.
 */
function RadioGroup<T extends string = string>({ className, ...props }: RadioGroupProps<T>) {
  return (
    <UiSdkRadioGroup<T>
      {...props}
      className={typeof className === 'function' ? className : cn('flex flex-col gap-3', className)}
    />
  );
}

type UiSdkRadioProps = React.ComponentProps<typeof UiSdkRadio>;

interface RadioProps extends Omit<UiSdkRadioProps, 'children' | 'className'> {
  className?: string;
}

// Drawn at 20px; a coarse pointer gets its 44px target from the invisible `after` layer rather
// than the global button floor, which would stretch the circle.
// The ring is the theme's control edge (DESIGN.md §2.6) in every state, and the dot carries a
// hairline of the same ink, so a pale primary dot still reads against the paper.
const radioClassName =
  'peer relative inline-flex size-5 shrink-0 cursor-pointer items-center justify-center rounded-full edge bg-surface transition-colors after:absolute after:-inset-3 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background motion-reduce:transition-none pointer-coarse:min-h-0 pointer-coarse:min-w-0 data-disabled:cursor-not-allowed data-disabled:opacity-50 data-readonly:cursor-default';

const indicatorClassName =
  'block size-2.5 rounded-full border border-edge bg-primary transition-transform duration-150 ease-out motion-reduce:transition-none data-starting-style:scale-0 data-ending-style:scale-0';

/** A radio drawn as a ring with a dot; wrap it and its text in a `<label>` to name it. */
function Radio({ className, ...props }: RadioProps) {
  return (
    <UiSdkRadio {...props} className={cn(radioClassName, className)}>
      <RadioIndicator className={indicatorClassName} />
    </UiSdkRadio>
  );
}

interface RadioCardProps {
  value: string;
  disabled?: boolean;
  className?: string;
  /** The card's title and description; they name the radio. */
  children: React.ReactNode;
}

/**
 * A choice card: the whole label is the target, and the card follows the radio inside it
 * through `:has()` (checked border, focus ring), so it needs no extra state.
 */
function RadioCard({ value, disabled, className, children }: RadioCardProps) {
  return (
    <label
      className={cn(
        'flex cursor-pointer items-center gap-3 rounded-box border border-border bg-card p-4 text-card-foreground transition-colors motion-reduce:transition-none pointer-coarse:min-h-11 has-data-checked:border-primary has-data-checked:shadow-sm has-focus-visible:ring-2 has-focus-visible:ring-ring has-focus-visible:ring-offset-2 has-focus-visible:ring-offset-background has-data-disabled:cursor-not-allowed has-data-disabled:opacity-50',
        className,
      )}
    >
      <span className="flex min-w-0 flex-1 flex-col gap-1">{children}</span>
      <Radio value={value} {...(disabled !== undefined ? { disabled } : {})} />
    </label>
  );
}

export { Radio, RadioCard, RadioGroup };
export type { RadioCardProps, RadioGroupProps, RadioProps };

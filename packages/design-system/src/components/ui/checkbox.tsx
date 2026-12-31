import * as React from 'react';
import {
  Checkbox as UiSdkCheckbox,
  CheckboxGroup as UiSdkCheckboxGroup,
  CheckboxIndicator,
  type CheckedState,
} from '@ui-sdk/react/checkbox';
import { Check, Minus } from '../../icons/index.js';
import { cn } from '@design-system/lib/cn.js';

type UiSdkCheckboxProps = React.ComponentProps<typeof UiSdkCheckbox>;

interface CheckboxProps extends Omit<UiSdkCheckboxProps, 'children' | 'className'> {
  className?: string;
}

// The box is drawn at 20px. A coarse pointer gets the 44px target from an invisible `after`
// layer instead of the global button floor, so touch layouts keep the drawn size.
// The box wears the theme's control edge (DESIGN.md §2.6) in every state: a checked box is a
// primary fill inside that ink edge, so a pale primary (pink, magenta, amber) keeps a 3:1
// boundary on the canvas. Its corner is `rounded-control-sm`, so a round-control theme never
// draws the box as a circle; the radio keeps its round shape.
const checkboxClassName =
  'peer relative inline-flex size-5 shrink-0 cursor-pointer items-center justify-center rounded-control-sm edge bg-surface text-primary-foreground transition-colors after:absolute after:-inset-3 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background motion-reduce:transition-none pointer-coarse:min-h-0 pointer-coarse:min-w-0 data-checked:bg-primary data-indeterminate:bg-primary data-disabled:cursor-not-allowed data-disabled:opacity-50 data-readonly:cursor-default';

// The SDK keeps the indicator mounted through `data-ending-style`, so the glyph scales out
// before it unmounts; reduced motion shows the end state at once.
const indicatorClassName =
  'flex items-center justify-center transition-transform duration-150 ease-out motion-reduce:transition-none data-starting-style:scale-0 data-ending-style:scale-0 [&_svg]:size-3.5 [&_svg]:stroke-3';

/**
 * A two- or three-state checkbox. `checked` is a `CheckedState`: `true`, `false` or
 * `'indeterminate'` (a value, not a separate prop). A press on a mixed checkbox checks it.
 */
function Checkbox({ className, ...props }: CheckboxProps) {
  return (
    <UiSdkCheckbox {...props} className={cn(checkboxClassName, className)}>
      <CheckboxIndicator className={indicatorClassName}>
        {(state) =>
          state.indeterminate ? <Minus aria-hidden="true" /> : <Check aria-hidden="true" />
        }
      </CheckboxIndicator>
    </UiSdkCheckbox>
  );
}

type CheckboxGroupProps<T extends string> = Parameters<typeof UiSdkCheckboxGroup<T>>[0];

/** Checkboxes that share one list of values; a `parent` checkbox inside it selects all. */
function CheckboxGroup<T extends string = string>({ className, ...props }: CheckboxGroupProps<T>) {
  return (
    <UiSdkCheckboxGroup<T>
      {...props}
      className={typeof className === 'function' ? className : cn('flex flex-col gap-3', className)}
    />
  );
}

export { Checkbox, CheckboxGroup };
export type { CheckboxProps, CheckboxGroupProps, CheckedState };

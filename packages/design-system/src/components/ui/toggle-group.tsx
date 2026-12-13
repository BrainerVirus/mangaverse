import * as React from 'react';
import { Toggle as UiSdkToggle, ToggleGroup as UiSdkToggleGroup } from '@ui-sdk/react/toggle';
import { cn } from '../../lib/cn.js';
import { buttonSizes, buttonVariants } from './button-variants.js';

export interface ToggleGroupProps<T extends string> {
  /** The group's accessible name, e.g. "Reading mode". */
  readonly label: string;
  /** The id of a visible label; takes precedence over `label` for the accessible name. */
  readonly labelId?: string | undefined;
  /** The single pressed value. The family is single-select. */
  readonly value: T;
  readonly onChange: (value: T) => void;
  readonly disabled?: boolean | undefined;
  readonly orientation?: 'horizontal' | 'vertical' | undefined;
  /** The component owns item spacing; callers pick a step, not a gap class. */
  readonly spacing?: 'tight' | 'loose' | undefined;
  readonly className?: string | undefined;
  readonly children: React.ReactNode;
}

/**
 * A single-select group of pressed buttons: one tab stop, arrow keys between
 * items, and `aria-pressed` on each. The behavior is UI SDK's ToggleGroup; the
 * public API stays single-value so callers keep their existing state.
 */
export function ToggleGroup<T extends string>({
  label,
  labelId,
  value,
  onChange,
  disabled = false,
  orientation,
  spacing = 'tight',
  className,
  children,
}: ToggleGroupProps<T>) {
  return (
    <UiSdkToggleGroup
      // The public family is single-select; a pressed item stays pressed.
      deselectable={false}
      value={[value]}
      onValueChange={(next) => {
        const first = next[0];
        if (first !== undefined) onChange(first as T);
      }}
      disabled={disabled}
      {...(orientation !== undefined ? { orientation } : {})}
      {...(labelId !== undefined ? { 'aria-labelledby': labelId } : { 'aria-label': label })}
      className={cn('flex items-center', spacing === 'loose' ? 'gap-2' : 'gap-1', className)}
    >
      {children}
    </UiSdkToggleGroup>
  );
}

export interface ToggleGroupItemProps extends Omit<
  React.ButtonHTMLAttributes<HTMLButtonElement>,
  'type' | 'value' | 'onChange' | 'onClick'
> {
  readonly value: string;
  /** Applies the design system's button variant classes when set. */
  readonly variant?: keyof typeof buttonVariants | undefined;
  readonly size?: keyof typeof buttonSizes | undefined;
  /**
   * `stage` paints the item in the reader stage ink on stage glass, with the
   * pressed choice inverted (§7.6). It replaces the variant's colours; the
   * app shell never uses it.
   */
  readonly tone?: 'default' | 'stage' | undefined;
}

/** The stage item's own colours (§7.6): plate fill, stage ink, inverted when pressed. */
const STAGE_ITEM =
  'border border-glass-edge bg-glass-plate text-stage-foreground hover:bg-glass-plate hover:text-stage-foreground focus-visible:ring-stage-foreground focus-visible:ring-offset-transparent data-[pressed]:bg-stage-selected data-[pressed]:text-stage-selected-foreground data-[pressed]:hover:bg-stage-selected data-[pressed]:hover:text-stage-selected-foreground';

/** One button in a {@link ToggleGroup}; the group owns pressed state and focus. */
export const ToggleGroupItem = React.forwardRef<HTMLButtonElement, ToggleGroupItemProps>(
  function ToggleGroupItem(
    { value, variant, size, tone, disabled, style, className, children, ...props },
    ref,
  ) {
    const stage = tone === 'stage';
    return (
      <UiSdkToggle
        ref={ref}
        value={value}
        {...(disabled !== undefined ? { disabled } : {})}
        className={cn(
          stage
            ? buttonVariants.ghost
            : variant === undefined
              ? undefined
              : buttonVariants[variant],
          // §2.6: a styled item marks its pressed state with the theme's edge and first elevation
          // step. An unstyled item (the reader chrome's, on stage glass) draws its own.
          stage || variant === undefined
            ? undefined
            : 'data-[pressed]:edge data-[pressed]:shadow-sm',
          stage && STAGE_ITEM,
          size === undefined ? undefined : buttonSizes[size],
          className,
        )}
        {...(style !== undefined ? { style } : {})}
        {...props}
      >
        {children}
      </UiSdkToggle>
    );
  },
);

import * as React from 'react';
import { cn } from '../lib/cn.js';
import { Button } from './ui/button.js';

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
  className?: string;
}

/**
 * A tonal single-select group: one pill trough, one pressed button per option. The pressed
 * option is a raised neutral pill, so the coral accent stays reserved for primary actions.
 */
export function SegmentedControl<T extends string>({
  label,
  value,
  options,
  onChange,
  disabled = false,
  className,
}: SegmentedControlProps<T>) {
  return (
    <fieldset
      aria-label={label}
      className={cn('inline-flex gap-0.5 rounded-badge bg-muted p-0.5', className)}
    >
      {options.map((option) => {
        const selected = value === option.value;
        return (
          <Button
            key={option.value}
            type="button"
            variant="ghost"
            size="sm"
            aria-pressed={selected}
            aria-label={option.label}
            disabled={disabled}
            className={cn(
              'pointer-coarse:min-h-11',
              selected
                ? 'bg-surface-raised text-foreground shadow-sm hover:bg-surface-raised'
                : 'text-muted-foreground hover:text-foreground',
            )}
            onClick={() => onChange(option.value)}
          >
            {option.icon ?? option.label}
          </Button>
        );
      })}
    </fieldset>
  );
}

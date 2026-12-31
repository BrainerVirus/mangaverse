import * as React from 'react';
import { Check } from '../icons/index.js';
import { cn } from '../lib/cn.js';

export interface ThemeOptionProps {
  /** `aria-pressed` and the Inner Seal selection treatment follow this. */
  selected: boolean;
  disabled?: boolean | undefined;
  /** The accessible name, e.g. "Select Warm Paper theme". */
  label: string;
  onSelect: () => void;
  /** The preview and its name/description lines. */
  children: React.ReactNode;
  /** Buttons that act on the theme (duplicate, edit, delete), below the tile. */
  actions?: React.ReactNode;
  className?: string;
}

/**
 * One theme tile: the preview, its name and description, and the Inner Seal selection treatment
 * (DESIGN.md §7.4) — an 8% primary tint, an inset 1.5px primary hairline drawn inside the tile
 * and a 22px check seal in the preview's top-right corner. Selecting never changes the tile's
 * box (no outer ring or offset); only keyboard focus draws the outer focus ring.
 */
export function ThemeOption({
  selected,
  disabled = false,
  label,
  onSelect,
  children,
  actions,
  className,
}: ThemeOptionProps) {
  return (
    <div className={cn('group flex h-full w-full flex-col gap-2', className)}>
      <button
        type="button"
        disabled={disabled}
        aria-pressed={selected}
        aria-label={label}
        data-selected={selected ? 'true' : 'false'}
        onClick={onSelect}
        className={cn(
          'relative flex w-full flex-col items-stretch gap-2 rounded-box p-1 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background disabled:cursor-not-allowed disabled:opacity-60',
          selected ? 'theme-option-selected' : 'hover:bg-muted/50',
        )}
      >
        {children}
        {selected ? (
          <span
            aria-hidden="true"
            data-selected-check=""
            className="option-seal pointer-events-none absolute top-2.5 end-2.5 z-10 grid size-5.5 place-items-center rounded-full bg-primary text-primary-foreground"
          >
            <Check className="size-3.5" strokeWidth={3} />
          </span>
        ) : null}
      </button>
      {actions === undefined ? null : <div className="mt-auto">{actions}</div>}
    </div>
  );
}

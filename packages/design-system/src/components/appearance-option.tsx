import * as React from 'react';
import { Check, Monitor } from 'lucide-react';
import { cn } from '../lib/cn.js';
import type { ThemeDefinition } from './theme-preview.js';

export type AppearanceMode = 'light' | 'dark' | 'system';

export interface AppearanceOptionDefinition {
  value: AppearanceMode;
  /** The row's visible name and accessible radio name (Light, Dark, System). */
  label: string;
  /** One line explaining the choice; linked with aria-describedby. */
  description: string;
}

type SwatchStyle = React.CSSProperties & {
  [variable: `--swatch-${string}`]: string;
};

function AppearanceSwatch({
  mode,
  lightTheme,
  darkTheme,
}: {
  mode: AppearanceMode;
  lightTheme: ThemeDefinition;
  darkTheme: ThemeDefinition;
}) {
  const base =
    'relative block size-11 shrink-0 overflow-hidden rounded-control border border-border sm:size-10.5';
  if (mode === 'light') {
    return (
      <span
        aria-hidden="true"
        data-appearance-swatch="light"
        className={cn(base, 'swatch-fill-light')}
        style={
          {
            '--swatch-light-bg': lightTheme.background,
            '--swatch-light-fg': lightTheme.foreground,
            '--swatch-light-primary': lightTheme.primary,
            '--swatch-dark-bg': darkTheme.background,
            '--swatch-dark-fg': darkTheme.foreground,
            '--swatch-dark-primary': darkTheme.primary,
          } as SwatchStyle
        }
      >
        <span className="swatch-bar-light absolute top-1.5 left-1.5 h-1.25 w-4 rounded-badge" />
        <span className="swatch-pill-light absolute bottom-1.5 left-1.5 h-2 w-6 rounded-badge" />
      </span>
    );
  }
  if (mode === 'dark') {
    return (
      <span
        aria-hidden="true"
        data-appearance-swatch="dark"
        className={cn(base, 'swatch-fill-dark')}
        style={
          {
            '--swatch-light-bg': lightTheme.background,
            '--swatch-light-fg': lightTheme.foreground,
            '--swatch-light-primary': lightTheme.primary,
            '--swatch-dark-bg': darkTheme.background,
            '--swatch-dark-fg': darkTheme.foreground,
            '--swatch-dark-primary': darkTheme.primary,
          } as SwatchStyle
        }
      >
        <span className="swatch-bar-dark absolute top-1.5 left-1.5 h-1.25 w-4 rounded-badge" />
        <span className="swatch-pill-dark absolute bottom-1.5 left-1.5 h-2 w-6 rounded-badge" />
      </span>
    );
  }
  return (
    <span
      aria-hidden="true"
      data-appearance-swatch="system"
      className={base}
      style={
        {
          '--swatch-light-bg': lightTheme.background,
          '--swatch-light-fg': lightTheme.foreground,
          '--swatch-light-primary': lightTheme.primary,
          '--swatch-dark-bg': darkTheme.background,
          '--swatch-dark-fg': darkTheme.foreground,
          '--swatch-dark-primary': darkTheme.primary,
        } as SwatchStyle
      }
    >
      <span className="swatch-fill-light absolute inset-0" />
      <span className="swatch-fill-dark swatch-split-dark absolute inset-0" />
      <span className="swatch-pill-light absolute bottom-1.5 left-1 h-1.5 w-3.5 rounded-badge" />
      <span className="swatch-bar-dark absolute top-1.5 right-1 h-1 w-3 rounded-badge" />
      <span className="absolute top-1/2 left-1/2 z-10 grid size-5 -translate-x-1/2 -translate-y-1/2 place-items-center rounded-full border border-edge bg-surface text-foreground">
        <Monitor className="size-3" />
      </span>
    </span>
  );
}

export interface AppearanceOptionProps {
  readonly mode: AppearanceMode;
  readonly label: string;
  readonly description: string;
  readonly descriptionId: string;
  readonly selected: boolean;
  readonly disabled?: boolean | undefined;
  readonly tabIndex: number;
  readonly lightTheme: ThemeDefinition;
  readonly darkTheme: ThemeDefinition;
  readonly onSelect: () => void;
  readonly onKeyDown?: React.KeyboardEventHandler<HTMLButtonElement> | undefined;
  readonly buttonRef?: ((node: HTMLButtonElement | null) => void) | undefined;
  readonly className?: string | undefined;
}

/**
 * One Appearance radio row (Option C): the theme's live palette swatch, name and one-line
 * explanation, and a radio seal. The whole row is the target; selecting changes only the
 * surface tint, name weight and the seal, never the row's box.
 */
export function AppearanceOption({
  mode,
  label,
  description,
  descriptionId,
  selected,
  disabled = false,
  tabIndex,
  lightTheme,
  darkTheme,
  onSelect,
  onKeyDown,
  buttonRef,
  className,
}: AppearanceOptionProps) {
  return (
    <button
      ref={buttonRef}
      type="button"
      // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- ruling: mxuuakox-c11a3b79293a (custom roving radiogroup): the whole row is the target and jsdom has no native radio-group arrow navigation; the ARIA radio contract is complete.
      role="radio"
      aria-checked={selected}
      aria-label={label}
      aria-describedby={descriptionId}
      aria-disabled={disabled ? true : undefined}
      data-appearance-option={mode}
      tabIndex={tabIndex}
      onClick={() => {
        if (!disabled) onSelect();
      }}
      onKeyDown={(event) => {
        if (!disabled) onKeyDown?.(event);
      }}
      className={cn(
        'relative flex min-h-16 w-full items-center gap-3 px-3.5 py-2.5 text-left text-foreground transition-colors pointer-coarse:min-h-16.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background',
        disabled ? 'cursor-not-allowed' : selected ? 'selection-tint' : 'hover:bg-muted/45',
        className,
      )}
    >
      <AppearanceSwatch mode={mode} lightTheme={lightTheme} darkTheme={darkTheme} />
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className={cn('text-sm leading-snug', selected ? 'font-bold' : 'font-semibold')}>
          {label}
        </span>
        <span id={descriptionId} className="type-meta text-muted-foreground">
          {description}
        </span>
      </span>
      <span
        aria-hidden="true"
        data-appearance-radio=""
        className={cn(
          'grid size-5.5 shrink-0 place-items-center rounded-full transition-colors',
          selected ? 'appearance-radio-selected' : 'appearance-radio',
        )}
      >
        <Check
          className={cn('size-3.5', selected ? 'opacity-100' : 'opacity-0')}
          strokeWidth={3.2}
        />
      </span>
    </button>
  );
}

export interface AppearanceSelectorProps {
  /** The radiogroup's accessible name, e.g. "Color mode" or "Appearance". */
  readonly label: string;
  readonly value: AppearanceMode;
  readonly options: readonly AppearanceOptionDefinition[];
  /** The active theme's light and dark preview palettes for the row swatches. */
  readonly lightTheme: ThemeDefinition;
  readonly darkTheme: ThemeDefinition;
  readonly onChange: (value: AppearanceMode) => void;
  readonly disabled?: boolean | undefined;
  /** Draw the single panel around the rows (default); false lets it sit flat in a settings card. */
  readonly framed?: boolean | undefined;
  readonly className?: string | undefined;
}

/**
 * The shared Light / Dark / System control (Option C "Radio rows"): one panel of radio rows
 * with arrow-key roving selection, used by onboarding Appearance and Settings → Theme.
 */
export function AppearanceSelector({
  label,
  value,
  options,
  lightTheme,
  darkTheme,
  onChange,
  disabled = false,
  framed = true,
  className,
}: AppearanceSelectorProps) {
  const id = React.useId();
  const refs = React.useRef<Array<HTMLButtonElement | null>>([]);
  const enabledOptions = options.filter(() => !disabled);
  const focusableValue = enabledOptions.some((option) => option.value === value)
    ? value
    : enabledOptions[0]?.value;

  const handleKeyDown = (event: React.KeyboardEvent<HTMLButtonElement>, index: number) => {
    if (disabled) return;
    const key = event.key;
    if (
      key !== 'ArrowDown' &&
      key !== 'ArrowRight' &&
      key !== 'ArrowUp' &&
      key !== 'ArrowLeft' &&
      key !== 'Home' &&
      key !== 'End'
    ) {
      return;
    }
    event.preventDefault();
    const enabled = options.flatMap((option, optionIndex) =>
      disabled ? [] : [{ option, optionIndex }],
    );
    if (enabled.length === 0) return;
    const position = enabled.findIndex((entry) => entry.optionIndex === index);
    let nextPosition = position;
    if (key === 'Home') nextPosition = 0;
    else if (key === 'End') nextPosition = enabled.length - 1;
    else if (key === 'ArrowDown' || key === 'ArrowRight') {
      nextPosition = (Math.max(position, 0) + 1) % enabled.length;
    } else {
      nextPosition = (Math.max(position, 0) - 1 + enabled.length) % enabled.length;
    }
    const next = enabled[nextPosition];
    if (next === undefined) return;
    refs.current[next.optionIndex]?.focus();
    if (next.option.value !== value) onChange(next.option.value);
  };

  return (
    <div
      role="radiogroup"
      aria-label={label}
      aria-disabled={disabled ? true : undefined}
      data-appearance-selector=""
      className={cn(
        'flex w-full flex-col overflow-hidden',
        disabled && 'opacity-60',
        framed && 'rounded-box border border-border bg-surface',
        className,
      )}
    >
      {options.map((option, index) => (
        <AppearanceOption
          key={option.value}
          mode={option.value}
          label={option.label}
          description={option.description}
          descriptionId={`${id}-${option.value}-description`}
          selected={option.value === value}
          disabled={disabled}
          tabIndex={disabled ? -1 : option.value === focusableValue ? 0 : -1}
          lightTheme={lightTheme}
          darkTheme={darkTheme}
          onSelect={() => {
            if (!disabled && option.value !== value) onChange(option.value);
          }}
          onKeyDown={(event) => handleKeyDown(event, index)}
          buttonRef={(node) => {
            refs.current[index] = node;
          }}
          className={index > 0 ? 'border-t border-border' : undefined}
        />
      ))}
    </div>
  );
}

import * as React from 'react';
import { cn } from '../lib/cn.js';
import { Field, FieldDescription, FieldError, FieldLabel } from './ui/field.js';

export interface SettingRowProps {
  /** Names the control (the field's label). */
  label: React.ReactNode;
  /** One line on what the setting changes, for the few names that do not say it themselves. */
  description?: React.ReactNode;
  /** Keeps the description for screen readers only: the visible row is a name and an answer. */
  hideDescription?: boolean;
  /** What the current choice costs ("Pages load smaller…"). It appears with that choice only. */
  note?: React.ReactNode;
  /** The row's save feedback, usually a `SaveStatus`; it sits beside the control. */
  status?: React.ReactNode;
  /**
   * The error copy. It shows while the field is invalid: pass `invalid` for an error your code
   * decides (a failed save, a rejected value), or leave it to the control's native validation.
   */
  error?: React.ReactNode;
  invalid?: boolean;
  disabled?: boolean;
  /** The name the control submits under when it sets none of its own. */
  name?: string;
  /** `li` inside a `DividedList`; `div` anywhere else. */
  as?: 'div' | 'li';
  className?: string;
  /** The control: a DS Switch, Select, Input, SegmentedControl… */
  children: React.ReactNode;
}

/**
 * One setting: its name at inline-start, its answer at inline-end. It is a `Field`, so the label
 * names the control and the description, note and error describe it.
 *
 * The control stays on the label's row from phones up; only one too wide for the remaining line
 * wraps beneath it. The row brings no fill and no border, and holds 52px so the whole line is an
 * easy target (DESIGN.md §7.3).
 */
export function SettingRow({
  label,
  description,
  hideDescription = false,
  note,
  status,
  error,
  invalid,
  disabled,
  name,
  as = 'div',
  className,
  children,
}: SettingRowProps) {
  return (
    <Field
      {...(invalid !== undefined ? { invalid } : {})}
      {...(disabled !== undefined ? { disabled } : {})}
      {...(name !== undefined ? { name } : {})}
      {...(as === 'li' ? { render: <li /> } : {})}
      data-setting-row=""
      className={cn('@container gap-0 py-1 text-sm', className)}
    >
      <div className="flex min-h-11 flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <div className="flex min-w-0 flex-1 basis-36 flex-col gap-1">
          <FieldLabel className="break-words">{label}</FieldLabel>
          {description !== undefined ? (
            <FieldDescription className={hideDescription ? 'sr-only' : 'break-words'}>
              {description}
            </FieldDescription>
          ) : null}
          {error !== undefined ? <FieldError>{error}</FieldError> : null}
        </div>
        <div className="flex shrink-0 flex-wrap items-center justify-end gap-3">
          {status}
          {children}
        </div>
      </div>
      {note !== undefined && note !== null ? (
        <FieldDescription className="animate-in fade-in-0 slide-in-from-top-1 pb-2 duration-popup-in ease-settle break-words motion-reduce:animate-none">
          {note}
        </FieldDescription>
      ) : null}
    </Field>
  );
}

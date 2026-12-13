import * as React from 'react';
import { cn } from '../lib/cn.js';
import { Field, FieldDescription, FieldError, FieldLabel } from './ui/field.js';

export interface SettingRowProps {
  /** Names the control (the field's label). */
  label: React.ReactNode;
  /** One line on what the setting changes. */
  description?: React.ReactNode;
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
 * One setting: the label and description at inline-start, the status and control at inline-end. It
 * is a `Field`, so the label names the control and the description and error describe it.
 *
 * It reads its own container width (not the viewport): below the `@md` container size (28rem) the
 * control stacks under the label, so a row in a narrow pane or a split view still fits. It brings
 * no fill and no border, so it composes inside a `SettingsSection` or a `Card` with a
 * `DividedList` as the one outline (DESIGN.md §7.3); like `DividedRow`, the first row sits flush
 * with the surface's top padding and the last with its bottom.
 */
export function SettingRow({
  label,
  description,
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
      className={cn('@container gap-0 py-3 text-sm first:pt-0 last:pb-0', className)}
    >
      <div className="flex min-h-14 flex-col justify-center gap-3 @md:flex-row @md:items-center @md:justify-between @md:gap-6">
        <div className="flex min-w-0 flex-col gap-1">
          <FieldLabel className="break-words">{label}</FieldLabel>
          {description !== undefined ? (
            <FieldDescription className="break-words">{description}</FieldDescription>
          ) : null}
          {error !== undefined ? <FieldError>{error}</FieldError> : null}
        </div>
        <div className="flex shrink-0 flex-wrap items-center gap-3 @md:justify-end">
          {status}
          {children}
        </div>
      </div>
    </Field>
  );
}

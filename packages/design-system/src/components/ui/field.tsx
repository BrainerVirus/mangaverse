import * as React from 'react';
import {
  Field as UiSdkField,
  FieldControl as UiSdkFieldControl,
  FieldDescription as UiSdkFieldDescription,
  FieldError as UiSdkFieldError,
  FieldLabel as UiSdkFieldLabel,
} from '@ui-sdk/react/field';
import { CircleAlert } from '../../icons/index.js';
import { cn } from '@design-system/lib/cn.js';

type SdkFieldProps = React.ComponentProps<typeof UiSdkField>;
type SdkLabelProps = React.ComponentProps<typeof UiSdkFieldLabel>;
type SdkDescriptionProps = React.ComponentProps<typeof UiSdkFieldDescription>;
type SdkErrorProps = React.ComponentProps<typeof UiSdkFieldError>;
type SdkControlProps = React.ComponentProps<typeof UiSdkFieldControl>;

/*
 * The public parts take a plain `className` string and plain children. UI SDK's state-function
 * forms (`className={(state) => …}`, `data-*` selectors) stay inside this file, so they never
 * become a feature-level styling API (DESIGN.md §7).
 */
type Plain<Props> = Omit<Props, 'className' | 'children' | 'style'> & {
  className?: string;
  children?: React.ReactNode;
};

export type FieldProps = Plain<SdkFieldProps>;

/**
 * Connects one control to its label, description and errors on UI SDK's `field`: the label names
 * the control (`for` and `aria-labelledby`), the description and a showing error describe it
 * (`aria-describedby`) and an invalid field marks it `aria-invalid`. The DS controls built on the
 * SDK (Input, Textarea, Select, Switch, Checkbox, RadioGroup) join it on their own; a native
 * control the DS does not ship goes through `FieldControl`.
 *
 * A field adds no surface: it is a column of label, control, description and error, and a card or
 * a divided list around it stays the only outline (DESIGN.md §7.3).
 */
function Field({ className, ...props }: FieldProps) {
  return <UiSdkField {...props} className={cn('flex flex-col gap-1.5', className)} />;
}

export type FieldLabelProps = Plain<SdkLabelProps>;

/**
 * The field's label in `type-label`. A required control marks it with a trailing asterisk that
 * screen readers skip: the control's own `required` is what they announce.
 */
function FieldLabel({ className, children, ...props }: FieldLabelProps) {
  return (
    <UiSdkFieldLabel
      {...props}
      className={cn(
        'type-label text-foreground data-disabled:cursor-not-allowed data-disabled:opacity-60',
        className,
      )}
    >
      {(state) => (
        <>
          {children}
          {state.required ? (
            <span aria-hidden="true" data-slot="field-required" className="ms-0.5 text-destructive">
              *
            </span>
          ) : null}
        </>
      )}
    </UiSdkFieldLabel>
  );
}

export type FieldDescriptionProps = Plain<SdkDescriptionProps>;

/**
 * Help text under the control, in muted `type-meta`. It keeps full contrast when the field is
 * disabled: muted text dimmed again would fall under 4.5:1, and the help may say why it is locked.
 */
function FieldDescription({ className, ...props }: FieldDescriptionProps) {
  return (
    <UiSdkFieldDescription
      {...props}
      className={cn('type-meta text-muted-foreground', className)}
    />
  );
}

export type FieldErrorProps = Plain<SdkErrorProps>;

/**
 * Shows while the field is invalid: from the browser's validation after a submit attempt, or at
 * once when the `Field` is passed `invalid`. Destructive `type-meta` behind an alert icon, so the
 * error never relies on colour alone. Without children it shows the browser's own message; name
 * the problem and a recovery step when you write one (DESIGN.md §7.4).
 */
function FieldError({ className, children, ...props }: FieldErrorProps) {
  return (
    <UiSdkFieldError
      {...props}
      className={cn('flex items-start gap-1.5 type-meta text-destructive', className)}
    >
      {(state) => (
        <>
          <CircleAlert aria-hidden="true" className="mt-px size-3.5 shrink-0" />
          <span>{children ?? state.message}</span>
        </>
      )}
    </UiSdkFieldError>
  );
}

export type FieldControlProps = Omit<SdkControlProps, 'className' | 'style'> & {
  className?: string;
};

/**
 * A native control the DS does not ship (an `<input>` by default, or another element through
 * `render`), wired to the field the way the DS controls wire themselves. It brings no styling of
 * its own; prefer the DS control where one exists.
 */
function FieldControl({ className, ...props }: FieldControlProps) {
  return <UiSdkFieldControl {...props} {...(className !== undefined ? { className } : {})} />;
}

export { Field, FieldControl, FieldDescription, FieldError, FieldLabel };

import * as React from 'react';
import { Switch as UiSdkSwitch, SwitchThumb } from '@ui-sdk/react/switch';

/**
 * The only place the design system imports UI SDK for a switch. The public
 * `Switch` keeps its API and styling; this adapter owns the behavior engine so
 * a Base UI fallback or a UI SDK version bump stays a one-file change.
 */
export interface BehaviorSwitchProps extends Omit<
  React.ButtonHTMLAttributes<HTMLButtonElement>,
  'role' | 'name' | 'value' | 'required' | 'readOnly' | 'form' | 'disabled'
> {
  readonly checked?: boolean | undefined;
  readonly defaultChecked?: boolean | undefined;
  readonly disabled?: boolean | undefined;
  readonly name?: string | undefined;
  readonly value?: string | undefined;
  readonly required?: boolean | undefined;
  readonly readOnly?: boolean | undefined;
  readonly form?: string | undefined;
  readonly className?: string | undefined;
  readonly thumbClassName?: string | undefined;
  readonly onCheckedChange?: ((checked: boolean) => void) | undefined;
  readonly ref?: React.Ref<HTMLButtonElement> | undefined;
}

export function BehaviorSwitch({
  checked,
  defaultChecked,
  disabled,
  name,
  value,
  required,
  readOnly,
  form,
  onCheckedChange,
  className,
  style,
  thumbClassName,
  ref,
  ...props
}: BehaviorSwitchProps) {
  return (
    <UiSdkSwitch
      {...props}
      {...(checked !== undefined ? { checked } : {})}
      {...(defaultChecked !== undefined ? { defaultChecked } : {})}
      {...(disabled !== undefined ? { disabled } : {})}
      {...(name !== undefined ? { name } : {})}
      {...(value !== undefined ? { value } : {})}
      {...(required !== undefined ? { required } : {})}
      {...(readOnly !== undefined ? { readOnly } : {})}
      {...(form !== undefined ? { form } : {})}
      {...(className !== undefined ? { className } : {})}
      {...(style !== undefined ? { style } : {})}
      {...(ref !== undefined ? { ref } : {})}
      onCheckedChange={(next) => onCheckedChange?.(next)}
    >
      <SwitchThumb {...(thumbClassName !== undefined ? { className: thumbClassName } : {})} />
    </UiSdkSwitch>
  );
}

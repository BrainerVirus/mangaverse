import * as React from 'react';
import { createSwitchController, Switch as UiSdkSwitch, SwitchThumb } from '@ui-sdk/react/switch';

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
  /** The native button value type stays available on the public component. */
  readonly value?: React.ButtonHTMLAttributes<HTMLButtonElement>['value'];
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
  onKeyDown,
  ...props
}: BehaviorSwitchProps) {
  const controller = React.useMemo(() => createSwitchController(), []);
  // UI SDK reserves Enter for implicit form submission. The previous native
  // button toggled on Enter, and a switch is never the submit affordance, so
  // keep the old activation and stop the implicit submit.
  const handleKeyDown = (event: React.KeyboardEvent<HTMLButtonElement>) => {
    onKeyDown?.(event);
    if (event.key === 'Enter' && !event.repeat && !event.defaultPrevented) {
      event.preventDefault();
      controller.toggle();
    }
  };
  // UI SDK's form value is a string. The public button keeps its broader native
  // value type; only the adapter narrows it for the SDK.
  const stringValue = value === undefined ? undefined : String(value);

  return (
    <UiSdkSwitch
      {...props}
      controller={controller}
      onKeyDown={handleKeyDown}
      {...(checked !== undefined ? { checked } : {})}
      {...(defaultChecked !== undefined ? { defaultChecked } : {})}
      {...(disabled !== undefined ? { disabled } : {})}
      {...(name !== undefined ? { name } : {})}
      {...(stringValue !== undefined ? { value: stringValue } : {})}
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

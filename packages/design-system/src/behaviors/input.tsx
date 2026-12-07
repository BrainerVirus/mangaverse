import * as React from 'react';
import { Input as UiSdkInput } from '@ui-sdk/react/input';

/**
 * The only place the design system imports UI SDK for a text input. The public
 * `Input` keeps the native input API and styling; this adapter owns the
 * behavior engine, so a fallback or a UI SDK version bump stays a one-file
 * change.
 */
export interface BehaviorInputProps extends React.InputHTMLAttributes<HTMLInputElement> {
  readonly ref?: React.Ref<HTMLInputElement> | undefined;
}

type NativeValue = React.InputHTMLAttributes<HTMLInputElement>['value'];

/** React writes a native input's value as `'' + value`; the SDK takes that string. */
function toText(value: NativeValue): string | undefined {
  return value === undefined ? undefined : String(value);
}

export function BehaviorInput({
  value,
  defaultValue,
  onSelect,
  className,
  style,
  children,
  ref,
  ...props
}: BehaviorInputProps) {
  const text = toText(value);
  const defaultText = toText(defaultValue);
  // The SDK input leaves `onSelect` out of its types but forwards every prop it
  // does not own to the native element, so the native handler keeps working.
  const native = onSelect === undefined ? {} : { onSelect };

  // Consumers keep the native `onChange`: the SDK passes it to the element
  // untouched, so it receives the same React change event as before. No
  // `onValueChange` is set, so the SDK never cancels a change on its own.
  return (
    <UiSdkInput
      {...props}
      {...native}
      {...(text !== undefined ? { value: text } : {})}
      {...(defaultText !== undefined ? { defaultValue: defaultText } : {})}
      {...(className !== undefined ? { className } : {})}
      {...(style !== undefined ? { style } : {})}
      {...(children !== undefined ? { children } : {})}
      {...(ref !== undefined ? { ref } : {})}
    />
  );
}

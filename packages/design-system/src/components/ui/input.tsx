import * as React from 'react';
// oxlint-disable-next-line no-restricted-imports -- wave-2 full adoption: components/ui owns the UI SDK engine; the boundary rewrite is a later slice
import { Input as UiSdkInput } from '@ui-sdk/react/input';
import { cn } from '@design-system/lib/cn.js';

interface InputProps extends React.InputHTMLAttributes<HTMLInputElement> {
  /** The concept's fully rounded search/toolbar field; forms keep the default control radius. */
  shape?: 'default' | 'pill';
}

type NativeValue = React.InputHTMLAttributes<HTMLInputElement>['value'];

/** React writes a native input's value as `'' + value`; the SDK takes that string. */
function toText(value: NativeValue): string | undefined {
  return value === undefined ? undefined : String(value);
}

const Input = React.forwardRef<HTMLInputElement, InputProps>(
  (
    {
      className,
      shape = 'default',
      onKeyDown,
      value,
      defaultValue,
      onSelect,
      style,
      children,
      ...props
    },
    ref,
  ) => {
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
        className={cn(
          'flex h-10 w-full border border-border bg-background px-3 py-2 text-sm ring-offset-background file:border-0 file:bg-transparent file:text-sm file:font-medium placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50',
          shape === 'pill' ? 'rounded-badge' : 'rounded-control',
          className,
        )}
        {...(style !== undefined ? { style } : {})}
        {...(children !== undefined ? { children } : {})}
        ref={ref}
        onKeyDown={(event) => {
          // An IME confirms its conversion with Enter. Consumers use Enter to
          // commit a draft or blur the field, so forwarding that key mid-composition
          // would drop the composing text on iOS and Android.
          if (event.nativeEvent.isComposing) return;
          onKeyDown?.(event);
        }}
      />
    );
  },
);
Input.displayName = 'Input';

export { Input };

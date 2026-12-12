import * as React from 'react';
import { Textarea as UiSdkTextarea } from '@ui-sdk/react/textarea';
import { cn } from '@design-system/lib/cn.js';

type UiSdkTextareaProps = React.ComponentProps<typeof UiSdkTextarea>;

interface TextareaProps extends Omit<UiSdkTextareaProps, 'className'> {
  className?: string;
}

/**
 * A native `<textarea>` in the Input's skin. `autoResize` grows it between the `min-h-20` and
 * `max-h-60` bounds, then it scrolls. `submitShortcut` (`'enter'` or `'mod+enter'`) runs
 * `onSubmit`, or submits the form; never while an input method is composing.
 */
function Textarea({ className, autoResize, onKeyDown, ...props }: TextareaProps) {
  return (
    <UiSdkTextarea
      {...props}
      {...(autoResize !== undefined ? { autoResize } : {})}
      className={cn(
        'flex min-h-20 max-h-60 w-full rounded-control border border-border bg-background px-3 py-2 text-sm ring-offset-background placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50',
        autoResize === true ? 'resize-none' : 'resize-y',
        className,
      )}
      onKeyDown={(event) => {
        // Same guard as Input: an IME confirms its conversion with Enter, so a consumer's
        // key handler never sees keys pressed mid-composition.
        if (event.nativeEvent.isComposing) return;
        onKeyDown?.(event);
      }}
    />
  );
}

export { Textarea };
export type { TextareaProps };

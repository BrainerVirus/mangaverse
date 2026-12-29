import * as React from 'react';
import { Textarea as UiSdkTextarea } from '@ui-sdk/react/textarea';
import { cn } from '@design-system/lib/cn.js';

type UiSdkTextareaProps = React.ComponentProps<typeof UiSdkTextarea>;

interface TextareaProps extends Omit<UiSdkTextareaProps, 'className'> {
  className?: string;
  /**
   * `mono` is the code editor skin for JSON and manifests: `type-code`, a taller `min-h-48`
   * floor, and no spellcheck, autocorrect or autocapitalisation (a caller may still override).
   */
  variant?: 'default' | 'mono';
}

const MONO_INPUT_HINTS = {
  spellCheck: false,
  autoCorrect: 'off',
  autoCapitalize: 'off',
} as const;

/**
 * A native `<textarea>` in the Input's skin. `autoResize` grows it between the `min-h-20` (`mono`:
 * `min-h-48`) and `max-h-60` bounds, then it scrolls. `submitShortcut` (`'enter'` or `'mod+enter'`) runs
 * `onSubmit`, or submits the form; never while an input method is composing.
 */
function Textarea({
  className,
  autoResize,
  onKeyDown,
  variant = 'default',
  ...props
}: TextareaProps) {
  const mono = variant === 'mono';
  return (
    <UiSdkTextarea
      {...(mono ? MONO_INPUT_HINTS : {})}
      {...props}
      {...(autoResize !== undefined ? { autoResize } : {})}
      className={cn(
        'flex max-h-60 w-full rounded-control edge bg-surface px-3 py-2 ring-offset-background placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50',
        mono
          ? 'min-h-48 type-code max-md:text-base pointer-coarse:text-base'
          : 'min-h-20 text-base md:pointer-fine:text-sm',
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

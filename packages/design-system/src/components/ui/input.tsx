import * as React from 'react';
import { cn } from '@design-system/lib/cn.js';
import { BehaviorInput } from '../../behaviors/input.js';

interface InputProps extends React.InputHTMLAttributes<HTMLInputElement> {
  /** The concept's fully rounded search/toolbar field; forms keep the default control radius. */
  shape?: 'default' | 'pill';
}

const Input = React.forwardRef<HTMLInputElement, InputProps>(
  ({ className, shape = 'default', onKeyDown, ...props }, ref) => (
    <BehaviorInput
      className={cn(
        'flex h-10 w-full border border-border bg-background px-3 py-2 text-sm ring-offset-background file:border-0 file:bg-transparent file:text-sm file:font-medium placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50',
        shape === 'pill' ? 'rounded-badge' : 'rounded-control',
        className,
      )}
      ref={ref}
      {...props}
      onKeyDown={(event) => {
        // An IME confirms its conversion with Enter. Consumers use Enter to
        // commit a draft or blur the field, so forwarding that key mid-composition
        // would drop the composing text on iOS and Android.
        if (event.nativeEvent.isComposing) return;
        onKeyDown?.(event);
      }}
    />
  ),
);
Input.displayName = 'Input';

export { Input };

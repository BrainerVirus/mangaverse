import * as React from 'react';
import { Separator as UiSdkSeparator } from '@ui-sdk/react/separator';
import { cn } from '@design-system/lib/cn.js';

interface SeparatorProps extends React.HTMLAttributes<HTMLHRElement> {
  orientation?: 'horizontal' | 'vertical';
  /** A purely visual line: `role="none"`, so assistive technology skips it. */
  decorative?: boolean;
  /** `stage` paints the reader-stage glass edge instead of the theme hairline. */
  tone?: 'default' | 'stage';
}

const Separator = React.forwardRef<HTMLHRElement, SeparatorProps>(
  (
    { className, orientation = 'horizontal', decorative = false, tone = 'default', ...props },
    ref,
  ) => (
    // The SDK owns role, aria-orientation and data-orientation; rendering into an
    // <hr> keeps the element, its ref type and its native event types unchanged.
    <UiSdkSeparator
      orientation={orientation}
      decorative={decorative}
      render={
        <hr
          {...props}
          ref={ref}
          className={cn(
            // preflight gives every hr a 1px border-top; zero it so the box stays exactly
            // the 1px line it renders (and the vertical variant gets no stray border).
            'shrink-0 border-0',
            tone === 'stage' ? 'bg-glass-edge' : 'bg-border',
            orientation === 'horizontal' ? 'h-0.25 w-full' : 'h-full w-0.25',
            className,
          )}
        />
      }
    />
  ),
);
Separator.displayName = 'Separator';

export { Separator };
export type { SeparatorProps };

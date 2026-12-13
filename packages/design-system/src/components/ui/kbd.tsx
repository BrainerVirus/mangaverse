import * as React from 'react';
import { cn } from '@design-system/lib/cn.js';
import { formatShortcut, speakShortcut } from '@design-system/lib/keyboard-shortcut.js';
import { useApplePlatform } from '../../hooks/use-apple-platform.js';

interface KbdProps extends Omit<React.HTMLAttributes<HTMLElement>, 'children'> {
  /**
   * A shortcut in the `mod+shift+k` notation, rendered for the platform: `⇧⌘K` on Apple
   * platforms and `Ctrl+Shift+K` elsewhere (`mod` is Command or Control). Screen readers hear it
   * spelled out. Takes precedence over `children`.
   */
  keys?: string;
  /** A literal key label, such as `Esc` or `?`, when the key is the same on every platform. */
  children?: React.ReactNode;
}

/**
 * A key or shortcut hint (DESIGN.md §6 "visible shortcut hints"): the small control radius, the
 * theme's edge colour at hairline weight, the surface fill and tabular figures so a column of
 * shortcuts lines up.
 */
const Kbd = React.forwardRef<HTMLElement, KbdProps>(
  ({ keys, className, children, ...props }, ref) => {
    const apple = useApplePlatform();
    return (
      <kbd
        ref={ref}
        data-slot="kbd"
        className={cn(
          'inline-flex h-5 min-w-5 shrink-0 items-center justify-center gap-0.5 rounded-control-sm border border-edge bg-surface px-1.5 font-sans type-micro text-foreground tabular-nums select-none',
          className,
        )}
        {...props}
      >
        {keys === undefined ? (
          children
        ) : (
          <>
            <span aria-hidden="true">{formatShortcut(keys, apple)}</span>
            <span className="sr-only">{speakShortcut(keys, apple)}</span>
          </>
        )}
      </kbd>
    );
  },
);
Kbd.displayName = 'Kbd';

export { Kbd };

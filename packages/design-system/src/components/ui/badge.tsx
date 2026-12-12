import * as React from 'react';
import { cn } from '@design-system/lib/cn.js';

interface BadgeProps extends React.HTMLAttributes<HTMLElement> {
  /** `span` for phrasing contexts such as inside a `<button>`; styles are identical. */
  as?: 'div' | 'span';
  variant?: 'default' | 'outline' | 'secondary' | 'destructive';
  size?: 'default' | 'meta';
}

/**
 * DESIGN.md §2.6: a badge is a stamp. It is framed by the theme's edge (`--edge` at
 * `--edge-width`) on the theme's badge radius, so Hanko Pop prints a pill seal in a 3px ink
 * rule, Sumi a square 1.5px seal, and the soft themes a quiet outline.
 */
const Badge = React.forwardRef<HTMLElement, BadgeProps>(
  ({ as: Component = 'div', className, size = 'default', variant = 'default', ...props }, ref) =>
    React.createElement(Component, {
      ref,
      className: cn(
        'inline-flex items-center rounded-badge border-(length:--edge-width) border-edge px-2.5 py-0.5 transition-colors',
        size === 'meta' ? 'type-meta' : 'text-xs font-semibold',
        {
          'bg-primary text-primary-foreground': variant === 'default',
          'bg-secondary text-secondary-foreground': variant === 'secondary',
          'bg-destructive text-destructive-foreground': variant === 'destructive',
        },
        className,
      ),
      ...props,
    }),
);
Badge.displayName = 'Badge';

export { Badge };

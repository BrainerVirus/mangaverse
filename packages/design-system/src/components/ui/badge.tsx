import * as React from 'react';
import { cn } from '@design-system/lib/cn.js';

interface BadgeBaseProps extends React.HTMLAttributes<HTMLElement> {
  /** `span` for phrasing contexts such as inside a `<button>`; styles are identical. */
  as?: 'div' | 'span';
  /** `glyph` is the icon alone, for a cover too small for a word: pass the word as `sr-only`. */
  size?: 'default' | 'meta' | 'glyph';
}

interface StampBadgeProps extends BadgeBaseProps {
  variant?: 'default' | 'outline' | 'secondary' | 'soft' | 'destructive' | 'success';
  /** An optional leading glyph, drawn at the badge's text size. Mark it `aria-hidden`. */
  icon?: React.ReactNode;
}

interface CautionBadgeProps extends BadgeBaseProps {
  /**
   * `caution` is a content flag (a "Suggestive" rating): an ink outline on the surface, never
   * the primary stamp that marks unread or new, and never colour alone (DESIGN.md §7.3).
   */
  variant: 'caution';
  /** Required: the glyph (`EyeOff`, `ShieldAlert`) that carries the warning without colour. */
  icon: React.ReactNode;
}

type BadgeProps = StampBadgeProps | CautionBadgeProps;

/**
 * DESIGN.md §2.6: a badge is a stamp. It is framed by the theme's edge (`--edge` at
 * `--edge-width`) on the theme's badge radius, so Hanko Pop prints a pill seal in a 2px ink
 * rule, Sumi a square 1.5px seal, and the soft themes a quiet outline.
 */
const Badge = React.forwardRef<HTMLElement, BadgeProps>(
  (
    {
      as: Component = 'div',
      className,
      size = 'default',
      variant = 'default',
      icon,
      children,
      ...props
    },
    ref,
  ) =>
    React.createElement(
      Component,
      {
        ref,
        className: cn(
          'inline-flex items-center rounded-badge border-(length:--edge-width) border-edge py-0.5 transition-colors',
          size === 'glyph' ? 'px-1' : 'px-2.5',
          size === 'default' ? 'text-xs font-semibold' : 'type-meta',
          icon !== undefined && 'gap-1.5 [&>svg]:size-3.5 [&>svg]:shrink-0',
          {
            'bg-primary text-primary-foreground': variant === 'default',
            'bg-secondary text-secondary-foreground': variant === 'secondary',
            'border-transparent bg-primary-soft text-foreground': variant === 'soft',
            'bg-destructive text-destructive-foreground': variant === 'destructive',
            'bg-surface text-success': variant === 'success',
            'bg-surface text-foreground': variant === 'caution',
          },
          className,
        ),
        ...props,
      },
      icon,
      children,
    ),
);
Badge.displayName = 'Badge';

export { Badge };

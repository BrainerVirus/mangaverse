import * as React from 'react';
import { cn } from '../lib/cn.js';

/**
 * The shared matte row for list items, info tiles and inline panels. It owns the radius,
 * fill/border and padding so copies cannot drift (`p-2`/`p-3`/`px-3 py-2`, `bg-muted/30|40|50`)
 * and so the alpha ladder stays inside the glass tiers (DESIGN.md §2.5, §7.3).
 *
 * Theme character (§2.6): `accent-solid` wears the theme's edge (`--edge` at `--edge-width`: a 3px
 * ink frame in Hanko Pop, a 1.5px ink rule in Sumi, a quiet line elsewhere); the status tones take
 * the edge weight in their own colour; `card` sits on the first elevation step (a hard offset in
 * Hanko Pop, a soft shadow elsewhere) over its hairline. `muted` and `outline` stay quiet.
 */
const TONES = {
  plain: '',
  muted: 'bg-muted',
  outline: 'border border-border',
  warning: 'border-(length:--edge-width) border-warning bg-warning/10',
  accent: 'border-(length:--edge-width) border-accent/40 bg-accent/5',
  // `border border-border` is the hook app tests and the theme preview select the surface by.
  card: 'border border-border bg-card text-card-foreground shadow-sm',
  'accent-solid': 'border-(length:--edge-width) border-edge bg-accent text-accent-foreground',
  /**
   * An interactive navigation row (a link, through `asChild`): no border of its own (the list's
   * hairlines and the container's one outline separate it, §7.3), a 56px floor, `bg-accent` on
   * hover, an inset focus ring that the row's neighbours cannot clip, and the selected row
   * (`data-current`, set beside `aria-current`) tinted `--primary-soft` with a heavier title so the
   * selection never rests on colour alone. It owns its padding: pass `padding="none"`.
   */
  nav: 'flex min-h-14 w-full items-center gap-3 px-3 py-2 text-foreground transition-colors hover:bg-accent hover:text-accent-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring data-current:bg-(--primary-soft) data-current:font-semibold',
} as const;

/** `row` holds the 44px touch height (DESIGN §5) for a one-line row; taller content grows it. */
const PADDINGS = {
  none: '',
  tight: 'p-1',
  sm: 'p-2',
  md: 'p-3',
  row: 'min-h-11 px-3 py-2',
} as const;

export interface ListRowProps extends React.HTMLAttributes<HTMLElement> {
  /** `li` inside a list; `div` for a standalone panel or tile. */
  as?: 'div' | 'li' | 'section' | 'dl';
  tone?: keyof typeof TONES;
  padding?: keyof typeof PADDINGS;
  /**
   * Render the single child element (a link) as the row instead of a wrapper, with the row's
   * classes merged before the child's own. The `nav` tone is built for this.
   */
  asChild?: boolean;
}

export function ListRow({
  as: Component = 'div',
  tone = 'muted',
  padding = 'md',
  className,
  asChild = false,
  children,
  ...props
}: ListRowProps) {
  const rowClassName = cn('rounded-control', TONES[tone], PADDINGS[padding], className);
  if (asChild && React.isValidElement<{ className?: string }>(children)) {
    return React.cloneElement(children, {
      ...props,
      className: cn(rowClassName, children.props.className),
    });
  }
  return React.createElement(Component, { className: rowClassName, ...props }, children);
}

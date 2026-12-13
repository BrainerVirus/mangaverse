import * as React from 'react';
import { cn } from '../lib/cn.js';

const LAYOUTS = {
  /** Facts side by side, wrapping onto a new line when they run out of room (detail facts). */
  row: 'flex flex-wrap gap-x-6 gap-y-3',
  /** Two even columns of facts (counts in a backup preview, a sync status panel). */
  grid: 'grid grid-cols-2 gap-x-6 gap-y-3',
} as const;

export interface FactListProps extends React.HTMLAttributes<HTMLDListElement> {
  layout?: keyof typeof LAYOUTS;
}

/**
 * Short label and value pairs on a `<dl>`, with no surface of its own: it sits inside whatever card,
 * section or column holds it (DESIGN.md §7.3). Use `DividedList as="dl"` instead when each pair is a
 * full-width row with a hairline between.
 */
export function FactList({ layout = 'row', className, ...props }: FactListProps) {
  return <dl data-slot="fact-list" className={cn(LAYOUTS[layout], className)} {...props} />;
}

export interface FactProps extends Omit<React.HTMLAttributes<HTMLDivElement>, 'children'> {
  /** The label, in muted `type-meta`. */
  term: React.ReactNode;
  /** The value, in `type-label` with tabular numerals so counts and dates line up. */
  children: React.ReactNode;
}

/** One term and its value, grouped in a `div` so the `dl` stays valid. */
export function Fact({ term, children, className, ...props }: FactProps) {
  return (
    <div data-slot="fact" className={cn('flex min-w-0 flex-col gap-1', className)} {...props}>
      <dt className="type-meta text-muted-foreground">{term}</dt>
      <dd className="type-label break-words tabular-nums text-foreground">{children}</dd>
    </div>
  );
}

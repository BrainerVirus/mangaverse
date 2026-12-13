import * as React from 'react';
import { cn } from '../lib/cn.js';
import { Skeleton } from './ui/skeleton.js';

/**
 * The one section heading row (proposal §3.2), so pages stop drifting: a `type-heading` heading,
 * an optional `type-meta` count, and a trailing slot for a ghost `sm` "See all ›" button or a
 * rail's previous/next pair. No behavior of its own. The row keeps the trailing control's
 * height, so the heading does not jump when the action arrives, and {@link SectionHeaderSkeleton}
 * holds the same geometry while the section loads.
 */
export interface SectionHeaderProps {
  readonly title: React.ReactNode;
  /** Pass to name a list or rail below with `aria-labelledby`. */
  readonly id?: string | undefined;
  /** h2 by default; an h3 inside a section that already has an h2. */
  readonly level?: 2 | 3 | undefined;
  /** A short count beside the heading, e.g. `12` or "12 titles", in tabular figures. */
  readonly count?: React.ReactNode;
  /** The trailing control: `Button variant="ghost" size="sm"` "See all", or `RailControls`. */
  readonly action?: React.ReactNode;
  readonly className?: string | undefined;
}

const ROW = 'flex min-h-11 items-center justify-between gap-3';

export function SectionHeader({
  title,
  id,
  level = 2,
  count,
  action,
  className,
}: SectionHeaderProps) {
  const Heading = level === 3 ? 'h3' : 'h2';
  return (
    <div data-slot="section-header" className={cn(ROW, className)}>
      <div className="flex min-w-0 items-baseline gap-2">
        <Heading {...(id !== undefined ? { id } : {})} className="type-heading min-w-0 truncate">
          {title}
        </Heading>
        {count === undefined || count === null ? null : (
          <span className="type-meta shrink-0 tabular-nums text-muted-foreground">{count}</span>
        )}
      </div>
      {action === undefined || action === null ? null : (
        <div data-slot="section-header-action" className="flex shrink-0 items-center gap-2">
          {action}
        </div>
      )}
    </div>
  );
}

export interface SectionHeaderSkeletonProps {
  /** Reserve the trailing control, when the loaded header will have one. */
  readonly action?: boolean | undefined;
  readonly className?: string | undefined;
}

/** The loading twin: the same row height, a heading bar and, optionally, the action's box. */
export function SectionHeaderSkeleton({ action = false, className }: SectionHeaderSkeletonProps) {
  return (
    <div data-slot="section-header-skeleton" aria-hidden className={cn(ROW, className)}>
      <Skeleton className="h-6 w-40" />
      {action ? <Skeleton className="h-9 w-20" /> : null}
    </div>
  );
}

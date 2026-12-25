import * as React from 'react';
import { cn } from '../lib/cn.js';

/**
 * The inline empty note: one line of muted text on a muted fill, with no border (one cue per
 * grouping, DESIGN.md §7.3). `EmptyState` is the page-scale block with an icon and an action;
 * this is its inline sibling for an empty list, a provider with no sources, or no search
 * matches. `action` sits at the end of the line and wraps under it when narrow; the note is a
 * paragraph, so pass phrasing content (a `Button` or a link).
 */
export interface EmptyNoteProps extends React.HTMLAttributes<HTMLParagraphElement> {
  action?: React.ReactNode;
}

export function EmptyNote({ className, children, action, ...props }: EmptyNoteProps) {
  return (
    <p
      className={cn(
        'max-w-compact rounded-box bg-muted px-4 py-6 type-meta text-muted-foreground',
        action !== undefined && 'flex flex-wrap items-center justify-between gap-3 py-3',
        className,
      )}
      {...props}
    >
      {action === undefined ? (
        children
      ) : (
        <>
          <span className="min-w-0">{children}</span>
          {action}
        </>
      )}
    </p>
  );
}

import * as React from 'react';
import { cn } from '../lib/cn.js';

export interface PageContainerProps {
  variant?: 'wide' | 'poster' | 'read' | 'bleed';
  className?: string;
  children: React.ReactNode;
  ref?: React.Ref<HTMLDivElement>;
}

/**
 * The one page frame: every app route's content sits in it, so a title's left edge and the outer
 * padding match across routes. A page uses the whole window until its content is 2400px wide
 * (`--container-page`, DESIGN.md §6); past that the content stays centred, and only art and
 * backgrounds run on (`page-bleed`). What needs a short line limits the line, not the page. `wide` is for grids and
 * lists; `poster` is `wide` with a 48px desktop gutter, for a page a full-width poster opens
 * (§7.4.1); `read` is for settings, forms and status, whose cards go in `PageColumns`. `bleed` is for
 * a page whose art goes from edge to edge: it has no padding of its own, the page keeps the same
 * gutters on its text, and on a phone it fills the screen.
 */
export function PageContainer({ variant = 'wide', className, children, ref }: PageContainerProps) {
  return (
    <div
      ref={ref}
      data-page-container={variant}
      className={cn(
        'w-full',
        variant === 'bleed'
          ? 'max-tablet:flex max-tablet:grow max-tablet:flex-col'
          : 'page-frame py-4 tablet:py-6 desktop:py-8',
        className,
      )}
    >
      {children}
    </div>
  );
}

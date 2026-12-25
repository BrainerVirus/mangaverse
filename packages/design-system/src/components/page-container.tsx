import * as React from 'react';
import { cn } from '../lib/cn.js';

/** The room a `read` page takes by the columns it has; three fill the window up to the cap. */
const ROOM = { 1: 'page-room-compact', 2: 'page-room-pair', 3: '' } as const;

export interface PageContainerProps {
  variant?: 'wide' | 'poster' | 'read' | 'bleed';
  /**
   * How many columns a `read` page has at its widest, so no row stretches: one keeps the compact
   * 704px, two stop at 800px each, three use the whole page. A page and its loading frame give the
   * same number.
   */
  columns?: keyof typeof ROOM;
  className?: string;
  children: React.ReactNode;
  ref?: React.Ref<HTMLDivElement>;
}

/**
 * The one page frame: every app route's content sits in it, so a title's left edge and the outer
 * padding match across routes. A page uses the whole window until its content is 2400px wide
 * (`--container-page`, DESIGN.md §6); past that the content stays centred, and only art and
 * backgrounds run on (`page-bleed`). `wide` is for grids and lists; `poster` is `wide` with a 48px desktop gutter, for a page a full-width poster opens
 * (§7.4.1); `read` is for settings, forms and status: as wide as its `columns`. `bleed` is for
 * a page whose art goes from edge to edge: it has no padding of its own, the page keeps the same
 * gutters on its text, and on a phone it fills the screen.
 */
export function PageContainer({
  variant = 'wide',
  columns = 1,
  className,
  children,
  ref,
}: PageContainerProps) {
  return (
    <div
      ref={ref}
      data-page-container={variant}
      className={cn(
        'w-full',
        variant === 'bleed'
          ? 'max-tablet:flex max-tablet:grow max-tablet:flex-col'
          : 'page-frame py-4 tablet:py-6 desktop:py-8',
        variant === 'read' && ROOM[columns],
        className,
      )}
    >
      {children}
    </div>
  );
}

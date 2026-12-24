import * as React from 'react';
import { cn } from '../lib/cn.js';

export interface PageContainerProps {
  variant?: 'wide' | 'poster' | 'read' | 'bleed';
  align?: 'start' | 'center';
  className?: string;
  children: React.ReactNode;
  ref?: React.Ref<HTMLDivElement>;
}

/**
 * The one page frame: every app route's content sits in it, so a title's left edge and the
 * outer padding match across routes. `wide` is for grids and lists (library, discovery, search);
 * `poster` is `wide` with a 48px desktop gutter, for a page a full-width poster opens (§7.4.1);
 * `read` is a narrow column for settings and forms. Both stay left-aligned by default so every
 * title shares one left edge. `bleed` is for a page whose art goes from edge to edge: it has no
 * padding of its own, the page keeps the same gutters on its text, and on a phone it fills the
 * screen. An explicit `align="center"` centres a reading column when needed.
 */
export function PageContainer({
  variant = 'wide',
  align = 'start',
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
          : 'px-4 py-4 tablet:px-6 tablet:py-6 desktop:py-8',
        variant !== 'bleed' && (variant === 'poster' ? 'desktop:px-12' : 'desktop:px-8'),
        (variant === 'wide' || variant === 'poster') && 'max-w-400',
        variant === 'read' && 'max-w-3xl',
        align === 'center' && 'mx-auto',
        className,
      )}
    >
      {children}
    </div>
  );
}

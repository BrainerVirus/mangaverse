import * as React from 'react';
import { cn } from '../lib/cn.js';

export interface PageContainerProps {
  variant?: 'wide' | 'read';
  align?: 'start' | 'center';
  className?: string;
  children: React.ReactNode;
  ref?: React.Ref<HTMLDivElement>;
}

/**
 * The one page frame: every app route's content sits in it, so a title's left edge and the
 * outer padding match across routes. `wide` is for grids and lists (library, discovery, search);
 * `read` is a narrow column for settings and forms. Both stay left-aligned by default so every
 * title shares one left edge; an explicit `align="center"` centres a reading column when needed.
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
        'w-full px-4 py-4 tablet:px-6 tablet:py-6 desktop:px-8 desktop:py-8',
        variant === 'wide' ? 'max-w-400' : 'max-w-3xl',
        align === 'center' && 'mx-auto',
        className,
      )}
    >
      {children}
    </div>
  );
}

import * as React from 'react';
import { cn } from '../lib/cn.js';

const GAP = {
  /** 32px, the settings pages' step between two groups: space is what separates them. */
  default: 'gap-8',
  /** 24px, for a page whose blocks are spaced as sections. */
  loose: 'gap-6',
} as const;

const GapContext = React.createContext<keyof typeof GAP>('default');

export interface PageColumnsProps {
  /** The step between columns and between the blocks in one: the page's own step. */
  gap?: keyof typeof GAP;
  /** Two columns from 672px, for groups of short rows (a name and its answer). */
  snug?: boolean;
  className?: string;
  /** Two or three `PageColumn`s, in reading order. */
  children: React.ReactNode;
}

/**
 * A page's cards side by side on a wide page, so its width is used and a line stays readable
 * (DESIGN.md §6). It measures its own room, not the window: one column on a phone, a tablet and in
 * a narrow split pane, two from 896px, and three from 1536px when there are three. The groups are
 * fixed, so a card that folds never moves another one across, and the order on a phone, for the
 * keyboard and for a screen reader is the order in the code.
 */
export function PageColumns({
  gap = 'default',
  snug = false,
  className,
  children,
}: PageColumnsProps) {
  return (
    <GapContext.Provider value={gap}>
      <div data-slot="page-columns" className={cn('@container w-full', className)}>
        <div
          className={cn(
            snug ? 'page-columns-snug' : 'page-columns',
            GAP[gap],
            snug && 'tablet:gap-6',
          )}
        >
          {children}
        </div>
      </div>
    </GapContext.Provider>
  );
}

export interface PageColumnProps {
  /** Keeps a short group in view beside a long one, like a preview next to its controls. */
  readonly sticky?: boolean;
  readonly children: React.ReactNode;
}

/** One group of a page's cards, top to bottom. */
export function PageColumn({ sticky = false, children }: PageColumnProps) {
  return (
    <div
      data-slot="page-column"
      className={cn(
        'flex min-w-0 flex-col',
        GAP[React.useContext(GapContext)],
        'tablet:gap-6',
        sticky && 'column-sticky',
      )}
    >
      {children}
    </div>
  );
}

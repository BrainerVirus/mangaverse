import type { LibraryLayoutMode } from '@app/shared';
import { getCoverGridRowHeight, getWallGridColumnCount, getWallGridGap } from '@app/design-system';

/**
 * Content-column widths (not the viewport). The grid itself is the design system's wall role, the
 * same rule in the library virtualizer and in CSS.
 */
const BREAKPOINTS = {
  sm: 640,
} as const;

/** The list's rows in CSS; `getColumnCount` gives the virtualizer the same columns. */
export const LIST_GRID_CLASSES =
  'grid grid-cols-1 gap-3 @min-[1200px]:grid-cols-2 @min-[2000px]:grid-cols-3';

export function getColumnCount(
  layout: LibraryLayoutMode,
  width: number,
  tabletOrDesktop = true,
): number {
  if (layout === 'list') {
    if (width >= 2000) return 3;
    if (width >= 1200) return 2;
    return 1;
  }

  if (layout === 'compact') {
    if (width >= 1024) {
      return 3;
    }
    if (width >= BREAKPOINTS.sm) {
      return 2;
    }
    return 1;
  }

  return getWallGridColumnCount(width, tabletOrDesktop);
}

export function getRowGap(layout: LibraryLayoutMode, tabletOrDesktop = true): number {
  switch (layout) {
    case 'grid':
      return getWallGridGap(tabletOrDesktop);
    case 'list':
      return 12;
    case 'compact':
      return 8;
  }
}

function estimateListRowHeight(): number {
  // Measured list row box ~134px (146px pitch including the 12px row gap);
  // the old 132px estimate sat 2px under and let the page grow as rows measured.
  return 134;
}

function estimateCompactRowHeight(): number {
  // Measured compact card: 80px content (64px cover + 16px padding), 2px card edge,
  // 4px status gap and a 16px status line. Ceiling prevents the first scroll settle gap.
  return 102;
}

export function estimateRowHeight(
  layout: LibraryLayoutMode,
  containerWidth: number,
  columnCount: number,
  gap: number,
): number {
  switch (layout) {
    case 'grid':
      return getCoverGridRowHeight(containerWidth, columnCount, gap);
    case 'list':
      return estimateListRowHeight();
    case 'compact':
      return estimateCompactRowHeight();
  }
}

export function getLibraryRowCount(itemCount: number, columnCount: number): number {
  if (itemCount <= 0 || columnCount <= 0) {
    return 0;
  }

  return Math.ceil(itemCount / columnCount);
}

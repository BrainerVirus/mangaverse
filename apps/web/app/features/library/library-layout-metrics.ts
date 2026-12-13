import type { LibraryLayoutMode } from '@app/shared';
import { getBrowseGridColumnCount } from '@app/design-system';

/**
 * Content-column widths (not the viewport). The named browse role applies 148px phone or 168px
 * tablet/desktop minimum tracks in both the library virtualizer and design-system CSS.
 */
const BREAKPOINTS = {
  sm: 640,
} as const;

export function getColumnCount(
  layout: LibraryLayoutMode,
  width: number,
  tabletOrDesktop = true,
): number {
  if (layout === 'list') {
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

  return getBrowseGridColumnCount(width, tabletOrDesktop);
}

export function getRowGap(layout: LibraryLayoutMode): number {
  switch (layout) {
    case 'grid':
      return 16;
    case 'list':
      return 12;
    case 'compact':
      return 8;
  }
}

export function estimateGridRowHeight(
  containerWidth: number,
  columnCount: number,
  gap: number,
): number {
  if (containerWidth <= 0 || columnCount <= 0) {
    return 280;
  }

  const itemWidth = (containerWidth - gap * (columnCount - 1)) / columnCount;
  // Frame v2: the cover is inset by the 6px frame matte on each side, and the title (≤2 lines),
  // meta row, progress and frame padding sit below it inside the card (~76px). The virtualizer
  // measures the real row on mount; this only needs to land close enough to avoid a settle jump.
  return Math.ceil(((itemWidth - 12) * 4) / 3 + 76);
}

function estimateListRowHeight(): number {
  // Measured list row box ~132px (144px pitch including the 12px row gap);
  // the old 96px estimate sat 36px under and caused a settle jump on scroll.
  return 132;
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
      return estimateGridRowHeight(containerWidth, columnCount, gap);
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

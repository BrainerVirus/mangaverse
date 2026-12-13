import { getBrowseGridColumnCount } from '@app/design-system';

/**
 * Content-column widths (not the viewport). The named browse role applies 148px phone or 168px
 * tablet/desktop minimum tracks in both the search virtualizer and design-system CSS.
 */
const GRID_GAP = 16;

export function getSearchColumnCount(width: number, tabletOrDesktop = true): number {
  return getBrowseGridColumnCount(width, tabletOrDesktop);
}

export function getSearchRowGap(): number {
  return GRID_GAP;
}

export function estimateSearchRowHeight(
  containerWidth: number,
  columnCount: number,
  gap: number,
): number {
  if (containerWidth <= 0 || columnCount <= 0) {
    return 280;
  }

  const itemWidth = (containerWidth - gap * (columnCount - 1)) / columnCount;
  // Frame v2: the cover is inset by the 6px frame matte on each side, and the title (≤2 lines),
  // meta row and frame padding sit below it inside the card (~76px). The virtualizer measures
  // the real row on mount; this only needs to land close enough to avoid a settle jump.
  return Math.ceil(((itemWidth - 12) * 4) / 3 + 76);
}

export function getSearchRowCount(itemCount: number, columnCount: number): number {
  if (itemCount <= 0 || columnCount <= 0) {
    return 0;
  }

  return Math.ceil(itemCount / columnCount);
}

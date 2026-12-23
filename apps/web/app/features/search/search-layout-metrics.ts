import { getBrowseGridColumnCount, getCoverGridGap } from '@app/design-system';

/**
 * Content-column widths (not the viewport). The named browse role applies 140px phone or 168px
 * tablet/desktop minimum tracks in both the search virtualizer and design-system CSS.
 */
export function getSearchColumnCount(width: number, tabletOrDesktop = true): number {
  return getBrowseGridColumnCount(width, tabletOrDesktop);
}

export function getSearchRowGap(tabletOrDesktop = true): number {
  return getCoverGridGap(tabletOrDesktop);
}

export function getSearchRowCount(itemCount: number, columnCount: number): number {
  if (itemCount <= 0 || columnCount <= 0) {
    return 0;
  }

  return Math.ceil(itemCount / columnCount);
}

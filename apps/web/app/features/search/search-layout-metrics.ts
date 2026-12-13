/**
 * Content-column widths (not the viewport). Covers go to three columns at 600px, so a 768px tablet
 * (about 637px of content beside the 72px rail) shows three; `CONTENT_GRID_CLASSES` matches.
 */
const BREAKPOINTS = {
  cover3: 600,
  md: 768,
  lg: 1024,
  xl: 1280,
} as const;

const GRID_GAP = 16;

export function getSearchColumnCount(width: number): number {
  if (width >= BREAKPOINTS.xl) {
    return 6;
  }
  if (width >= BREAKPOINTS.lg) {
    return 5;
  }
  if (width >= BREAKPOINTS.md) {
    return 4;
  }
  if (width >= BREAKPOINTS.cover3) {
    return 3;
  }
  return 2;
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
  return Math.ceil(itemWidth * (4 / 3));
}

export function getSearchRowCount(itemCount: number, columnCount: number): number {
  if (itemCount <= 0 || columnCount <= 0) {
    return 0;
  }

  return Math.ceil(itemCount / columnCount);
}

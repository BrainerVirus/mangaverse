export type CoverGridRole = 'browse' | 'related';

export const BROWSE_GRID_CLASSES = 'grid cover-grid-browse';
export const RELATED_GRID_CLASSES = 'grid cover-grid-related';
export const BROWSE_ROW_GRID_CLASSES = 'grid cover-grid-browse cover-grid-browse-row';
/**
 * A Discover section preview: the browse grid clamped to exactly two rows at every width, so a
 * loading section (cards in a loading state) and a loaded one share one template and one height.
 * Render at least two rows of cells for the widest column count; the clamp hides the rest.
 */
export const BROWSE_PREVIEW_GRID_CLASSES = 'grid cover-grid-browse cover-grid-browse-clamp';
export const BROWSE_SKELETON_GRID_CLASSES = 'grid cover-grid-browse cover-grid-browse-skeleton';
export const RELATED_SKELETON_GRID_CLASSES = 'grid cover-grid-related cover-grid-related-skeleton';

/** The library's wall of small, title-only covers: 3 across on a phone, up to 14 on the widest page. */
export const WALL_GRID_CLASSES = 'grid cover-grid-wall';

/** Matches `.cover-grid-wall`: three on a phone, else as many 120px covers as fit, up to a cap that grows with the page. */
export function getWallGridColumnCount(width: number, tabletOrDesktop: boolean): number {
  if (!tabletOrDesktop) return 3;
  const gap = getWallGridGap(true);
  const cap = width >= 2000 ? 14 : width >= 1400 ? 10 : 8;
  return Math.max(1, Math.min(cap, Math.floor((width + gap) / (120 + gap))));
}

export function getWallGridGap(tabletOrDesktop: boolean): number {
  return tabletOrDesktop ? 12 : 8;
}

/** The cover tracks use container width and the proposal's role-specific minimum cover width. */
export function getCoverGridColumnCount(
  role: CoverGridRole,
  width: number,
  tabletOrDesktop: boolean,
): number {
  const minCoverWidth = tabletOrDesktop ? 168 : 140;
  const gap = getCoverGridGap(tabletOrDesktop);
  const cap = tabletOrDesktop ? 12 : role === 'related' ? 6 : 8;
  return Math.max(1, Math.min(cap, Math.floor((width + gap) / (minCoverWidth + gap))));
}

/** 8px on phones, so posters read as one wall of art; 16px from the tablet class. */
export function getCoverGridGap(tabletOrDesktop: boolean): number {
  return tabletOrDesktop ? 16 : 8;
}

/**
 * The height of one row of poster cards: the frame is exactly 2:3 with nothing under it, so a
 * virtualized row is right before it is measured and scrolling never corrects itself. Whole
 * pixels, because that is how the virtualizer measures a row.
 */
export function getCoverGridRowHeight(width: number, columnCount: number, gap: number): number {
  if (width <= 0 || columnCount <= 0) return 280;
  return Math.round(((width - gap * (columnCount - 1)) / columnCount) * 1.5);
}

export function getBrowseGridColumnCount(width: number, tabletOrDesktop: boolean): number {
  return getCoverGridColumnCount('browse', width, tabletOrDesktop);
}

/** Cells carry a stable hook; parent role owns exact visibility alongside its column thresholds. */
export function coverGridRowCellClass(): string {
  return 'cover-grid-row-cell';
}

export type CoverGridRole = 'browse' | 'related';

export const BROWSE_GRID_CLASSES = 'grid gap-4 cover-grid-browse';
export const RELATED_GRID_CLASSES = 'grid gap-4 cover-grid-related';
export const BROWSE_ROW_GRID_CLASSES = 'grid gap-4 cover-grid-browse cover-grid-browse-row';
export const BROWSE_SKELETON_GRID_CLASSES =
  'grid gap-4 cover-grid-browse cover-grid-browse-skeleton';
export const RELATED_SKELETON_GRID_CLASSES =
  'grid gap-4 cover-grid-related cover-grid-related-skeleton';

/** The cover tracks use container width and the proposal's role-specific minimum cover width. */
export function getCoverGridColumnCount(
  role: CoverGridRole,
  width: number,
  tabletOrDesktop: boolean,
): number {
  const minCoverWidth = tabletOrDesktop ? 168 : 148;
  const cap = role === 'related' ? 6 : 8;
  return Math.max(1, Math.min(cap, Math.floor((width + 16) / (minCoverWidth + 16))));
}

export function getBrowseGridColumnCount(width: number, tabletOrDesktop: boolean): number {
  return getCoverGridColumnCount('browse', width, tabletOrDesktop);
}

/** Cells carry a stable hook; parent role owns exact visibility alongside its column thresholds. */
export function coverGridRowCellClass(): string {
  return 'cover-grid-row-cell';
}

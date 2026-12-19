export type CoverGridRole = 'browse' | 'related';

export const BROWSE_GRID_CLASSES = 'grid gap-4 cover-grid-browse';
export const RELATED_GRID_CLASSES = 'grid gap-4 cover-grid-related';
export const BROWSE_ROW_GRID_CLASSES = 'grid gap-4 cover-grid-browse cover-grid-browse-row';
/**
 * A Discover section preview: the browse grid clamped to exactly two rows at every width, so a
 * loading section (cards in a loading state) and a loaded one share one template and one height.
 * Render at least two rows of cells for the widest column count; the clamp hides the rest.
 */
export const BROWSE_PREVIEW_GRID_CLASSES = 'grid gap-4 cover-grid-browse cover-grid-browse-clamp';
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

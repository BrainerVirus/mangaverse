/**
 * How many titles a Discover section preview asks its provider for: one horizontal rail page.
 * A rail shows a single row of cover cards (2:3 covers) at every width and loads the next page
 * as the reader nears its end; the loading rail holds the same one-row geometry with skeleton
 * cards, so the page does not jump.
 */
export const DISCOVER_PREVIEW_SIZE = 16;

/** The phone class (DESIGN.md §6), the exact complement of the `tablet:` variant. */
export const POSTER_HERO_QUERY = '(width < 37.5rem)';

/** One page of an expanded ("See all") section; its loading grid holds one page of cells. */
export const DISCOVER_SECTION_PAGE_SIZE = 24;

/** Remaining horizontal scroll distance that prefetches the rail's next page. */
export const DISCOVER_RAIL_PREFETCH_PX = 360;

/** Skeleton cards appended at the end of a rail while its next page loads. */
export const DISCOVER_RAIL_NEXT_PAGE_SKELETON_COUNT = 4;

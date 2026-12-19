/**
 * How many titles a Discover section preview asks its provider for: two rows at the widest
 * browse column count (8). The section grid shows exactly two rows at every width (2 columns on
 * a phone, 3 on a tablet, 6 on a desktop) and CSS hides the cells past them, so the loading
 * grid (cards in a loading state) and the loaded one hold the same cells and the same height.
 */
export const DISCOVER_PREVIEW_SIZE = 16;

/** One page of an expanded ("See all") section; its loading grid holds one page of cells. */
export const DISCOVER_SECTION_PAGE_SIZE = 24;

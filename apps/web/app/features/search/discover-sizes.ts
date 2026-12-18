/**
 * How many titles a Discover section preview asks its provider for. Its rail renders exactly
 * this many cards, so the loading rail holds the same number of slots: the scroll extent, the
 * visible cards and the rail controls stay where they are when the previews land, at any width.
 */
export const DISCOVER_PREVIEW_SIZE = 6;

/** One page of an expanded ("See all") section; its loading grid holds one page of cells. */
export const DISCOVER_SECTION_PAGE_SIZE = 24;

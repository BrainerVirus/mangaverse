/**
 * Discover's rhythm at every width (DESIGN.md §7.4.1): each kind of section has its own shape, so a
 * reader knows where they are without reading headings. The shaped sections come first, in this
 * order; the source's other sections follow as rails. Every shape shows a fixed number of titles
 * in a box its loading twin shares.
 */
export type DiscoverShape = 'news' | 'chart' | 'genres' | 'wall' | 'rail';

/** The genre tiles take a section's place in the order, but no source lists them as one. */
export const GENRES_ID = 'genres';

const SHAPE_BY_SECTION: Readonly<Record<string, DiscoverShape>> = {
  latest: 'news',
  popular: 'chart',
  [GENRES_ID]: 'genres',
  finished: 'wall',
};
const SHAPED_IDS = Object.keys(SHAPE_BY_SECTION);

/** The default sections in the source's order, for the frame shown before a source answers. */
export const DEFAULT_SECTION_IDS = sectionOrder(
  ['latest', 'trending', 'popular', 'recent', 'top-rated', GENRES_ID, 'finished'].map((id) => ({
    id,
  })),
).map(({ id }) => id);

export function discoverShape(sectionId: string): DiscoverShape {
  return Object.hasOwn(SHAPE_BY_SECTION, sectionId) ? SHAPE_BY_SECTION[sectionId]! : 'rail';
}

/** Whether a section draws its titles as posters, the only cards with room for a score. */
export function drawsPosters(sectionId: string): boolean {
  return discoverShape(sectionId) === 'rail';
}

export function sectionOrder<T extends { readonly id: string }>(sections: readonly T[]): T[] {
  const place = ({ id }: T) => {
    const index = SHAPED_IDS.indexOf(id);
    return index === -1 ? SHAPED_IDS.length : index;
  };
  return [...sections].sort((a, b) => place(a) - place(b));
}

const SPACE: Record<DiscoverShape, string> = {
  news: 'gap-3 pt-1 pb-9',
  chart: 'gap-4 pb-10',
  genres: 'gap-3 pb-11',
  wall: 'gap-3.5 pb-7',
  rail: 'gap-3 pb-8',
};

/** The room inside and under a section. */
export function sectionSpace(sectionId: string): string {
  return SPACE[discoverShape(sectionId)];
}

/** The shapes that show a "See all" button; the others open their full list from the heading. */
export function hasSeeAllButton(sectionId: string): boolean {
  const shape = discoverShape(sectionId);
  return shape === 'news' || shape === 'wall';
}

/** How many titles the poster holds. */
export const MAX_POSTERS = 5;

/**
 * The section the poster draws from: Trending, or for a source without one the first section in
 * page order that is loading or has titles. Waiting for an earlier section that is still loading
 * keeps the poster from changing title once shown; `undefined` when every section settled without
 * titles, so the skeleton always ends.
 */
export function spotlightSection<
  T extends {
    readonly id: string;
    readonly status?: string;
    readonly results: readonly unknown[];
  },
>(sections: readonly T[]): T | undefined {
  return (
    sections.find((section) => section.id === 'trending') ??
    sections.find((section) => section.status === 'loading' || section.results.length > 0)
  );
}

/** Above-the-fold Discover sections: Spotlight (`trending`), New chapters (`latest`), Most read (`popular`). */
const PRIMARY_DISCOVER_SECTIONS: ReadonlySet<string> = new Set(['trending', 'latest', 'popular']);

/**
 * Sections painted above the fold load first so cold single-host shops don't burst
 * 6-7 simultaneous scrapes alongside covers. Shops without the named ids still load
 * their first two sections immediately.
 */
export function isPrimaryDiscoverSection(
  sectionId: string,
  allSectionIds: readonly string[],
): boolean {
  if (PRIMARY_DISCOVER_SECTIONS.has(sectionId)) return true;
  const index = allSectionIds.indexOf(sectionId);
  return index >= 0 && index < 2;
}

/**
 * Where everything on the street is. Every shop keeps its box whether it is drawn or not, so
 * positions are read once per layout and the rest is arithmetic.
 */
export interface StreetLayout {
  /** The centre of each shop, from the start of the street. */
  readonly centers: readonly number[];
  readonly shopWidth: number;
  /** The visible width. */
  readonly view: number;
  /** The furthest the street scrolls; 0 when all of it fits. */
  readonly max: number;
  /** One shop at a time, centred: the phone street. */
  readonly snaps: boolean;
}

/** Shops drawn from `from` to `to`, both included. */
export interface DrawnShops {
  readonly from: number;
  readonly to: number;
}

/** Drawn ahead on each side of the visible shops (provider store spec 8). */
export const SHOPS_AHEAD = 3;
const EDGE_GAP = 24;

const clamp = (value: number, max: number) => Math.min(Math.max(value, 0), Math.max(max, 0));

/**
 * The point of the view that picks the shop. It is the middle on a phone. On a wide street it
 * travels from the first shop's place to the last one's, so the ends can be reached too.
 */
function pickInset({ snaps, view, shopWidth }: StreetLayout): number {
  return snaps ? view / 2 : Math.min(view / 2, shopWidth / 2 + EDGE_GAP);
}

/** The shop the reader is at. */
export function shopAt(layout: StreetLayout, scroll: number): number {
  const { centers, view, max } = layout;
  const inset = pickInset(layout);
  const progress = max > 0 ? clamp(scroll / max, 1) : 0;
  const point = scroll + inset + (view - 2 * inset) * progress;
  let nearest = 0;
  for (const [index, center] of centers.entries()) {
    if (Math.abs(center - point) < Math.abs((centers[nearest] ?? 0) - point)) nearest = index;
  }
  return nearest;
}

/** The scroll position at which `shopAt` answers `index`. */
export function scrollToShop(layout: StreetLayout, index: number): number {
  const { centers, view, max } = layout;
  // A wide street starts at its first arch.
  if (max <= 0 || (index === 0 && !layout.snaps)) return 0;
  const inset = pickInset(layout);
  const center = centers[index] ?? 0;
  return clamp((center - inset) / (1 + (view - 2 * inset) / max), max);
}

/** The visible shops and a few on each side. */
export function shopsToDraw(layout: StreetLayout, scroll: number): DrawnShops {
  const { centers, view, shopWidth } = layout;
  const last = centers.length - 1;
  const at = shopAt(layout, scroll);
  let from = at;
  let to = at;
  for (const [index, center] of centers.entries()) {
    const isVisible = center + shopWidth / 2 > scroll && center - shopWidth / 2 < scroll + view;
    if (isVisible) {
      from = Math.min(from, index);
      to = Math.max(to, index);
    }
  }
  return { from: clamp(from - SHOPS_AHEAD, last), to: clamp(to + SHOPS_AHEAD, last) };
}

/** Where a key leads, or `null` for a key the street does not use. */
export function shopForKey(index: number, key: string, count: number): number | null {
  switch (key) {
    case 'ArrowRight':
      return clamp(index + 1, count - 1);
    case 'ArrowLeft':
      return clamp(index - 1, count - 1);
    case 'Home':
      return 0;
    case 'End':
      return clamp(count - 1, count - 1);
    default:
      return null;
  }
}

import { createParallaxLayer } from '@app/design-system/motion';

import {
  scrollToShop,
  shopAt,
  shopsToDraw,
  type DrawnShops,
  type StreetLayout,
} from './street-walk.js';

/** Further than this, a walk starts close to its end instead of passing every shop. */
const LONG_WALK = 4;
const LAST_STEPS = 2;
const ARRIVED_PX = 2;
const SETTLE_MS = 120;

export interface StreetPosition {
  readonly index: number;
  readonly drawn: DrawnShops;
}

interface StreetLayer {
  readonly element: Element;
  /** Pixels moved for each pixel walked. */
  readonly rate: number;
}

interface StreetWalkerOptions {
  /** The scroller; its shops carry `data-stop`. */
  readonly road: HTMLElement;
  readonly layers: readonly StreetLayer[];
  readonly start: number;
  readonly reducedMotion: boolean;
  /** Only when the shop or the shops to draw change, never once per frame. */
  readonly onChange: (position: StreetPosition) => void;
}

export interface StreetWalker {
  readonly walkTo: (index: number) => void;
  /** Goes there without a walk. */
  readonly placeAt: (index: number) => void;
  readonly destroy: () => void;
}

function measure(road: HTMLElement): StreetLayout {
  const shops = [...road.querySelectorAll<HTMLElement>('[data-stop]')];
  return {
    centers: shops.map((shop) => shop.offsetLeft + shop.offsetWidth / 2),
    shopWidth: shops[0]?.offsetWidth ?? 0,
    view: road.clientWidth,
    max: Math.max(0, road.scrollWidth - road.clientWidth),
    // The stylesheet decides per screen class; asking it keeps one source of truth.
    snaps: getComputedStyle(road).scrollSnapType.startsWith('x'),
  };
}

/** Walking on native scrolling: the browser moves the street, this only says where it is. */
export function createStreetWalker({
  road,
  layers,
  start,
  reducedMotion,
  onChange,
}: StreetWalkerOptions): StreetWalker {
  let layout = measure(road);
  /** A phone's shops are as wide as the street's height allows. */
  let height = road.clientHeight;
  /** An arch that comes, goes or gets another name moves the shops after it. */
  let length = road.scrollWidth;
  let index = start;
  /** The end of a walk under way; the shops passed on the way are not picked. */
  let target: number | null = null;
  let frame = 0;
  let settling: ReturnType<typeof setTimeout> | undefined;
  let told: StreetPosition | null = null;
  const sky = layers.map(({ element, rate }) => ({
    element,
    rate,
    move: createParallaxLayer(element),
    room: 0,
  }));

  const readSky = () => {
    for (const layer of sky) {
      layer.room = Math.max(0, layer.element.getBoundingClientRect().width - layout.view);
    }
  };
  const report = () => {
    const scroll = road.scrollLeft;
    if (!reducedMotion && layout.max > 0) {
      for (const { move, rate, room } of sky) {
        move((-scroll / layout.max) * Math.min(layout.max * rate, room));
      }
    }
    if (target !== null && Math.abs(scroll - scrollToShop(layout, target)) < ARRIVED_PX) {
      target = null;
    }
    // A street that fits has no position of its own; the reader picks a shop directly.
    if (target === null && layout.max > 0) index = shopAt(layout, scroll);
    const drawn = shopsToDraw(layout, scroll);
    if (
      told !== null &&
      told.index === index &&
      told.drawn.from === drawn.from &&
      told.drawn.to === drawn.to
    ) {
      return;
    }
    told = { index, drawn };
    onChange(told);
  };
  const onScroll = () => {
    if (frame !== 0) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      if (!refit()) report();
    });
  };
  const takeOver = () => {
    target = null;
  };
  // Something else stopped the walk: the reader is where it stopped. A walk that only gave way
  // to the next one ends too, so it has to stay stopped for a moment.
  const onScrollEnd = () => {
    clearTimeout(settling);
    const stoppedAt = road.scrollLeft;
    settling = setTimeout(() => {
      if (road.scrollLeft !== stoppedAt || refit()) return;
      target = null;
      report();
    }, SETTLE_MS);
  };
  const placeAt = (next: number) => {
    index = next;
    target = next;
    const destination = scrollToShop(layout, next);
    // Avoid redundant scrollLeft writes when already at destination: on iOS Safari,
    // programmatic scroll assignment during a ResizeObserver tick cancels active touch momentum.
    if (Math.abs(road.scrollLeft - destination) >= 1) {
      road.scrollLeft = destination;
    }
    report();
    // Rounded or snapped by the browser: this is where it is.
    target = null;
  };

  /**
   * After a new size, of the street or of what is on it, the reader is still at the same shop. The
   * browser may move the scroll before the observer hears of the size, and that scroll says nothing
   * about where the reader is.
   */
  const refit = (): boolean => {
    if (
      road.clientWidth === layout.view &&
      road.clientHeight === height &&
      road.scrollWidth === length
    ) {
      return false;
    }
    layout = measure(road);
    height = road.clientHeight;
    length = road.scrollWidth;
    readSky();
    placeAt(index);
    return true;
  };

  readSky();
  if (reducedMotion) for (const { move } of sky) move(0);
  placeAt(start);
  const resize = new ResizeObserver(refit);
  resize.observe(road);
  for (const part of road.children) resize.observe(part);
  road.addEventListener('scroll', onScroll, { passive: true });
  road.addEventListener('scrollend', onScrollEnd);
  road.addEventListener('pointerdown', takeOver, { passive: true });
  road.addEventListener('wheel', takeOver, { passive: true });

  return {
    placeAt,
    walkTo: (next) => {
      clearTimeout(settling);
      index = next;
      if (layout.max > 0) {
        const from = shopAt(layout, road.scrollLeft);
        target = next;
        if (!reducedMotion && Math.abs(next - from) > LONG_WALK) {
          const near = next + (next > from ? -LAST_STEPS : LAST_STEPS);
          road.scrollTo({ left: scrollToShop(layout, near), behavior: 'instant' });
        }
        road.scrollTo({
          left: scrollToShop(layout, next),
          behavior: reducedMotion ? 'instant' : 'smooth',
        });
      }
      report();
    },
    destroy: () => {
      cancelAnimationFrame(frame);
      clearTimeout(settling);
      resize.disconnect();
      road.removeEventListener('scroll', onScroll);
      road.removeEventListener('scrollend', onScrollEnd);
      road.removeEventListener('pointerdown', takeOver);
      road.removeEventListener('wheel', takeOver);
    },
  };
}

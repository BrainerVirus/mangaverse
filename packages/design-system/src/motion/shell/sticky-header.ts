import { gsap } from 'gsap';
import { DURATION } from '../tokens/duration.js';
import { EASING } from '../tokens/easing.js';

/** Short downward glide into the pinned slot (DESIGN.md §5: 8px presence travel, no overshoot). */
const STICKY_HEADER_TRAVEL = -8;

export interface StickyHeaderMotionOptions {
  readonly reducedMotion?: boolean;
}

/**
 * Resting hidden state for a compact sticky header before the full heading leaves view.
 * `autoAlpha: 0` sets `opacity: 0` and `visibility: hidden` so it takes no focus or hit area.
 */
export function stickyHeaderHide(
  bar: HTMLElement,
  { reducedMotion = false }: StickyHeaderMotionOptions = {},
): gsap.core.Tween {
  return gsap.set(bar, {
    autoAlpha: 0,
    y: reducedMotion ? 0 : STICKY_HEADER_TRAVEL,
    overwrite: true,
  });
}

/**
 * Brings the compact sticky header into view: `standard` (220ms) with `settle` (`expo.out`),
 * transform + opacity only, interruptible via `overwrite: true`.
 * Visibility flips on frame 0 so focus and input never wait for motion (DESIGN.md §5).
 * Reduced motion snaps directly to the resting visible state with zero travel.
 */
export function stickyHeaderEnter(
  bar: HTMLElement,
  { reducedMotion = false }: StickyHeaderMotionOptions = {},
): gsap.core.Tween {
  if (reducedMotion) {
    return gsap.set(bar, { opacity: 1, visibility: 'visible', y: 0, overwrite: true });
  }
  gsap.set(bar, { visibility: 'visible' });
  return gsap.to(bar, {
    opacity: 1,
    y: 0,
    duration: DURATION.standard / 1000,
    ease: EASING.settle,
    overwrite: true,
  });
}

/**
 * Retires the compact sticky header as the full heading returns: `quick` (140ms) with `decisive`
 * (`power2.in`, ~0.65× entry). Reduced motion hides immediately with zero travel.
 */
export function stickyHeaderExit(
  bar: HTMLElement,
  { reducedMotion = false }: StickyHeaderMotionOptions = {},
): gsap.core.Tween {
  if (reducedMotion) {
    return gsap.set(bar, { autoAlpha: 0, y: 0, overwrite: true });
  }
  return gsap.to(bar, {
    autoAlpha: 0,
    y: STICKY_HEADER_TRAVEL,
    duration: DURATION.quick / 1000,
    ease: EASING.decisive,
    overwrite: true,
  });
}

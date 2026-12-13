import { gsap } from 'gsap';
import { DURATION } from '../tokens/duration.js';
import { EASING } from '../tokens/easing.js';

/** Where the current item's pill sits inside its nav container, in CSS pixels. */
export interface PillRect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface PillGlideOptions {
  readonly reducedMotion?: boolean;
  /** Land without travel (first measure, a remount, a resize re-measure). */
  readonly instant?: boolean;
}

/**
 * The nav pill glides to the current item on transform only (proposal m3): its size snaps to the
 * new box at once — width and height are never tweened (DESIGN.md §5) — while its position
 * settles over `standard` on `inkOut`. A null rect (no current destination) hides the pill.
 * Reduced motion and `instant` land it without travel; a second navigation wins at once.
 */
export function pillGlide(
  indicator: gsap.TweenTarget,
  rect: PillRect | null,
  { reducedMotion = false, instant = false }: PillGlideOptions = {},
): gsap.core.Tween {
  if (rect === null) {
    if (reducedMotion || instant) {
      return gsap.set(indicator, { autoAlpha: 0, overwrite: 'auto' });
    }
    return gsap.to(indicator, {
      autoAlpha: 0,
      duration: DURATION.quick / 1000,
      ease: EASING.decisive,
      overwrite: 'auto',
    });
  }

  // The size swaps instantly; only the travel is tweened.
  gsap.set(indicator, { width: rect.width, height: rect.height });
  if (reducedMotion || instant) {
    return gsap.set(indicator, {
      x: rect.x,
      y: rect.y,
      autoAlpha: 1,
      overwrite: 'auto',
    });
  }
  return gsap.to(indicator, {
    x: rect.x,
    y: rect.y,
    autoAlpha: 1,
    duration: DURATION.standard / 1000,
    ease: EASING.inkOut,
    overwrite: 'auto',
  });
}

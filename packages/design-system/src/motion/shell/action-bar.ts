import { gsap } from 'gsap';
import { DURATION } from '../tokens/duration.js';
import { EASING } from '../tokens/easing.js';

/** How far below its resting place the ActionBar starts and ends (proposal m15: y 24→0). */
const ACTION_BAR_TRAVEL = 24;

export interface ActionBarMotionOptions {
  readonly reducedMotion?: boolean;
}

/**
 * The resting closed state: hidden (`autoAlpha` also sets `visibility: hidden`, so a closed bar
 * takes no focus and leaves the accessibility tree) and parked below its place.
 */
export function actionBarHide(bar: gsap.TweenTarget): void {
  gsap.set(bar, { autoAlpha: 0, y: ACTION_BAR_TRAVEL });
}

/**
 * The bar rises from below the bottom navigation (proposal m15): `standard` 220ms with `settle`,
 * from wherever it is, so an exit it interrupts turns round. Reduced motion lands it at once.
 */
export function actionBarEnter(
  bar: gsap.TweenTarget,
  { reducedMotion = false }: ActionBarMotionOptions = {},
): gsap.core.Tween {
  if (reducedMotion) return gsap.set(bar, { autoAlpha: 1, y: 0, overwrite: true });
  return gsap.to(bar, {
    autoAlpha: 1,
    y: 0,
    duration: DURATION.standard / 1000,
    ease: EASING.settle,
    overwrite: true,
  });
}

/** The bar leaves downward, decisively: `quick` 140ms with `decisive`. Reduced motion hides it at once. */
export function actionBarExit(
  bar: gsap.TweenTarget,
  { reducedMotion = false }: ActionBarMotionOptions = {},
): gsap.core.Tween {
  if (reducedMotion) {
    return gsap.set(bar, { autoAlpha: 0, y: ACTION_BAR_TRAVEL, overwrite: true });
  }
  return gsap.to(bar, {
    autoAlpha: 0,
    y: ACTION_BAR_TRAVEL,
    duration: DURATION.quick / 1000,
    ease: EASING.decisive,
    overwrite: true,
  });
}

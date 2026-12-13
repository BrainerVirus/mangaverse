import { gsap } from 'gsap';
import { DURATION } from '../tokens/duration.js';
import { EASING } from '../tokens/easing.js';
import { cappedStagger } from '../tokens/stagger.js';

export interface LandingRiseOptions {
  readonly reducedMotion?: boolean;
}

/**
 * The landing's first-paint rise (proposal m18): the hero blocks settle up from one step low,
 * staggered on the capped law (30ms a step, at most 8 items). They start almost fully drawn
 * (opacity .85), so the content is readable from the first frame and the rise never delays it.
 * Reduced motion shows the end state at once.
 */
export function landingRise(
  target: gsap.TweenTarget,
  { reducedMotion = false }: LandingRiseOptions = {},
): gsap.core.Tween {
  if (reducedMotion) {
    return gsap.set(target, { opacity: 1, y: 0, overwrite: 'auto' });
  }
  return gsap.fromTo(
    target,
    { opacity: 0.85, y: 8 },
    {
      opacity: 1,
      y: 0,
      duration: DURATION.standard / 1000,
      ease: EASING.inkOut,
      stagger: cappedStagger(),
      overwrite: 'auto',
      clearProps: 'opacity,transform',
    },
  );
}

import { gsap } from 'gsap';
import { registerGsapPlugins } from '../plugins.js';
import { DURATION } from '../tokens/duration.js';
import { EASING } from '../tokens/easing.js';

export interface PosterMotionOptions {
  readonly reducedMotion?: boolean;
}

/** A small toggle (the 30px heart disc) answers a tap. Only ever after a tap, never on mount. */
export function togglePop(
  target: gsap.TweenTarget,
  { reducedMotion = false }: PosterMotionOptions = {},
): void {
  if (reducedMotion) return;
  registerGsapPlugins();
  gsap.fromTo(
    target,
    { scale: 0.7 },
    {
      scale: 1,
      duration: DURATION.standard / 1000,
      ease: EASING.stamp,
      overwrite: 'auto',
      clearProps: 'transform',
    },
  );
}

/** A held poster rises under the finger, then settles while its peek sheet comes in. */
export function posterLift(
  target: gsap.TweenTarget,
  { reducedMotion = false }: PosterMotionOptions = {},
): void {
  if (reducedMotion) return;
  gsap
    .timeline({ defaults: { overwrite: 'auto' } })
    .to(target, { scale: 1.04, duration: DURATION.quick / 1000, ease: EASING.inkOut })
    .to(target, {
      scale: 1,
      duration: DURATION.standard / 1000,
      ease: EASING.standardOut,
      clearProps: 'transform',
    });
}

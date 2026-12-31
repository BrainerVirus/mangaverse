import { gsap } from 'gsap';
import { registerGsapPlugins } from '../plugins.js';
import { DURATION } from '../tokens/duration.js';
import { EASING } from '../tokens/easing.js';

export interface PosterMotionOptions {
  readonly reducedMotion?: boolean;
}

/** A small toggle (the 30px heart disc) is squeezed by a tap, then springs back. Never on mount. */
export function togglePop(
  target: gsap.TweenTarget,
  { reducedMotion = false }: PosterMotionOptions = {},
): void {
  if (reducedMotion) return;
  registerGsapPlugins();
  gsap
    .timeline({ defaults: { overwrite: 'auto' } })
    .to(target, { scale: 0.78, duration: DURATION.press / 1000, ease: 'none' })
    .to(target, {
      scale: 1,
      duration: DURATION.standard / 1000,
      ease: EASING.stamp,
      clearProps: 'transform',
    });
}

/** A button whose words changed with the tap: the new ones rise into place. */
export function labelArrive(
  target: gsap.TweenTarget,
  { reducedMotion = false }: PosterMotionOptions = {},
): void {
  if (reducedMotion) return;
  gsap.fromTo(
    target,
    { y: 8, autoAlpha: 0 },
    {
      y: 0,
      autoAlpha: 1,
      duration: DURATION.standard / 1000,
      ease: EASING.settle,
      overwrite: 'auto',
      clearProps: 'transform,opacity,visibility',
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

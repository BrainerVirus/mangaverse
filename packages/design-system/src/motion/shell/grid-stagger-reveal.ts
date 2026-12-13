import { gsap } from 'gsap';
import { DURATION } from '../tokens/duration.js';
import { EASING } from '../tokens/easing.js';
import { cappedStagger } from '../tokens/stagger.js';

export interface GridStaggerRevealOptions extends gsap.TweenVars {
  reducedMotion?: boolean;
}

/**
 * Reveals a new result set: items rise 8px and fade in on the stagger law (30ms a step, the 9th
 * item on arriving with the 8th). Reduced motion shows every item at once.
 */
export function gridStaggerReveal(
  target: gsap.TweenTarget,
  vars?: GridStaggerRevealOptions,
): gsap.core.Tween | gsap.core.Tween[] {
  const { reducedMotion = false, ...tweenVars } = vars ?? {};

  if (reducedMotion) {
    // A reveal already in flight would keep stepping toward its end state; stop it here instead.
    gsap.killTweensOf(target);
    return gsap.set(target, { y: 0, autoAlpha: 1 });
  }

  return gsap.fromTo(
    target,
    { y: 8, autoAlpha: 0 },
    {
      y: 0,
      autoAlpha: 1,
      duration: DURATION.standard / 1000,
      ease: EASING.softEntrance,
      stagger: cappedStagger(),
      // A new result set can arrive mid-reveal: the older tween on the same cards must not fight it.
      overwrite: 'auto',
      ...tweenVars,
    },
  );
}

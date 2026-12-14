import { gsap } from 'gsap';
import { DURATION } from '../tokens/duration.js';
import { EASING } from '../tokens/easing.js';
import { cappedStagger } from '../tokens/stagger.js';

export interface GridStaggerRevealOptions extends gsap.TweenVars {
  reducedMotion?: boolean;
}

/**
 * Where a revealed item starts fading in. It is a **visible floor**, never 0: a card that starts
 * hidden paints one or more frames where the page background shows through where the skeleton
 * just was (the mobile paint-continuity contract, `challenge-smoke.spec.ts`), and the card's
 * surface stays legible at 70% while the rise still reads as a settle.
 */
export const REVEAL_START_OPACITY = 0.7;

/**
 * Reveals a new result set: items rise 8px and fade in from a visible floor on the stagger law
 * (30ms a step, the 9th item on arriving with the 8th). Reduced motion shows every item at once.
 */
export function gridStaggerReveal(
  target: gsap.TweenTarget,
  vars?: GridStaggerRevealOptions,
): gsap.core.Tween | gsap.core.Tween[] {
  const { reducedMotion = false, ...tweenVars } = vars ?? {};

  if (reducedMotion) {
    // A reveal already in flight would keep stepping toward its end state; stop it here instead.
    // `autoAlpha` also clears any `visibility` an older reveal left behind.
    gsap.killTweensOf(target);
    return gsap.set(target, { y: 0, autoAlpha: 1 });
  }

  return gsap.fromTo(
    target,
    // Opacity only, never `autoAlpha`: the start state must stay visible (see the floor above).
    { y: 8, opacity: REVEAL_START_OPACITY },
    {
      y: 0,
      opacity: 1,
      duration: DURATION.standard / 1000,
      ease: EASING.softEntrance,
      stagger: cappedStagger(),
      // A new result set can arrive mid-reveal: the older tween on the same cards must not fight it.
      overwrite: 'auto',
      ...tweenVars,
    },
  );
}

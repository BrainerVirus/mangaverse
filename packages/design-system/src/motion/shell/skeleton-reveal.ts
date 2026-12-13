import { gsap } from 'gsap';
import { DURATION } from '../tokens/duration.js';
import { EASING } from '../tokens/easing.js';

export interface SkeletonRevealOptions {
  reducedMotion?: boolean;
}

/**
 * Content that replaces its skeleton settles in from half-drawn, a few px low (proposal m11):
 * never from nothing, so the swap has no empty frame, and quickly, so it reads as the page
 * settling rather than an effect. The skeleton's geometry is untouched; only the arriving
 * content moves, and every inline property is cleared when it lands. Reduced motion shows it
 * at once.
 */
export function skeletonReveal(
  target: gsap.TweenTarget,
  { reducedMotion = false }: SkeletonRevealOptions = {},
): gsap.core.Tween | null {
  if (reducedMotion) return null;
  return gsap.fromTo(
    target,
    { opacity: 0.5, y: 4 },
    {
      opacity: 1,
      y: 0,
      duration: DURATION.quick / 1000,
      ease: EASING.inkOut,
      overwrite: 'auto',
      clearProps: 'opacity,transform',
    },
  );
}

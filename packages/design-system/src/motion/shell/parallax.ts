import { gsap } from 'gsap';

/**
 * Moves one decorative layer sideways, on transform only, for a scroller that reports its
 * position each frame. The caller skips it under reduced motion.
 */
export function createParallaxLayer(layer: Element): (offsetPx: number) => void {
  const move = gsap.quickSetter(layer, 'x', 'px');
  return (offsetPx) => {
    move(offsetPx);
  };
}

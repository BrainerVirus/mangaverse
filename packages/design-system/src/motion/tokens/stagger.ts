/**
 * The stagger law: 30ms per item and at most 8 items take a step (the rest arrive with the 8th),
 * so a set never spreads over more than 210ms and stays inside the 300ms budget. Stagger only a
 * new result set, never a scroll or a virtual-list recycle. The CSS twins are
 * `--motion-stagger-step` and `--motion-stagger-cap`; the step is 0ms under reduced motion.
 */
export const STAGGER = {
  step: 30,
  cap: 8,
  maxSpread: 300,
} as const;

/**
 * A GSAP `stagger` function that follows the law: item `i` waits `min(i, cap - 1) × step`.
 * Seconds, as GSAP expects.
 */
export function cappedStagger(step: number = STAGGER.step, cap: number = STAGGER.cap) {
  const steps = Math.max(1, Math.floor(cap)) - 1;
  const spread = Math.min(steps * step, STAGGER.maxSpread);
  const perItem = steps === 0 ? 0 : spread / steps;
  return (index: number): number => (Math.min(index, steps) * perItem) / 1000;
}

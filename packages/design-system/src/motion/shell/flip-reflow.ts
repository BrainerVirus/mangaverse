import { Flip } from 'gsap/Flip';
import { registerGsapPlugins } from '../plugins.js';
import { DURATION } from '../tokens/duration.js';
import { EASING } from '../tokens/easing.js';

/**
 * Bounded Flip reflow (proposal m9): list/grid items slide to their new slots after a
 * filter, sort or membership change. Bounded two ways, per the motion law: only items in
 * the caller's viewport-bounded set are captured, and only when at most
 * {@link FLIP_REFLOW_MAX_CHANGES} items change (added, removed or moved). Past the bound the
 * caller snaps and plays its one summary cue (the count text) instead.
 */
export const FLIP_REFLOW_MAX_CHANGES = 40;

/** How many items differ between two id orders: arrivals + departures + moved items. */
export function flipReflowChangeCount(before: readonly string[], after: readonly string[]): number {
  const beforeIndex = new Map(before.map((id, index) => [id, index]));
  const afterIndex = new Map(after.map((id, index) => [id, index]));
  let changed = 0;
  for (const [id, index] of afterIndex) {
    const prior = beforeIndex.get(id);
    if (prior === undefined || prior !== index) changed += 1;
  }
  for (const id of beforeIndex.keys()) {
    if (!afterIndex.has(id)) changed += 1;
  }
  return changed;
}

/**
 * Captures Flip state for `elements` (the caller passes only the in-viewport rows), or null
 * when the set is past the change bound — the caller then snaps.
 */
export function captureFlipReflow(elements: readonly Element[]): Flip.FlipState | null {
  if (elements.length === 0 || elements.length > FLIP_REFLOW_MAX_CHANGES) return null;
  // Flip registration needs `matchMedia`; without it (SSR, a bare jsdom) the list snaps.
  if (typeof globalThis.matchMedia !== 'function') return null;
  registerGsapPlugins();
  return Flip.getState(elements);
}

/**
 * Slides `targets` from a captured state (`standard` 220ms, `inkOut`). Reduced motion snaps:
 * no tween runs and the rows are already at their new slots.
 */
export function playFlipReflow(
  state: Flip.FlipState,
  targets: readonly Element[],
  { reducedMotion = false }: { readonly reducedMotion?: boolean } = {},
): { kill: () => void } | null {
  if (reducedMotion || targets.length === 0) return null;
  registerGsapPlugins();
  return Flip.from(state, {
    targets,
    duration: DURATION.standard / 1000,
    ease: EASING.inkOut,
    simple: true,
  }) as { kill: () => void };
}

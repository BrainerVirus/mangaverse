let inAppReducedMotionPreference = false;
const listeners = new Set<() => void>();

/**
 * The root attribute CSS reads for the in-app preference: `data-motion="reduce"` on `<html>`.
 * The `motion-reduce:` variant and the motion tokens in globals.css match it as well as the
 * `prefers-reduced-motion` media query, so the in-app setting reaches CSS motion too.
 */
export const REDUCED_MOTION_ATTRIBUTE = 'data-motion';

function syncRootAttribute(reduced: boolean): void {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  if (reduced) root.setAttribute(REDUCED_MOTION_ATTRIBUTE, 'reduce');
  else root.removeAttribute(REDUCED_MOTION_ATTRIBUTE);
}

export function setInAppReducedMotionPreference(reduced: boolean): void {
  if (inAppReducedMotionPreference === reduced) return;
  inAppReducedMotionPreference = reduced;
  syncRootAttribute(reduced);
  for (const listener of listeners) listener();
}

export function subscribeToInAppReducedMotionPreference(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/**
 * Reads the in-app and OS preferences synchronously for GSAP callbacks and
 * other non-React contexts. Components should prefer `useReducedMotion()`.
 */
export function getReducedMotionPreference(): boolean {
  if (inAppReducedMotionPreference) return true;
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return false;
  }

  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

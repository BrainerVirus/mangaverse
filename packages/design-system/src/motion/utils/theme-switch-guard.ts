/** The root attribute that zeroes every CSS transition while a theme is applied (globals.css). */
export const THEME_SWITCHING_ATTRIBUTE = 'data-theme-switching';

let pendingSwitches = 0;

/**
 * Runs `apply` (a synchronous theme repaint) with every CSS transition switched off, so hundreds of
 * `transition-colors` controls swap at once instead of each animating its new colours. The
 * attribute stays until two frames have painted, then lifts; overlapping switches share it. The
 * theme change itself is instant in every motion mode.
 */
export function withThemeSwitchGuard(root: HTMLElement, apply: () => void): void {
  pendingSwitches += 1;
  root.dataset['themeSwitching'] = '';
  const release = () => {
    pendingSwitches = Math.max(0, pendingSwitches - 1);
    if (pendingSwitches === 0) delete root.dataset['themeSwitching'];
  };
  // Scheduled before `apply` runs, so a throwing repaint still lifts the guard.
  if (typeof requestAnimationFrame === 'function') {
    requestAnimationFrame(() => requestAnimationFrame(release));
  } else {
    queueMicrotask(release);
  }
  apply();
}

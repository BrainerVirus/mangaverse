import { afterEach, beforeEach, describe } from 'vitest';
import { setInAppReducedMotionPreference } from '../motion/utils/reduced-motion-preference.js';

/**
 * The reduced-motion test matrix (DESIGN.md §5: OS or in-app reduction wins). Every motion helper
 * is exercised in full motion and under each source of reduction, so a helper that only reads one
 * source fails a row.
 */
export interface MotionMode {
  readonly name: 'full motion' | 'reduced (in-app)' | 'reduced (OS)';
  /** What a helper must treat the preference as. */
  readonly reduced: boolean;
  readonly inApp: boolean;
  readonly os: boolean;
}

const MOTION_MODES: readonly MotionMode[] = [
  { name: 'full motion', reduced: false, inApp: false, os: false },
  { name: 'reduced (in-app)', reduced: true, inApp: true, os: false },
  { name: 'reduced (OS)', reduced: true, inApp: false, os: true },
];

function stubMatchMedia(osReduced: boolean): void {
  const matchMedia = (query: string): MediaQueryList =>
    ({
      matches: osReduced && query.includes('prefers-reduced-motion: reduce'),
      media: query,
      onchange: null,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
      dispatchEvent: () => false,
    }) as MediaQueryList;
  Object.defineProperty(window, 'matchMedia', { value: matchMedia, writable: true });
}

/** Runs `body` once per motion mode, with the OS query stubbed and the in-app store set. */
export function describeMotionModes(title: string, body: (mode: MotionMode) => void): void {
  for (const mode of MOTION_MODES) {
    describe(`${title} — ${mode.name}`, () => {
      let original: typeof window.matchMedia | undefined;
      beforeEach(() => {
        original = window.matchMedia;
        stubMatchMedia(mode.os);
        setInAppReducedMotionPreference(mode.inApp);
      });
      afterEach(() => {
        setInAppReducedMotionPreference(false);
        Object.defineProperty(window, 'matchMedia', { value: original, writable: true });
      });
      body(mode);
    });
  }
}

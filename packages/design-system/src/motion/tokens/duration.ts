/**
 * The shared duration scale in milliseconds (DESIGN.md §5). Every key except the reader pair has a
 * CSS twin, `--transition-duration-<key>` in globals.css (`duration-<key>` in Tailwind), which
 * resolves to 0ms under OS or in-app reduced motion; `tokens.test.ts` keeps the two in step.
 * `press` is the press-in of the ink stamp; the release takes `micro`.
 */
export const DURATION = {
  instant: 0,
  press: 60,
  micro: 90,
  quick: 140,
  standard: 220,
  expressive: 360,
  cinematic: 520,
  readerRail: 180,
  readerModePill: 280,
} as const;

export type DurationKey = keyof typeof DURATION;

/**
 * GSAP ease names. `stamp` and `springSoft` are CustomEase curves built from their CSS twins; they
 * exist once `registerGsapPlugins()` (idempotent) has run, so a helper that uses them calls it first.
 */
export const EASING = {
  standardOut: 'power2.out',
  standardInOut: 'power3.inOut',
  emphasizedOut: 'expo.out',
  softEntrance: 'power1.out',
  snapFeedback: 'back.out(1.2)',
  scrollLinked: 'none',
  readerModePill: 'power3.out',
  /** Arrivals; the same curve as `emphasizedOut`. CSS twin `CSS_EASING.settle`. */
  settle: 'expo.out',
  /** Indicators, hover, a route settle. CSS twin `CSS_EASING.inkOut`. */
  inkOut: 'power3.out',
  /** Exits. CSS twin `CSS_EASING.decisive`. */
  decisive: 'power2.in',
  /** Small tokens only (up to 6% overshoot); never a button or card surface. */
  stamp: 'mv.stamp',
  /** A drawer or Quick Look settle. */
  springSoft: 'mv.springSoft',
} as const;

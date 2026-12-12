/**
 * The CSS twin of each shared easing, so a CSS transition and a GSAP tween feel the same. The
 * motion-chapter curves are also Tailwind theme tokens (`--ease-settle` is `ease-settle`); the
 * `stamp` and `springSoft` GSAP eases are built from these same control points.
 */
export const CSS_EASING = {
  /** Arrivals, a morph landing, a sheet coming in. The curve of `expo.out`. */
  settle: 'cubic-bezier(0.16, 1, 0.3, 1)',
  /** Indicators, hover, a route settle, a press release. The curve of `power3.out`. */
  inkOut: 'cubic-bezier(0.22, 1, 0.36, 1)',
  /** Exits: short and accelerating. The curve of `power2.in`. */
  decisive: 'cubic-bezier(0.55, 0, 1, 0.45)',
  /** About 6% overshoot, for small tokens only (a badge, a check, a count chip). */
  stamp: 'cubic-bezier(0.34, 1.4, 0.64, 1)',
  /** A critically damped settle without overshoot (a drawer, the Quick Look pane). */
  springSoft: 'cubic-bezier(0.2, 0.9, 0.25, 1)',
  readerRail: 'cubic-bezier(0.22, 1, 0.36, 1)',
} as const;

/** The SVG path CustomEase reads for a cubic-bezier twin: `M0,0 Cx1,y1 x2,y2 1,1`. */
export function cubicBezierPath(curve: string): string {
  const match = /^cubic-bezier\(([^)]+)\)$/.exec(curve);
  const points = match?.[1]?.split(',').map((value) => Number(value.trim()));
  if (points?.length !== 4 || points.some((value) => Number.isNaN(value))) {
    throw new Error(`Not a cubic-bezier curve: ${curve}`);
  }
  const [x1, y1, x2, y2] = points;
  return `M0,0 C${x1},${y1} ${x2},${y2} 1,1`;
}

import { createLucideIcon, type LucideIcon } from 'lucide-react';

/**
 * The phone sheets' own icons, with the exact paths and 1.9 stroke of the approved mockups (#840);
 * the nearest Lucide icons have other shapes. They take the same props as any Lucide icon.
 */
const sheetIcon = (name: string, ...paths: readonly string[]): LucideIcon =>
  createLucideIcon(
    `sheet-${name}`,
    paths.map((d) => ['path', { d, key: d, strokeWidth: 1.9 }]),
  );

export const SparkIcon = sheetIcon(
  'spark',
  'M12 3v4M12 17v4M3 12h4M17 12h4M6 6l2.5 2.5M15.5 15.5 18 18M6 18l2.5-2.5M15.5 8.5 18 6',
);
export const CubeIcon = sheetIcon('cube', 'M12 3 4 7v10l8 4 8-4V7z', 'm4 7 8 4 8-4M12 11v10');
export const CloudIcon = sheetIcon('cloud', 'M7 18a5 5 0 1 1 1-9.9A6 6 0 0 1 19 10a4 4 0 0 1-1 8z');
export const FunnelIcon = sheetIcon('funnel', 'M3 5h18l-7 8v6l-4 2v-8z');
export const TapIcon = sheetIcon(
  'tap',
  'M9 11V5a2 2 0 1 1 4 0v6M13 10a2 2 0 0 1 4 0v2M17 11a2 2 0 0 1 4 0v3a7 7 0 0 1-7 7h-1a7 7 0 0 1-6-3.5L5 13a2 2 0 0 1 3.4-2L9 12',
);
/** The reader's settings gear: a ring of radius 3 with eight ticks. */
export const GearIcon = sheetIcon(
  'gear',
  'M9 12a3 3 0 1 0 6 0a3 3 0 1 0-6 0',
  'M12 2v3M12 19v3M4.2 4.2l2.1 2.1M17.7 17.7l2.1 2.1M2 12h3M19 12h3M4.2 19.8l2.1-2.1M17.7 6.3l2.1-2.1',
);

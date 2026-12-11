import type { ThemeElevationScale, ThemeGeometry, ThemeMaterial } from '@app/shared';

/**
 * The shape every theme shipped before per-theme geometry: DESIGN.md §4's 18/12/24px scale
 * with pill buttons and badges, a 1px edge and no texture. A stored custom theme without a
 * `geometry` field (and not started from a built-in that has one) derives this, so its look
 * is unchanged.
 */
export const LEGACY_THEME_GEOMETRY: ThemeGeometry = {
  radius: { box: '1.125rem', control: '0.75rem', btn: '9999px', badge: '9999px', glass: '1.5rem' },
  edgeWidth: '1px',
  texture: 'none',
};

const LEGACY_ELEVATION_LIGHT: ThemeElevationScale = [
  '0 1px 2px rgb(0 0 0 / 0.04)',
  '0 1px 2px rgb(0 0 0 / 0.05), 0 8px 24px rgb(0 0 0 / 0.08)',
  '0 2px 4px rgb(0 0 0 / 0.06), 0 16px 40px rgb(0 0 0 / 0.12)',
  '0 24px 64px rgb(0 0 0 / 0.22)',
];

const LEGACY_ELEVATION_DARK: ThemeElevationScale = [
  '0 1px 2px rgb(0 0 0 / 0.35), inset 0 1px 0 rgb(255 255 255 / 0.03)',
  '0 1px 2px rgb(0 0 0 / 0.4), 0 8px 24px rgb(0 0 0 / 0.45)',
  '0 2px 4px rgb(0 0 0 / 0.45), 0 16px 40px rgb(0 0 0 / 0.55)',
  '0 24px 64px rgb(0 0 0 / 0.6)',
];

/**
 * The material the stylesheet painted for every theme before per-theme material: the
 * Minimal surfaces, coral tint and glass tiers (DESIGN.md §2.1). `edge` is the boundary
 * colour those themes already used for inputs, the ring.
 */
export const LEGACY_THEME_MATERIAL: Readonly<Record<'light' | 'dark', ThemeMaterial>> = {
  light: {
    surface: '#ffffff',
    surfaceRaised: '#ffffff',
    primarySoft: 'rgb(255 90 60 / 0.14)',
    edge: '#78716c',
    glassMutedForeground: '#57534e',
    glass: { tint: '#ffffff', thin: 0.55, regular: 0.68, thick: 0.82 },
    elevation: LEGACY_ELEVATION_LIGHT,
  },
  dark: {
    surface: '#141210',
    surfaceRaised: '#1c1917',
    primarySoft: 'rgb(255 122 92 / 0.18)',
    edge: '#a8a29e',
    glassMutedForeground: '#d6d1ca',
    glass: { tint: '#141210', thin: 0.55, regular: 0.66, thick: 0.78 },
    elevation: LEGACY_ELEVATION_DARK,
  },
};

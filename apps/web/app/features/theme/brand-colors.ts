import type { BrandTileColors } from '@app/design-system/brand';

import { DEFAULT_THEME_ID, getThemePreset, MANGA_THEME_IDS } from './presets.js';

export interface BrandColors extends BrandTileColors {
  /** Tile corner in the logo's 64-unit square. */
  readonly radius: number;
}

const RADIUS: Readonly<Record<(typeof MANGA_THEME_IDS)[number], number>> = {
  'hanko-pop': 14,
  'sumi-tone': 6,
  'sumi-glass': 20,
  gekiga: 8,
  'shojo-bloom': 18,
  'neon-yatai': 12,
  'mecha-draft': 6,
};

const isMangaTheme = (id: string): id is (typeof MANGA_THEME_IDS)[number] =>
  (MANGA_THEME_IDS as readonly string[]).includes(id);

/**
 * The logo's colours in a theme (#787). The seven manga themes recolour it; classic and custom
 * themes wear the brand version, whose contrast is known whatever palette they carry.
 */
export function resolveBrandColors(themeId: string, appearance: 'light' | 'dark'): BrandColors {
  if (!isMangaTheme(themeId)) return resolveBrandColors(DEFAULT_THEME_ID, 'light');
  const preset = getThemePreset(themeId);
  const colors = preset[appearance];
  const radius = RADIUS[themeId];
  if (appearance === 'dark') {
    return { tile: colors.primary, ink: colors.background, paper: colors.foreground, radius };
  }
  // The brand's paper is the warm white printed on the stamp, not the theme's plain surface.
  const stampPaper = preset.overrides?.light?.['--primary-foreground'];
  const paper = themeId === DEFAULT_THEME_ID ? (stampPaper ?? colors.surface) : colors.surface;
  return { tile: colors.primary, ink: colors.foreground, paper, radius };
}

/** One colouring per theme: the tile is solid, so light or dark makes no difference. */
export function resolveTabIconColors(themeId: string): BrandColors {
  return resolveBrandColors(themeId, 'light');
}

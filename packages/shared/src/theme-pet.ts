/**
 * Theme pet ids (owner-approved redesign: "Sumi becomes a brand family").
 * Every manga theme has one original inline-SVG pet; Sumi is the family lead
 * and the fallback for classic and custom themes.
 */
export const THEME_PET_IDS = ['pon', 'sumi', 'kiri', 'onimaru', 'momo', 'kon', 'kiko'] as const;

export type ThemePetId = (typeof THEME_PET_IDS)[number];

/** The pet setting: follow the active theme, or pin one pet. */
export const THEME_PET_AUTO = 'auto' as const;
export type ThemePetPreference = typeof THEME_PET_AUTO | ThemePetId;

/** Appearance override; `system` follows the device light/dark preference. */
export const THEME_APPEARANCE_PREFERENCES = ['light', 'dark', 'system'] as const;
export type ThemeAppearancePreference = (typeof THEME_APPEARANCE_PREFERENCES)[number];

export const FALLBACK_THEME_PET_ID: ThemePetId = 'sumi';

/** Active theme id to its pet; classic/custom themes resolve to Sumi. */
export const THEME_PET_BY_THEME = {
  'hanko-pop': 'pon',
  'sumi-tone': 'sumi',
  'sumi-glass': 'kiri',
  gekiga: 'onimaru',
  'shojo-bloom': 'momo',
  'neon-yatai': 'kon',
  'mecha-draft': 'kiko',
} as const satisfies Readonly<Record<string, ThemePetId>>;

export function resolveThemePet(themeId: string | undefined, override?: ThemePetId): ThemePetId {
  if (override !== undefined) return override;
  const byTheme: Readonly<Record<string, ThemePetId>> = THEME_PET_BY_THEME;
  return (themeId !== undefined ? byTheme[themeId] : undefined) ?? FALLBACK_THEME_PET_ID;
}

export function isThemePetId(value: unknown): value is ThemePetId {
  return typeof value === 'string' && (THEME_PET_IDS as readonly string[]).includes(value);
}

export function isThemeAppearancePreference(value: unknown): value is ThemeAppearancePreference {
  return (
    typeof value === 'string' && (THEME_APPEARANCE_PREFERENCES as readonly string[]).includes(value)
  );
}

/**
 * Normalises a stored pet preference: absent stays absent; `auto` and a known pet id
 * stay; any unknown or legacy value falls back to `auto` (which resolves to the
 * active theme's pet, then Sumi).
 */
export function normalizeThemePetPreference(value: unknown): ThemePetPreference | undefined {
  if (value === undefined || value === null) return undefined;
  if (value === THEME_PET_AUTO) return THEME_PET_AUTO;
  return isThemePetId(value) ? value : THEME_PET_AUTO;
}

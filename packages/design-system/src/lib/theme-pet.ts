/** Theme pet ids and the active-theme lookup, kept out of the component file. */
export type ThemePetId = 'pon' | 'sumi' | 'kiri' | 'onimaru' | 'momo' | 'kon' | 'kiko';

export const THEME_PET_IDS: readonly ThemePetId[] = [
  'pon',
  'sumi',
  'kiri',
  'onimaru',
  'momo',
  'kon',
  'kiko',
];

/** Active theme id to pet id; classic/custom themes resolve to Sumi. */
export const THEME_PET_BY_THEME: Readonly<Record<string, ThemePetId>> = {
  'hanko-pop': 'pon',
  'sumi-tone': 'sumi',
  'sumi-glass': 'kiri',
  gekiga: 'onimaru',
  'shojo-bloom': 'momo',
  'neon-yatai': 'kon',
  'mecha-draft': 'kiko',
};

export function resolveThemePet(themeId: string | undefined, override?: ThemePetId): ThemePetId {
  if (override !== undefined) return override;
  return (themeId !== undefined ? THEME_PET_BY_THEME[themeId] : undefined) ?? 'sumi';
}

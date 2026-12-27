import { DEFAULT_THEME_ID } from '@/features/theme';
import type { ThemeSettings } from '@app/shared';

export interface ThemeSettingsPatch {
  themeId?: string;
  dark?: boolean;
  appearance?: ThemeSettings['appearance'];
  pet?: ThemeSettings['pet'];
  statusStyle?: ThemeSettings['statusStyle'];
  statusAnimation?: ThemeSettings['statusAnimation'];
}

export function areThemeSettingsEqual(a: ThemeSettings, b: ThemeSettings): boolean {
  return (
    a.themeId === b.themeId &&
    a.dark === b.dark &&
    a.appearance === b.appearance &&
    a.pet === b.pet &&
    a.statusStyle === b.statusStyle &&
    a.statusAnimation === b.statusAnimation
  );
}

export function diffThemeSettings(
  previous: ThemeSettings,
  next: ThemeSettings,
): ThemeSettingsPatch {
  const patch: ThemeSettingsPatch = {};
  if (next.themeId !== previous.themeId) patch.themeId = next.themeId;
  if (next.dark !== previous.dark) patch.dark = next.dark;
  if (next.appearance !== previous.appearance) patch.appearance = next.appearance;
  if (next.pet !== previous.pet) patch.pet = next.pet;
  if (next.statusStyle !== previous.statusStyle) patch.statusStyle = next.statusStyle;
  if (next.statusAnimation !== previous.statusAnimation) {
    patch.statusAnimation = next.statusAnimation;
  }
  return patch;
}

export function mergeThemeSettingsPatch(
  existing: ThemeSettingsPatch | null,
  incoming: ThemeSettingsPatch,
): ThemeSettingsPatch {
  if (existing === null) return { ...incoming };
  return { ...existing, ...incoming };
}

export function applyThemeSettingsPatch(
  base: ThemeSettings,
  patch: ThemeSettingsPatch,
): ThemeSettings {
  const nextThemeId =
    'themeId' in patch && patch.themeId !== undefined ? patch.themeId : base.themeId;
  const clearingAppearance = 'appearance' in patch && patch.appearance === undefined;
  const resolvedThemeId =
    clearingAppearance && 'dark' in patch && nextThemeId === 'system'
      ? DEFAULT_THEME_ID
      : nextThemeId;
  const nextAppearance = 'appearance' in patch ? patch.appearance : base.appearance;
  const nextPet = 'pet' in patch ? patch.pet : base.pet;
  const nextStatusStyle = 'statusStyle' in patch ? patch.statusStyle : base.statusStyle;
  const nextStatusAnimation =
    'statusAnimation' in patch ? patch.statusAnimation : base.statusAnimation;
  return {
    themeId: resolvedThemeId,
    dark: 'dark' in patch && patch.dark !== undefined ? patch.dark : base.dark,
    ...(nextAppearance !== undefined ? { appearance: nextAppearance } : {}),
    ...(nextPet !== undefined ? { pet: nextPet } : {}),
    ...(nextStatusStyle !== undefined ? { statusStyle: nextStatusStyle } : {}),
    ...(nextStatusAnimation !== undefined ? { statusAnimation: nextStatusAnimation } : {}),
  };
}

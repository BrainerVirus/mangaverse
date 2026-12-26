import type { ThemeDefinition, ThemePetId, ThemeSettings } from '@app/shared';

import { getBuiltInThemeDefinition } from './built-in-themes.js';
import { buildThemeCssVariablesForDefinition } from './derive.js';
import { resolveThemePresetPet, type ThemeColorTokens } from './presets.js';
import type { ThemeAppearance } from './tokens.js';

export type { ThemeAppearance } from './tokens.js';

export function readSystemPrefersDark(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return false;
  }
  return window.matchMedia('(prefers-color-scheme: dark)').matches;
}

export function resolveEffectiveDark(
  settings: ThemeSettings,
  systemDark: boolean = readSystemPrefersDark(),
): boolean {
  if (settings.appearance === 'system') {
    return systemDark;
  }
  if (settings.appearance === 'light') return false;
  if (settings.appearance === 'dark') return true;

  if (settings.themeId === 'system') {
    return systemDark;
  }

  if (settings.themeId === 'minimal-light') {
    return false;
  }

  if (settings.themeId === 'minimal-dark' || settings.themeId === 'amoled-black') {
    return true;
  }

  return settings.dark;
}

export function resolveThemeAppearance(
  settings: ThemeSettings,
  systemDark?: boolean,
): ThemeAppearance {
  return resolveEffectiveDark(settings, systemDark) ? 'dark' : 'light';
}

/**
 * The pet shown for these settings: a pinned override wins; `auto` (or absent)
 * follows the active theme's preset; unknown/classic/custom themes fall back to Sumi.
 */
export function resolveThemePet(settings: ThemeSettings): ThemePetId {
  const override = settings.pet;
  if (override !== undefined && override !== 'auto') return override;
  return resolveThemePresetPet(settings.themeId);
}

/**
 * Maps the resolved definition back to the flat token bundle the preview cards use.
 * Glass values come from the same derivation/override path as the applied variables.
 */
export function resolveThemeTokens(
  settings: ThemeSettings,
  definition?: ThemeDefinition,
): ThemeColorTokens {
  const appearance = resolveThemeAppearance(settings);
  const resolved = definition ?? getBuiltInThemeDefinition(settings.themeId);
  const seeds = resolved[appearance].seeds;
  const variables = buildThemeCssVariablesForDefinition(resolved, appearance);

  return {
    background: seeds.background,
    foreground: seeds.foreground,
    surface: seeds.surface,
    accent: seeds.accent,
    border: seeds.border,
    readerBackground: seeds.readerBackground,
    primary: seeds.primary,
    destructive: seeds.destructive,
    destructiveGlass: variables['--destructive-glass'],
    success: seeds.success,
    successGlass: variables['--success-glass'],
    warning: seeds.warning,
    warningGlass: variables['--warning-glass'],
  };
}

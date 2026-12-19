import {
  CUSTOM_THEME_ID_PREFIX,
  createAppError,
  err,
  isCustomThemeId,
  isThemeAppearancePreference,
  normalizeStatusAnimation,
  normalizeStatusStyle,
  normalizeThemePetPreference,
  ok,
  type AppResult,
  type ThemeSettings,
} from '@app/shared';

import { isBuiltInThemeId } from './built-in-themes.js';
import { DEFAULT_THEME_ID } from './presets.js';

export { CUSTOM_THEME_ID_PREFIX, isCustomThemeId };

export function createCustomThemeId(suffix: string): string {
  return `${CUSTOM_THEME_ID_PREFIX}${suffix}`;
}

export const DEFAULT_THEME_SETTINGS: ThemeSettings = {
  themeId: DEFAULT_THEME_ID,
  dark: false,
};

export function getDefaultThemeSettings(): ThemeSettings {
  return DEFAULT_THEME_SETTINGS;
}

function isKnownThemeId(themeId: string): boolean {
  return isBuiltInThemeId(themeId) || isCustomThemeId(themeId);
}

export function validateThemeSettings(input: unknown): AppResult<ThemeSettings> {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) {
    return err(
      createAppError({ code: 'theme.invalid', message: 'Theme settings must be an object.' }),
    );
  }

  const record = input as Record<string, unknown>;
  // `presetId` is the pre-migration field name; backups and stored preferences carry it.
  const themeId = record['themeId'] ?? record['presetId'];
  const dark = record['dark'];

  if (typeof themeId !== 'string' || themeId.trim().length === 0) {
    return err(createAppError({ code: 'theme.invalid', message: 'Theme themeId is required.' }));
  }

  if (!isKnownThemeId(themeId)) {
    return err(createAppError({ code: 'theme.invalid', message: `Unknown theme "${themeId}".` }));
  }

  if (typeof dark !== 'boolean') {
    return err(
      createAppError({ code: 'theme.invalid', message: 'Theme dark flag must be boolean.' }),
    );
  }

  // Optional fields are normalized independently and tolerantly, like the backup path:
  // an invalid appearance is dropped without discarding a valid pet (and vice versa).
  const rawAppearance = record['appearance'];
  const appearance = isThemeAppearancePreference(rawAppearance) ? rawAppearance : undefined;
  const pet = normalizeThemePetPreference(record['pet']);
  const statusStyle = normalizeStatusStyle(record['statusStyle']);
  const statusAnimation = normalizeStatusAnimation(record['statusAnimation']);

  return ok({
    themeId,
    dark,
    ...(appearance !== undefined ? { appearance } : {}),
    ...(pet !== undefined ? { pet } : {}),
    ...(statusStyle !== undefined ? { statusStyle } : {}),
    ...(statusAnimation !== undefined ? { statusAnimation } : {}),
  });
}

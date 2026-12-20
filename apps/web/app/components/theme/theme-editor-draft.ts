import type { ThemeDefinition, ThemeSettings } from '@app/shared';
import {
  createCustomThemeId,
  DEFAULT_THEME_ID,
  getBuiltInThemeDefinition,
  isBuiltInThemeId,
} from '@/features/theme';

export interface ThemeEditorDraft {
  readonly definition: ThemeDefinition;
  /** The draft is already stored in the themes table and can be deleted. */
  readonly isSaved: boolean;
}

export interface ThemeEditorDraftNaming {
  /** Localized display name for a built-in preset id; defaults to the preset name. */
  readonly presetName?: (presetId: string) => string;
  /** Localized suggested name for the fresh copy; defaults to `${name} copy`. */
  readonly copyName?: (name: string) => string;
}

/**
 * The editor always works on a custom definition: the selected custom theme when it
 * exists, otherwise a fresh copy of the selected built-in (or the default theme).
 */
export function createThemeEditorDraft(
  settings: ThemeSettings,
  customThemes: readonly ThemeDefinition[],
  naming: ThemeEditorDraftNaming = {},
): ThemeEditorDraft {
  const existing = customThemes.find((definition) => definition.id === settings.themeId);
  if (existing !== undefined) {
    return { definition: existing, isSaved: true };
  }

  const basedOn = isBuiltInThemeId(settings.themeId) ? settings.themeId : DEFAULT_THEME_ID;
  const base = getBuiltInThemeDefinition(basedOn);
  const baseName = naming.presetName?.(basedOn) ?? base.name;

  return {
    definition: {
      ...base,
      id: createCustomThemeId(globalThis.crypto.randomUUID()),
      name: naming.copyName?.(baseName) ?? `${baseName} copy`,
      basedOn,
    },
    isSaved: false,
  };
}

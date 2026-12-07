import type { LocalDataHandle } from '@/data/local-data-handle';
import type { AppResult, ThemeSettings } from '@app/shared';

import { validateThemeSettings } from './validate-theme-settings.js';

export async function saveThemeSettings(
  db: LocalDataHandle,
  settings: ThemeSettings,
): Promise<AppResult<void>> {
  const parsed = validateThemeSettings(settings);
  if (!parsed.ok) {
    return parsed;
  }

  const { upsertThemeSettings } = await import('@/data/theme-repository');
  await upsertThemeSettings(db, parsed.value);
  return { ok: true, value: undefined };
}

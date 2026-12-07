import type { LocalDataHandle } from '@/data/local-data-handle';
import { upsertAppSettings } from '@/data/settings-repository';
import type { AppResult, AppSettings } from '@app/shared';

export async function saveAppSettings(
  db: LocalDataHandle,
  settings: AppSettings,
): Promise<AppResult<void>> {
  return upsertAppSettings(db, settings);
}

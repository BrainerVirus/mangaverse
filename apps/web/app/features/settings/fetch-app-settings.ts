import type { LocalDataHandle } from '@/data/local-data-handle';
import { getAppSettings } from '@/data/settings-repository';

import type { AppSettingsPageData } from './types.js';

export async function fetchAppSettings(db: LocalDataHandle): Promise<AppSettingsPageData> {
  const settings = await getAppSettings(db);
  return { settings };
}

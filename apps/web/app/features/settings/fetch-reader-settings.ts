import type { LocalDataHandle } from '@/data/local-data-handle';
import { getReaderSettings } from '@/data/settings-repository';

import type { ReaderSettingsPageData } from './types.js';

export async function fetchReaderSettings(db: LocalDataHandle): Promise<ReaderSettingsPageData> {
  const settings = await getReaderSettings(db);
  return { settings };
}

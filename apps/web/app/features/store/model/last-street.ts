/** The street the reader was on, kept on this device: an unmarked key is never synced. */
import type { LocalDataHandle } from '@/data/local-data-handle';
import { getAppSetting, upsertAppSetting } from '@/data/settings-repository';

const STORE_PREFS_KEY = 'extensions.store.prefs';

async function readPrefs(db: LocalDataHandle): Promise<Readonly<Record<string, unknown>>> {
  const saved: unknown = await getAppSetting(db, STORE_PREFS_KEY);
  return typeof saved === 'object' && saved !== null && !Array.isArray(saved) ? { ...saved } : {};
}

export async function loadLastStreet(db: LocalDataHandle): Promise<string | null> {
  const { lastStreet } = await readPrefs(db);
  return typeof lastStreet === 'string' ? lastStreet : null;
}

/** Other store preferences in the same row are kept. */
export async function saveLastStreet(db: LocalDataHandle, lastStreet: string): Promise<void> {
  await upsertAppSetting(db, STORE_PREFS_KEY, { ...(await readPrefs(db)), lastStreet });
}

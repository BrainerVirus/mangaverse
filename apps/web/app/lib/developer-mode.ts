/**
 * Developer mode, for the desktop app and the nightly site. Every use sits behind
 * `import.meta.env.DEVELOPER_TOOLS`, which is false in the stable site's build, so nothing of it
 * is in that bundle; check-deploy-config.mjs verifies it.
 */
import { queryOptions } from '@tanstack/react-query';

import type { LocalDataHandle } from '@/data/local-data-handle';
import { getAppSetting, upsertAppSetting } from '@/data/settings-repository';
import { flushLocalDb } from '@/lib/local-db.js';

/** An unmarked key is never synced: the mode is of this device. */
const DEVELOPER_MODE_KEY = 'extensions.developer';

export async function loadDeveloperMode(db: LocalDataHandle): Promise<boolean> {
  return (await getAppSetting(db, DEVELOPER_MODE_KEY)) === true;
}

export async function saveDeveloperMode(db: LocalDataHandle, isOn: boolean): Promise<void> {
  await upsertAppSetting(db, DEVELOPER_MODE_KEY, isOn);
  await flushLocalDb();
}

export function developerModeQueryOptions(db: LocalDataHandle) {
  return queryOptions({ queryKey: ['developer-mode'], queryFn: () => loadDeveloperMode(db) });
}

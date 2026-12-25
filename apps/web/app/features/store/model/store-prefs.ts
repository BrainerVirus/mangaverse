/** What the store remembers on this device: an unmarked key is never synced. */
import type { LocalDataHandle } from '@/data/local-data-handle';
import { getAppSetting, upsertAppSetting } from '@/data/settings-repository';
import { flushLocalDb } from '@/lib/local-db.js';

const STORE_PREFS_KEY = 'extensions.store.prefs';

export interface StorePrefs {
  /** The street the reader was on. */
  readonly lastStreet: string | null;
  /** Sources the reader asked not to see in the store. */
  readonly hidden: readonly string[];
}

async function readPrefs(db: LocalDataHandle): Promise<Readonly<Record<string, unknown>>> {
  const saved: unknown = await getAppSetting(db, STORE_PREFS_KEY);
  return typeof saved === 'object' && saved !== null && !Array.isArray(saved) ? { ...saved } : {};
}

function parsePrefs({ lastStreet, hidden }: Readonly<Record<string, unknown>>): StorePrefs {
  return {
    lastStreet: typeof lastStreet === 'string' ? lastStreet : null,
    hidden: Array.isArray(hidden) ? hidden.filter((id) => typeof id === 'string') : [],
  };
}

export async function loadStorePrefs(db: LocalDataHandle): Promise<StorePrefs> {
  return parsePrefs(await readPrefs(db));
}

/** One save at a time, so two quick ones never lose what the other wrote. */
let last: Promise<void> = Promise.resolve();

export function saveStorePrefs(
  db: LocalDataHandle,
  change: (saved: StorePrefs) => Partial<StorePrefs>,
): Promise<void> {
  last = last
    .catch(() => undefined)
    .then(async () => {
      const saved = await readPrefs(db);
      await upsertAppSetting(db, STORE_PREFS_KEY, { ...saved, ...change(parsePrefs(saved)) });
      await flushLocalDb();
    });
  return last;
}

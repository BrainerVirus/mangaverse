import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { LocalDataHandle } from '@/data/local-data-handle';

const saved = vi.hoisted(() => new Map<string, unknown>());
const flushLocalDb = vi.hoisted(() => vi.fn<() => Promise<void>>(() => Promise.resolve()));
vi.mock('@/data/settings-repository', () => ({
  getAppSetting: (_db: unknown, key: string) => Promise.resolve(saved.get(key)),
  upsertAppSetting: (_db: unknown, key: string, value: unknown) => {
    saved.set(key, value);
    return Promise.resolve();
  },
}));
vi.mock('@/lib/local-db.js', () => ({ flushLocalDb }));

import { loadStorePrefs, saveStorePrefs } from './store-prefs.js';

const KEY = 'extensions.store.prefs';
// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the repository is mocked, so the handle is never used.
const db = {} as LocalDataHandle;

beforeEach(() => {
  saved.clear();
  flushLocalDb.mockClear();
});

describe('the store preferences', () => {
  it('come back, and one never overwrites the other', async () => {
    await Promise.all([
      saveStorePrefs(db, ({ hidden }) => ({ hidden: [...hidden, 'faro'] })),
      saveStorePrefs(db, ({ hidden }) => ({ hidden: [...hidden, 'volga'] })),
      saveStorePrefs(db, () => ({ lastStreet: 'es:manga' })),
    ]);
    expect(await loadStorePrefs(db)).toEqual({
      hidden: ['faro', 'volga'],
      lastStreet: 'es:manga',
    });
    expect(flushLocalDb).toHaveBeenCalledTimes(3);
  });

  it('keep what a newer app saved', async () => {
    saved.set(KEY, { later: true });
    await saveStorePrefs(db, () => ({ lastStreet: 'es' }));
    expect(saved.get(KEY)).toEqual({ later: true, lastStreet: 'es' });
  });

  it.each([undefined, null, 'es', ['es'], { lastStreet: 3, hidden: 'faro' }, { hidden: [4] }])(
    '%j reads as none',
    async (value) => {
      saved.set(KEY, value);
      expect(await loadStorePrefs(db)).toEqual({ lastStreet: null, hidden: [] });
    },
  );
});

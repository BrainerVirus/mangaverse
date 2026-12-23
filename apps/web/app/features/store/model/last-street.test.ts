import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { LocalDataHandle } from '@/data/local-data-handle';

const saved = vi.hoisted(() => new Map<string, unknown>());
vi.mock('@/data/settings-repository', () => ({
  getAppSetting: (_db: unknown, key: string) => Promise.resolve(saved.get(key)),
  upsertAppSetting: (_db: unknown, key: string, value: unknown) => {
    saved.set(key, value);
    return Promise.resolve();
  },
}));

import { loadLastStreet, saveLastStreet } from './last-street.js';

const KEY = 'extensions.store.prefs';
// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the repository is mocked, so the handle is never used.
const db = {} as LocalDataHandle;

beforeEach(() => saved.clear());

describe('the last street', () => {
  it('comes back, and other store preferences stay', async () => {
    saved.set(KEY, { hidden: ['faro'] });
    await saveLastStreet(db, 'es:manga');
    expect(await loadLastStreet(db)).toBe('es:manga');
    expect(saved.get(KEY)).toEqual({ hidden: ['faro'], lastStreet: 'es:manga' });
  });

  it.each([undefined, null, 'es', ['es'], { lastStreet: 3 }])('%j reads as none', async (value) => {
    saved.set(KEY, value);
    expect(await loadLastStreet(db)).toBeNull();
  });
});

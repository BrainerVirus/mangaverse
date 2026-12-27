import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { LocalDataHandle } from '@/data/local-data-handle';

const saved = new Map<string, unknown>();

vi.mock('@/data/settings-repository', () => ({
  getAppSetting: (_db: unknown, key: string) => Promise.resolve(saved.get(key)),
  upsertAppSetting: (_db: unknown, key: string, value: unknown) => {
    saved.set(key, value);
    return Promise.resolve();
  },
}));

import {
  DEFAULT_DISCOVER_HOME_SOURCE_PREFS,
  DEFAULT_HOME_PROVIDER_BY_LANGUAGE,
  dismissDiscoverHomeSourcePrompt,
  loadDiscoverHomeSourcePrefs,
  resolveHomeProviderId,
  resolvePrimaryUserLanguage,
  saveDiscoverHomeSource,
} from '../discover-home-source.js';

const db = {} as LocalDataHandle;

beforeEach(() => {
  saved.clear();
});

describe('discover-home-source', () => {
  it('defaults to no saved home source and unseen prompt when unset or malformed', async () => {
    expect(await loadDiscoverHomeSourcePrefs(db)).toEqual(DEFAULT_DISCOVER_HOME_SOURCE_PREFS);
    saved.set('discover.homeSource', 'not-an-object');
    expect(await loadDiscoverHomeSourcePrefs(db)).toEqual(DEFAULT_DISCOVER_HOME_SOURCE_PREFS);
    saved.set('discover.homeSource', { homeProviderId: '', promptSeen: 'yes' });
    expect(await loadDiscoverHomeSourcePrefs(db)).toEqual(DEFAULT_DISCOVER_HOME_SOURCE_PREFS);
  });

  it('saves a home source and marks the one-time guide seen', async () => {
    const prefs = await saveDiscoverHomeSource(db, 'asura');
    expect(prefs).toEqual({ homeProviderId: 'asura', promptSeen: true });
    expect(await loadDiscoverHomeSourcePrefs(db)).toEqual({
      homeProviderId: 'asura',
      promptSeen: true,
    });
  });

  it('dismissing the guide keeps the current source as home and marks the guide seen', async () => {
    const prefs = await dismissDiscoverHomeSourcePrompt(db, 'mangadex');
    expect(prefs).toEqual({ homeProviderId: 'mangadex', promptSeen: true });
    expect(await loadDiscoverHomeSourcePrefs(db)).toEqual({
      homeProviderId: 'mangadex',
      promptSeen: true,
    });
  });

  it('dismissing the guide preserves an already-saved home source instead of overwriting it', async () => {
    saved.set('discover.homeSource', { homeProviderId: 'asura', promptSeen: false });
    const prefs = await dismissDiscoverHomeSourcePrompt(db, 'mangadex');
    expect(prefs).toEqual({ homeProviderId: 'asura', promptSeen: true });
    expect(await loadDiscoverHomeSourcePrefs(db)).toEqual({
      homeProviderId: 'asura',
      promptSeen: true,
    });
  });

  it('resolves the saved home provider when installed and falls back to the first otherwise', () => {
    const providers = [{ providerId: 'mangadex' }, { providerId: 'asura' }];
    expect(resolveHomeProviderId(providers, 'asura')).toBe('asura');
    expect(resolveHomeProviderId(providers, 'removed')).toBe('mangadex');
    expect(resolveHomeProviderId(providers, null)).toBe('mangadex');
    expect(resolveHomeProviderId([], 'asura')).toBeNull();
  });

  it('derives primary user language from contentLanguages[0] first, else app locale base language', () => {
    expect(
      resolvePrimaryUserLanguage({
        contentLanguages: { kind: 'only', tags: ['es-419', 'en'] },
        locale: 'en',
      }),
    ).toBe('es');
    expect(
      resolvePrimaryUserLanguage({
        contentLanguages: { kind: 'all' },
        locale: 'es-CL',
      }),
    ).toBe('es');
    expect(
      resolvePrimaryUserLanguage({
        contentLanguages: { kind: 'all' },
        locale: 'en-US',
      }),
    ).toBe('en');
    expect(
      resolvePrimaryUserLanguage({
        contentLanguages: { kind: 'all' },
        locale: 'system',
      }),
    ).toBeUndefined();
    expect(resolvePrimaryUserLanguage(undefined)).toBeUndefined();
  });

  it('ranks audited English default Home shops (weebcentral -> mangapill -> mangagoku -> asurascans -> mangadex)', () => {
    expect(DEFAULT_HOME_PROVIDER_BY_LANGUAGE['en']).toEqual([
      'weebcentral',
      'mangapill',
      'mangagoku',
      'asurascans',
      'mangadex',
    ]);
    const enContext = { contentLanguages: { kind: 'only' as const, tags: ['en'] }, locale: 'en' };
    expect(
      resolveHomeProviderId(
        [
          { providerId: 'mangadex' },
          { providerId: 'asurascans' },
          { providerId: 'mangapill' },
          { providerId: 'weebcentral' },
        ],
        null,
        enContext,
      ),
    ).toBe('weebcentral');
    expect(
      resolveHomeProviderId(
        [{ providerId: 'mangadex' }, { providerId: 'asurascans' }, { providerId: 'mangapill' }],
        null,
        enContext,
      ),
    ).toBe('mangapill');
    expect(
      resolveHomeProviderId(
        [{ providerId: 'mangadex' }, { providerId: 'asurascans' }, { providerId: 'mangagoku' }],
        null,
        enContext,
      ),
    ).toBe('mangagoku');
    expect(
      resolveHomeProviderId(
        [{ providerId: 'mangadex' }, { providerId: 'asurascans' }],
        null,
        enContext,
      ),
    ).toBe('asurascans');
    expect(resolveHomeProviderId([{ providerId: 'mangadex' }], null, enContext)).toBe('mangadex');
  });

  it('ranks audited Spanish default Home shops (zonatmo -> ikigai -> apollcomics -> olympus -> mangadex)', () => {
    expect(DEFAULT_HOME_PROVIDER_BY_LANGUAGE['es']).toEqual([
      'zonatmo',
      'ikigai',
      'apollcomics',
      'olympus',
      'mangadex',
    ]);
    const esContext = { contentLanguages: { kind: 'all' as const }, locale: 'es-CL' };
    expect(
      resolveHomeProviderId(
        [
          { providerId: 'mangadex' },
          { providerId: 'apollcomics' },
          { providerId: 'ikigai' },
          { providerId: 'zonatmo' },
        ],
        null,
        esContext,
      ),
    ).toBe('zonatmo');
    expect(
      resolveHomeProviderId(
        [{ providerId: 'mangadex' }, { providerId: 'apollcomics' }, { providerId: 'ikigai' }],
        null,
        esContext,
      ),
    ).toBe('ikigai');
    expect(
      resolveHomeProviderId(
        [{ providerId: 'mangadex' }, { providerId: 'olympus' }, { providerId: 'apollcomics' }],
        null,
        esContext,
      ),
    ).toBe('apollcomics');
    expect(
      resolveHomeProviderId(
        [{ providerId: 'mangadex' }, { providerId: 'olympus' }],
        null,
        esContext,
      ),
    ).toBe('olympus');
    expect(resolveHomeProviderId([{ providerId: 'mangadex' }], null, esContext)).toBe('mangadex');
  });

  it('falls back to mangadex for other languages and always respects an explicit saved home provider', () => {
    const providers = [
      { providerId: 'weebcentral' },
      { providerId: 'zonatmo' },
      { providerId: 'mangadex' },
    ];
    expect(
      resolveHomeProviderId(providers, null, {
        contentLanguages: { kind: 'only', tags: ['fr'] },
        locale: 'fr',
      }),
    ).toBe('mangadex');
    // Explicit saved provider ALWAYS wins over higher-ranked defaults.
    expect(
      resolveHomeProviderId(providers, 'mangadex', {
        contentLanguages: { kind: 'only', tags: ['en'] },
        locale: 'en',
      }),
    ).toBe('mangadex');
    // If saved provider was uninstalled, fall back to language ranking.
    expect(
      resolveHomeProviderId(providers, 'mangapill', {
        contentLanguages: { kind: 'only', tags: ['es'] },
        locale: 'es',
      }),
    ).toBe('zonatmo');
    // If mangadex itself is uninstalled on an unranked language, fall back to the first provider.
    expect(
      resolveHomeProviderId([{ providerId: 'weebcentral' }, { providerId: 'zonatmo' }], null, {
        contentLanguages: { kind: 'only', tags: ['ja'] },
        locale: 'ja',
      }),
    ).toBe('weebcentral');
  });
});

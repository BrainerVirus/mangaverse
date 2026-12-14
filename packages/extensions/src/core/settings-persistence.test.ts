import { describe, expect, it } from 'vitest';
import { toProviderId } from '@app/shared';
import type { ProviderManifest } from '@app/shared';
import { createSqlJsHarness } from '@app/db/testing';

import { getProviderSettings, saveProviderSettings } from './settings-persistence';
import { getProviderSettingsRecord } from '@app/db';
import { recordToSettings } from './settings-persistence.js';

function makeBaseRecord(): Record<string, unknown> {
  return {
    enabled: true,
    preferredLanguages: ['en'],
    nsfwAllowed: false,
    includedTags: ['action'],
    excludedTags: ['drama'],
    contentRatingFilters: ['safe'] as unknown[],
    regionLocale: 'en-US',
    authStatePlaceholder: 'anonymous',
    providerOptions: {},
    rateLimitOverrideRpm: 30,
    defaultSort: 'popularity',
  };
}

const manifest = (): ProviderManifest => ({
  id: toProviderId('demo-settings'),
  name: 'Demo',
  version: '1',
  source: { url: 'https://example.com' },
  compatibility: { platforms: ['web'] },
  capabilities: {
    'metadata.languages': true,
    'content.nsfw': true,
  },
  permissions: ['network.http'],
  languages: ['en'],
  contentFlags: { nsfw: true, suggestive: false, violence: false },
});

describe('recordToSettings sanitization', () => {
  it('keeps the usable tags when the legacy array holds junk entries', () => {
    const record = makeBaseRecord();
    record['preferredLanguages'] = ['en', 1, 'fr'] as unknown[];
    const result = recordToSettings(record);
    // The codec drops the malformed entry; a stored list is not reinterpreted as a
    // different language and does not lose its valid tags.
    expect(result.contentSelection).toEqual({ kind: 'only', tags: ['en', 'fr'] });
  });

  it('omits includedTags when array contains null', () => {
    const record = makeBaseRecord();
    record['includedTags'] = ['action', null] as unknown[];
    const result = recordToSettings(record);
    expect(result.includedTags).toBeUndefined();
  });

  it('omits excludedTags when array contains non-string values', () => {
    const record = makeBaseRecord();
    record['excludedTags'] = [null, 'drama'] as unknown[];
    const result = recordToSettings(record);
    expect(result.excludedTags).toBeUndefined();
  });

  it('omits contentRatingFilters when array contains invalid value', () => {
    const record = makeBaseRecord();
    record['contentRatingFilters'] = ['safe', 'invalid-value'] as unknown[];
    const result = recordToSettings(record);
    expect(result.contentRatingFilters).toBeUndefined();
  });

  it('keeps contentRatingFilters when all values are valid', () => {
    const record = makeBaseRecord();
    record['contentRatingFilters'] = ['safe', 'suggestive'] as unknown[];
    const result = recordToSettings(record);
    expect(result.contentRatingFilters).toEqual(['safe', 'suggestive']);
  });

  it('reads a legacy preferredLanguages array as the only selection it meant', () => {
    const record = makeBaseRecord();
    record['preferredLanguages'] = ['en', 'FR', 'ja'] as unknown[];
    const result = recordToSettings(record);
    expect(result.contentSelection).toEqual({ kind: 'only', tags: ['en', 'fr', 'ja'] });
  });

  it('lets the atomic provider key win over a stale legacy array', () => {
    const record = makeBaseRecord();
    record['contentSelection'] = { kind: 'all' };
    const result = recordToSettings(record);
    expect(result.contentSelection).toEqual({ kind: 'all' });
  });

  it('drops a malformed atomic provider key instead of guessing', () => {
    const record = makeBaseRecord();
    delete record['preferredLanguages'];
    record['contentSelection'] = { kind: 'only', tags: [] };
    const result = recordToSettings(record);
    expect(result.contentSelection).toBeUndefined();
  });

  it('keeps includedTags when all elements are strings', () => {
    const record = makeBaseRecord();
    record['includedTags'] = ['action', 'comedy', 'romance'] as unknown[];
    const result = recordToSettings(record);
    expect(result.includedTags).toEqual(['action', 'comedy', 'romance']);
  });
});

describe('saveProviderSettings / getProviderSettings', () => {
  it('round-trips valid settings', async () => {
    const { db } = await createSqlJsHarness();
    const m = manifest();
    const write = await saveProviderSettings(
      m,
      { contentSelection: { kind: 'only', tags: ['en'] }, nsfwAllowed: true },
      { db },
    );
    expect(write.ok).toBe(true);
    const read = await getProviderSettings(String(m.id), { db });
    expect(read.ok).toBe(true);
    if (!read.ok) {
      throw new Error('expected read.ok to be true');
    }
    expect(read.value.contentSelection).toEqual({ kind: 'only', tags: ['en'] });
    expect(read.value.nsfwAllowed).toBe(true);
  });

  it('writes the new key and a lossless legacy projection, and no stale legacy key for all', async () => {
    const { db } = await createSqlJsHarness();
    const m = manifest();
    await saveProviderSettings(m, { contentSelection: { kind: 'all' } }, { db });
    expect((await getProviderSettingsRecord(db, String(m.id)))?.settings).toEqual({
      contentSelection: { kind: 'all' },
    });

    await saveProviderSettings(
      m,
      { contentSelection: { kind: 'only', tags: ['en', 'pt-BR'] } },
      { db },
    );
    expect((await getProviderSettingsRecord(db, String(m.id)))?.settings).toEqual({
      contentSelection: { kind: 'only', tags: ['en', 'pt-BR'] },
      preferredLanguages: ['en', 'pt-BR'],
    });
  });

  it('does not persist invalid settings', async () => {
    const { db } = await createSqlJsHarness();
    const m: ProviderManifest = {
      ...manifest(),
      capabilities: { 'metadata.details': true },
      contentFlags: { nsfw: false, suggestive: false, violence: false },
    };
    const write = await saveProviderSettings(m, { nsfwAllowed: true }, { db });
    expect(write.ok).toBe(false);
    const read = await getProviderSettings(String(m.id), { db });
    expect(read.ok).toBe(true);
    if (!read.ok) {
      throw new Error('expected read.ok to be true');
    }
    expect(read.value.nsfwAllowed).toBeUndefined();
  });
});

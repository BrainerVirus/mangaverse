// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { createSqlJsHarness } from '@/data/testing';
import { upsertAppSettings } from '@/data/settings-repository';
import { getDefaultAppSettings, type ProviderSettingsValues } from '@app/shared';
import { loadProviderCallSelection } from '../provider-selection.js';

async function harnessWithAppSelection(
  selection: { kind: 'all' } | { kind: 'only'; tags: string[] },
) {
  const harness = await createSqlJsHarness();
  const result = await upsertAppSettings(harness.db, {
    ...getDefaultAppSettings(),
    contentLanguages: selection,
  });
  if (!result.ok) throw new Error(result.error.message);
  return harness;
}

describe('loadProviderCallSelection', () => {
  it('applies inherit from the app choice and narrows it to the declared languages', async () => {
    const { db } = await harnessWithAppSelection({ kind: 'only', tags: ['ja', 'fr'] });
    const selected = await loadProviderCallSelection({
      db,
      manifestLanguages: ['en', 'ja'],
      settings: { contentSelection: { kind: 'inherit' } },
    });
    expect(selected.contentSelection).toEqual({ kind: 'only', tags: ['ja'] });
    expect(selected.resolution).toMatchObject({
      source: 'app',
      languages: ['ja'],
      noMatch: false,
      available: ['en', 'ja'],
    });
  });

  it('lets an explicit provider override win over the app choice', async () => {
    const { db } = await harnessWithAppSelection({ kind: 'only', tags: ['en'] });
    const settings: ProviderSettingsValues = {
      contentSelection: { kind: 'only', tags: ['es'] },
    };
    const selected = await loadProviderCallSelection({
      db,
      manifestLanguages: ['en', 'es'],
      settings,
    });
    expect(selected.contentSelection).toEqual({ kind: 'only', tags: ['es'] });
    expect(selected.resolution.source).toBe('provider');
  });

  it('resolves all to no language filter even with declared languages', async () => {
    const { db } = await harnessWithAppSelection({ kind: 'only', tags: ['en'] });
    const selected = await loadProviderCallSelection({
      db,
      manifestLanguages: ['en', 'ja'],
      settings: { contentSelection: { kind: 'all' } },
    });
    expect(selected.contentSelection).toEqual({ kind: 'all' });
    expect(selected.resolution.languages).toBeUndefined();
  });

  it('reports a typed no-match when the explicit list has no declared overlap', async () => {
    const { db } = await harnessWithAppSelection({ kind: 'only', tags: ['en'] });
    const selected = await loadProviderCallSelection({
      db,
      manifestLanguages: ['en', 'ja'],
      settings: { contentSelection: { kind: 'only', tags: ['ko'] } },
    });
    expect(selected.resolution).toMatchObject({
      noMatch: true,
      languages: [],
      available: ['en', 'ja'],
      source: 'provider',
    });
    expect(selected.contentSelection).toEqual({ kind: 'only', tags: ['ko'] });
  });
});

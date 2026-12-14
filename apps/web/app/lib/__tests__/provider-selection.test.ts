// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { createSqlJsHarness } from '@/data/testing';
import { upsertAppSettings } from '@/data/settings-repository';
import { createMangaDexProvider, MANGADEX_MANIFEST } from '@app/extensions/mangadex';
import {
  contentLanguageAllowed,
  getDefaultAppSettings,
  validateAppSettings,
  type ProviderSettingsValues,
} from '@app/shared';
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

  async function recordingMangaDex(
    selected: Awaited<ReturnType<typeof loadProviderCallSelection>>,
  ) {
    const urls: string[] = [];
    const provider = createMangaDexProvider({
      fetchImpl: async (input) => {
        const url =
          typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
        urls.push(url);
        const body = url.includes('/manga?')
          ? { result: 'ok', response: 'collection', data: [], total: 0 }
          : { result: 'ok', response: 'collection', data: [] };
        return new Response(JSON.stringify(body), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      },
    });
    const ctx = {
      manifest: MANGADEX_MANIFEST,
      providerId: 'mangadex',
      settings: {},
      contentSelection: selected.contentSelection,
      contentSelectionResolution: selected.resolution,
    };
    return { provider, urls, ctx };
  }

  it('Given a fresh profile with no stored choice, When searching and browsing, Then no language parameter is sent', async () => {
    const { db } = await createSqlJsHarness();
    const selected = await loadProviderCallSelection({
      db,
      manifestLanguages: MANGADEX_MANIFEST.languages,
      settings: {},
    });
    expect(selected.contentSelection).toEqual({ kind: 'all' });
    expect(selected.resolution).toMatchObject({ source: 'app', noMatch: false });
    expect(selected.resolution.languages).toBeUndefined();

    const { provider, urls, ctx } = await recordingMangaDex(selected);
    await provider.search!(ctx, { query: 'test' });
    await provider.browsePopular!(ctx, { page: 1 });
    expect(urls).toHaveLength(2);
    for (const url of urls) {
      const params = new URL(url).searchParams;
      expect(params.getAll('availableTranslatedLanguage[]')).toEqual([]);
      expect(params.getAll('translatedLanguage[]')).toEqual([]);
    }
  });

  it('Given a migrated legacy preferredLanguages list, When searching and reading a feed, Then explicit params are sent', async () => {
    const { db } = await createSqlJsHarness();
    const { contentLanguages: _unset, ...base } = getDefaultAppSettings();
    const legacy = validateAppSettings({ ...base, preferredLanguages: ['en'] });
    expect(legacy.ok).toBe(true);
    if (!legacy.ok) return;
    expect(legacy.value.contentLanguages).toEqual({ kind: 'only', tags: ['en'] });
    const saved = await upsertAppSettings(db, legacy.value);
    expect(saved.ok).toBe(true);

    const selected = await loadProviderCallSelection({
      db,
      manifestLanguages: MANGADEX_MANIFEST.languages,
      settings: {},
    });
    expect(selected.contentSelection).toEqual({ kind: 'only', tags: ['en'] });
    expect(selected.resolution).toMatchObject({ languages: ['en'], source: 'app' });

    const { provider, urls, ctx } = await recordingMangaDex(selected);
    await provider.search!(ctx, { query: 'test' });
    expect(new URL(urls[0]!).searchParams.getAll('availableTranslatedLanguage[]')).toEqual(['en']);
    await provider.browsePopular!(ctx, { page: 1 });
    expect(new URL(urls[1]!).searchParams.getAll('availableTranslatedLanguage[]')).toEqual(['en']);
    await provider.getChapters!(ctx, 'manga-1' as never);
    expect(new URL(urls[2]!).searchParams.getAll('translatedLanguage[]')).toEqual(['en']);
  });
  it('Given zh-Hans selected, When MangaDex declares zh / zh-HK / zh-TW, Then resolution is an honest no-match', async () => {
    const { db } = await harnessWithAppSelection({ kind: 'only', tags: ['zh-Hans'] });
    const selected = await loadProviderCallSelection({
      db,
      manifestLanguages: MANGADEX_MANIFEST.languages,
      settings: {},
    });
    expect(selected.resolution).toMatchObject({ noMatch: true, languages: [] });
    expect(selected.resolution.available).toEqual(expect.arrayContaining(['zh', 'zh-HK', 'zh-TW']));
    expect(selected.resolution.available).not.toContain('zh-Hans');
    expect(selected.resolution.available).not.toContain('zh-Hant');
  });

  it('Given es-419 selected, When the feed returns es-la and es rows, Then only the mapped es-419 row is eligible', async () => {
    const { db } = await harnessWithAppSelection({ kind: 'only', tags: ['es-419'] });
    const selected = await loadProviderCallSelection({
      db,
      manifestLanguages: MANGADEX_MANIFEST.languages,
      settings: {},
    });
    const urls: string[] = [];
    const provider = createMangaDexProvider({
      fetchImpl: async (input) => {
        const url =
          typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
        urls.push(url);
        return new Response(
          JSON.stringify({
            data: [
              {
                id: '00000000-0000-4000-8000-000000000401',
                attributes: {
                  chapter: '1',
                  title: 'Spanish Latin America',
                  translatedLanguage: 'es-la',
                  pages: 5,
                },
              },
              {
                id: '00000000-0000-4000-8000-000000000402',
                attributes: {
                  chapter: '2',
                  title: 'Spanish Spain',
                  translatedLanguage: 'es',
                  pages: 5,
                },
              },
            ],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      },
    });
    const chapters = await provider.getChapters!(
      {
        manifest: MANGADEX_MANIFEST,
        providerId: 'mangadex',
        settings: {},
        contentSelection: selected.contentSelection,
        contentSelectionResolution: selected.resolution,
      },
      'manga-1' as never,
    );
    expect(new URL(urls[0]!).searchParams.getAll('translatedLanguage[]')).toEqual(['es-la']);
    expect(chapters.map((chapter) => chapter.language)).toEqual(['es-419', 'es']);
    const languages = selected.resolution.languages ?? [];
    expect(
      chapters
        .filter((chapter) => contentLanguageAllowed(languages, chapter.language ?? 'und'))
        .map((chapter) => chapter.title),
    ).toEqual(['Ch. 1 - Spanish Latin America']);
  });
});

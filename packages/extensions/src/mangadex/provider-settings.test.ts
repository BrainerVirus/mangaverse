import { describe, expect, it } from 'vitest';
import type { ProviderContext, RequestGate } from '@app/extensions-sdk';
import { createRequestGate } from '@app/extensions-sdk';
import type { ProviderSettingsValues } from '@app/shared';

import { mangadexCanonicalLanguage, mangadexWireLanguage } from './language-aliases.js';

import { MANGADEX_MANIFEST } from './manifest.js';
import { providerDetailsToMangaIdentity, providerItemToMangaIdentity } from './identity-mapping.js';
import { createMangaDexProvider } from './provider.js';
import { createFixtureFetch } from './testing/fixture-fetch.js';

const baseCtx: ProviderContext = { manifest: MANGADEX_MANIFEST, providerId: 'mangadex' };

function ctxWith(settings: ProviderSettingsValues): ProviderContext {
  return { ...baseCtx, settings };
}

function recordingProvider(gate?: RequestGate, gateway = false) {
  const urls: string[] = [];
  const fixture = createFixtureFetch();
  const provider = createMangaDexProvider({
    gateway,
    fetchImpl: async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      urls.push(url);
      return fixture(input, init);
    },
    ...(gate !== undefined ? { gate } : {}),
  });
  return {
    provider,
    urls,
    lastParams: () => new URL(urls[urls.length - 1] ?? 'https://invalid.test').searchParams,
  };
}

describe('MangaDex provider settings', () => {
  it('Given base languages, When browsing and reading, Then all declared variants are requested once', async () => {
    const { provider, lastParams } = recordingProvider();
    const ctx = ctxWith({ contentSelection: { kind: 'only', tags: ['es', 'es-419', 'pt', 'zh'] } });
    const expected = ['es', 'es-la', 'pt', 'pt-br', 'zh', 'zh-hk', 'zh-tw'];
    await provider.browsePopular!(ctx, {});
    expect(lastParams().getAll('availableTranslatedLanguage[]')).toEqual(expected);
    expect(lastParams().get('hasAvailableChapters')).toBe('true');
    await provider.getChapters!(ctx, 'manga-1' as never);
    expect(lastParams().getAll('translatedLanguage[]')).toEqual(expected);
    expect(lastParams().has('hasAvailableChapters')).toBe(false);
  });

  it('Given Spanish selection, When search and details map, Then localized title and description win with stable manga ids', async () => {
    const id = '00000000-0000-4000-8000-000000000901';
    const fetchImpl: typeof globalThis.fetch = async (input) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      const entity = {
        id,
        type: 'manga',
        attributes: {
          title: { 'ja-ro': 'Romaji' },
          altTitles: [{ 'es-la': 'Latino' }],
          description: { en: 'English', 'es-la': 'Historia' },
          contentRating: 'safe',
        },
      };
      const body = url.includes(`/manga/${id}?`)
        ? { result: 'ok', response: 'entity', data: entity }
        : { result: 'ok', response: 'collection', data: [entity], total: 1 };
      return new Response(JSON.stringify(body), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    };
    const provider = createMangaDexProvider({ fetchImpl });
    const ctx = ctxWith({ contentSelection: { kind: 'only', tags: ['es'] } });
    const search = await provider.search!(ctx, { query: 'x' });
    expect(search.items[0]).toMatchObject({ providerMangaId: id, title: 'Latino' });
    const searchIdentity = providerItemToMangaIdentity(search.items[0]!);
    expect(searchIdentity.canonicalTitle).toBe('Latino');
    expect(String(searchIdentity.id)).toBe(`dev-md-${id}`);

    const details = await provider.getDetails!(ctx, search.items[0]!.providerMangaId);
    expect(details).toMatchObject({
      providerMangaId: id,
      titles: [{ value: 'Latino' }, { value: 'Romaji' }],
      description: 'Historia',
    });
    const detailIdentity = providerDetailsToMangaIdentity(id, details);
    expect(detailIdentity.canonicalTitle).toBe('Latino');
    expect(detailIdentity.description).toBe('Historia');
    expect(String(detailIdentity.id)).toBe(`dev-md-${id}`);
  });

  it('Given Spanish, When searching, Then only direct requests require available chapters', async () => {
    for (const gateway of [true, false]) {
      const { provider, lastParams } = recordingProvider(undefined, gateway);
      await provider.search!(ctxWith({ contentSelection: { kind: 'only', tags: ['es'] } }), {
        query: 'test',
      });
      expect(lastParams().getAll('availableTranslatedLanguage[]')).toEqual(['es', 'es-la']);
      expect(lastParams().get('hasAvailableChapters')).toBe(gateway ? null : 'true');
    }
  });

  it('Given Spanish is curated, When browsing Spanish webtoons, Then Long Strip and Spanish wire languages are requested without duplicate tags', async () => {
    const { provider, lastParams } = recordingProvider();
    await provider.browseSpanishWebtoons!(
      ctxWith({ contentSelection: { kind: 'only', tags: ['es'] } }),
      { page: 1, limit: 16 },
    );
    expect(lastParams().getAll('availableTranslatedLanguage[]')).toEqual(['es', 'es-la']);
    expect(lastParams().getAll('includedTags[]')).toEqual(['3e2b8dae-350e-4ab8-a8ce-016e844b9f0d']);
    expect(lastParams().get('order[followedCount]')).toBe('desc');
    expect(lastParams().get('hasAvailableChapters')).toBe('true');

    await provider.browseNewSpanishWebtoons!(
      ctxWith({
        contentSelection: { kind: 'only', tags: ['es-419'] },
        includedTags: ['3e2b8dae-350e-4ab8-a8ce-016e844b9f0d', 'tag-a'],
      }),
      { page: 1 },
    );
    expect(lastParams().getAll('availableTranslatedLanguage[]')).toEqual(['es-la']);
    expect(lastParams().getAll('includedTags[]')).toEqual([
      '3e2b8dae-350e-4ab8-a8ce-016e844b9f0d',
      'tag-a',
    ]);
    expect(lastParams().get('order[createdAt]')).toBe('desc');
  });

  it('Given all or no selection, When browsing Spanish webtoons, Then both Spanish wire languages are requested', async () => {
    const { provider, lastParams } = recordingProvider();
    await provider.browseSpanishWebtoons!(ctxWith({ contentSelection: { kind: 'all' } }), {});
    expect(lastParams().getAll('availableTranslatedLanguage[]')).toEqual(['es', 'es-la']);
    await provider.browseSpanishWebtoons!(baseCtx, {});
    expect(lastParams().getAll('availableTranslatedLanguage[]')).toEqual(['es', 'es-la']);
  });

  it('Given a non-Spanish selection, When browsing Spanish webtoons, Then no request leaves the device', async () => {
    const { provider, urls } = recordingProvider();
    await expect(
      provider.browseSpanishWebtoons!(
        ctxWith({ contentSelection: { kind: 'only', tags: ['en'] } }),
        { page: 1 },
      ),
    ).resolves.toEqual({ items: [], hasMore: false });
    expect(urls).toEqual([]);
  });

  it('Given a gateway request for Spanish webtoons, When browsing, Then the ungranted chapters flag is omitted', async () => {
    const { provider, lastParams } = recordingProvider(undefined, true);
    await provider.browseSpanishWebtoons!(
      ctxWith({ contentSelection: { kind: 'only', tags: ['es'] } }),
      { page: 1 },
    );
    expect(lastParams().getAll('availableTranslatedLanguage[]')).toEqual(['es', 'es-la']);
    expect(lastParams().getAll('includedTags[]')).toEqual(['3e2b8dae-350e-4ab8-a8ce-016e844b9f0d']);
    expect(lastParams().has('hasAvailableChapters')).toBe(false);
  });

  it('Given no settings, When searching, Then safe and suggestive ratings are requested', async () => {
    const { provider, lastParams } = recordingProvider();
    await provider.search!(baseCtx, { query: 'test' });
    expect(lastParams().getAll('contentRating[]')).toEqual(['safe', 'suggestive']);
    expect(lastParams().getAll('availableTranslatedLanguage[]')).toEqual([]);
  });

  it('Given an only selection, When searching, Then it filters available translations', async () => {
    const { provider, lastParams } = recordingProvider();
    await provider.search!(ctxWith({ contentSelection: { kind: 'only', tags: ['en', 'ja'] } }), {
      query: 'test',
    });
    expect(lastParams().getAll('availableTranslatedLanguage[]')).toEqual(['en', 'ja']);
  });

  it('Given all languages, When searching, Then no translation filter is sent', async () => {
    const { provider, lastParams } = recordingProvider();
    await provider.search!(ctxWith({ contentSelection: { kind: 'all' } }), { query: 'test' });
    expect(lastParams().getAll('availableTranslatedLanguage[]')).toEqual([]);
  });

  it('Given no settings, When reading a feed, Then English chapters are requested', async () => {
    const { provider, lastParams } = recordingProvider();
    await provider.getChapters!(baseCtx, 'manga-1' as never);
    expect(lastParams().getAll('translatedLanguage[]')).toEqual(['en']);
  });

  it('Given an only selection, When reading a feed, Then those languages are requested', async () => {
    const { provider, lastParams } = recordingProvider();
    await provider.getChapters!(
      ctxWith({ contentSelection: { kind: 'only', tags: ['ja', 'ko'] } }),
      'manga-1' as never,
    );
    expect(lastParams().getAll('translatedLanguage[]')).toEqual(['ja', 'ko']);
  });

  it('Given all languages, When reading a feed, Then the full feed is requested', async () => {
    const { provider, lastParams } = recordingProvider();
    await provider.getChapters!(ctxWith({ contentSelection: { kind: 'all' } }), 'manga-1' as never);
    expect(lastParams().getAll('translatedLanguage[]')).toEqual([]);
  });

  it('Given a resolved inherit selection, When reading a feed and searching, Then the app choice applies', async () => {
    const { provider, lastParams, urls } = recordingProvider();
    const resolved = {
      ...baseCtx,
      settings: { contentSelection: { kind: 'inherit' } } as ProviderSettingsValues,
      contentSelection: { kind: 'only', tags: ['ja'] } as const,
      contentSelectionResolution: {
        selection: { kind: 'only', tags: ['ja', 'ko'] } as const,
        source: 'app' as const,
        languages: ['ja'],
        noMatch: false,
        available: ['en', 'ja'],
      },
    };
    await provider.getChapters!(resolved, 'manga-1' as never);
    expect(lastParams().getAll('translatedLanguage[]')).toEqual(['ja']);
    await provider.search!(resolved, { query: 'test' });
    expect(urls[urls.length - 1]).toContain('/manga?');
    expect(lastParams().getAll('availableTranslatedLanguage[]')).toEqual(['ja']);
  });

  it('Given canonical es-419, pt-BR, zh-HK and zh-TW, When searching and reading a feed, Then MangaDex wire aliases are sent', async () => {
    const { provider, lastParams } = recordingProvider();
    const tags = ['es-419', 'pt-BR', 'zh-HK', 'zh-TW'] as const;
    const resolved = {
      ...baseCtx,
      contentSelection: { kind: 'only', tags } as const,
      contentSelectionResolution: {
        selection: { kind: 'only', tags } as const,
        source: 'provider' as const,
        languages: tags,
        noMatch: false,
        available: tags,
      },
    };
    await provider.search!(resolved, { query: 'test' });
    expect(lastParams().getAll('availableTranslatedLanguage[]')).toEqual([
      'es-la',
      'pt-br',
      'zh-hk',
      'zh-tw',
    ]);
    await provider.getChapters!(resolved, 'manga-1' as never);
    expect(lastParams().getAll('translatedLanguage[]')).toEqual([
      'es-la',
      'pt-br',
      'zh-hk',
      'zh-tw',
    ]);
  });

  it('Given every declared language, When converted to its wire form, Then it matches the API validation pattern and round-trips', () => {
    const pattern = /^[a-z]{2}(-[a-z]{2})?$/;
    for (const canonical of MANGADEX_MANIFEST.languages) {
      const wire = mangadexWireLanguage(canonical);
      expect(wire).toMatch(pattern);
      expect(mangadexCanonicalLanguage(wire)).toBe(canonical);
    }
  });

  it('Given a resolved all selection, When reading a feed, Then no language parameter is sent', async () => {
    const { provider, lastParams } = recordingProvider();
    const resolved = {
      ...baseCtx,
      settings: { contentSelection: { kind: 'inherit' } } as ProviderSettingsValues,
      contentSelection: { kind: 'all' } as const,
      contentSelectionResolution: {
        selection: { kind: 'all' } as const,
        source: 'app' as const,
        languages: undefined,
        noMatch: false,
        available: ['en', 'ja'],
      },
    };
    await provider.getChapters!(resolved, 'manga-1' as never);
    expect(lastParams().getAll('translatedLanguage[]')).toEqual([]);
  });

  it('Given a typed no-match, When a language-dependent call runs, Then it refuses before fetching', async () => {
    const { provider, urls } = recordingProvider();
    const noMatch = {
      ...baseCtx,
      contentSelection: { kind: 'only', tags: ['haw'] } as const,
      contentSelectionResolution: {
        selection: { kind: 'only', tags: ['haw'] } as const,
        source: 'app' as const,
        languages: [],
        noMatch: true,
        available: ['en', 'ja'],
      },
    };
    await expect(provider.getChapters!(noMatch, 'manga-1' as never)).rejects.toMatchObject({
      code: 'provider.content.no_match',
      details: { available: 'en,ja' },
    });
    await expect(provider.search!(noMatch, { query: 'test' })).rejects.toMatchObject({
      code: 'provider.content.no_match',
    });
    expect(urls).toEqual([]);
  });

  it('Given a resolved selection, When pages are requested for a bookmarked chapter, Then the call still runs', async () => {
    const { provider, urls } = recordingProvider();
    const noMatch = {
      ...baseCtx,
      contentSelectionResolution: {
        selection: { kind: 'only', tags: ['haw'] } as const,
        source: 'app' as const,
        languages: [],
        noMatch: true,
        available: ['en', 'ja'],
      },
    };
    await provider.getPages!(noMatch, 'manga-1' as never, 'c7649b69-6d7a-466c-a428-ab9b086ebe35');
    expect(urls.some((url) => url.includes('/at-home/server/'))).toBe(true);
  });

  it('Given NSFW allowed, When searching, Then every MangaDex rating is requested', async () => {
    const { provider, lastParams } = recordingProvider();
    await provider.search!(ctxWith({ nsfwAllowed: true }), { query: 'test' });
    expect(lastParams().getAll('contentRating[]')).toEqual([
      'safe',
      'suggestive',
      'erotica',
      'pornographic',
    ]);
  });

  it('Given content rating filters, When searching, Then they override the NSFW flag', async () => {
    const { provider, lastParams } = recordingProvider();
    await provider.search!(
      ctxWith({ nsfwAllowed: true, contentRatingFilters: ['safe', 'explicit'] }),
      {
        query: 'test',
      },
    );
    expect(lastParams().getAll('contentRating[]')).toEqual(['safe', 'pornographic']);
  });

  it('Given tag filters, When searching, Then both tag lists are forwarded', async () => {
    const { provider, lastParams } = recordingProvider();
    await provider.search!(ctxWith({ includedTags: ['tag-a'], excludedTags: ['tag-b'] }), {
      query: 'test',
    });
    expect(lastParams().getAll('includedTags[]')).toEqual(['tag-a']);
    expect(lastParams().getAll('excludedTags[]')).toEqual(['tag-b']);
  });

  it('Given a default sort, When browsing latest and popular, Then each keeps its own order', async () => {
    const { provider, lastParams } = recordingProvider();
    await provider.browseLatest!(ctxWith({ defaultSort: 'popular' }), { page: 1 });
    expect(lastParams().get('order[latestUploadedChapter]')).toBe('desc');
    expect(lastParams().get('order[followedCount]')).toBeNull();
    await provider.browsePopular!(ctxWith({ defaultSort: 'latest' }), { page: 1 });
    expect(lastParams().get('order[followedCount]')).toBe('desc');
    expect(lastParams().get('order[latestUploadedChapter]')).toBeNull();
  });

  it('Given trending, recent and top-rated browse, Then each sends its own order', async () => {
    const { provider, lastParams } = recordingProvider();

    await provider.browseTrending!(baseCtx, { page: 1, limit: 6 });
    expect(lastParams().get('order[followedCount]')).toBe('desc');
    const since = lastParams().get('createdAtSince');
    expect(since).toMatch(/^\d{4}-\d{2}-\d{2}T00:00:00$/);
    const ageMs = Date.now() - Date.parse(`${since!}Z`);
    expect(ageMs).toBeGreaterThanOrEqual(30 * 24 * 60 * 60 * 1000);
    expect(ageMs).toBeLessThan(31 * 24 * 60 * 60 * 1000);

    await provider.browseRecent!(baseCtx, { page: 1, limit: 6 });
    expect(lastParams().get('order[createdAt]')).toBe('desc');

    await provider.browseTopRated!(baseCtx, { page: 1, limit: 6 });
    expect(lastParams().get('order[rating]')).toBe('desc');
  });

  it('Given a large catalog, When browsing the last full window, Then pagination stops before 10000', async () => {
    const entity = { id: 'x', attributes: { title: { en: 'Title' } } };
    const collection = (total: number) =>
      JSON.stringify({
        result: 'ok',
        response: 'collection',
        data: Array.from({ length: 24 }, (_, index) => ({
          ...entity,
          id: `00000000-0000-4000-8000-${String(index + 1).padStart(12, '0')}`,
        })),
        total,
      });
    const provider = createMangaDexProvider({
      fetchImpl: async () => new Response(collection(95_000)),
    });
    // Page 416 → offset 9960; the next page would ask for 9984+24 = 10008 > 10000.
    const lastFullWindow = await provider.browsePopular!(baseCtx, { page: 416 });
    expect(lastFullWindow.hasMore).toBe(false);
    // Page 415 → offset 9936; the next page (9960+24) is still inside the window.
    const stillMore = await provider.browsePopular!(baseCtx, { page: 415 });
    expect(stillMore.hasMore).toBe(true);
  });

  it('Given a default sort, When searching, Then search ordering follows it', async () => {
    const { provider, lastParams } = recordingProvider();
    await provider.search!(ctxWith({ defaultSort: 'popular' }), { query: 'test' });
    expect(lastParams().get('order[followedCount]')).toBe('desc');
    expect(lastParams().get('order[latestUploadedChapter]')).toBeNull();
  });

  it('Given a rate limit override of zero, When a request starts, Then it is rejected before fetching', async () => {
    const gate = createRequestGate({ defaultRequestsPerMinute: 40 });
    const { provider, urls } = recordingProvider(gate);
    await expect(
      provider.search!(ctxWith({ rateLimitOverrideRpm: 0 }), { query: 'test' }),
    ).rejects.toMatchObject({ code: 'extensions.sdk.ratelimit.blocked' });
    expect(urls).toEqual([]);
  });

  it('Given a rate limit override, When it is lower than the default, Then the gate applies it', async () => {
    let nowMs = 0;
    const delays: number[] = [];
    const gate = createRequestGate({
      defaultRequestsPerMinute: 40,
      now: () => nowMs,
      sleep: async (delayMs) => {
        delays.push(delayMs);
        nowMs += delayMs;
      },
    });
    const { provider, urls } = recordingProvider(gate);
    const ctx = ctxWith({ rateLimitOverrideRpm: 2 });

    await provider.search!(ctx, { query: 'first' });
    await provider.search!(ctx, { query: 'second' });
    await provider.search!(ctx, { query: 'third' });

    expect(delays).toHaveLength(1);
    expect(delays[0]).toBeGreaterThan(0);
    expect(urls).toHaveLength(3);
  });
});

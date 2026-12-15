import { describe, expect, it } from 'vitest';
import { toProviderMangaId } from '@app/shared';
import type { ProviderContext } from '@app/extensions-sdk';

import { MANGADEX_MANIFEST } from './manifest.js';
import { createMangaDexProvider } from './provider.js';
import {
  buildMangaDetailData,
  providerChapterToChapter,
  providerDetailsToMangaIdentity,
  providerItemToMangaIdentity,
} from './identity-mapping.js';
import { parseCollectionResponse, parseDetailResponse, parseFeedResponse } from './schemas.js';
import { loadFixtureJson } from './testing/load-fixture.js';
import { createFixtureFetch } from './testing/fixture-fetch.js';

const MANGA_ID = 'dc332d04-d3b0-413c-a767-70f5e451b031';

describe('MangaDex mapping optional-field edges', () => {
  it('omits absent optional fields across item, details and chapter mappings', () => {
    const item = providerItemToMangaIdentity({
      providerMangaId: toProviderMangaId(MANGA_ID),
      title: 'Title',
    });
    expect(item.coverImageUrl).toBeUndefined();

    const identity = providerDetailsToMangaIdentity(MANGA_ID, {
      providerMangaId: toProviderMangaId(MANGA_ID),
      titles: [{ value: 'Only' }, { value: 'No locale' }],
    } as never);
    expect(identity.canonicalTitle).toBe('Only');
    expect(identity.alternativeTitles).toEqual([{ value: 'No locale' }]);
    expect(identity.tags).toEqual([]);
    expect(identity.description).toBeUndefined();
    expect(identity.coverImageUrl).toBeUndefined();

    const untitled = providerDetailsToMangaIdentity(MANGA_ID, {
      providerMangaId: toProviderMangaId(MANGA_ID),
      titles: [],
      tags: [],
      description: 'desc',
      coverUrl: 'https://img.example/c.jpg',
      contentRating: 'safe',
    } as never);
    expect(untitled.canonicalTitle).toBe('Untitled');
    expect(untitled.description).toBe('desc');
    expect(untitled.coverImageUrl).toBe('https://img.example/c.jpg');
    expect(untitled.contentRating).toBe('safe');

    const chapter = providerChapterToChapter(MANGA_ID, {
      id: 'ch',
      title: 'T',
      index: 1,
      volume: '2',
      releaseId: 'rel',
      language: 'es-la',
    });
    expect(chapter.volume).toBe('2');
    expect(chapter.releaseId).toBe('rel');
    expect(chapter.language).toBe('es-LA');

    const bareChapter = providerChapterToChapter(MANGA_ID, {
      id: 'ch',
      title: 'T',
      index: 2,
    });
    expect(bareChapter.volume).toBeUndefined();
    expect(bareChapter.publishedAt).toBeUndefined();
    expect(bareChapter.releaseId).toBe('ch');

    const detail = buildMangaDetailData(
      MANGA_ID,
      {
        providerMangaId: toProviderMangaId(MANGA_ID),
        titles: [{ value: 'Only', locale: 'en' }],
        tags: [],
      } as never,
      [],
    );
    expect(detail.continueChapterId).toBeUndefined();
  });
});

describe('MangaDex schema edge branches', () => {
  it('defaults absent tag names and empty/null descriptions, and filters map entries', () => {
    const collection = parseCollectionResponse(
      {
        data: [
          {
            id: 'a',
            attributes: {
              title: { en: 'Title', fr: 1 },
              description: null,
              tags: [{}, { attributes: {} }, { attributes: { name: { en: 'Tag', fr: 2 } } }],
            },
          },
          {
            id: 'b',
            attributes: { title: { en: 'Second' }, description: '' },
          },
          {
            id: 'c',
            attributes: { title: { en: 'Third' }, description: { en: 'Desc', fr: 1 } },
          },
        ],
        total: 'not-a-number',
      },
      '/manga',
    );
    expect(collection.total).toBeUndefined();
    expect(collection.entities[0]?.attributes.title).toEqual({ en: 'Title' });
    expect(collection.entities[0]?.attributes.description).toBeUndefined();
    expect(collection.entities[0]?.attributes.tags).toEqual([
      {},
      {},
      { attributes: { name: { en: 'Tag' } } },
    ]);
    expect(collection.entities[1]?.attributes.description).toBeUndefined();
    expect(collection.entities[2]?.attributes.description).toEqual({ en: 'Desc' });
  });

  it('coerces non-string chapter attributes and non-number page counts', () => {
    const feed = parseFeedResponse(
      {
        data: [
          {
            id: 'ch',
            attributes: {
              chapter: 5,
              title: null,
              volume: 2,
              translatedLanguage: '',
              publishAt: 0,
              pages: 'ten',
            },
          },
        ],
      },
      '/manga/{id}/feed',
    );
    expect(feed.chapters[0]?.attributes).toEqual({
      chapter: null,
      title: null,
      volume: null,
    });
  });

  it('reports root-level schema errors with the message alone', () => {
    expect(() => parseCollectionResponse(null, '/manga')).toThrowError(
      expect.objectContaining({ code: 'extensions.mangadex.payload_invalid' }),
    );
    expect(() => parseDetailResponse({}, '/manga/{id}')).toThrowError(
      expect.objectContaining({ code: 'extensions.mangadex.payload_invalid' }),
    );
    expect(() => parseFeedResponse({}, '/manga/{id}/feed')).toThrowError(
      expect.objectContaining({ code: 'extensions.mangadex.payload_invalid' }),
    );
  });

  it('serves fixture inputs from string, URL and Request objects and 404s unknown paths', async () => {
    const fetchImpl = createFixtureFetch();
    const direct = await fetchImpl('https://api.mangadex.org/manga?limit=1');
    expect(direct.status).toBe(200);
    const urlInput = await fetchImpl(new URL('https://api.mangadex.org/manga?limit=1'));
    expect(urlInput.status).toBe(200);
    const requestInput = await fetchImpl(new Request('https://api.mangadex.org/manga?limit=1'));
    expect(requestInput.status).toBe(200);
    const missing = await fetchImpl('https://api.mangadex.org/unknown');
    expect(missing.status).toBe(404);
    expect(await missing.text()).toBe('fixture not found');
  });
});

const ctx: ProviderContext = { manifest: MANGADEX_MANIFEST, providerId: 'mangadex' };

function wrapsSearchResponse(body: unknown) {
  return async () =>
    new Response(JSON.stringify(body), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
}

describe('MangaDex provider selection and pagination edges', () => {
  it('derives language selections from direct selection, resolution and settings', async () => {
    const seen: string[] = [];
    const provider = createMangaDexProvider({
      fetchImpl: async (input) => {
        const url =
          typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
        seen.push(url);
        return createFixtureFetch()(input);
      },
    });
    const searchWith = async (overrides: Partial<ProviderContext>) => {
      await provider.search!({ ...ctx, ...overrides }, { query: 'q' });
    };
    await searchWith({ contentSelection: { kind: 'only', tags: ['ja'] } });
    expect(new URL(seen.at(-1)!).searchParams.getAll('availableTranslatedLanguage[]')).toEqual([
      'ja',
    ]);
    await searchWith({
      contentSelectionResolution: {
        selection: { kind: 'all' },
        source: 'app',
        languages: undefined,
        noMatch: false,
        available: ['en'],
      },
    });
    expect(new URL(seen.at(-1)!).searchParams.getAll('availableTranslatedLanguage[]')).toEqual([]);
    await searchWith({
      contentSelectionResolution: {
        selection: { kind: 'only', tags: ['ko'] },
        source: 'app',
        languages: ['ko'],
        noMatch: false,
        available: ['en', 'ko'],
      },
    });
    await searchWith({ settings: { contentSelection: { kind: 'only', tags: ['fr'] } } });
    expect(new URL(seen.at(-1)!).searchParams.getAll('availableTranslatedLanguage[]')).toEqual([
      'fr',
    ]);
    await searchWith({ settings: { contentSelection: { kind: 'all' } } });
    expect(new URL(seen.at(-1)!).searchParams.getAll('availableTranslatedLanguage[]')).toEqual([]);
    await searchWith({ settings: { contentSelection: { kind: 'inherit' } } });
    expect(new URL(seen.at(-1)!).searchParams.getAll('availableTranslatedLanguage[]')).toEqual([]);
  });

  it('computes hasMore with and without a source total and forwards context options', async () => {
    const fixture = loadFixtureJson('search.json') as {
      data: readonly unknown[];
      total?: number;
    };
    const bodyWithoutTotal = { data: fixture.data };
    const first = createMangaDexProvider({ fetchImpl: wrapsSearchResponse(bodyWithoutTotal) });
    const controller = new AbortController();
    const withTotalUndefined = await first.search!(
      { ...ctx, signal: controller.signal, timeoutMs: 1_000, maxGateWaitMs: 50 },
      { query: 'q', page: 1, limit: 1 },
    );
    expect(withTotalUndefined.hasMore).toBe(true);

    const withTotalOne = await createMangaDexProvider({
      fetchImpl: wrapsSearchResponse({ ...bodyWithoutTotal, total: 1 }),
    }).search!(ctx, { query: 'q', page: 1, limit: 1 });
    expect(withTotalOne.hasMore).toBe(false);
  });

  it('supports browseLatest and browsePopular with optional page and limit', async () => {
    const urls: string[] = [];
    const fetchImpl = createFixtureFetch();
    const provider = createMangaDexProvider({
      fetchImpl: async (input, init) => {
        urls.push(
          typeof input === 'string' ? input : input instanceof URL ? input.href : input.url,
        );
        return fetchImpl(input, init);
      },
    });
    await provider.browseLatest!({ ...ctx, timeoutMs: 1_000 }, { limit: 5 });
    expect(urls.at(-1)).toContain('order%5BlatestUploadedChapter%5D=desc');
    await provider.browsePopular!({ ...ctx, maxGateWaitMs: 10 }, { page: 2, limit: 5 });
    expect(urls.at(-1)).toContain('offset=5');
    await provider.browsePopular!(ctx, {});
    expect(urls.at(-1)).toContain('order%5BfollowedCount%5D=desc');
    expect(urls.at(-1)).toContain('offset=0');
  });

  it('maps details and pages through the public contract with context settings', async () => {
    const provider = createMangaDexProvider({ fetchImpl: createFixtureFetch() });
    const detail = await provider.getDetails!(
      { ...ctx, settings: { rateLimitOverrideRpm: 20, defaultSort: 'latest' } },
      toProviderMangaId(MANGA_ID),
    );
    expect(detail.providerMangaId).toBeDefined();
    const pages = await provider.getPages!(
      { ...ctx, timeoutMs: 2_000, maxGateWaitMs: 50 },
      toProviderMangaId(MANGA_ID),
      'c7649b69-6d7a-466c-a428-ab9b086ebe35',
    );
    expect(pages.length).toBeGreaterThan(0);
  });
});

import { describe, expect, it } from 'vitest';
import { toProviderMangaId } from '@app/shared';

import { MANGADEX_MANIFEST } from './manifest.js';
import { createMangaDexProvider } from './provider.js';

const ctx = { manifest: MANGADEX_MANIFEST, providerId: 'mangadex' };

function answering(body: unknown, gateway = false) {
  const urls: URL[] = [];
  const provider = createMangaDexProvider({
    gateway,
    fetchImpl: async (input) => {
      urls.push(new URL(input instanceof Request ? input.url : input));
      return Response.json(body);
    },
  });
  return { provider, urls };
}

const title = (id: string, status: string) => ({
  id,
  attributes: { title: { en: id }, status },
  relationships: [],
});

const chapter = (mangaId: string, number: string | null) => ({
  attributes: { chapter: number },
  relationships: [
    { type: 'scanlation_group', id: 'group' },
    { type: 'manga', id: mangaId },
  ],
});

describe('MangaDex numbers beside its lists', () => {
  it('Given a page of titles, Then one request asks for all their scores and followers, in a stable order', async () => {
    const { provider, urls } = answering({
      statistics: {
        a: { rating: { average: 9, bayesian: 8.71 }, follows: 98_700 },
        unrated: { rating: { average: null, bayesian: 6.9 }, follows: 12 },
        ignored: { rating: { average: null, bayesian: 6.9 }, follows: 0 },
        bare: {},
      },
    });
    const numbers = await provider.getCommunityNumbers!(
      ctx,
      ['unrated', 'a', 'bare', 'a'].map(toProviderMangaId),
    );
    expect(urls).toHaveLength(1);
    expect(urls[0]!.pathname).toBe('/statistics/manga');
    expect(urls[0]!.searchParams.getAll('manga[]')).toEqual(['a', 'bare', 'unrated']);
    expect(Object.fromEntries(numbers)).toEqual({
      a: { score: 8.71, followers: 98_700 },
      unrated: { followers: 12 },
    });
  });

  it('Given an answer of another shape, Then the scores fail instead of reading as "none"', async () => {
    const { provider } = answering({ result: 'ok' });
    await expect(
      provider.getCommunityNumbers!(ctx, [toProviderMangaId('a')]),
    ).rejects.toMatchObject({ code: 'extensions.mangadex.payload_invalid' });
  });

  it('Given the newest chapters, Then each title has its highest number and counts each number once', async () => {
    const { provider, urls } = answering({
      data: [
        chapter('a', '9'),
        chapter('a', '10'),
        chapter('a', '10'),
        chapter('b', '22.5'),
        chapter('one-shot', null),
      ],
    });
    const news = await provider.getChapterNews!(ctx);
    expect(urls).toHaveLength(1);
    expect(urls[0]!.searchParams.get('order[readableAt]')).toBe('desc');
    expect(Object.fromEntries(news)).toEqual({
      a: { chapter: '10', newChapters: 2 },
      b: { chapter: '22.5', newChapters: 1 },
    });
  });

  it('Given finished titles, Then the source filters them, and behind the gateway the provider does', async () => {
    const body = {
      data: [title('done', 'completed'), title('running', 'ongoing')],
      total: 500,
    };
    const direct = answering(body);
    await direct.provider.browseFinished!(ctx, { page: 1, limit: 8 });
    expect(direct.urls[0]!.searchParams.getAll('status[]')).toEqual(['completed']);
    expect(direct.urls[0]!.searchParams.get('limit')).toBe('8');

    const web = answering(body, true);
    const result = await web.provider.browseFinished!(ctx, { page: 2, limit: 8 });
    expect(web.urls[0]!.searchParams.has('status[]')).toBe(false);
    expect(web.urls[0]!.searchParams.get('offset')).toBe('100');
    expect(result.items.map((item) => item.title)).toEqual(['done']);
  });

  it('Given a genre, Then its tag joins the reader’s own tags', async () => {
    const { provider, urls } = answering({ data: [], total: 0 });
    await provider.browseGenre!(
      { ...ctx, settings: { includedTags: ['mine'] } },
      { tagId: 'romance' },
    );
    expect(urls[0]!.searchParams.getAll('includedTags[]')).toEqual(['mine', 'romance']);
  });
});

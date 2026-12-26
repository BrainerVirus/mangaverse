import { describe, expect, it } from 'vitest';

import { runRecipeOperation } from './engine';
import { createStubRequest, loadJson, loadText } from './__tests__/support';

const MANGADEX_ID = 'dc332d04-d3b0-413c-a767-70f5e451b031';
const MANGADEX_CHAPTER_ID = 'c7649b69-6d7a-466c-a428-ab9b086ebe35';

function mangadexHandler(url: string) {
  const path = new URL(url).pathname;
  if (path.startsWith('/at-home/server/')) {
    return { body: loadText('../fixtures/mangadex/at-home.json') };
  }
  if (path.endsWith('/feed')) return { body: loadText('../fixtures/mangadex/feed.json') };
  if (path.startsWith('/manga/')) return { body: loadText('../fixtures/mangadex/detail.json') };
  if (path === '/manga') return { body: loadText('../fixtures/mangadex/search.json') };
  return undefined;
}

function comickHandler(url: string) {
  const path = new URL(url).pathname;
  if (path === '/v1.0/search') return { body: loadText('../fixtures/comick/search.json') };
  if (path.endsWith('/chapters')) return { body: loadText('../fixtures/comick/chapters.json') };
  if (path.startsWith('/comic/') && path.includes('/chapter/')) {
    return { body: loadText('../fixtures/comick/pages.json') };
  }
  if (path.startsWith('/comic/')) return { body: loadText('../fixtures/comick/detail.json') };
  return undefined;
}

function htmlHandler() {
  return { body: loadText('../fixtures/html/catalog.html') };
}

describe('MangaDex recipe contract', () => {
  const recipe = loadJson('../examples/mangadex.recipe.json');
  const stub = createStubRequest(mangadexHandler);

  it('maps search', async () => {
    const result = await runRecipeOperation(
      recipe,
      'search',
      { query: '', limit: 20, page: 1 },
      {
        request: stub.request,
      },
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.hasMore).toBe(false);
    expect(result.value.items).toHaveLength(1);
    expect(result.value.items[0]).toEqual({
      providerMangaId: MANGADEX_ID,
      title: 'Kuro no Shoukanshi',
    });
    expect(stub.calls[0]?.url).toContain('offset=0');
    expect(stub.calls[0]?.url).toContain('title=');
  });

  it('maps detail', async () => {
    const result = await runRecipeOperation(
      recipe,
      'detail',
      { mangaId: MANGADEX_ID },
      {
        request: stub.request,
      },
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.providerMangaId).toBe(MANGADEX_ID);
    expect(result.value.titles[0]?.value).toBe('Kuro no Shoukanshi');
    expect(result.value.description).toContain('If you truly want to get stronger');
    expect(result.value.contentRating).toBe('suggestive');
    expect(result.value.tags?.map((tag) => tag.label)).toContain('Reincarnation');
  });

  it('maps chapters by release, keeping same-number releases', async () => {
    const result = await runRecipeOperation(
      recipe,
      'chapters',
      { mangaId: MANGADEX_ID },
      {
        request: stub.request,
      },
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    // Both entries share chapter 1; one has 0 pages but the recipe maps data,
    // and S8 identity keeps them: the number is display order, not identity.
    expect(result.value).toEqual([
      {
        id: '50164f0f-49e2-42d2-a677-981a3b71f4ef',
        releaseId: '50164f0f-49e2-42d2-a677-981a3b71f4ef',
        language: 'en',
        title: 'Summoner',
        index: 1,
        publishedAt: '2023-08-26T19:12:45.000Z',
      },
      {
        id: MANGADEX_CHAPTER_ID,
        releaseId: MANGADEX_CHAPTER_ID,
        language: 'en',
        title: 'The Summoner',
        index: 1,
        publishedAt: '2018-01-30T06:52:54.000Z',
      },
    ]);
    expect(stub.calls[0]?.url).toContain('offset=0');
  });

  it('maps pages from the at-home response', async () => {
    const result = await runRecipeOperation(
      recipe,
      'pages',
      { chapterId: MANGADEX_CHAPTER_ID },
      {
        request: stub.request,
      },
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.length).toBeGreaterThan(0);
    expect(result.value[0]?.index).toBe(0);
    expect(result.value[0]?.imageUrl).toMatch(
      /^https:\/\/[^/]+\.mangadex\.network\/data-saver\/[a-f0-9]+\/.+\.jpg$/,
    );
  });
});

describe('Comick recipe contract', () => {
  const recipe = loadJson('../examples/comick.recipe.json');
  const stub = createStubRequest(comickHandler);

  it('maps search and cover URLs', async () => {
    const result = await runRecipeOperation(
      recipe,
      'search',
      { query: '', page: 1, limit: 20 },
      {
        request: stub.request,
      },
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.hasMore).toBe(false);
    expect(result.value.items).toHaveLength(2);
    expect(result.value.items[0]).toEqual({
      providerMangaId: 'comick-solo-leveling',
      title: 'Solo Leveling',
      coverUrl: 'https://meo.comick.pictures/cover-solo-leveling.jpg',
    });
  });

  it('maps detail and dedupes tags', async () => {
    const result = await runRecipeOperation(
      recipe,
      'detail',
      { mangaId: 'comick-solo-leveling' },
      {
        request: stub.request,
      },
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.titles[0]?.value).toBe('Solo Leveling');
    expect(result.value.description).toContain('Ten years ago');
    expect(result.value.contentRating).toBe('suggestive');
    expect(result.value.coverUrl).toBe('https://meo.comick.pictures/cover-solo-leveling.jpg');
    expect(result.value.tags).toEqual([
      { id: 'action', label: 'Action' },
      { id: 'fantasy', label: 'Fantasy' },
    ]);
  });

  it('maps chapters with numbers and dates', async () => {
    const result = await runRecipeOperation(
      recipe,
      'chapters',
      { mangaId: 'comick-solo-leveling' },
      {
        request: stub.request,
      },
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value).toEqual([
      {
        id: 'comick-chapter-1',
        title: 'The Beginning',
        index: 1,
        language: 'en',
        publishedAt: '2024-01-02T03:04:05.000Z',
      },
      {
        id: 'comick-chapter-2',
        title: 'Bonus',
        index: 2.5,
        language: 'en',
        publishedAt: '2024-02-03T00:00:00.000Z',
      },
    ]);
  });

  it('maps pages', async () => {
    const result = await runRecipeOperation(
      recipe,
      'pages',
      { mangaId: 'comick-solo-leveling', chapterId: 'comick-chapter-1' },
      { request: stub.request },
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value).toEqual([
      { index: 0, imageUrl: 'https://meo.comick.pictures/page-1.jpg' },
      { index: 1, imageUrl: 'https://meo.comick.pictures/page-2.jpg' },
      { index: 2, imageUrl: 'https://meo.comick.pictures/page-3.jpg' },
    ]);
  });
});

describe('HTML fixture recipe contract', () => {
  const recipe = loadJson('../examples/html-fixture.recipe.json');
  const stub = createStubRequest(htmlHandler);

  it('maps search with CSS selection and encoded titles', async () => {
    const result = await runRecipeOperation(
      recipe,
      'search',
      { page: 1, limit: 20 },
      {
        request: stub.request,
      },
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.hasMore).toBe(false);
    expect(result.value.items).toEqual([
      {
        providerMangaId: 'fixture-one',
        title: 'One & Only',
        coverUrl: 'https://fixture.example.com/covers/one.jpg',
      },
      {
        providerMangaId: 'fixture-two',
        title: 'Second <Story>',
        coverUrl: 'https://fixture.example.com/covers/two.jpg',
      },
    ]);
  });

  it('maps detail with strip-html and trim', async () => {
    const result = await runRecipeOperation(
      recipe,
      'detail',
      { mangaId: 'fixture-one' },
      {
        request: stub.request,
      },
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value).toEqual({
      providerMangaId: 'fixture-one',
      titles: [{ value: 'One & Only' }],
      description: 'Hello world & friends.',
      coverUrl: 'https://fixture.example.com/covers/one.jpg',
      contentRating: 'suggestive',
    });
  });

  it('maps chapters with numbers and dates', async () => {
    const result = await runRecipeOperation(
      recipe,
      'chapters',
      { mangaId: 'fixture-one' },
      {
        request: stub.request,
      },
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value).toEqual([
      {
        id: 'fixture-chapter-1',
        title: 'Chapter One',
        index: 1,
        language: 'en',
        publishedAt: '2024-01-02T03:04:05.000Z',
      },
      {
        id: 'fixture-chapter-2',
        title: 'Chapter Two',
        index: 2,
        language: 'en',
        publishedAt: '2024-02-03T00:00:00.000Z',
      },
    ]);
  });

  it('maps pages', async () => {
    const result = await runRecipeOperation(
      recipe,
      'pages',
      { mangaId: 'fixture-one', chapterId: 'fixture-chapter-1' },
      { request: stub.request },
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value).toEqual([
      { index: 0, imageUrl: 'https://fixture.example.com/pages/1.jpg' },
      { index: 1, imageUrl: 'https://fixture.example.com/pages/2.jpg' },
    ]);
  });
});

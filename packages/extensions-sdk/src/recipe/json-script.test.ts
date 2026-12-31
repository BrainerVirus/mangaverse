import { describe, expect, it } from 'vitest';

import {
  RECIPE_ERROR_CODES,
  runRecipeOperation,
  validateRecipeDocument,
  type ProviderRequestClient,
} from '../index.js';

function fakeRequest(
  bodyText: string,
  contentType = 'text/html; charset=utf-8',
): ProviderRequestClient['request'] {
  return async () => ({
    ok: true,
    value: {
      status: 200,
      headers: { 'content-type': contentType },
      bodyText,
      finalUrl: 'https://example.test/',
    },
  });
}

function baseRecipe(overrides: Record<string, unknown> = {}) {
  return {
    schemaVersion: 2,
    id: 'next-shop',
    name: 'Next Shop',
    version: '1.0.0',
    source: 'https://example.test',
    domains: ['example.test', 'cdn.example.test'],
    languages: ['en'],
    contentFlags: { nsfw: false, suggestive: false, violence: false },
    capabilities: ['search', 'browseLatest', 'browseFinished', 'detail', 'chapters', 'pages'],
    sections: {
      latest: { operation: 'browseLatest' },
      finished: { operation: 'browseFinished' },
    },
    operations: {
      search: {
        response: 'json',
        request: {
          method: 'GET',
          url: 'https://example.test/api/series?q={query}',
          params: { query: { type: 'string', default: '' } },
        },
        language: { mode: 'none' },
        items: 'json[]',
        map: {
          mangaId: { path: 'id', transform: 'trim' },
          title: 'label',
          coverUrl: {
            template: 'https://cdn.example.test/series/{id}/{image}',
            values: { id: 'id', image: 'image' },
          },
        },
      },
      browseLatest: {
        response: 'html',
        request: { method: 'GET', url: 'https://example.test/' },
        language: { mode: 'none' },
        jsonScript: 'script[id="__NEXT_DATA__"]',
        items: 'json.props.pageProps.latest[]',
        map: {
          mangaId: { path: 'series_id', transform: 'trim' },
          title: 'title',
          coverUrl: {
            template: 'https://cdn.example.test/series/{id}/{cover}',
            values: { id: 'series_id', cover: 'cover' },
          },
          status: 'status',
        },
      },
      browseFinished: {
        response: 'html',
        request: { method: 'GET', url: 'https://example.test/browse' },
        language: { mode: 'none' },
        jsonScript: 'script[id="__NEXT_DATA__"]',
        items: 'json.props.pageProps.series[]',
        itemFilter: { field: 'status', equals: 'Completed' },
        map: {
          mangaId: { path: 'series_id', transform: 'trim' },
          title: 'title',
          coverUrl: {
            template: 'https://cdn.example.test/series/{id}/{cover}',
            values: { id: 'series_id', cover: 'cover' },
          },
        },
      },
      detail: {
        response: 'html',
        request: {
          method: 'GET',
          url: 'https://example.test/series/{mangaId}',
          params: { mangaId: { type: 'string' } },
        },
        language: { mode: 'none' },
        jsonScript: 'script[id="__NEXT_DATA__"]',
        items: 'json.props.pageProps.series',
        map: {
          mangaId: { path: 'series_id', transform: 'trim' },
          title: 'title',
          description: { path: 'description', transform: 'strip-html' },
          coverUrl: {
            template: 'https://cdn.example.test/series/{id}/{cover}',
            values: { id: 'series_id', cover: 'cover' },
          },
        },
      },
      chapters: {
        response: 'json',
        request: {
          method: 'GET',
          url: 'https://example.test/api/chapters/{mangaId}',
          params: { mangaId: { type: 'string' } },
        },
        language: { mode: 'none' },
        items: 'json[]',
        map: { chapterId: 'id', title: 'title', index: { path: 'num', transform: 'number' } },
      },
      pages: {
        response: 'json',
        request: {
          method: 'GET',
          url: 'https://example.test/api/pages/{chapterId}',
          params: { chapterId: { type: 'string' } },
        },
        language: { mode: 'none' },
        items: 'json[]',
        map: { imageUrl: 'url' },
      },
    },
    ...overrides,
  };
}

describe('v2 jsonScript, template values, and itemFilter', () => {
  it('validates and executes template values on JSON search operations', async () => {
    const validated = validateRecipeDocument(baseRecipe());
    expect(validated.ok).toBe(true);
    if (!validated.ok) return;

    const payload = JSON.stringify([
      { id: 157, label: 'Alpha', image: 'thumb.png' },
      { id: 42, label: 'Beta' },
    ]);
    const res = await runRecipeOperation(
      validated.value,
      'search',
      { query: '' },
      { request: fakeRequest(payload, 'application/json') },
    );
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.value.items).toEqual([
      {
        providerMangaId: '157',
        title: 'Alpha',
        coverUrl: 'https://cdn.example.test/series/157/thumb.png',
      },
      {
        providerMangaId: '42',
        title: 'Beta',
      },
    ]);
  });

  it('extracts embedded JSON from script#__NEXT_DATA__ in HTML responses', async () => {
    const validated = validateRecipeDocument(baseRecipe());
    expect(validated.ok).toBe(true);
    if (!validated.ok) return;

    const html = `<!doctype html><html><body><script id="__NEXT_DATA__" type="application/json">${JSON.stringify(
      {
        props: {
          pageProps: {
            latest: [{ series_id: 10, title: 'Sword', cover: 'cover.webp', status: 'Ongoing' }],
          },
        },
      },
    )}</script></body></html>`;

    const res = await runRecipeOperation(
      validated.value,
      'browseLatest',
      {},
      { request: fakeRequest(html) },
    );
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.value.items).toEqual([
      {
        providerMangaId: '10',
        title: 'Sword',
        coverUrl: 'https://cdn.example.test/series/10/cover.webp',
        status: 'ongoing',
      },
    ]);
  });

  it('filters JSON items with itemFilter before mapping', async () => {
    const validated = validateRecipeDocument(baseRecipe());
    expect(validated.ok).toBe(true);
    if (!validated.ok) return;

    const html = `<html><body><script id="__NEXT_DATA__" type="application/json">${JSON.stringify({
      props: {
        pageProps: {
          series: [
            { series_id: 1, title: 'Still Running', cover: 'a.jpg', status: 'Ongoing' },
            { series_id: 2, title: 'All Done', cover: 'b.jpg', status: 'Completed' },
            { series_id: 3, title: 'Dropped One', cover: 'c.jpg', status: 'Dropped' },
          ],
        },
      },
    })}</script></body></html>`;

    const res = await runRecipeOperation(
      validated.value,
      'browseFinished',
      {},
      { request: fakeRequest(html) },
    );
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.value.items).toEqual([
      {
        providerMangaId: '2',
        title: 'All Done',
        coverUrl: 'https://cdn.example.test/series/2/b.jpg',
      },
    ]);
  });

  it('picks the first matching element when jsonScript matches multiple scripts', async () => {
    const doc = baseRecipe();
    (doc.operations.browseLatest as Record<string, unknown>).jsonScript =
      'script[type="application/json"]';
    const validated = validateRecipeDocument(doc);
    expect(validated.ok).toBe(true);
    if (!validated.ok) return;

    const html = `<html><body>
      <script type="application/json">${JSON.stringify({
        props: { pageProps: { latest: [{ series_id: 7, title: 'First', cover: 'a.png' }] } },
      })}</script>
      <script type="application/json">${JSON.stringify({
        props: { pageProps: { latest: [{ series_id: 8, title: 'Second', cover: 'b.png' }] } },
      })}</script>
    </body></html>`;

    const res = await runRecipeOperation(
      validated.value,
      'browseLatest',
      {},
      { request: fakeRequest(html) },
    );
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.value.items).toEqual([
      {
        providerMangaId: '7',
        title: 'First',
        coverUrl: 'https://cdn.example.test/series/7/a.png',
      },
    ]);
  });

  it('returns parseMissing when jsonScript selector matches no element', async () => {
    const validated = validateRecipeDocument(baseRecipe());
    expect(validated.ok).toBe(true);
    if (!validated.ok) return;

    const res = await runRecipeOperation(
      validated.value,
      'browseLatest',
      {},
      { request: fakeRequest('<html><body><p>no data</p></body></html>') },
    );
    expect(res.ok).toBe(false);
    if (res.ok) return;
    expect(res.error.code).toBe(RECIPE_ERROR_CODES.parseMissing);
  });

  it('filters JSON items with itemFilter exists before mapping', async () => {
    const doc = baseRecipe();
    (doc.operations.browseFinished as Record<string, unknown>).itemFilter = {
      field: 'series_id',
      exists: true,
    };
    const validated = validateRecipeDocument(doc);
    expect(validated.ok).toBe(true);
    if (!validated.ok) return;

    const html = `<html><body><script id="__NEXT_DATA__" type="application/json">${JSON.stringify({
      props: {
        pageProps: {
          series: [
            { series_id: 10, title: 'Comic One', cover: 'a.jpg' },
            { novel_id: 5, title: 'Novel Two', cover: 'b.jpg' },
            { series_id: null, title: 'Null Series', cover: 'c.jpg' },
          ],
        },
      },
    })}</script></body></html>`;

    const res = await runRecipeOperation(
      validated.value,
      'browseFinished',
      {},
      { request: fakeRequest(html) },
    );
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.value.items).toEqual([
      {
        providerMangaId: '10',
        title: 'Comic One',
        coverUrl: 'https://cdn.example.test/series/10/a.jpg',
      },
    ]);
  });

  it('rejects undeclared placeholders in template values at schema validation', () => {
    const doc = baseRecipe();
    (doc.operations.search.map.coverUrl as Record<string, unknown>).values = { id: 'id' };
    const validated = validateRecipeDocument(doc);
    expect(validated.ok).toBe(false);
  });
});

import { describe, expect, it } from 'vitest';

import { runRecipeOperation } from './engine';
import { RECIPE_ERROR_CODES } from './errors';
import { createStubRequest, singleResponse } from './__tests__/support';

type JsonObject = Record<string, unknown>;

function pageRecipe(options: {
  readonly url: string;
  readonly params: JsonObject;
  readonly pagination: JsonObject;
  readonly items?: string;
}): JsonObject {
  return {
    schemaVersion: 1,
    id: 'pagination-fixture',
    name: 'Pagination fixture',
    version: '1.0.0',
    source: 'https://example.com',
    domains: ['api.example.com'],
    languages: ['en'],
    contentFlags: { nsfw: false, suggestive: false, violence: false },
    capabilities: ['search'],
    operations: {
      search: {
        response: 'json',
        request: { method: 'GET', url: options.url, params: options.params },
        items: options.items ?? 'json.data[]',
        map: { mangaId: 'id', title: 'title' },
        pagination: options.pagination,
      },
    },
  };
}

const PAGE_PARAMS: JsonObject = {
  page: { type: 'integer', min: 1, default: 1 },
  limit: { type: 'integer', min: 1, default: 20 },
};

function pageRecipeWithTotal(): JsonObject {
  return pageRecipe({
    url: 'https://api.example.com/search?page={page}&limit={limit}',
    params: PAGE_PARAMS,
    pagination: {
      mode: 'page',
      pageParam: 'page',
      limitParam: 'limit',
      totalPath: 'json.total',
    },
  });
}

async function run(recipe: unknown, params: Readonly<Record<string, unknown>>, body: string) {
  const stub = createStubRequest(singleResponse(body));
  const result = await runRecipeOperation(recipe, 'search', params, { request: stub.request });
  return { result, stub };
}

describe('recipe pagination', () => {
  it('derives hasMore from a page total', async () => {
    const body = JSON.stringify({ total: 100, data: [{ id: 'm1', title: 'T' }] });
    const first = await run(pageRecipeWithTotal(), { page: 1, limit: 20 }, body);
    expect(first.result.ok).toBe(true);
    if (!first.result.ok) return;
    expect(first.result.value.hasMore).toBe(true);

    const last = await run(pageRecipeWithTotal(), { page: 5, limit: 20 }, body);
    expect(last.result.ok).toBe(true);
    if (!last.result.ok) return;
    expect(last.result.value.hasMore).toBe(false);
  });

  it('falls back to the page size when the recipe declares no total', async () => {
    const recipe = pageRecipe({
      url: 'https://api.example.com/search?page={page}&limit={limit}',
      params: PAGE_PARAMS,
      pagination: { mode: 'page', pageParam: 'page', limitParam: 'limit' },
    });
    const body = JSON.stringify({ data: [{ id: 'm1', title: 'T' }] });
    const full = await run(recipe, { page: 1, limit: 1 }, body);
    expect(full.result.ok).toBe(true);
    if (!full.result.ok) return;
    expect(full.result.value.hasMore).toBe(true);

    const short = await run(recipe, { page: 1, limit: 20 }, body);
    expect(short.result.ok).toBe(true);
    if (!short.result.ok) return;
    expect(short.result.value.hasMore).toBe(false);
  });

  it('injects the offset for offset pagination', async () => {
    const recipe = pageRecipe({
      url: 'https://api.example.com/search?page={page}&limit={limit}&offset={offset}',
      params: {
        ...PAGE_PARAMS,
        offset: { type: 'integer', min: 0, default: 0 },
      },
      pagination: {
        mode: 'offset',
        pageParam: 'page',
        limitParam: 'limit',
        offsetParam: 'offset',
        totalPath: 'json.total',
      },
    });
    const body = JSON.stringify({ total: 25, data: [{ id: 'm1', title: 'T' }] });
    const result = await run(recipe, { page: 2, limit: 10 }, body);
    expect(result.result.ok).toBe(true);
    expect(result.stub.calls[0]?.url).toContain('offset=10');
    if (!result.result.ok) return;
    expect(result.result.value.hasMore).toBe(true);
  });

  it('derives the offset from the limit default the request actually sends', async () => {
    const recipe = pageRecipe({
      url: 'https://api.example.com/search?page={page}&limit={limit}&offset={offset}',
      params: {
        ...PAGE_PARAMS,
        limit: { type: 'integer', min: 1, default: 100 },
        offset: { type: 'integer', min: 0, default: 0 },
      },
      pagination: {
        mode: 'offset',
        pageParam: 'page',
        limitParam: 'limit',
        offsetParam: 'offset',
        totalPath: 'json.total',
      },
    });
    const body = JSON.stringify({ total: 250, data: [{ id: 'm1', title: 'T' }] });
    // No explicit limit: the request sends the schema default (100), so page 2 starts at 100.
    const result = await run(recipe, { page: 2 }, body);
    expect(result.result.ok).toBe(true);
    expect(result.stub.calls[0]?.url).toContain('limit=100');
    expect(result.stub.calls[0]?.url).toContain('offset=100');
  });

  it('derives the offset even when the offset param has no default', async () => {
    const recipe = pageRecipe({
      url: 'https://api.example.com/search?page={page}&limit={limit}&offset={offset}',
      params: {
        ...PAGE_PARAMS,
        offset: { type: 'integer', min: 0 },
      },
      pagination: {
        mode: 'offset',
        pageParam: 'page',
        limitParam: 'limit',
        offsetParam: 'offset',
        totalPath: 'json.total',
      },
    });
    const body = JSON.stringify({ total: 25, data: [{ id: 'm1', title: 'T' }] });
    const result = await run(recipe, { page: 2, limit: 10 }, body);
    expect(result.result.ok).toBe(true);
    expect(result.stub.calls[0]?.url).toContain('offset=10');
  });

  it('derives hasMore from a cursor', async () => {
    const recipe = pageRecipe({
      url: 'https://api.example.com/search?cursor={cursor}',
      params: { cursor: { type: 'string', required: false, default: '' } },
      pagination: { mode: 'cursor', cursorParam: 'cursor', nextPagePath: 'json.next' },
    });
    const next = await run(recipe, {}, JSON.stringify({ data: [], next: 'abc' }));
    expect(next.result.ok).toBe(true);
    if (!next.result.ok) return;
    expect(next.result.value.hasMore).toBe(true);

    const end = await run(recipe, {}, JSON.stringify({ data: [] }));
    expect(end.result.ok).toBe(true);
    if (!end.result.ok) return;
    expect(end.result.value.hasMore).toBe(false);
  });

  it('omits hasMore when the recipe declares no pagination', async () => {
    const recipe = pageRecipe({
      url: 'https://api.example.com/search',
      params: {},
      pagination: undefined as unknown as JsonObject,
    });
    const result = await run(recipe, {}, JSON.stringify({ data: [{ id: 'm1', title: 'T' }] }));
    expect(result.result.ok).toBe(true);
    if (!result.result.ok) return;
    expect('hasMore' in result.result.value).toBe(false);
  });

  it('rejects an out-of-bounds page before the request', async () => {
    const result = await run(pageRecipeWithTotal(), { page: 0 }, JSON.stringify({ data: [] }));
    expect(result.result.ok).toBe(false);
    if (result.result.ok) return;
    expect(result.result.error.code).toBe(RECIPE_ERROR_CODES.paramsInvalid);
    expect(result.stub.calls).toHaveLength(0);
  });
});

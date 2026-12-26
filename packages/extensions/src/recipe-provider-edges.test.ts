import { describe, expect, it, vi } from 'vitest';
import type { AppResult } from '@app/shared';
import { ok } from '@app/shared';
import { validateRecipeDocument, type Recipe } from '@app/extensions-sdk';
import { toProviderMangaId } from '@app/shared';

import { createRecipeProvider } from './recipe-provider.js';
import type { RecipeRuntimePort, RecipeRuntimeRunContext } from './recipe-runtime.js';
import { recipeToManifest } from './core/recipe-manifest.js';

function parsed(document: unknown): Recipe {
  const result = validateRecipeDocument(document);
  if (!result.ok) throw new Error(result.error.message);
  return result.value;
}

function searchRecipe(
  extraOperations: Record<string, unknown> = {},
  capabilities = ['search'],
): Recipe {
  return parsed({
    schemaVersion: 1,
    id: 'recipe-edges',
    name: 'Recipe edges',
    version: '1.0.0',
    source: 'https://example.com',
    domains: ['api.example.com'],
    languages: ['en'],
    contentFlags: { nsfw: false, suggestive: false, violence: false },
    capabilities,
    operations: {
      search: {
        response: 'json',
        request: {
          method: 'GET',
          url: 'https://api.example.com/search?q={query}',
          params: { query: { type: 'string', required: false, default: '' } },
        },
        items: 'json.data[]',
        map: { mangaId: 'id', title: 'title' },
      },
      ...extraOperations,
    },
  });
}

function runtime(
  handler: (
    operation: string,
    params: Record<string, unknown>,
    context: RecipeRuntimeRunContext,
  ) => AppResult<unknown>,
) {
  const run = vi.fn<RecipeRuntimePort['run']>();
  run.mockImplementation(((operation: string, params: Record<string, unknown>, context = {}) =>
    Promise.resolve(handler(operation, params, context))) as RecipeRuntimePort['run']);
  return { port: { run: run as unknown as RecipeRuntimePort['run'] }, run };
}

function providerFor(recipe: Recipe, port: RecipeRuntimePort) {
  return createRecipeProvider(recipe, {
    manifest: recipeToManifest(recipe, { checksum: 'digest' }),
    digest: 'digest',
    runtime: port,
  });
}

const SEARCH_RESULT = { items: [{ providerMangaId: 'm1', title: 'One' }] };
const ctx = { manifest: {} as never, providerId: 'recipe-edges' };

function pagedRecipe(operation: 'search' | 'browseLatest' | 'browsePopular'): Recipe {
  return parsed({
    schemaVersion: 2,
    id: 'recipe-edges',
    name: 'Recipe edges',
    version: '2.0.0',
    source: 'https://example.com',
    domains: ['api.example.com'],
    languages: ['en'],
    contentFlags: { nsfw: false, suggestive: false, violence: false },
    capabilities: ['search'],
    operations: {
      search: {
        response: 'json',
        request: {
          method: 'GET',
          url: 'https://api.example.com/search?q={query}',
          params: { query: { type: 'string', required: false, default: '' } },
        },
        items: 'json.data[]',
        map: { mangaId: 'id', title: 'title' },
      },
      ...(operation === 'search'
        ? {}
        : {
            [operation]: {
              response: 'json',
              request: {
                method: 'GET',
                url: 'https://api.example.com/browse?page={page}&limit={limit}',
                params: {
                  page: { type: 'integer', min: 1, default: 1 },
                  limit: { type: 'integer', min: 1, default: 20 },
                },
              },
              items: 'json.data[]',
              map: { mangaId: 'id', title: 'title' },
            },
          }),
    },
  });
}

describe('recipe provider edge branches', () => {
  it('forwards declared page/limit for search and browse operations', async () => {
    const searchOnly = parsed({
      schemaVersion: 1,
      id: 'recipe-edges',
      name: 'Recipe edges',
      version: '1.0.0',
      source: 'https://example.com',
      domains: ['api.example.com'],
      languages: ['en'],
      contentFlags: { nsfw: false, suggestive: false, violence: false },
      capabilities: ['search'],
      operations: {
        search: {
          response: 'json',
          request: {
            method: 'GET',
            url: 'https://api.example.com/search?q={query}&page={page}&limit={limit}',
            params: {
              query: { type: 'string', required: false, default: '' },
              page: { type: 'integer', min: 1, default: 1 },
              limit: { type: 'integer', min: 1, default: 20 },
            },
          },
          items: 'json.data[]',
          map: { mangaId: 'id', title: 'title' },
        },
      },
    });
    const { port, run } = runtime(() => ok(SEARCH_RESULT));
    const searchProvider = providerFor(searchOnly, port);
    await searchProvider.search!(ctx, { query: 'q', page: 2, limit: 10 });
    expect(run.mock.calls.at(-1)?.[1]).toEqual({ query: 'q', page: 2, limit: 10 });
    await searchProvider.search!(ctx, { query: 'q' });
    expect(run.mock.calls.at(-1)?.[1]).toEqual({ query: 'q' });

    const browse = parsed({
      schemaVersion: 2,
      id: 'recipe-edges',
      name: 'Recipe edges',
      version: '2.0.0',
      source: 'https://example.com',
      domains: ['api.example.com'],
      languages: ['en'],
      contentFlags: { nsfw: false, suggestive: false, violence: false },
      capabilities: ['browseLatest', 'browsePopular'],
      sections: {
        latest: { operation: 'browseLatest' },
        popular: { operation: 'browsePopular' },
      },
      operations: {
        browseLatest: {
          response: 'json',
          request: {
            method: 'GET',
            url: 'https://api.example.com/latest?page={page}&limit={limit}',
            params: {
              page: { type: 'integer', min: 1, default: 1 },
              limit: { type: 'integer', min: 1, default: 20 },
            },
          },
          language: { mode: 'none' },
          pagination: { mode: 'page', pageParam: 'page', limitParam: 'limit' },
          items: 'json.data[]',
          map: { mangaId: 'id', title: 'title' },
        },
        browsePopular: {
          response: 'json',
          request: {
            method: 'GET',
            url: 'https://api.example.com/popular?page={page}&limit={limit}',
            params: {
              page: { type: 'integer', min: 1, default: 1 },
              limit: { type: 'integer', min: 1, default: 20 },
            },
          },
          language: { mode: 'none' },
          pagination: { mode: 'page', pageParam: 'page', limitParam: 'limit' },
          items: 'json.data[]',
          map: { mangaId: 'id', title: 'title' },
        },
      },
    });
    const browseProvider = providerFor(browse, port);
    await browseProvider.browseLatest!(ctx, { page: 3, limit: 5 });
    expect(run.mock.calls.at(-1)?.[1]).toEqual({ page: 3, limit: 5 });
    await browseProvider.browseLatest!(ctx, {});
    expect(run.mock.calls.at(-1)?.[1]).toEqual({});

    await browseProvider.browsePopular!(ctx, { page: 4, limit: 6 });
    expect(run.mock.calls.at(-1)?.[1]).toEqual({ page: 4, limit: 6 });
    await browseProvider.browsePopular!(ctx, {});
    expect(run.mock.calls.at(-1)?.[1]).toEqual({});
  });

  it('reads params from multi-step recipes and hides nonexistent params on malformed requests', async () => {
    const stepped = parsed({
      schemaVersion: 2,
      id: 'recipe-edges',
      name: 'Recipe edges',
      version: '2.0.0',
      source: 'https://example.com',
      domains: ['api.example.com'],
      languages: ['en'],
      contentFlags: { nsfw: false, suggestive: false, violence: false },
      capabilities: ['search'],
      operations: {
        search: {
          response: 'json',
          steps: [
            {
              method: 'GET',
              url: 'https://api.example.com/lookup?q={query}',
              params: { query: { type: 'string', required: false, default: '' } },
            },
            {
              method: 'GET',
              url: 'https://api.example.com/search?page={page}&limit={limit}',
              params: {
                page: { type: 'integer', min: 1, default: 1 },
                limit: { type: 'integer', min: 1, default: 20 },
              },
            },
          ],
          items: 'json.data[]',
          map: { mangaId: 'id', title: 'title' },
        },
      },
    });
    const { port, run } = runtime(() => ok(SEARCH_RESULT));
    const provider = providerFor(stepped, port);
    await provider.search!(ctx, { query: 'q', page: 2, limit: 5 });
    expect(run.mock.calls.at(-1)?.[1]).toEqual({ query: 'q', page: 2, limit: 5 });

    const noRequest = {
      ...parsed(searchRecipe()),
      operations: { search: { request: null } },
    } as unknown as Recipe;
    const nullRequestProvider = providerFor(noRequest, port);
    await nullRequestProvider.search!(ctx, { query: 'q', page: 2, limit: 5 });
    expect(run.mock.calls.at(-1)?.[1]).toEqual({ query: 'q' });

    const nullParams = {
      ...parsed(searchRecipe()),
      operations: { search: { request: { params: null } } },
    } as unknown as Recipe;
    const nullParamsProvider = providerFor(nullParams, port);
    await nullParamsProvider.search!(ctx, { query: 'q', page: 2, limit: 5 });
    expect(run.mock.calls.at(-1)?.[1]).toEqual({ query: 'q' });
  });

  it('handles v1 chapter arrays, incomplete feeds without next, details and pages', async () => {
    const recipe = parsed({
      schemaVersion: 1,
      id: 'recipe-edges',
      name: 'Recipe edges',
      version: '1.0.0',
      source: 'https://example.com',
      domains: ['api.example.com'],
      languages: ['en'],
      contentFlags: { nsfw: false, suggestive: false, violence: false },
      capabilities: ['search', 'detail', 'chapters', 'pages'],
      operations: {
        search: {
          response: 'json',
          request: {
            method: 'GET',
            url: 'https://api.example.com/search?q={query}',
            params: { query: { type: 'string', required: false, default: '' } },
          },
          items: 'json.data[]',
          map: { mangaId: 'id', title: 'title' },
        },
        detail: {
          response: 'json',
          request: {
            method: 'GET',
            url: 'https://api.example.com/detail/{mangaId}',
            params: { mangaId: { type: 'string' } },
          },
          items: 'json.data',
          map: { mangaId: 'id', title: 'title' },
        },
        chapters: {
          response: 'json',
          request: {
            method: 'GET',
            url: 'https://api.example.com/chapters/{mangaId}',
            params: { mangaId: { type: 'string' } },
          },
          items: 'json.data[]',
          map: { chapterId: 'id', title: 'title', index: 'index' },
        },
        pages: {
          response: 'json',
          request: {
            method: 'GET',
            url: 'https://api.example.com/pages/{mangaId}/{chapterId}',
            params: { mangaId: { type: 'string' }, chapterId: { type: 'string' } },
          },
          items: 'json.data[]',
          map: { imageUrl: 'url' },
        },
      },
    });
    const chapter = { id: 'c1', title: 'One', index: 1 };
    const { port } = runtime((operation) => {
      if (operation === 'detail') return ok({ providerMangaId: 'm1', titles: [] });
      if (operation === 'pages') return ok([{ index: 0, imageUrl: 'https://img.example/1.png' }]);
      if (operation === 'chapters') return ok([chapter]);
      return ok(SEARCH_RESULT);
    });
    const provider = providerFor(recipe, port);
    const mangaId = toProviderMangaId('m1');
    expect(await provider.getChapters!(ctx, mangaId)).toEqual([{ ...chapter, language: 'en' }]);
    expect(await provider.getDetails!(ctx, mangaId)).toMatchObject({ providerMangaId: 'm1' });
    expect(await provider.getPages!(ctx, mangaId, 'c1')).toEqual([
      { index: 0, imageUrl: 'https://img.example/1.png' },
    ]);

    const incomplete = runtime(() =>
      ok({
        items: [
          { id: 'c1', title: 'One', index: 1 },
          { id: 'c2', title: 'Two', index: 2 },
        ],
        complete: false,
      }),
    );
    const incompleteProvider = providerFor(recipe, incomplete.port);
    expect(await incompleteProvider.getChapters!(ctx, mangaId)).toHaveLength(2);
  });

  it('paged v2 search recipe still exposes only declared search params', async () => {
    const recipe = pagedRecipe('search');
    const { port, run } = runtime(() => ok(SEARCH_RESULT));
    const provider = providerFor(recipe, port);
    await provider.search!(ctx, { query: 'q', page: 2, limit: 5 });
    expect(run.mock.calls.at(-1)?.[1]).toEqual({ query: 'q' });
  });
});

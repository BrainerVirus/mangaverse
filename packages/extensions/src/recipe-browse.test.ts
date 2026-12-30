import { describe, expect, it, vi } from 'vitest';
import type { AppResult } from '@app/shared';
import { ok } from '@app/shared';
import { validateRecipeDocument, type Recipe } from '@app/extensions-sdk';

import {
  createRecipeProvider,
  recipeDiscoverGenres,
  recipeDiscoverSections,
} from './recipe-provider.js';
import type { RecipeRuntimePort, RecipeRuntimeRunContext } from './recipe-runtime.js';
import { recipeToManifest } from './core/recipe-manifest.js';

function browseRecipe(overrides: Record<string, unknown> = {}): Recipe {
  const parsed = validateRecipeDocument({
    schemaVersion: 2,
    id: 'browse-recipe',
    name: 'Browse recipe',
    version: '2.0.0',
    source: 'https://example.com',
    domains: ['api.example.com'],
    languages: ['en', 'es'],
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
          url: 'https://api.example.com/titles?page={page}&limit={limit}&sort=latest',
          params: {
            page: { type: 'integer', min: 1, default: 1 },
            limit: { type: 'integer', min: 1, max: 100, default: 20 },
          },
        },
        language: { mode: 'repeated', queryParam: 'lang' },
        pagination: { mode: 'page', pageParam: 'page', limitParam: 'limit' },
        items: 'json.data[]',
        map: { mangaId: 'id', title: 'title' },
      },
      browsePopular: {
        response: 'json',
        request: {
          method: 'GET',
          url: 'https://api.example.com/titles?page={page}&sort=popular',
          params: { page: { type: 'integer', min: 1, default: 1 } },
        },
        language: { mode: 'none' },
        pagination: { mode: 'page', pageParam: 'page' },
        items: 'json.data[]',
        map: { mangaId: 'id', title: 'title' },
      },
    },
    ...overrides,
  });
  if (!parsed.ok) throw new Error(parsed.error.message);
  return parsed.value;
}

function runtime(
  handler: (
    operation: string,
    params: Readonly<Record<string, unknown>>,
    context: RecipeRuntimeRunContext,
  ) => AppResult<unknown>,
) {
  const run = vi.fn<RecipeRuntimePort['run']>();
  run.mockImplementation(((operation, params, context = {}) =>
    Promise.resolve(handler(operation, params, context))) as RecipeRuntimePort['run']);
  const port: RecipeRuntimePort = { run: run as unknown as RecipeRuntimePort['run'] };
  return { port, run };
}

function providerFor(parsed: Recipe, runtimePort: RecipeRuntimePort) {
  const manifest = recipeToManifest(parsed, { checksum: 'digest' });
  return createRecipeProvider(parsed, {
    manifest,
    digest: 'digest',
    runtime: runtimePort,
    onRuntimeFailure: () => undefined,
  });
}

describe('recipe browse provider seam', () => {
  it('derives discovery.latest/popular capabilities from the declared browse operations', () => {
    const manifest = recipeToManifest(browseRecipe(), { checksum: 'digest' });
    expect(manifest.capabilities).toEqual({
      'discovery.latest': true,
      'discovery.popular': true,
    });
  });

  it('exposes browseLatest/browsePopular and forwards only declared page/limit params', async () => {
    const { port, run } = runtime(() => ok({ items: [], hasMore: false }));
    const provider = providerFor(browseRecipe(), port);
    await provider.browseLatest!(
      { manifest: provider.manifest, providerId: 'browse-recipe' },
      {
        page: 2,
        limit: 12,
      },
    );
    await provider.browsePopular!(
      { manifest: provider.manifest, providerId: 'browse-recipe' },
      {
        page: 3,
        limit: 24,
      },
    );
    expect(run.mock.calls[0]?.[0]).toBe('browseLatest');
    expect(run.mock.calls[0]?.[1]).toEqual({ page: 2, limit: 12 });
    expect(run.mock.calls[1]?.[0]).toBe('browsePopular');
    expect(run.mock.calls[1]?.[1]).toEqual({ page: 3 });
  });

  it('omits an undeclared browse method from the contract', () => {
    const parsed = validateRecipeDocument({
      schemaVersion: 2,
      id: 'browse-latest-only',
      name: 'Latest only',
      version: '2.0.0',
      source: 'https://example.com',
      domains: ['api.example.com'],
      languages: ['en'],
      contentFlags: { nsfw: false, suggestive: false, violence: false },
      capabilities: ['browseLatest'],
      sections: { latest: { operation: 'browseLatest' } },
      operations: {
        browseLatest: {
          response: 'json',
          request: {
            method: 'GET',
            url: 'https://api.example.com/titles?page={page}&sort=latest',
            params: { page: { type: 'integer', min: 1, default: 1 } },
          },
          language: { mode: 'none' },
          pagination: { mode: 'page', pageParam: 'page' },
          items: 'json.data[]',
          map: { mangaId: 'id', title: 'title' },
        },
      },
    });
    if (!parsed.ok) throw new Error(parsed.error.message);
    const manifest = recipeToManifest(parsed.value, { checksum: 'digest' });
    const { port } = runtime(() => ok({ items: [] }));
    const provider = createRecipeProvider(parsed.value, {
      manifest,
      digest: 'digest',
      runtime: port,
    });
    expect(typeof provider.browseLatest).toBe('function');
    expect(provider.browsePopular).toBeUndefined();
    expect(manifest.capabilities).toEqual({ 'discovery.latest': true });
  });

  it('refuses a typed no-match for browse before the runtime is called', async () => {
    const { port, run } = runtime(() => ok({ items: [] }));
    const provider = providerFor(browseRecipe(), port);
    await expect(
      provider.browseLatest!(
        {
          manifest: provider.manifest,
          providerId: 'browse-recipe',
          contentSelectionResolution: {
            selection: { kind: 'only', tags: ['ko'] },
            source: 'app',
            languages: [],
            noMatch: true,
            available: ['en', 'es'],
          },
        },
        { page: 1 },
      ),
    ).rejects.toMatchObject({
      code: 'provider.content.no_match',
      details: { available: 'en,es' },
    });
    await expect(
      provider.browsePopular!(
        {
          manifest: provider.manifest,
          providerId: 'browse-recipe',
          contentSelectionResolution: {
            selection: { kind: 'only', tags: ['ko'] },
            source: 'provider',
            languages: [],
            noMatch: true,
            available: ['en', 'es'],
          },
        },
        { page: 1 },
      ),
    ).rejects.toMatchObject({ code: 'provider.content.no_match' });
    expect(run).not.toHaveBeenCalled();
  });

  it('says which sections page by themselves and which have only one page', () => {
    const operation = {
      response: 'json',
      request: { method: 'GET', url: 'https://api.example.com/chapters' },
      language: { mode: 'none' },
      items: 'json.data[]',
      map: { mangaId: 'id', title: 'title' },
    };
    const paged = browseRecipe();
    const sections = recipeDiscoverSections(paged);
    // Latest declares a limit; popular sends as many titles as the site likes.
    expect(sections.map((section) => section.ownPageSize)).toEqual([undefined, true]);
    expect(sections.map((section) => section.onePage)).toEqual([undefined, undefined]);
    const single = browseRecipe({
      capabilities: ['browseLatest'],
      sections: { latest: { operation: 'browseLatest' } },
      operations: { browseLatest: operation },
    });
    expect(recipeDiscoverSections(single)).toMatchObject([{ ownPageSize: true, onePage: true }]);
  });

  it('exposes extended browse operations, sections and genre tiles on RecipeProvider', async () => {
    const listOp = (sort: string) => ({
      response: 'json',
      request: {
        method: 'GET',
        url: `https://api.example.com/titles?page={page}&limit={limit}&sort=${sort}`,
        params: {
          page: { type: 'integer', min: 1, default: 1 },
          limit: { type: 'integer', min: 1, max: 100, default: 20 },
        },
      },
      language: { mode: 'none' },
      pagination: { mode: 'page', pageParam: 'page', limitParam: 'limit' },
      items: 'json.data[]',
      map: { mangaId: 'id', title: 'title' },
    });
    const full = browseRecipe({
      capabilities: [
        'browseLatest',
        'browsePopular',
        'browseTrending',
        'browseRecent',
        'browseTopRated',
        'browseFinished',
        'browseGenre',
      ],
      sections: {
        latest: { operation: 'browseLatest' },
        popular: { operation: 'browsePopular' },
        trending: { operation: 'browseTrending' },
        recent: { operation: 'browseRecent' },
        topRated: { operation: 'browseTopRated' },
        finished: { operation: 'browseFinished' },
        genres: {
          operation: 'browseGenre',
          items: [
            { id: 'genre-action', title: 'Action', genre: 'action' },
            { id: 'genre-horror', title: 'Horror', genre: 'horror' },
          ],
        },
      },
      operations: {
        browseLatest: listOp('latest'),
        browsePopular: listOp('popular'),
        browseTrending: listOp('trending'),
        browseRecent: listOp('recent'),
        browseTopRated: listOp('top-rated'),
        browseFinished: listOp('finished'),
        browseGenre: {
          response: 'json',
          request: {
            method: 'GET',
            url: 'https://api.example.com/genres/{genre}?page={page}&limit={limit}&offset={offset}',
            params: {
              genre: { type: 'string', required: true },
              page: { type: 'integer', min: 1, default: 1 },
              limit: { type: 'integer', min: 1, max: 100, default: 20 },
              offset: { type: 'integer', min: 0, default: 0 },
            },
          },
          language: { mode: 'none' },
          pagination: {
            mode: 'offset',
            pageParam: 'page',
            limitParam: 'limit',
            offsetParam: 'offset',
          },
          items: 'json.data[]',
          map: { mangaId: 'id', title: 'title' },
        },
      },
    });

    const manifest = recipeToManifest(full, { checksum: 'digest' });
    expect(manifest.capabilities).toEqual({
      'discovery.latest': true,
      'discovery.popular': true,
      'discovery.browse': true,
    });

    const { port, run } = runtime(() => ok({ items: [], hasMore: false }));
    const provider = providerFor(full, port);
    const ctx = { manifest: provider.manifest, providerId: 'browse-recipe' };

    expect(recipeDiscoverSections(full).map((section) => section.id)).toEqual([
      'latest',
      'trending',
      'popular',
      'recent',
      'top-rated',
      'finished',
    ]);
    expect(provider.discoverSections).toEqual(recipeDiscoverSections(full));
    expect(recipeDiscoverGenres(full)).toEqual([
      {
        id: 'genre-action',
        title: 'Action',
        capability: 'discovery.browse',
        browse: 'browseGenre',
        tagId: 'action',
      },
      {
        id: 'genre-horror',
        title: 'Horror',
        capability: 'discovery.browse',
        browse: 'browseGenre',
        tagId: 'horror',
      },
    ]);
    expect(provider.discoverGenres).toEqual(recipeDiscoverGenres(full));

    await provider.browseTrending!(ctx, { page: 1, limit: 16 });
    await provider.browseRecent!(ctx, { page: 2, limit: 10 });
    await provider.browseTopRated!(ctx, { page: 1, limit: 12 });
    await provider.browseFinished!(ctx, { page: 1, limit: 14 });
    await provider.browseGenre!(ctx, { tagId: 'action', page: 2, limit: 24 });
    await provider.browseGenre!(ctx, { genre: 'horror', offset: 20, limit: 20 });

    expect(run.mock.calls.map(([op, params]) => [op, params])).toEqual([
      ['browseTrending', { page: 1, limit: 16 }],
      ['browseRecent', { page: 2, limit: 10 }],
      ['browseTopRated', { page: 1, limit: 12 }],
      ['browseFinished', { page: 1, limit: 14 }],
      ['browseGenre', { genre: 'action', page: 2, limit: 24 }],
      ['browseGenre', { genre: 'horror', offset: 20, limit: 20 }],
    ]);

    // Refuses content no-match before runtime call for new browse operations too
    await expect(
      provider.browseGenre!(
        {
          ...ctx,
          contentSelectionResolution: {
            selection: { kind: 'only', tags: ['ja'] },
            source: 'app',
            languages: [],
            noMatch: true,
            available: ['en', 'es'],
          },
        },
        { tagId: 'action', page: 1 },
      ),
    ).rejects.toMatchObject({ code: 'provider.content.no_match' });
    expect(run).toHaveBeenCalledTimes(6);
  });
});

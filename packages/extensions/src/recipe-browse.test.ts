import { describe, expect, it, vi } from 'vitest';
import type { AppResult } from '@app/shared';
import { ok } from '@app/shared';
import { validateRecipeDocument, type Recipe } from '@app/extensions-sdk';

import { createRecipeProvider } from './recipe-provider.js';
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
});

import { describe, expect, it, vi } from 'vitest';
import type { AppResult } from '@app/shared';
import { createAppError, err, ok } from '@app/shared';
import { validateRecipeDocument, type Recipe } from '@app/extensions-sdk';

import { isRecipeStructuralFailure, createRecipeProvider } from './recipe-provider.js';
import type { RecipeRuntimePort, RecipeRuntimeRunContext } from './recipe-runtime.js';
import { recipeToManifest } from './core/recipe-manifest.js';

function recipe(overrides: Record<string, unknown> = {}): Recipe {
  const parsed = validateRecipeDocument({
    schemaVersion: 1,
    id: 'comick-recipe',
    name: 'Comick (recipe)',
    version: '1.0.0',
    source: 'https://comick.dev',
    domains: ['api.comick.dev'],
    languages: ['en'],
    contentFlags: { nsfw: false, suggestive: false, violence: false },
    capabilities: ['search', 'detail'],
    operations: {
      search: {
        response: 'json',
        request: {
          method: 'GET',
          url: 'https://api.comick.dev/search?q={query}',
          params: {
            query: { type: 'string', required: false, default: '', maxLength: 200 },
          },
        },
        items: 'json.data[]',
        map: { mangaId: 'hid', title: 'title' },
      },
      detail: {
        response: 'json',
        request: {
          method: 'GET',
          url: 'https://api.comick.dev/comic/{mangaId}',
          params: { mangaId: { type: 'string', minLength: 1, maxLength: 128 } },
        },
        items: 'json.comic',
        map: { mangaId: 'hid', title: 'title' },
      },
    },
    ...overrides,
  });
  if (!parsed.ok) throw new Error(parsed.error.message);
  return parsed.value;
}

const SEARCH_RESULT = {
  items: [{ providerMangaId: 'm1', title: 'Solo Leveling' }],
};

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

describe('createRecipeProvider', () => {
  it('runs search through the worker runtime and returns normalized items', async () => {
    const parsed = recipe();
    const { port, run } = runtime(() => ok(SEARCH_RESULT));
    const provider = createRecipeProvider(parsed, {
      manifest: recipeToManifest(parsed, { checksum: 'digest' }),
      digest: 'digest',
      runtime: port,
    });

    const result = await provider.search!(
      { manifest: provider.manifest, providerId: 'comick-recipe' },
      { query: 'solo' },
    );
    expect(result.items).toHaveLength(1);
    expect(result.items[0]?.title).toBe('Solo Leveling');
    expect(run).toHaveBeenCalledWith('search', { query: 'solo' }, expect.any(Object));
  });

  it('only forwards params the recipe declares', async () => {
    const parsed = recipe();
    const { port, run } = runtime(() => ok(SEARCH_RESULT));
    const provider = providerFor(parsed, port);

    await provider.search!(
      { manifest: provider.manifest, providerId: 'comick-recipe' },
      { query: 'solo', page: 3, limit: 20 },
    );
    expect(run.mock.calls[0]?.[1]).toEqual({ query: 'solo' });
  });

  it('forwards the user rate override, timeout, gate wait and signal', async () => {
    const parsed = recipe();
    const { port, run } = runtime(() => ok(SEARCH_RESULT));
    const provider = providerFor(parsed, port);
    const controller = new AbortController();

    await provider.search!(
      {
        manifest: provider.manifest,
        providerId: 'comick-recipe',
        settings: { rateLimitOverrideRpm: 5 },
        signal: controller.signal,
        timeoutMs: 2_500,
        maxGateWaitMs: 900,
      },
      { query: 'solo' },
    );

    expect(run.mock.calls[0]?.[2]).toMatchObject({
      requestsPerMinute: 5,
      timeoutMs: 2_500,
      maxGateWaitMs: 900,
      signal: controller.signal,
    });
  });

  it('isolates a malformed response: one provider marks unavailable, another keeps working', async () => {
    const parsed = recipe();
    const onFailure = vi.fn<(error: unknown) => void>();
    const brokenPort = runtime(() =>
      err(
        createAppError({
          code: 'extensions.recipe.parse.invalid',
          message: 'Response is not valid JSON.',
        }),
      ),
    );
    const broken = createRecipeProvider(parsed, {
      manifest: recipeToManifest(parsed, { checksum: 'digest' }),
      digest: 'digest',
      runtime: brokenPort.port,
      onRuntimeFailure: onFailure,
    });

    await expect(
      broken.search!({ manifest: broken.manifest, providerId: 'comick-recipe' }, { query: 'solo' }),
    ).rejects.toMatchObject({ code: 'extensions.recipe.parse.invalid' });
    expect(onFailure).toHaveBeenCalledOnce();

    const healthy = providerFor(parsed, runtime(() => ok(SEARCH_RESULT)).port);
    const result = await healthy.search!(
      { manifest: healthy.manifest, providerId: 'comick-recipe' },
      { query: 'solo' },
    );
    expect(result.items).toHaveLength(1);
  });

  it('does not treat a transport failure as a structural recipe failure', async () => {
    const parsed = recipe();
    const onFailure = vi.fn<(error: unknown) => void>();
    const provider = createRecipeProvider(parsed, {
      manifest: recipeToManifest(parsed, { checksum: 'digest' }),
      digest: 'digest',
      runtime: runtime(() =>
        err(
          createAppError({
            code: 'extensions.recipe.transport.failed',
            message: 'Recipe request failed.',
            retryable: true,
          }),
        ),
      ).port,
      onRuntimeFailure: onFailure,
    });

    await expect(
      provider.search!(
        { manifest: provider.manifest, providerId: 'comick-recipe' },
        { query: 'solo' },
      ),
    ).rejects.toMatchObject({ code: 'extensions.recipe.transport.failed' });
    expect(onFailure).not.toHaveBeenCalled();
  });

  it('classifies only recipe structural errors as provider failures', () => {
    expect(isRecipeStructuralFailure({ code: 'extensions.recipe.parse.invalid' })).toBe(true);
    expect(isRecipeStructuralFailure({ code: 'extensions.recipe.domain.undeclared' })).toBe(true);
    expect(isRecipeStructuralFailure({ code: 'extensions.recipe.rpc.request_denied' })).toBe(true);
    expect(isRecipeStructuralFailure({ code: 'extensions.recipe.transport.failed' })).toBe(false);
    expect(isRecipeStructuralFailure({ code: 'extensions.recipe.rpc.timeout' })).toBe(false);
    expect(isRecipeStructuralFailure(new Error('boom'))).toBe(false);
  });
});

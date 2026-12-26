import { describe, expect, it, vi } from 'vitest';
import type { AppResult } from '@app/shared';
import { createAppError, err, ok } from '@app/shared';
import { RECIPE_ERROR_CODES, validateRecipeDocument, type Recipe } from '@app/extensions-sdk';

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

function chaptersRecipe(): Recipe {
  const parsed = validateRecipeDocument({
    schemaVersion: 1,
    id: 'chapters-recipe',
    name: 'Chapters (recipe)',
    version: '1.0.0',
    source: 'https://comick.dev',
    domains: ['api.comick.dev'],
    languages: ['en'],
    contentFlags: { nsfw: false, suggestive: false, violence: false },
    capabilities: ['chapters'],
    operations: {
      chapters: {
        response: 'json',
        request: {
          method: 'GET',
          url: 'https://api.comick.dev/chapters/{mangaId}',
          params: { mangaId: { type: 'string', minLength: 1, maxLength: 128 } },
        },
        items: 'json.data[]',
        map: { chapterId: 'id', title: 'title', index: 'index' },
      },
    },
  });
  if (!parsed.ok) throw new Error(parsed.error.message);
  return parsed.value;
}

function chapter(id: string, index: number) {
  return { id, releaseId: id, language: 'en', title: `Chapter ${index}`, index };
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
    const onAnswerAge = () => undefined;

    await provider.search!(
      {
        manifest: provider.manifest,
        providerId: 'comick-recipe',
        onAnswerAge,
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
      onAnswerAge,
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
    expect(isRecipeStructuralFailure({ code: 'extensions.recipe.continuation.limit' })).toBe(false);
    expect(isRecipeStructuralFailure({ code: 'extensions.recipe.limit.items' })).toBe(false);
    expect(isRecipeStructuralFailure({ code: 'extensions.recipe.limit.response' })).toBe(false);
    expect(isRecipeStructuralFailure({ code: 'extensions.recipe.limit.selector' })).toBe(false);
    expect(isRecipeStructuralFailure({ code: 'extensions.recipe.limit.time' })).toBe(false);
    expect(isRecipeStructuralFailure({ code: 'extensions.recipe.limit.budget' })).toBe(false);
    expect(isRecipeStructuralFailure(new Error('boom'))).toBe(false);
  });

  it('forwards the resolved content selection to the runtime', async () => {
    const parsed = recipe();
    const { port, run } = runtime(() => ok(SEARCH_RESULT));
    const provider = providerFor(parsed, port);
    await provider.search!(
      {
        manifest: provider.manifest,
        providerId: 'comick-recipe',
        contentSelection: { kind: 'only', tags: ['en', 'ja'] },
      },
      { query: 'solo' },
    );
    expect(run.mock.calls[0]?.[2]).toMatchObject({
      contentSelection: { kind: 'only', tags: ['en', 'ja'] },
    });
  });

  it('consumes v2 chapter continuations with dedupe and forwards each token', async () => {
    const parsed = chaptersRecipe();
    const contexts: RecipeRuntimeRunContext[] = [];
    let pass = 0;
    const { port, run } = runtime((_operation, _params, context) => {
      contexts.push(context);
      pass += 1;
      if (pass === 1) {
        return ok({
          items: [chapter('a', 1)],
          complete: false,
          next: 'tok-1',
          reason: 'page-limit',
        });
      }
      return ok({
        items: [chapter('a', 1), chapter('b', 2)],
        complete: true,
      });
    });
    const provider = providerFor(parsed, port);
    const chapters = await provider.getChapters!(
      {
        manifest: provider.manifest,
        providerId: 'chapters-recipe',
        contentSelection: { kind: 'only', tags: ['en'] },
      },
      'remote-1' as never,
    );
    expect(chapters.map((item) => item.id)).toEqual(['a', 'b']);
    expect(run).toHaveBeenCalledTimes(2);
    expect(contexts[0]?.continuation).toBeUndefined();
    expect(contexts[1]?.continuation).toBe('tok-1');
    expect(contexts[0]?.contentSelection).toEqual({ kind: 'only', tags: ['en'] });
  });

  it('stops a repeated continuation with a typed error', async () => {
    const parsed = chaptersRecipe();
    const { port, run } = runtime(() =>
      ok({ items: [chapter('a', 1)], complete: false, next: 'same-token' }),
    );
    const provider = providerFor(parsed, port);
    await expect(
      provider.getChapters!(
        { manifest: provider.manifest, providerId: 'chapters-recipe' },
        'remote-1' as never,
      ),
    ).rejects.toMatchObject({ code: RECIPE_ERROR_CODES.continuationInvalid });
    expect(run).toHaveBeenCalledTimes(2);
  });

  it('bounds continuation passes with a typed limit error', async () => {
    const parsed = chaptersRecipe();
    let token = 0;
    const { port, run } = runtime(() => {
      token += 1;
      return ok({ items: [chapter('a', 1)], complete: false, next: `tok-${token}` });
    });
    const provider = providerFor(parsed, port);
    await expect(
      provider.getChapters!(
        { manifest: provider.manifest, providerId: 'chapters-recipe' },
        'remote-1' as never,
      ),
    ).rejects.toMatchObject({ code: RECIPE_ERROR_CODES.continuationLimit });
    expect(run).toHaveBeenCalledTimes(5);
  });

  it('short-circuits a typed no-match before any network-backed operation runs', async () => {
    const parsed = chaptersRecipe();
    const { port, run } = runtime(() => ok({ items: [chapter('a', 1)], complete: true }));
    const provider = providerFor(parsed, port);
    await expect(
      provider.getChapters!(
        {
          manifest: provider.manifest,
          providerId: 'chapters-recipe',
          contentSelectionResolution: {
            selection: { kind: 'only', tags: ['ko'] },
            source: 'app',
            languages: [],
            noMatch: true,
            available: ['en', 'ja'],
          },
        },
        'remote-1' as never,
      ),
    ).rejects.toMatchObject({
      code: 'provider.content.no_match',
      details: { available: 'en,ja' },
    });
    expect(run).not.toHaveBeenCalled();
  });

  it('normalizes missing or und chapter languages to the manifest language for single-language providers only (#912)', async () => {
    const parsed = chaptersRecipe();
    const { port } = runtime(() =>
      ok({
        items: [
          { id: 'c1', releaseId: 'c1', title: 'One', index: 1 },
          { id: 'c2', releaseId: 'c2', language: 'und', title: 'Two', index: 2 },
          { id: 'c3', releaseId: 'c3', language: 'es', title: 'Three', index: 3 },
        ],
        complete: true,
      }),
    );
    const singleLang = createRecipeProvider(parsed, {
      manifest: { ...recipeToManifest(parsed, { checksum: 'digest' }), languages: ['en'] },
      digest: 'digest',
      runtime: port,
    });
    const singleResult = await singleLang.getChapters!(
      { manifest: singleLang.manifest, providerId: 'chapters-recipe' },
      'remote-1' as never,
    );
    expect(singleResult.map((item) => item.language)).toEqual(['en', 'en', 'es']);

    const multiLang = createRecipeProvider(parsed, {
      manifest: { ...recipeToManifest(parsed, { checksum: 'digest' }), languages: ['en', 'es'] },
      digest: 'digest',
      runtime: port,
    });
    const multiResult = await multiLang.getChapters!(
      { manifest: multiLang.manifest, providerId: 'chapters-recipe' },
      'remote-1' as never,
    );
    expect(multiResult.map((item) => item.language)).toEqual([undefined, 'und', 'es']);
  });

  it('omits mangaId when pages only declares chapterId', async () => {
    const parsed = validateRecipeDocument({
      schemaVersion: 2,
      id: 'chapter-only-pages',
      name: 'Chapter Only Pages',
      version: '1.0.0',
      source: 'https://example.org',
      domains: ['example.org'],
      languages: ['en'],
      contentFlags: { nsfw: false, suggestive: false, violence: false },
      capabilities: ['pages'],
      operations: {
        pages: {
          response: 'json',
          request: {
            method: 'GET',
            url: 'https://example.org/chapters/{chapterId}',
            params: { chapterId: { type: 'string', minLength: 1, maxLength: 64 } },
          },
          language: { mode: 'none' },
          items: 'json.pages[]',
          map: { imageUrl: 'url' },
        },
      },
    });
    if (!parsed.ok) throw new Error(parsed.error.message);

    const { port, run } = runtime(() => ok([{ index: 0, imageUrl: 'https://example.org/1.png' }]));
    const provider = providerFor(parsed.value, port);
    await provider.getPages!(
      { manifest: provider.manifest, providerId: 'chapter-only-pages' },
      'manga-42' as never,
      'ch-7' as never,
    );

    expect(run).toHaveBeenCalledWith('pages', { chapterId: 'ch-7' }, {});
  });

  it('forwards mangaId when pages declares both mangaId and chapterId', async () => {
    const parsed = validateRecipeDocument({
      schemaVersion: 2,
      id: 'manga-and-chapter-pages',
      name: 'Manga And Chapter Pages',
      version: '1.0.0',
      source: 'https://example.org',
      domains: ['example.org'],
      languages: ['en'],
      contentFlags: { nsfw: false, suggestive: false, violence: false },
      capabilities: ['pages'],
      operations: {
        pages: {
          response: 'json',
          request: {
            method: 'GET',
            url: 'https://example.org/manga/{mangaId}/chapters/{chapterId}',
            params: {
              mangaId: { type: 'string', minLength: 1, maxLength: 64 },
              chapterId: { type: 'string', minLength: 1, maxLength: 64 },
            },
          },
          language: { mode: 'none' },
          items: 'json.pages[]',
          map: { imageUrl: 'url' },
        },
      },
    });
    if (!parsed.ok) throw new Error(parsed.error.message);

    const { port, run } = runtime(() => ok([{ index: 0, imageUrl: 'https://example.org/1.png' }]));
    const provider = providerFor(parsed.value, port);
    await provider.getPages!(
      { manifest: provider.manifest, providerId: 'manga-and-chapter-pages' },
      'manga-42' as never,
      'ch-7' as never,
    );

    expect(run).toHaveBeenCalledWith('pages', { mangaId: 'manga-42', chapterId: 'ch-7' }, {});
  });
});

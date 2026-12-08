import { describe, expect, it, vi } from 'vitest';
import { validateRecipeDocument } from '@app/extensions-sdk';
import type { Recipe, RequestGate } from '@app/extensions-sdk';

import { isRecipeStructuralFailure, createRecipeProvider } from './recipe-provider.js';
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

function fakeGate(): RequestGate & { readonly acquire: ReturnType<typeof vi.fn> } {
  const acquire = vi.fn<RequestGate['acquire']>(async () => undefined);
  return {
    acquire,
    noteResponse: () => undefined,
    blockedUntilMs: () => undefined,
    remainingWaitMs: () => 0,
  };
}

const SEARCH_BODY = JSON.stringify({
  data: [{ hid: 'solo', title: 'Solo Leveling' }],
});

describe('createRecipeProvider', () => {
  it('runs search through the injected transport and returns normalized items', async () => {
    const fetchImpl = vi.fn<(input: RequestInfo | URL) => Promise<Response>>(
      async (_input: RequestInfo | URL) =>
        new Response(SEARCH_BODY, {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
    );
    const parsed = recipe();
    const manifest = recipeToManifest(parsed, { approvedForWeb: true, checksum: 'x' });
    const provider = createRecipeProvider(parsed, { manifest, fetchImpl });
    const result = await provider.search!(
      { manifest, providerId: 'comick-recipe' },
      { query: 'solo', limit: 20 },
    );
    expect(result.items).toHaveLength(1);
    expect(result.items[0]?.title).toBe('Solo Leveling');
    expect(fetchImpl).toHaveBeenCalledOnce();
    const requested = String(fetchImpl.mock.calls[0]?.[0]);
    expect(requested).toContain('https://api.comick.dev/search?q=solo');
  });

  it('reuses the shared per-provider gate and forwards the user override', async () => {
    const gate = fakeGate();
    const fetchImpl = vi.fn<(input: RequestInfo | URL) => Promise<Response>>(
      async () =>
        new Response(SEARCH_BODY, {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
    );
    const parsed = recipe();
    const manifest = recipeToManifest(parsed, { approvedForWeb: true, checksum: 'x' });
    const provider = createRecipeProvider(parsed, { manifest, fetchImpl, gate });
    await provider.search!(
      {
        manifest,
        providerId: 'comick-recipe',
        settings: { rateLimitOverrideRpm: 5 },
      },
      { query: 'solo' },
    );
    expect(gate.acquire).toHaveBeenCalledOnce();
    expect(gate.acquire.mock.calls[0]?.[0]).toMatchObject({ requestsPerMinute: 5 });
  });

  it('isolates a malformed response: one provider marks unavailable, another keeps working', async () => {
    const parsed = recipe();
    const manifest = recipeToManifest(parsed, { approvedForWeb: true, checksum: 'x' });

    const onFailure = vi.fn<(error: unknown) => void>();
    const broken = createRecipeProvider(parsed, {
      manifest,
      fetchImpl: async () =>
        new Response('this is not json', {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
      onRuntimeFailure: onFailure,
    });
    await expect(
      broken.search!({ manifest, providerId: 'comick-recipe' }, { query: 'solo' }),
    ).rejects.toMatchObject({ code: 'extensions.recipe.parse.invalid' });
    expect(onFailure).toHaveBeenCalledOnce();

    const healthy = createRecipeProvider(parsed, {
      manifest,
      fetchImpl: async () =>
        new Response(SEARCH_BODY, {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
    });
    const result = await healthy.search!(
      { manifest, providerId: 'comick-recipe' },
      { query: 'solo' },
    );
    expect(result.items).toHaveLength(1);
  });

  it('does not treat a transport failure as a structural recipe failure', async () => {
    const parsed = recipe();
    const manifest = recipeToManifest(parsed, { approvedForWeb: true, checksum: 'x' });
    const onFailure = vi.fn<(error: unknown) => void>();
    const provider = createRecipeProvider(parsed, {
      manifest,
      fetchImpl: async () => {
        throw new Error('network down');
      },
      onRuntimeFailure: onFailure,
    });
    await expect(
      provider.search!({ manifest, providerId: 'comick-recipe' }, { query: 'solo' }),
    ).rejects.toBeDefined();
    expect(onFailure).not.toHaveBeenCalled();
  });

  it('classifies only recipe structural errors as provider failures', () => {
    expect(isRecipeStructuralFailure({ code: 'extensions.recipe.parse.invalid' })).toBe(true);
    expect(isRecipeStructuralFailure({ code: 'extensions.recipe.domain.undeclared' })).toBe(true);
    expect(isRecipeStructuralFailure({ code: 'extensions.recipe.transport.failed' })).toBe(false);
    expect(isRecipeStructuralFailure(new Error('boom'))).toBe(false);
  });
});

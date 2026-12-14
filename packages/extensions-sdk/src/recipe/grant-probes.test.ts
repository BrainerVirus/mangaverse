import { describe, expect, it } from 'vitest';

import {
  createRecipeRpcJobMessage,
  encodeChapterContinuation,
  parseChapterContinuation,
  parseRecipeRpcMessage,
  RECIPE_ERROR_CODES,
  validateRecipeDocument,
  validateRecipeRequestIntent,
  type RecipeRpcJobFields,
} from '../index.js';

type JsonObject = Record<string, unknown>;

function probeRecipe(url: string): JsonObject {
  return {
    schemaVersion: 2,
    id: 'probe-recipe',
    name: 'Probe recipe',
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
          url,
          params: { query: { type: 'string', required: false, default: '' } },
        },
        items: 'json.data[]',
        map: { mangaId: 'id', title: 'title' },
      },
    },
  };
}

function validated(url: string): ReturnType<typeof validateRecipeDocument> {
  return validateRecipeDocument(probeRecipe(url));
}

function planDenialCode(url: string, template = 'https://api.example.com/search/{query}'): string {
  const recipe = validated(template);
  if (!recipe.ok) throw new Error(recipe.error.message);
  const result = validateRecipeRequestIntent(recipe.value, 'search', {
    url,
    method: 'GET',
    timeoutMs: 1_000,
  });
  return result.ok ? 'allowed' : result.error.code;
}

const FIELDS: RecipeRpcJobFields = {
  jobId: 'job-probe',
  instanceGeneration: 1,
  providerId: 'probe-recipe',
  recipeDigest: 'a'.repeat(64),
  operation: 'search',
};

function requestMessage(url: string, headers?: Record<string, string>) {
  return createRecipeRpcJobMessage('request', FIELDS, {
    requestId: 'req-1',
    url,
    method: 'GET',
    ...(headers !== undefined ? { headers } : {}),
    timeoutMs: 1_000,
  });
}

describe('request grant probes', () => {
  it('allows the declared path shape and default-port origin', () => {
    const recipe = validated('https://api.example.com/search/{query}');
    if (!recipe.ok) throw new Error(recipe.error.message);
    expect(
      validateRecipeRequestIntent(recipe.value, 'search', {
        url: 'https://api.example.com/search/one-touch',
        method: 'GET',
        timeoutMs: 1_000,
      }).ok,
    ).toBe(true);
  });

  it.each([
    'https://api.example.com/search/..%2f..%2fsecret',
    'https://api.example.com/search/a%2fb',
    'https://api.example.com/search/foo%5cbar',
    'https://api.example.com/search/%2e%2e%2fadmin',
    'https://api.example.com/search/a%252fb',
    'https://api.example.com/search/%252e%252e%252fadmin',
    'https://api.example.com/search/%25252fb',
    'https://api.example.com/search/a\\b',
    'https://api.example.com/search/../secret',
  ])('denies encoded/raw path traversal and separators: %s', (url) => {
    expect(planDenialCode(url)).toBe(RECIPE_ERROR_CODES.grantDenied);
  });

  it('denies a non-implicit port in the origin', () => {
    expect(planDenialCode('https://api.example.com:8443/search/one')).toBe(
      RECIPE_ERROR_CODES.grantDenied,
    );
  });

  it('accepts the implicit default https port', () => {
    const recipe = validated('https://api.example.com/search/{query}');
    if (!recipe.ok) throw new Error(recipe.error.message);
    expect(
      validateRecipeRequestIntent(recipe.value, 'search', {
        url: 'https://api.example.com:443/search/one',
        method: 'GET',
        timeoutMs: 1_000,
      }).ok,
    ).toBe(true);
  });

  it.each([
    'https://api.example.com/search?q=x;undeclared=2',
    'https://api.example.com/search?q=x%3Bundeclared=2',
    'https://api.example.com/search?q=x%253Bundeclared=2',
    'https://api.example.com/search?q=x%252525253Bundeclared=2',
    'https://api.example.com/search?q=x%252525250d%252525250aSet-Cookie:1',
    'https://api.example.com/search?q=x%252525255csmuggle',
    'https://api.example.com/search?q=x%0d%0aSet-Cookie:1',
    'https://api.example.com/search?q=x y',
    'https://api.example.com/search?q=x\ty',
    'https://api.example.com/search?q=x#frag',
    'https://user:pass@api.example.com/search?q=x',
  ])('denies query smuggling, fragment, whitespace and credentials: %s', (url) => {
    expect(planDenialCode(url, 'https://api.example.com/search?q={query}')).toBe(
      RECIPE_ERROR_CODES.grantDenied,
    );
  });

  it('allows a legitimate literal percent in a query value', () => {
    const url = 'https://api.example.com/search?q=50%25%20off';
    expect(planDenialCode(url, 'https://api.example.com/search?q={query}')).toBe('allowed');
    expect(parseRecipeRpcMessage(requestMessage(url)).ok).toBe(true);
  });

  it('denies extra ports, fragments, semicolons and control characters at RPC parse', () => {
    const queryRecipe = validated('https://api.example.com/search?q={query}');
    if (!queryRecipe.ok) throw new Error(queryRecipe.error.message);
    for (const url of [
      'https://api.example.com:8443/search?q=x',
      'https://api.example.com/search?q=x#frag',
      'https://api.example.com/search?q=x;undeclared=2',
      'https://api.example.com/search?q=x%3Bundeclared=2',
      'https://api.example.com/search?q=x%253Bundeclared=2',
      'https://api.example.com/search?q=x%252525253Bundeclared=2',
      'https://api.example.com/search?q=x%252525250d%252525250aSet-Cookie:1',
      'https://api.example.com/search?q=x%252525255csmuggle',
      'https://api.example.com/search?q=x%0d%0aSet-Cookie:1',
      'https://api.example.com/search?q=x y',
      'https://api.example.com/search?q=x\ty',
      'https://user:pass@api.example.com/search?q=x',
    ]) {
      const parsed = parseRecipeRpcMessage(requestMessage(url));
      expect(parsed.ok).toBe(false);
      if (parsed.ok) continue;
      expect(parsed.error.code).toBe(RECIPE_ERROR_CODES.rpcPayloadInvalid);
    }
    // Sanity: the parser still accepts the declared intent.
    expect(parseRecipeRpcMessage(requestMessage('https://api.example.com/search?q=x')).ok).toBe(
      true,
    );
  });

  it('rejects a full-feed language plan on non-chapters even without a local filter', () => {
    const recipe = probeRecipe('https://api.example.com/search/{query}');
    const operations = recipe['operations'] as JsonObject;
    (operations['search'] as JsonObject)['language'] = { mode: 'full-feed' };
    const result = validateRecipeDocument(recipe);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.code).toBe(RECIPE_ERROR_CODES.invalid);
    expect(result.error.details?.path).toBe('operations.search.language');
  });

  it('binds continuation tokens to provider, digest and operation with a checksum', async () => {
    const chapterRecipe = validateRecipeDocument({
      ...probeRecipe('https://api.example.com/chapters/{query}'),
      capabilities: ['chapters'],
      operations: {
        chapters: {
          response: 'json',
          request: {
            method: 'GET',
            url: 'https://api.example.com/chapters/{query}?page={page}',
            params: {
              query: { type: 'string', required: false, default: '' },
              page: { type: 'integer', min: 1, default: 1 },
            },
          },
          pagination: { mode: 'page', pageParam: 'page' },
          items: 'json.data[]',
          map: { chapterId: 'id', title: 'title', index: 'index' },
        },
      },
    });
    if (!chapterRecipe.ok) throw new Error(chapterRecipe.error.message);
    const op = chapterRecipe.value.operations.chapters;
    if (op === undefined || op.pagination === undefined) throw new Error('missing chapters');
    const binding = { providerId: 'probe-recipe', recipeDigest: 'a'.repeat(64) };
    const token = await encodeChapterContinuation({ mode: 'page', page: 2 }, binding, 'chapters');
    expect(token).toBeDefined();
    if (token === undefined) return;
    expect((await parseChapterContinuation(token, op, binding, 'chapters')).ok).toBe(true);
    const otherProvider = await parseChapterContinuation(
      token,
      op,
      { providerId: 'other-recipe', recipeDigest: binding.recipeDigest },
      'chapters',
    );
    expect(otherProvider).toMatchObject({
      ok: false,
      error: { code: RECIPE_ERROR_CODES.continuationInvalid },
    });
    const otherDigest = await parseChapterContinuation(
      token,
      op,
      { providerId: binding.providerId, recipeDigest: 'b'.repeat(64) },
      'chapters',
    );
    expect(otherDigest.ok).toBe(false);
    const flipped = `${token.slice(0, -1)}${token.endsWith('0') ? '1' : '0'}`;
    const bitFlip = await parseChapterContinuation(flipped, op, binding, 'chapters');
    expect(bitFlip).toMatchObject({
      ok: false,
      error: { code: RECIPE_ERROR_CODES.continuationInvalid },
    });
  });
});

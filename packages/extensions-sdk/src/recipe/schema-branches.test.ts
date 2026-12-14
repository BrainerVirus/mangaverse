import { describe, expect, it } from 'vitest';

import { RECIPE_ERROR_CODES } from './errors.js';
import { RECIPE_LIMITS } from './constants.js';
import { isRecipeDocument, parseRecipeDocument, validateRecipeDocument } from './schema.js';

type JsonObject = Record<string, unknown>;

function minimalRecipe(): JsonObject {
  return {
    schemaVersion: 1,
    id: 'fixture-recipe',
    name: 'Fixture recipe',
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
          url: 'https://api.example.com/search?q={query}',
          params: { query: { type: 'string' } },
        },
        items: 'json.data[]',
        map: { mangaId: 'id', title: 'title' },
      },
    },
  };
}

function search(recipe: JsonObject): JsonObject {
  return (recipe['operations'] as JsonObject)['search'] as JsonObject;
}

function params(recipe: JsonObject): JsonObject {
  return (search(recipe)['request'] as JsonObject)['params'] as JsonObject;
}

function invalidPath(recipe: unknown): string {
  const result = validateRecipeDocument(recipe);
  expect(result.ok).toBe(false);
  if (result.ok) throw new Error('expected an invalid recipe');
  expect(result.error.code).toBe(RECIPE_ERROR_CODES.invalid);
  return String(result.error.details?.path ?? '');
}

function v2Recipe(): JsonObject {
  return {
    schemaVersion: 2,
    id: 'v2-branch',
    name: 'V2 branch',
    version: '2.0.0',
    source: 'https://example.com',
    domains: ['api.example.com'],
    languages: ['en', 'es'],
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
    },
  };
}

describe('recipe schema branch validation', () => {
  it('rejects malformed slugs, versions, and empty version segments', () => {
    for (const id of ['', '-bad', 'bad-', 'a--b', 'Bad', 'a'.repeat(65)]) {
      expect(invalidPath({ ...minimalRecipe(), id })).toBe('id');
    }
    for (const version of ['1.2', '1.2.', '1..0', '1.2.x', 'v1.2.3']) {
      expect(invalidPath({ ...minimalRecipe(), version })).toBe('version');
    }
  });

  it('enforces param spec type-specific bounds, defaults, enums, and names', () => {
    const cases: Array<[string, Record<string, unknown>, string]> = [
      ['string min', { type: 'string', min: 1 }, 'operations.search.request.params.query'],
      ['string max', { type: 'string', max: 1 }, 'operations.search.request.params.query'],
      [
        'string length order',
        { type: 'string', minLength: 5, maxLength: 2 },
        'operations.search.request.params.query',
      ],
      [
        'string default type',
        { type: 'string', default: 1 },
        'operations.search.request.params.query.default',
      ],
      [
        'string enum type',
        { type: 'string', enum: ['a', 1] },
        'operations.search.request.params.query.enum',
      ],
      [
        'integer minLength',
        { type: 'integer', minLength: 1 },
        'operations.search.request.params.query',
      ],
      [
        'integer min over max',
        { type: 'integer', min: 5, max: 2 },
        'operations.search.request.params.query',
      ],
      [
        'integer default fraction',
        { type: 'integer', default: 1.5 },
        'operations.search.request.params.query.default',
      ],
      [
        'integer enum fraction',
        { type: 'integer', enum: [1.5] },
        'operations.search.request.params.query.enum',
      ],
      ['boolean min', { type: 'boolean', min: 1 }, 'operations.search.request.params.query'],
      ['boolean max', { type: 'boolean', max: 1 }, 'operations.search.request.params.query'],
      [
        'boolean minLength',
        { type: 'boolean', minLength: 1 },
        'operations.search.request.params.query',
      ],
      [
        'boolean default type',
        { type: 'boolean', default: 'true' },
        'operations.search.request.params.query.default',
      ],
      [
        'boolean enum type',
        { type: 'boolean', enum: [true, 'false'] },
        'operations.search.request.params.query.enum',
      ],
    ];
    for (const [_label, spec, path] of cases) {
      const recipe = minimalRecipe();
      (params(recipe) as JsonObject)['query'] = spec;
      expect(invalidPath(recipe)).toBe(path);
    }

    const badName = minimalRecipe();
    (params(badName) as JsonObject)['1bad'] = { type: 'string' };
    expect(invalidPath(badName)).toContain('operations.search.request.params');
  });

  it('rejects malformed request templates and v2 request authority/query shapes', () => {
    const stray = minimalRecipe();
    (search(stray)['request'] as JsonObject)['url'] = 'https://api.example.com/search?q={';
    expect(invalidPath(stray)).toBe('operations.search.request.url');

    const ported = v2Recipe();
    ((ported['operations'] as JsonObject)['search'] as JsonObject)['request'] = {
      method: 'GET',
      url: 'https://api.example.com:8443/search?q={query}',
      params: { query: { type: 'string' } },
    };
    expect(invalidPath(ported)).toBe('operations.search.request.url');

    const templatedName = v2Recipe();
    ((templatedName['operations'] as JsonObject)['search'] as JsonObject)['request'] = {
      method: 'GET',
      url: 'https://api.example.com/search?{key}=1',
      params: { key: { type: 'string' } },
    };
    expect(invalidPath(templatedName)).toBe('operations.search.request.url');
  });

  it('validates language aliases counts, syntax, duplicates, and canonical targets', () => {
    const tooMany = minimalRecipe();
    tooMany['languageAliases'] = Object.fromEntries(
      Array.from({ length: 33 }, (_, i) => [`en-x${i}`, 'en']),
    );
    expect(invalidPath(tooMany)).toBe('languageAliases');

    const badSyntax = minimalRecipe();
    badSyntax['languageAliases'] = { '1x': 'en' };
    expect(invalidPath(badSyntax)).toBe('languageAliases.1x');

    const duplicate = minimalRecipe();
    duplicate['languageAliases'] = { 'en-US': 'en', 'en-us': 'en' };
    expect(invalidPath(duplicate)).toBe('languageAliases.en-us');

    const nonCanonical = minimalRecipe();
    nonCanonical['languageAliases'] = { xx: 'pt-br' };
    expect(invalidPath(nonCanonical)).toBe('languageAliases.xx');

    const ok = minimalRecipe();
    ok['languageAliases'] = { xx: 'pt-BR' };
    expect(validateRecipeDocument(ok).ok).toBe(true);
  });

  it('requires every operation to be declared in capabilities', () => {
    const recipe = minimalRecipe();
    (recipe['operations'] as JsonObject)['detail'] = structuredClone(search(recipe));
    expect(invalidPath(recipe)).toBe('operations.detail');
  });

  it('bounds serialized recipe documents and identifies v1/v2 documents', () => {
    const oversized = `"${'x'.repeat(RECIPE_LIMITS.documentBytes)}"`;
    const tooLarge = parseRecipeDocument(oversized);
    expect(tooLarge.ok).toBe(false);
    if (tooLarge.ok) throw new Error('expected oversized rejection');
    expect(tooLarge.error.code).toBe(RECIPE_ERROR_CODES.documentTooLarge);
    expect(isRecipeDocument(v2Recipe())).toBe(true);
    expect(isRecipeDocument({ schemaVersion: 2, id: 'broken' })).toBe(false);
    expect(isRecipeDocument({ schemaVersion: 9 })).toBe(false);
  });
});

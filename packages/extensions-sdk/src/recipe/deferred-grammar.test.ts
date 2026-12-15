import { describe, expect, it } from 'vitest';

import { RECIPE_ERROR_CODES } from './errors.js';
import { validateRecipeDocument } from './schema.js';

type JsonObject = Record<string, unknown>;

function baseRecipe(): JsonObject {
  return {
    schemaVersion: 2,
    id: 'deferred-fixture',
    name: 'Deferred grammar fixture',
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
    },
  };
}

function searchOf(recipe: JsonObject): JsonObject {
  return (recipe['operations'] as JsonObject)['search'] as JsonObject;
}

function typedInvalidPath(recipe: unknown): string {
  const result = validateRecipeDocument(recipe);
  expect(result.ok).toBe(false);
  if (result.ok) return '';
  expect(result.error.code).toBe(RECIPE_ERROR_CODES.invalid);
  return typeof result.error.details?.path === 'string' ? result.error.details.path : '';
}

/**
 * S9 deferred grammar stage (proposal §A.5 T2). The mapping-layer core landed
 * in this slice: `firstWhere`/`sortBy`, `path-segment`/`split`/`base64`/
 * `base64-decode` transforms and the bounded extended CSS subset (`:not`,
 * `:nth-child`, `+`/`~`, `:contains`, `:has`). The rest of the original deferral
 * stays explicitly rejected typed: declared browse latest/popular sections and
 * multi-step request plans (see README "Limitations" for the design note).
 */
describe('S9 grammar v2: implemented constructs validate and remaining deferrals reject typed', () => {
  it('accepts firstWhere and sortBy relationship predicates in v2 documents', () => {
    const firstWhere = baseRecipe();
    (searchOf(firstWhere)['map'] as JsonObject)['coverUrl'] = {
      path: 'relationships',
      firstWhere: { field: 'type', equals: 'cover_art', select: 'attributes.fileName' },
    };
    expect(validateRecipeDocument(firstWhere).ok).toBe(true);

    const sortBy = baseRecipe();
    (searchOf(sortBy)['map'] as JsonObject)['title'] = {
      path: 'relationships',
      sortBy: 'attributes.title',
      select: 'attributes.name',
    };
    expect(validateRecipeDocument(sortBy).ok).toBe(true);
  });

  it.each([
    ['path-segment', 'path-segment'],
    ['path-segment-indexed', { name: 'path-segment', index: 1 }],
    ['split', { name: 'split', separator: '/', index: 1 }],
    ['base64', 'base64'],
    ['base64-decode', 'base64-decode'],
  ])('accepts the implemented %s transform in v2 documents', (_label, transform) => {
    const recipe = baseRecipe();
    (searchOf(recipe)['map'] as JsonObject)['title'] = { path: 'title', transform };
    expect(validateRecipeDocument(recipe).ok).toBe(true);
  });

  it.each(['h2:not(.draft)', 'li:nth-child(2)', 'a + b', 'a ~ b', 'div:contains(x)', 'div:has(a)'])(
    'accepts the extended CSS subset selector %s in v2 documents',
    (selector) => {
      const recipe = baseRecipe();
      const search = searchOf(recipe);
      search['response'] = 'html';
      search['items'] = '.card';
      search['map'] = {
        mangaId: { selector: '.id' },
        title: { selector },
      };
      expect(validateRecipeDocument(recipe).ok).toBe(true);
    },
  );

  it('still rejects firstWhere and sortBy transform names and v1 documents with new constructs', () => {
    for (const name of ['firstWhere', 'sortBy']) {
      const recipe = baseRecipe();
      (searchOf(recipe)['map'] as JsonObject)['title'] = { path: 'title', transform: name };
      expect(typedInvalidPath(recipe)).toContain('operations.search.map.title');
    }

    const v1 = baseRecipe();
    v1['schemaVersion'] = 1;
    (searchOf(v1)['map'] as JsonObject)['coverUrl'] = {
      path: 'relationships',
      firstWhere: { field: 'type', equals: 'cover_art' },
    };
    expect(typedInvalidPath(v1)).toContain('operations.search.map.coverUrl');

    const v1Transform = baseRecipe();
    v1Transform['schemaVersion'] = 1;
    (searchOf(v1Transform)['map'] as JsonObject)['title'] = {
      path: 'title',
      transform: 'base64-decode',
    };
    expect(typedInvalidPath(v1Transform)).toContain('operations.search.map.title');

    const v1Selector = baseRecipe();
    v1Selector['schemaVersion'] = 1;
    const search = searchOf(v1Selector);
    search['response'] = 'html';
    search['items'] = '.card';
    search['map'] = {
      mangaId: { selector: '.id' },
      title: { selector: 'div:has(a)' },
    };
    expect(typedInvalidPath(v1Selector)).toContain('operations.search.map.title.selector');
  });

  it('still rejects declared browse latest/popular sections instead of ignoring them', () => {
    const browse = baseRecipe();
    (browse['operations'] as JsonObject)['browseLatest'] = structuredClone(searchOf(browse));
    expect(typedInvalidPath(browse)).toContain('browseLatest');

    const sections = baseRecipe();
    sections['sections'] = { latest: { operation: 'search' }, popular: { operation: 'search' } };
    expect(typedInvalidPath(sections)).toBe('sections');
  });

  it('still rejects multi-step request plans instead of silently running the first step', () => {
    const requestSteps = baseRecipe();
    (searchOf(requestSteps)['request'] as JsonObject)['steps'] = [
      { url: 'https://api.example.com/search?q={query}' },
    ];
    expect(typedInvalidPath(requestSteps)).toContain('operations.search.request');

    const operationSteps = baseRecipe();
    searchOf(operationSteps)['steps'] = [
      { id: 'step0', url: 'https://api.example.com/search?q={query}' },
    ];
    expect(typedInvalidPath(operationSteps)).toContain('operations.search.steps');
  });
});

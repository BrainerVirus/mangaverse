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

/**
 * These constructs are the deferred S9 grammar stage (proposal §A.5 T2), not
 * silently stubbed in S15. A document using one must fail validation typed.
 */
function typedInvalidPath(recipe: unknown): string {
  const result = validateRecipeDocument(recipe);
  expect(result.ok).toBe(false);
  if (result.ok) return '';
  expect(result.error.code).toBe(RECIPE_ERROR_CODES.invalid);
  return typeof result.error.details?.path === 'string' ? result.error.details.path : '';
}

describe('deferred S9 grammar fails validation typed', () => {
  it('rejects firstWhere and sortBy relationship predicates instead of ignoring them', () => {
    const firstWhere = baseRecipe();
    (searchOf(firstWhere)['map'] as JsonObject)['coverUrl'] = {
      path: 'relationships',
      firstWhere: { field: 'type', equals: 'cover_art' },
    };
    expect(typedInvalidPath(firstWhere)).toContain('operations.search.map.coverUrl');

    const sortBy = baseRecipe();
    (searchOf(sortBy)['map'] as JsonObject)['title'] = {
      sortBy: 'attributes.title',
    };
    expect(typedInvalidPath(sortBy)).toContain('operations.search.map.title');
  });

  it.each(['firstWhere', 'sortBy', 'path-segment', 'split', 'base64', 'base64-decode'])(
    'rejects the deferred %s transform',
    (transform) => {
      const recipe = baseRecipe();
      (searchOf(recipe)['map'] as JsonObject)['title'] = { path: 'title', transform };
      expect(typedInvalidPath(recipe)).toContain('operations.search.map.title');
    },
  );

  it.each(['h2:not(.draft)', 'li:nth-child(2)', 'a + b', 'a ~ b', 'div:contains(x)', 'div:has(a)'])(
    'rejects the extended CSS subset selector %s',
    (selector) => {
      const recipe = baseRecipe();
      const search = searchOf(recipe);
      search['response'] = 'html';
      search['items'] = '.card';
      search['map'] = {
        mangaId: { selector: '.id' },
        title: { selector },
      };
      expect(typedInvalidPath(recipe)).toContain('selector');
    },
  );

  it('rejects declared browse latest/popular sections instead of ignoring them', () => {
    const browse = baseRecipe();
    (browse['operations'] as JsonObject)['browseLatest'] = structuredClone(searchOf(browse));
    expect(typedInvalidPath(browse)).toContain('browseLatest');

    const sections = baseRecipe();
    sections['sections'] = { latest: { operation: 'search' }, popular: { operation: 'search' } };
    expect(typedInvalidPath(sections)).toBe('sections');
  });

  it('rejects multi-step request plans instead of silently running the first step', () => {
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

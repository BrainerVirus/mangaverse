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
 * S9 mapping/grammar stage (proposal §A.5 T2). `firstWhere`/`sortBy`,
 * `path-segment`/`split`/`replace`/`base64`/`base64-decode` transforms, the
 * bounded extended CSS subset (`:not`, `:nth-child`, `+`/`~`, `:contains`,
 * `:has`), explicit browse latest/popular operations with declared sections
 * and multi-step request plans have all landed. The S9 deferred grammar list is
 * empty; what remains here pins typed rejection of v1 and malformed spellings.
 */
describe('S9 grammar v2: implemented constructs validate and malformed/v1 shapes reject typed', () => {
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
    ['replace', { name: 'replace', pattern: 'old', replacement: 'new' }],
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

    const v1Replace = baseRecipe();
    v1Replace['schemaVersion'] = 1;
    (searchOf(v1Replace)['map'] as JsonObject)['title'] = {
      path: 'title',
      transform: { name: 'replace', pattern: 'old', replacement: 'new' },
    };
    expect(typedInvalidPath(v1Replace)).toContain('operations.search.map.title');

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

  it('accepts declared browse latest/popular operations and sections that reference them', () => {
    const browse = baseRecipe();
    const operations = browse['operations'] as JsonObject;
    operations['browseLatest'] = structuredClone(searchOf(browse));
    operations['browsePopular'] = structuredClone(searchOf(browse));
    browse['capabilities'] = ['search', 'browseLatest', 'browsePopular'];
    browse['sections'] = {
      latest: { operation: 'browseLatest' },
      popular: { operation: 'browsePopular' },
    };
    expect(validateRecipeDocument(browse).ok).toBe(true);
  });

  it('still rejects malformed browse declarations typed instead of ignoring or downgrading them', () => {
    const v1 = baseRecipe();
    v1['schemaVersion'] = 1;
    (v1['operations'] as JsonObject)['browseLatest'] = structuredClone(searchOf(v1));
    expect(typedInvalidPath(v1)).toContain('browseLatest');

    const undeclaredCapability = baseRecipe();
    (undeclaredCapability['operations'] as JsonObject)['browseLatest'] = structuredClone(
      searchOf(undeclaredCapability),
    );
    expect(typedInvalidPath(undeclaredCapability)).toBe('operations.browseLatest');

    const genericSearchSection = baseRecipe();
    genericSearchSection['sections'] = {
      latest: { operation: 'search' },
      popular: { operation: 'search' },
    };
    expect(typedInvalidPath(genericSearchSection)).toBe('sections.latest.operation');

    const mismatch = baseRecipe();
    const mismatchOperations = mismatch['operations'] as JsonObject;
    mismatchOperations['browseLatest'] = structuredClone(searchOf(mismatch));
    mismatchOperations['browsePopular'] = structuredClone(searchOf(mismatch));
    mismatch['capabilities'] = ['search', 'browseLatest', 'browsePopular'];
    mismatch['sections'] = { popular: { operation: 'browseLatest' } };
    expect(typedInvalidPath(mismatch)).toBe('sections.popular.operation');

    const nonGet = baseRecipe();
    const nonGetOp = structuredClone(searchOf(nonGet));
    (nonGetOp['request'] as JsonObject)['method'] = 'HEAD';
    (nonGet['operations'] as JsonObject)['browseLatest'] = nonGetOp;
    nonGet['capabilities'] = ['search', 'browseLatest'];
    expect(typedInvalidPath(nonGet)).toBe('operations.browseLatest.request.method');

    const fullFeed = baseRecipe();
    const fullFeedOp = structuredClone(searchOf(fullFeed));
    fullFeedOp['language'] = { mode: 'full-feed' };
    (fullFeed['operations'] as JsonObject)['browseLatest'] = fullFeedOp;
    fullFeed['capabilities'] = ['search', 'browseLatest'];
    expect(typedInvalidPath(fullFeed)).toBe('operations.browseLatest.language');
  });

  it('accepts multi-step request plans in v2 and rejects any step syntax in v1', () => {
    const multiStep = baseRecipe();
    const search = searchOf(multiStep);
    delete search['request'];
    search['steps'] = [
      {
        method: 'GET',
        url: 'https://api.example.com/lookup?q={query}',
        params: { query: { type: 'string', required: false, default: '' } },
      },
      {
        method: 'GET',
        url: 'https://api.example.com/search/{remoteId}',
        params: {
          remoteId: {
            type: 'string',
            minLength: 1,
            maxLength: 64,
            from: '${step0.body.data.token}',
          },
        },
      },
    ];
    expect(validateRecipeDocument(multiStep).ok).toBe(true);

    const v1OperationSteps = baseRecipe();
    v1OperationSteps['schemaVersion'] = 1;
    const v1Search = searchOf(v1OperationSteps);
    v1Search['steps'] = [{ method: 'GET', url: 'https://api.example.com/search?q={query}' }];
    expect(typedInvalidPath(v1OperationSteps)).toContain('operations.search.steps');

    const v1RequestSteps = baseRecipe();
    v1RequestSteps['schemaVersion'] = 1;
    (searchOf(v1RequestSteps)['request'] as JsonObject)['steps'] = [
      { method: 'GET', url: 'https://api.example.com/search?q={query}' },
    ];
    expect(typedInvalidPath(v1RequestSteps)).toContain('operations.search.request');
  });
});

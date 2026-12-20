import { describe, expect, it } from 'vitest';

import { RECIPE_ERROR_CODES } from './errors.js';
import { validateRecipeDocument } from './schema.js';
import { loadJson } from './__tests__/support.js';

type JsonObject = Record<string, unknown>;

function v2Recipe(overrides: JsonObject = {}): JsonObject {
  return {
    schemaVersion: 2,
    id: 'v2-fixture',
    name: 'V2 fixture',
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
        language: { mode: 'repeated', queryParam: 'language' },
        items: 'json.data[]',
        map: { mangaId: 'id', title: 'title' },
      },
    },
    ...overrides,
  };
}

function expectInvalid(recipe: unknown, path: string): string {
  const result = validateRecipeDocument(recipe);
  expect(result.ok).toBe(false);
  if (result.ok) throw new Error('expected an invalid recipe');
  expect(result.error.code).toBe(RECIPE_ERROR_CODES.invalid);
  expect(result.error.details?.path).toBe(path);
  return path;
}

describe('recipe v2 schema', () => {
  it('accepts a v2 document and every example document (v1 or migrated v2)', () => {
    expect(validateRecipeDocument(v2Recipe()).ok).toBe(true);
    for (const name of ['mangadex', 'comick', 'html-fixture', 'mangaupdates']) {
      const result = validateRecipeDocument(loadJson(`../examples/${name}.recipe.json`));
      expect(result.ok).toBe(true);
    }
  });

  it('rejects a version outside the supported discriminants', () => {
    const result = validateRecipeDocument({ ...v2Recipe(), schemaVersion: 3 });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.code).toBe(RECIPE_ERROR_CODES.unsupportedVersion);
  });

  it('requires canonical, unique v2 languages', () => {
    expect(expectInvalid(v2Recipe({ languages: ['pt-br'] }), 'languages.0')).toBe('languages.0');
    expect(expectInvalid(v2Recipe({ languages: ['en', 'en'] }), 'languages.1')).toBe('languages.1');
  });

  it('refuses a language query name that collides with a declared param', () => {
    const recipe = v2Recipe();
    const operations = recipe['operations'] as JsonObject;
    (operations['search'] as JsonObject)['language'] = { mode: 'one', queryParam: 'query' };
    expect(expectInvalid(recipe, 'operations.search.language.queryParam')).toBe(
      'operations.search.language.queryParam',
    );
  });

  it('refuses a language query name already literal in the URL template', () => {
    const recipe = v2Recipe();
    const operations = recipe['operations'] as JsonObject;
    const search = operations['search'] as JsonObject;
    search['language'] = { mode: 'one', queryParam: 'language' };
    search['request'] = {
      method: 'GET',
      url: 'https://api.example.com/search?q={query}&language=en',
      params: { query: { type: 'string', required: false, default: '' } },
    };
    expect(expectInvalid(recipe, 'operations.search.language.queryParam')).toBe(
      'operations.search.language.queryParam',
    );
  });

  it('requires a chapter full feed to declare its local filter', () => {
    const recipe = v2Recipe({
      capabilities: ['chapters'],
      operations: {
        chapters: {
          response: 'json',
          request: {
            method: 'GET',
            url: 'https://api.example.com/chapters/{mangaId}',
            params: { mangaId: { type: 'string' } },
          },
          language: { mode: 'full-feed' },
          items: 'json.data[]',
          map: {
            chapterId: 'id',
            title: 'title',
            index: 'index',
            language: 'language',
          },
        },
      },
    });
    expect(expectInvalid(recipe, 'operations.chapters.language')).toBe(
      'operations.chapters.language',
    );
  });

  it('refuses full-feed outright on non-chapters, even without a local filter', () => {
    const recipe = v2Recipe();
    const operations = recipe['operations'] as JsonObject;
    (operations['search'] as JsonObject)['language'] = { mode: 'full-feed' };
    expect(expectInvalid(recipe, 'operations.search.language')).toBe('operations.search.language');
  });

  it('refuses a local filter outside chapters', () => {
    const recipe = v2Recipe();
    const operations = recipe['operations'] as JsonObject;
    (operations['search'] as JsonObject)['language'] = {
      mode: 'full-feed',
      localFilter: 'chapter-language',
    };
    expect(expectInvalid(recipe, 'operations.search.language')).toBe('operations.search.language');
  });

  it('accepts imageReferer origin on v2 pages and refuses it on other operations', () => {
    const recipe = v2Recipe({
      capabilities: ['pages'],
      operations: {
        pages: {
          response: 'json',
          request: {
            method: 'GET',
            url: 'https://api.example.com/manga/{mangaId}/chapter/{chapterId}',
            params: { mangaId: { type: 'string' }, chapterId: { type: 'string' } },
          },
          items: 'json.pages[]',
          map: { imageUrl: 'url' },
          imageReferer: 'origin',
        },
      },
    });
    expect(validateRecipeDocument(recipe).ok).toBe(true);

    const onSearch = v2Recipe();
    const operations = onSearch['operations'] as JsonObject;
    (operations['search'] as JsonObject)['imageReferer'] = 'origin';
    expect(expectInvalid(onSearch, 'operations.search.imageReferer')).toBe(
      'operations.search.imageReferer',
    );
  });

  it('accepts a v2 root imageReferer origin and refuses any other value', () => {
    expect(validateRecipeDocument(v2Recipe({ imageReferer: 'origin' })).ok).toBe(true);
    expect(expectInvalid(v2Recipe({ imageReferer: 'cdn' }), 'imageReferer')).toBe('imageReferer');
  });

  it('refuses a templated host and a fragment in a v2 request', () => {
    const templated = v2Recipe();
    ((templated['operations'] as JsonObject)['search'] as JsonObject)['request'] = {
      method: 'GET',
      url: 'https://{host}/search?q={query}',
      params: { host: { type: 'string' }, query: { type: 'string' } },
    };
    expect(expectInvalid(templated, 'operations.search.request.url')).toBe(
      'operations.search.request.url',
    );

    const fragment = v2Recipe();
    ((fragment['operations'] as JsonObject)['search'] as JsonObject)['request'] = {
      method: 'GET',
      url: 'https://api.example.com/search?q={query}#frag',
      params: { query: { type: 'string' } },
    };
    expect(expectInvalid(fragment, 'operations.search.request.url')).toBe(
      'operations.search.request.url',
    );
  });
});

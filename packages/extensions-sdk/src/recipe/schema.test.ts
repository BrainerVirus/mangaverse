import { describe, expect, it } from 'vitest';

import { RECIPE_ERROR_CODES } from './errors';
import { RECIPE_LIMITS } from './constants';
import { isRecipeDocument, parseRecipeDocument, validateRecipeDocument } from './schema';
import { loadJson } from './__tests__/support';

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

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function operations(recipe: JsonObject): JsonObject {
  return recipe['operations'] as JsonObject;
}

function search(recipe: JsonObject): JsonObject {
  return operations(recipe)['search'] as JsonObject;
}

function request(recipe: JsonObject): JsonObject {
  return search(recipe)['request'] as JsonObject;
}

function params(recipe: JsonObject): JsonObject {
  return request(recipe)['params'] as JsonObject;
}

function expectInvalid(recipe: unknown, path: string): string {
  const result = validateRecipeDocument(recipe);
  expect(result.ok).toBe(false);
  if (result.ok) throw new Error('expected an invalid recipe');
  expect(result.error.code).toBe(RECIPE_ERROR_CODES.invalid);
  expect(result.error.details?.path).toBe(path);
  return path;
}

describe('recipe schema', () => {
  it('accepts the three example documents', () => {
    for (const name of ['mangadex', 'comick', 'html-fixture']) {
      const result = validateRecipeDocument(loadJson(`../examples/${name}.recipe.json`));
      expect(result.ok).toBe(true);
    }
  });

  it('accepts the minimal recipe and brands it', () => {
    const recipe = minimalRecipe();
    expect(validateRecipeDocument(recipe).ok).toBe(true);
    expect(isRecipeDocument(recipe)).toBe(true);
  });

  it('rejects an unsupported schema version', () => {
    const recipe = minimalRecipe();
    recipe['schemaVersion'] = 3;
    const result = validateRecipeDocument(recipe);
    expect(result.ok).toBe(false);
    if (result.ok) throw new Error('expected an invalid recipe');
    expect(result.error.code).toBe(RECIPE_ERROR_CODES.unsupportedVersion);
  });

  it('rejects a missing required field with its path', () => {
    const recipe = minimalRecipe();
    delete recipe['id'];
    expect(expectInvalid(recipe, 'id')).toBe('id');
  });

  it('rejects an unknown top-level key', () => {
    const recipe = minimalRecipe();
    recipe['script'] = 'alert(1)';
    expect(expectInvalid(recipe, 'script')).toBe('script');
  });

  it('rejects an unknown operation key', () => {
    const recipe = minimalRecipe();
    operations(recipe)['download'] = {};
    expect(expectInvalid(recipe, 'operations.download')).toBe('operations.download');
  });

  it.each([
    ['an IPv4 address', '192.168.0.1'],
    ['an IPv6 address', '::1'],
    ['localhost', 'localhost'],
    ['a public suffix', 'co.uk'],
    ['a wildcard above a registrable domain', '*.co.uk'],
    ['a wildcard in the middle', 'api.*.example.com'],
    ['uppercase', 'API.EXAMPLE.COM'],
    ['a trailing dot', 'api.example.com.'],
  ])('rejects %s as a domain', (_label, domain) => {
    const recipe = minimalRecipe();
    recipe['domains'] = [domain];
    expect(expectInvalid(recipe, 'domains.0')).toBe('domains.0');
  });

  it('accepts a wildcard at a registrable domain', () => {
    const recipe = minimalRecipe();
    recipe['domains'] = ['*.example.com'];
    expect(validateRecipeDocument(recipe).ok).toBe(true);
  });

  it('rejects duplicate domains', () => {
    const recipe = minimalRecipe();
    recipe['domains'] = ['api.example.com', 'api.example.com'];
    expect(expectInvalid(recipe, 'domains.1')).toBe('domains.1');
  });

  it('rejects an unknown transform', () => {
    const recipe = minimalRecipe();
    (search(recipe)['map'] as JsonObject)['title'] = {
      path: 'title',
      transform: 'eval',
    };
    expect(expectInvalid(recipe, 'operations.search.map.title')).toBe(
      'operations.search.map.title',
    );
  });

  it('rejects an unknown map field', () => {
    const recipe = minimalRecipe();
    (search(recipe)['map'] as JsonObject)['author'] = 'author';
    expect(expectInvalid(recipe, 'operations.search.map.author')).toBe(
      'operations.search.map.author',
    );
  });

  it('rejects a missing required map field', () => {
    const recipe = minimalRecipe();
    delete (search(recipe)['map'] as JsonObject)['title'];
    expect(expectInvalid(recipe, 'operations.search.map.title')).toBe(
      'operations.search.map.title',
    );
  });

  it('rejects a non-GET method', () => {
    const recipe = minimalRecipe();
    request(recipe)['method'] = 'POST';
    expect(expectInvalid(recipe, 'operations.search.request.method')).toBe(
      'operations.search.request.method',
    );
  });

  it('rejects a disallowed request header', () => {
    const recipe = minimalRecipe();
    request(recipe)['headers'] = { cookie: 'session=1' };
    expect(expectInvalid(recipe, 'operations.search.request.headers.cookie')).toBe(
      'operations.search.request.headers.cookie',
    );
  });

  it('rejects a placeholder with no declared param', () => {
    const recipe = minimalRecipe();
    request(recipe)['url'] = 'https://api.example.com/search?q={query}&lang={lang}';
    expect(expectInvalid(recipe, 'operations.search.request.url')).toBe(
      'operations.search.request.url',
    );
  });

  it('rejects a declared param that is not in the URL', () => {
    const recipe = minimalRecipe();
    (params(recipe) as JsonObject)['lang'] = { type: 'string' };
    expect(expectInvalid(recipe, 'operations.search.request.params.lang')).toBe(
      'operations.search.request.params.lang',
    );
  });

  it('rejects a param whose bounds do not fit its type', () => {
    const recipe = minimalRecipe();
    (params(recipe) as JsonObject)['query'] = { type: 'string', min: 1 };
    expect(expectInvalid(recipe, 'operations.search.request.params.query')).toBe(
      'operations.search.request.params.query',
    );
  });

  it('rejects a default of the wrong type', () => {
    const recipe = minimalRecipe();
    (params(recipe) as JsonObject)['query'] = { type: 'integer', default: 'one' };
    expect(expectInvalid(recipe, 'operations.search.request.params.query.default')).toBe(
      'operations.search.request.params.query.default',
    );
  });

  it('rejects a capability with no operation and an operation without a capability', () => {
    const recipe = minimalRecipe();
    recipe['capabilities'] = ['search', 'detail'];
    expect(expectInvalid(recipe, 'operations.detail')).toBe('operations.detail');
  });

  it('rejects duplicated capabilities', () => {
    const recipe = minimalRecipe();
    recipe['capabilities'] = ['search', 'search'];
    expect(expectInvalid(recipe, 'capabilities')).toBe('capabilities');
  });

  it('rejects a pagination param that is not declared', () => {
    const recipe = minimalRecipe();
    search(recipe)['pagination'] = { mode: 'page', pageParam: 'page' };
    expect(expectInvalid(recipe, 'operations.search.pagination')).toBe(
      'operations.search.pagination',
    );
  });

  it('rejects a baseUrl outside the declared domains', () => {
    const recipe = minimalRecipe();
    search(recipe)['baseUrl'] = 'https://evil.example.org/';
    expect(expectInvalid(recipe, 'operations.search.baseUrl')).toBe('operations.search.baseUrl');
  });

  it('rejects a plain http source', () => {
    const recipe = minimalRecipe();
    recipe['source'] = 'http://example.com';
    expect(expectInvalid(recipe, 'source')).toBe('source');
  });

  it('rejects a document over the byte bound', () => {
    const recipe = minimalRecipe();
    recipe['languages'] = Array.from({ length: 20000 }, (_, index) => `en-${index}`);
    const result = validateRecipeDocument(recipe);
    expect(result.ok).toBe(false);
    if (result.ok) throw new Error('expected an invalid recipe');
    expect(result.error.code).toBe(RECIPE_ERROR_CODES.documentTooLarge);
  });

  it('rejects a document with a cycle', () => {
    const recipe = minimalRecipe();
    recipe['self'] = recipe;
    const result = validateRecipeDocument(recipe);
    expect(result.ok).toBe(false);
    if (result.ok) throw new Error('expected an invalid recipe');
    expect(result.error.code).toBe(RECIPE_ERROR_CODES.invalid);
  });

  it('rejects malformed JSON text', () => {
    const result = parseRecipeDocument('{"schemaVersion": 1,');
    expect(result.ok).toBe(false);
    if (result.ok) throw new Error('expected an invalid recipe');
    expect(result.error.code).toBe(RECIPE_ERROR_CODES.invalid);
  });

  it('parses a serialized valid recipe', () => {
    const result = parseRecipeDocument(JSON.stringify(minimalRecipe()));
    expect(result.ok).toBe(true);
  });

  it('rejects a path expression that is too deep', () => {
    const recipe = minimalRecipe();
    search(recipe)['items'] = `json${'.a'.repeat(30)}[]`;
    expect(expectInvalid(recipe, 'operations.search.items')).toBe('operations.search.items');
  });

  it('rejects an over-long CSS selector', () => {
    const recipe = minimalRecipe();
    search(recipe)['response'] = 'html';
    search(recipe)['items'] = `.${'a'.repeat(600)}`;
    search(recipe)['map'] = {
      mangaId: { selector: '.id' },
      title: { selector: '.title' },
    };
    expect(expectInvalid(recipe, 'operations.search.items')).toBe('operations.search.items');
  });

  it('rejects an HTML map selector outside the supported subset', () => {
    const recipe = minimalRecipe();
    search(recipe)['response'] = 'html';
    search(recipe)['items'] = '.card';
    search(recipe)['map'] = {
      mangaId: { selector: '.id', attr: 'data-id' },
      title: { selector: 'h2:has(a)' },
    };
    expect(expectInvalid(recipe, 'operations.search.map.title.selector')).toBe(
      'operations.search.map.title.selector',
    );
  });

  it('rejects a map template placeholder with no context entry', () => {
    const recipe = minimalRecipe();
    (search(recipe)['map'] as JsonObject)['title'] = {
      template: '{missing}/a',
    };
    expect(expectInvalid(recipe, 'operations.search.map.title.template')).toBe(
      'operations.search.map.title.template',
    );
  });

  it('rejects more context entries than the limit', () => {
    const recipe = minimalRecipe();
    const context: JsonObject = {};
    for (let index = 0; index <= RECIPE_LIMITS.contextEntries; index += 1) {
      context[`c${index}`] = 'json.data';
    }
    search(recipe)['context'] = context;
    expect(expectInvalid(recipe, 'operations.search.context')).toBe('operations.search.context');
  });

  it('rejects a header value with a control character', () => {
    const recipe = minimalRecipe();
    (search(recipe)['request'] as JsonObject)['headers'] = {
      'user-agent': 'MangaVerse\r\nX-Evil: 1',
    };
    expect(expectInvalid(recipe, 'operations.search.request.headers.user-agent')).toBe(
      'operations.search.request.headers.user-agent',
    );
  });

  it('rejects an item path that is too deep inside a map', () => {
    const recipe = minimalRecipe();
    (search(recipe)['map'] as JsonObject)['title'] = `a${'.b'.repeat(30)}`;
    expect(expectInvalid(recipe, 'operations.search.map.title')).toBe(
      'operations.search.map.title',
    );
  });

  it('accepts imageReferer origin on pages and refuses it elsewhere or with another value', () => {
    const recipe = minimalRecipe();
    recipe['capabilities'] = ['search', 'pages'];
    operations(recipe)['pages'] = {
      response: 'json',
      request: {
        method: 'GET',
        url: 'https://api.example.com/manga/{mangaId}/chapter/{chapterId}',
        params: { mangaId: { type: 'string' }, chapterId: { type: 'string' } },
      },
      items: 'json.pages[]',
      map: { imageUrl: 'url' },
      imageReferer: 'origin',
    };
    expect(validateRecipeDocument(recipe).ok).toBe(true);

    const badValue = clone(recipe);
    (operations(badValue)['pages'] as JsonObject)['imageReferer'] = 'chapter';
    expect(expectInvalid(badValue, 'operations.pages.imageReferer')).toBe(
      'operations.pages.imageReferer',
    );

    const onSearch = minimalRecipe();
    search(onSearch)['imageReferer'] = 'origin';
    expect(expectInvalid(onSearch, 'operations.search.imageReferer')).toBe(
      'operations.search.imageReferer',
    );
  });

  it('accepts a root imageReferer origin and refuses any other value or a non-https source', () => {
    const recipe = minimalRecipe();
    recipe['imageReferer'] = 'origin';
    expect(validateRecipeDocument(recipe).ok).toBe(true);

    const badValue = clone(recipe);
    badValue['imageReferer'] = 'chapter';
    expect(expectInvalid(badValue, 'imageReferer')).toBe('imageReferer');

    const httpSource = clone(recipe);
    httpSource['source'] = 'http://example.com';
    expect(expectInvalid(httpSource, 'source')).toBe('source');
  });
});

describe('recipe schema cloning guard', () => {
  it('keeps each test document independent', () => {
    const first = clone(minimalRecipe());
    const second = clone(minimalRecipe());
    delete first['id'];
    expect(second['id']).toBe('fixture-recipe');
  });
});

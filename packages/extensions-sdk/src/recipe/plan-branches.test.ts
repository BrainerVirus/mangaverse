import type { AppResult } from '@app/shared';
import { describe, expect, it } from 'vitest';

import { RECIPE_ERROR_CODES } from './errors.js';
import { recipeQueryGrants, validateRecipeRequestIntent } from './plan.js';
import { validateRecipeDocument, type Recipe } from './schema.js';

type JsonObject = Record<string, unknown>;

function recipe(requestOverrides: JsonObject = {}): JsonObject {
  return {
    schemaVersion: 2,
    id: 'plan-branches',
    name: 'Plan branches',
    version: '2.0.0',
    source: 'https://example.com/reader',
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
          ...requestOverrides,
        },
        items: 'json.data[]',
        map: { mangaId: 'id', title: 'title' },
      },
    },
  };
}

function parsed(document: unknown): Recipe {
  const result = validateRecipeDocument(document);
  if (!result.ok) throw new Error(result.error.message);
  return result.value;
}

function denied(result: AppResult<unknown>) {
  expect(result.ok).toBe(false);
  if (result.ok) throw new Error('expected a denial');
  return result.error;
}

function intent(
  target: Recipe,
  input: {
    readonly url: string;
    readonly method: string;
    readonly headers?: Record<string, string>;
    readonly body?: string;
  },
  options: { readonly stepIndex?: number } = {},
) {
  return validateRecipeRequestIntent(
    target,
    'search',
    { timeoutMs: 1_000, ...input },
    { surface: 'desktop', ...options },
  );
}

const POST_PARAMS: JsonObject = {
  s: { type: 'string', minLength: 2, maxLength: 3, enum: ['ab', 'abc'] },
  i: { type: 'integer', min: 1, max: 5, enum: [2, 4] },
  b: { type: 'boolean', enum: [true] },
};
const QUERY_PARAM: JsonObject = { query: { type: 'string', required: false, default: '' } };

function postRecipe(
  body: JsonObject,
  options: { readonly params?: JsonObject; readonly extra?: JsonObject } = {},
): Recipe {
  return parsed(
    recipe({
      method: 'POST',
      url: 'https://api.example.com/search',
      params: options.params ?? POST_PARAMS,
      body,
      ...(options.extra ?? {}),
    }),
  );
}

function post(target: Recipe, body: string | undefined, url = 'https://api.example.com/search') {
  return intent(target, {
    url,
    method: 'POST',
    ...(body !== undefined ? { body } : {}),
  });
}

describe('recipe intent plan branch edges', () => {
  it('sends a literal query flag with no equals sign and collapses empty query parts', () => {
    const target = parsed(
      recipe({
        url: 'https://api.example.com/search?flag&q={query}',
      }),
    );
    expect(
      intent(target, { url: 'https://api.example.com/search?flag=&q=x', method: 'GET' }).ok,
    ).toBe(true);
    expect(
      intent(target, { url: 'https://api.example.com/search?flag=1&q=x', method: 'GET' }).ok,
    ).toBe(false);
    expect(recipeQueryGrants('a=1&&flag')).toEqual({
      a: { literalValues: ['1'], dynamic: false },
      flag: { literalValues: [''], dynamic: false },
    });
  });

  it('denies a tampered request template that is not a plain https origin, path and query', () => {
    const target = parsed(recipe());
    const cases = [
      'http://api.example.com/search?q={query}',
      'https://user:pass@api.example.com/search?q={query}',
      'https://api.example.com:8443/search?q={query}',
      'https://[bad/search?q={query}',
    ];
    for (const url of cases) {
      const tampered = {
        ...target,
        operations: {
          ...target.operations,
          search: {
            ...target.operations.search!,
            request: { ...(target.operations.search as { request: JsonObject }).request, url },
          },
        },
      } as unknown as Recipe;
      expect(
        denied(intent(tampered, { url: 'https://api.example.com/search?q=x', method: 'GET' }))
          .details,
      ).toMatchObject({
        grant: 'path',
      });
    }
  });

  it('denies frozen v1 extra steps, non-GET methods and bodies', () => {
    const v1 = parsed({
      ...recipe(),
      schemaVersion: 1,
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
    });
    expect(
      denied(
        intent(v1, { url: 'https://api.example.com/search?q=x', method: 'GET' }, { stepIndex: 1 }),
      ).details,
    ).toMatchObject({ grant: 'path' });
    expect(
      denied(intent(v1, { url: 'https://api.example.com/search?q=x', method: 'POST' })).details,
    ).toMatchObject({
      grant: 'method',
    });
    expect(
      denied(intent(v1, { url: 'https://api.example.com/search?q=x', method: 'GET', body: 'x' }))
        .details,
    ).toMatchObject({ grant: 'method' });
    expect(
      intent(v1, { url: 'https://api.example.com/search?q=x', method: 'GET' }, { stepIndex: 0 }).ok,
    ).toBe(true);
  });

  it('denies an out-of-range or negative v2 step index', () => {
    const target = parsed(recipe());
    for (const stepIndex of [-1, 1]) {
      expect(
        denied(
          intent(
            target,
            { url: 'https://api.example.com/search?q=x', method: 'GET' },
            { stepIndex },
          ),
        ).details,
      ).toMatchObject({ grant: 'path' });
    }
  });

  it('denies a changed declared header value and a non-POST body', () => {
    const target = parsed(recipe({ headers: { accept: 'application/json' } }));
    const changed = intent(target, {
      url: 'https://api.example.com/search?q=x',
      method: 'GET',
      headers: { Accept: 'text/plain' },
    });
    expect(denied(changed)).toMatchObject({
      code: RECIPE_ERROR_CODES.grantDenied,
      details: { grant: 'header' },
    });
    const withBody = intent(target, {
      url: 'https://api.example.com/search?q=x',
      method: 'GET',
      body: '{}',
    });
    expect(denied(withBody).details).toMatchObject({ grant: 'body' });
  });

  it('validates form params with string, integer and boolean constraints', () => {
    const target = postRecipe({
      kind: 'form',
      fields: {
        s: { param: 's' },
        i: { param: 'i' },
        b: { param: 'b' },
        literal: 'y',
      },
    });
    expect(post(target, 's=ab&i=2&b=true&literal=y').ok).toBe(true);
    const bad = [
      's=a&i=2&b=true&literal=y',
      's=abcd&i=2&b=true&literal=y',
      's=xyz&i=2&b=true&literal=y',
      's=ab&i=x&b=true&literal=y',
      's=ab&i=9999999999999999&b=true&literal=y',
      's=ab&i=0&b=true&literal=y',
      's=ab&i=6&b=true&literal=y',
      's=ab&i=3&b=true&literal=y',
      's=ab&i=2&b=yes&literal=y',
      's=ab&i=2&b=false&literal=y',
      's=ab&i=2&b=true&literal=n',
    ];
    for (const body of bad) {
      expect(denied(post(target, body)).details).toMatchObject({ grant: 'body' });
    }
  });

  it('checks form field presence before param values', () => {
    const target = postRecipe(
      {
        kind: 'form',
        fields: { s: { param: 's' } },
      },
      { params: { s: POST_PARAMS['s'] } },
    );
    expect(denied(post(target, 's=ab&extra=1')).details).toMatchObject({ grant: 'body' });
    expect(denied(post(target, '')).details).toMatchObject({ grant: 'body' });
    expect(denied(post(target, 's=ab&s=ab')).details).toMatchObject({ grant: 'body' });
  });

  it('validates JSON body shape, keys, typed params and literals', () => {
    const params = postRecipe({
      kind: 'json',
      fields: {
        s: { param: 's' },
        i: { param: 'i' },
        b: { param: 'b' },
        text: 'fixed',
        count: 7,
        flag: true,
      },
    });
    const good = JSON.stringify({
      s: 'ab',
      i: 2,
      b: true,
      text: 'fixed',
      count: 7,
      flag: true,
    });
    expect(post(params, good).ok).toBe(true);
    const cases: readonly JsonObject[] = [
      { s: 5, i: 2, b: true, text: 'fixed', count: 7, flag: true },
      { s: 'ab', i: '2', b: true, text: 'fixed', count: 7, flag: true },
      { s: 'ab', i: 2.5, b: true, text: 'fixed', count: 7, flag: true },
      { s: 'ab', i: 0, b: true, text: 'fixed', count: 7, flag: true },
      { s: 'ab', i: 9, b: true, text: 'fixed', count: 7, flag: true },
      { s: 'ab', i: 3, b: true, text: 'fixed', count: 7, flag: true },
      { s: 'ab', i: 2, b: 'true', text: 'fixed', count: 7, flag: true },
      { s: 'ab', i: 2, b: false, text: 'fixed', count: 7, flag: true },
      { s: 'ab', i: 2, b: true, text: 'changed', count: 7, flag: true },
      { s: 'ab', i: 2, b: true, text: 5, count: 7, flag: true },
      { s: 'ab', i: 2, b: true, text: 'fixed', count: '7', flag: true },
      { s: 'ab', i: 2, b: true, text: 'fixed', count: 8, flag: true },
      { s: 'ab', i: 2, b: true, text: 'fixed', count: 7, flag: 'true' },
      { s: 'ab', i: 2, b: true, text: 'fixed', count: 7, flag: false },
    ];
    for (const value of cases) {
      expect(denied(post(params, JSON.stringify(value))).details).toMatchObject({ grant: 'body' });
    }
    expect(denied(post(params, '{')).details).toMatchObject({ grant: 'body' });
    expect(denied(post(params, '[]')).details).toMatchObject({ grant: 'body' });
    expect(denied(post(params, JSON.stringify({ s: 'ab' }))).details).toMatchObject({
      grant: 'body',
    });
    expect(
      denied(post(params, JSON.stringify({ ...JSON.parse(good), extra: 1 }))).details,
    ).toMatchObject({ grant: 'body' });
  });

  it('validates GraphQL body keys, operation, query and variables', () => {
    const document = 'query SearchManga($query: String!) { search(q: $query) { id title } }';
    const target = postRecipe(
      {
        kind: 'graphql',
        operationName: 'SearchManga',
        document,
        variables: { query: { param: 's' } },
      },
      { params: { s: POST_PARAMS['s'] } },
    );
    const base = { operationName: 'SearchManga', query: document, variables: { query: 'ab' } };
    expect(post(target, JSON.stringify(base)).ok).toBe(true);
    const bodies: readonly string[] = [
      '{',
      '[]',
      JSON.stringify({ ...base, extra: 1 }),
      JSON.stringify({ ...base, operationName: 'Other' }),
      JSON.stringify({ ...base, query: `${document} ` }),
      JSON.stringify({ ...base, variables: 'bad' }),
      JSON.stringify({ ...base, variables: {} }),
      JSON.stringify({ ...base, variables: { query: 'ab', extra: 'x' } }),
      JSON.stringify({ ...base, variables: { query: 5 } }),
    ];
    for (const body of bodies) {
      expect(denied(post(target, body)).details).toMatchObject({ grant: 'body' });
    }

    const noVariablesRecipe = postRecipe(
      {
        kind: 'graphql',
        operationName: 'SearchManga',
        document: 'query SearchManga { search { id title } }',
      },
      { params: {} },
    );
    const noVars = {
      operationName: 'SearchManga',
      query: 'query SearchManga { search { id title } }',
    };
    const noVarsResult = post(noVariablesRecipe, JSON.stringify(noVars));
    expect(noVarsResult.ok).toBe(true);
    if (noVarsResult.ok) expect(noVarsResult.value.body).toBe(JSON.stringify(noVars));
    expect(
      denied(post(noVariablesRecipe, JSON.stringify({ ...noVars, variables: {} }))).details,
    ).toMatchObject({ grant: 'body' });

    const tamperedDocument = {
      ...target,
      operations: {
        ...target.operations,
        search: {
          ...target.operations.search!,
          request: {
            ...(target.operations.search as { request: JsonObject }).request,
            body: {
              ...(target.operations.search as { request: { body: JsonObject } }).request.body,
              document: 'mutation SearchManga($query: String!) { search(q: $query) { id } }',
            },
          },
        },
      },
    } as unknown as Recipe;
    expect(
      denied(
        post(
          tamperedDocument,
          JSON.stringify({
            ...base,
            query: 'mutation SearchManga($query: String!) { search(q: $query) { id } }',
          }),
        ),
      ).details,
    ).toMatchObject({ grant: 'body' });
  });

  it('denies a POST intent without its declared body', () => {
    const target = postRecipe(
      { kind: 'json', fields: { query: { param: 'query' } } },
      { params: QUERY_PARAM },
    );
    expect(denied(post(target, undefined)).details).toMatchObject({ grant: 'body' });
  });
});

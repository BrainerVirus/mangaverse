import type { AppResult } from '@app/shared';
import { describe, expect, it } from 'vitest';

import { runRecipeOperation } from './engine.js';
import { validateRecipeRequestIntent } from './plan.js';
import { RECIPE_LIMITS } from './constants.js';
import { validateRecipeDocument, type Recipe, type RecipeOperationV2 } from './schema.js';
import { createStubRequest } from './__tests__/support.js';

type JsonObject = Record<string, unknown>;

function recipe(overrides: JsonObject = {}, requestOverrides: JsonObject = {}): JsonObject {
  const base = {
    schemaVersion: 2,
    id: 'transport-fixture',
    name: 'Transport fixture',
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
    ...overrides,
  };
  return base;
}

function parsed(document: unknown): Recipe {
  const result = validateRecipeDocument(document);
  if (!result.ok) throw new Error(result.error.message);
  return result.value;
}

function invalid(document: unknown): string | undefined {
  const result = validateRecipeDocument(document);
  if (result.ok) return undefined;
  return result.error.details?.path as string | undefined;
}

function normalized(
  target: Recipe,
  intent: {
    readonly url: string;
    readonly method: string;
    readonly headers?: Record<string, string>;
    readonly body?: string;
  },
  surface: 'desktop' | 'web' = 'desktop',
) {
  return validateRecipeRequestIntent(
    target,
    'search',
    { timeoutMs: 1_000, ...intent },
    { surface },
  );
}

function denied(result: AppResult<unknown>) {
  expect(result.ok).toBe(false);
  if (result.ok) throw new Error('expected a denial');
  return result.error;
}

const POST_RECIPE = (body: JsonObject, extra: JsonObject = {}) =>
  recipe({}, { method: 'POST', body, ...extra });
const URL_BODY_RECIPE = (body: JsonObject, extra: JsonObject = {}) =>
  recipe({}, { method: 'POST', url: 'https://api.example.com/search', body, ...extra });

describe('v2 desktop transport declarations', () => {
  it('accepts declared POST form, JSON and GraphQL bodies, HEAD, context headers and isolated state', () => {
    expect(
      validateRecipeDocument(
        recipe(
          {},
          {
            method: 'POST',
            body: {
              kind: 'form',
              fields: { title: { param: 'query' }, limit: '20' },
            },
          },
        ),
      ).ok,
    ).toBe(true);
    expect(
      validateRecipeDocument(
        POST_RECIPE({
          kind: 'json',
          fields: { query: { param: 'query' }, page: 1, safe: true },
        }),
      ).ok,
    ).toBe(true);
    const graphql = parsed(
      POST_RECIPE(
        {
          kind: 'graphql',
          operationName: 'SearchManga',
          document: 'query SearchManga($query: String!) { search(q: $query) { id title } }',
          variables: { query: { param: 'query' } },
        },
        { contextHeaders: ['referer', 'origin', 'user-agent'], state: { cookies: 'isolated' } },
      ),
    );
    expect(graphql.schemaVersion).toBe(2);
    expect(validateRecipeDocument(recipe({}, { method: 'HEAD' })).ok).toBe(true);
  });

  it('rejects malformed, forbidden and unsafe declarations', () => {
    expect(invalid(POST_RECIPE(undefined as unknown as JsonObject))).toBe(
      'operations.search.request.body',
    );
    expect(
      invalid(
        recipe(
          {},
          {
            method: 'GET',
            body: { kind: 'json', fields: { q: 'x' } },
          },
        ),
      ),
    ).toBe('operations.search.request.body');
    expect(invalid(POST_RECIPE({ kind: 'json', fields: { q: { param: 'missing' } } }))).toBe(
      'operations.search.request.body.fields.q',
    );
    expect(
      invalid(
        POST_RECIPE({
          kind: 'graphql',
          operationName: 'SearchManga',
          document: 'mutation SearchManga { deleteAll }',
          variables: {},
        }),
      ),
    ).toBe('operations.search.request.body.document');
    expect(
      invalid(
        POST_RECIPE({
          kind: 'graphql',
          operationName: 'SearchManga',
          document: 'query SearchManga { __schema { types { name } } }',
          variables: {},
        }),
      ),
    ).toBe('operations.search.request.body.document');
    expect(
      invalid(
        POST_RECIPE({
          kind: 'graphql',
          operationName: 'SearchManga',
          document: 'query SearchManga($other: String) { search(q: $other) { id } }',
          variables: { query: { param: 'query' } },
        }),
      ),
    ).toBe('operations.search.request.body.variables');
    expect(invalid(recipe({}, { headers: { cookie: 'secret=1' } }))).toBe(
      'operations.search.request.headers.cookie',
    );
    expect(invalid(recipe({}, { headers: { authorization: 'Bearer x' } }))).toBe(
      'operations.search.request.headers.authorization',
    );
    expect(invalid(recipe({}, { headers: { referer: 'https://evil.example/' } }))).toBe(
      'operations.search.request.headers.referer',
    );
    expect(invalid(recipe({}, { contextHeaders: ['cookie'] }))).toBe(
      'operations.search.request.contextHeaders.0',
    );
    expect(
      validateRecipeDocument(
        recipe(
          {},
          { state: { token: { slot: 'api', header: 'authorization', scheme: 'bearer' } } },
        ),
      ).ok,
    ).toBe(true);
    // x-requested-with is allowed strictly as XMLHttpRequest.
    expect(
      validateRecipeDocument(recipe({}, { headers: { 'x-requested-with': 'XMLHttpRequest' } })).ok,
    ).toBe(true);
    expect(invalid(recipe({}, { headers: { 'x-requested-with': 'Other' } }))).toBe(
      'operations.search.request.headers.x-requested-with',
    );
    // v2 method defaults to GET when omitted.
    const omittedMethod = recipe();
    const searchRequest = ((omittedMethod['operations'] as JsonObject)['search'] as JsonObject)[
      'request'
    ] as JsonObject;
    delete searchRequest['method'];
    const parsedDefault = parsed(omittedMethod);
    expect((parsedDefault.operations.search as RecipeOperationV2).request?.method).toBe('GET');
  });

  it('validates POST bodies against the reviewed plan before I/O', () => {
    const form = parsed(
      recipe(
        {},
        {
          method: 'POST',
          body: {
            kind: 'form',
            fields: { title: { param: 'query' }, limit: '20' },
          },
        },
      ),
    );
    const okForm = normalized(form, {
      url: 'https://api.example.com/search?q=hello',
      method: 'POST',
      body: 'title=hello&limit=20',
    });
    expect(okForm.ok).toBe(true);
    if (!okForm.ok) throw new Error('expected the valid form body to pass');
    expect(okForm.value.body).toBe('title=hello&limit=20');
    expect(okForm.value.contentType).toBe('application/x-www-form-urlencoded');
    expect(
      denied(
        normalized(form, {
          url: 'https://api.example.com/search?q=hello',
          method: 'POST',
          body: 'title=hello&limit=20&extra=1',
        }),
      ).details,
    ).toMatchObject({ grant: 'body' });
    expect(
      denied(
        normalized(form, {
          url: 'https://api.example.com/search?q=hello',
          method: 'POST',
          body: 'title=hello',
        }),
      ).details,
    ).toMatchObject({ grant: 'body' });
    expect(
      denied(
        normalized(form, {
          url: 'https://api.example.com/search?q=hello',
          method: 'POST',
          body: 'title=hello&title=again&limit=20',
        }),
      ).details,
    ).toMatchObject({ grant: 'body' });

    const json = parsed(
      POST_RECIPE({
        kind: 'json',
        fields: { query: { param: 'query' }, limit: 20, safe: true },
      }),
    );
    const okJson = normalized(json, {
      url: 'https://api.example.com/search?q=hello',
      method: 'POST',
      body: '{"query":"hello","limit":20,"safe":true}',
    });
    expect(okJson.ok).toBe(true);
    expect(
      denied(
        normalized(json, {
          url: 'https://api.example.com/search?q=hello',
          method: 'POST',
          body: '{"query":"hello","limit":20,"safe":false}',
        }),
      ).details,
    ).toMatchObject({ grant: 'body' });
    expect(
      denied(
        normalized(json, {
          url: 'https://api.example.com/search?q=hello',
          method: 'POST',
          body: `{"query":"${'a'.repeat(RECIPE_LIMITS.requestBodyBytes)}","limit":20,"safe":true}`,
        }),
      ).details,
    ).toMatchObject({ grant: 'body' });

    const graphql = parsed(
      URL_BODY_RECIPE({
        kind: 'graphql',
        operationName: 'SearchManga',
        document: 'query SearchManga($query: String!) { search(q: $query) { id title } }',
        variables: { query: { param: 'query' } },
      }),
    );
    const variables = { query: 'hello' };
    const okGraphql = normalized(graphql, {
      url: 'https://api.example.com/search',
      method: 'POST',
      body: JSON.stringify({
        operationName: 'SearchManga',
        query: 'query SearchManga($query: String!) { search(q: $query) { id title } }',
        variables,
      }),
    });
    expect(okGraphql.ok).toBe(true);
    expect(
      denied(
        normalized(graphql, {
          url: 'https://api.example.com/search',
          method: 'POST',
          body: JSON.stringify({
            operationName: 'SearchManga',
            query: 'query SearchManga($query: String!) { search(q: $query) { id title } }',
            variables: { query: 'hello', extra: 'x' },
          }),
        }),
      ).details,
    ).toMatchObject({ grant: 'body' });
    expect(
      denied(
        normalized(graphql, {
          url: 'https://api.example.com/search',
          method: 'POST',
          body: JSON.stringify({
            operationName: 'SearchManga',
            query: 'query SearchManga($query: String!) { other }',
            variables,
          }),
        }),
      ).details,
    ).toMatchObject({ grant: 'body' });
  });

  it('enforces declared method, host-owned header values and desktop-only headers on web', () => {
    const post = parsed(
      URL_BODY_RECIPE({
        kind: 'json',
        fields: { query: { param: 'query' }, limit: '20' },
      }),
    );
    expect(
      denied(
        normalized(post, {
          url: 'https://api.example.com/search',
          method: 'GET',
        }),
      ).details,
    ).toMatchObject({ grant: 'method' });
    expect(
      denied(
        normalized(post, {
          url: 'https://api.example.com/search',
          method: 'POST',
          headers: { referer: 'https://evil.example/' },
          body: '{"query":"x","limit":"20"}',
        }),
      ).details,
    ).toMatchObject({ grant: 'header' });
    expect(
      denied(
        normalized(post, {
          url: 'https://api.example.com/search',
          method: 'POST',
          headers: { accept: 'application/json' },
          body: '{"query":"x","limit":"20"}',
        }),
      ).details,
    ).toMatchObject({ grant: 'header' });
    // Web permits reviewed form/JSON POST, while still refusing GraphQL, HEAD,
    // context headers and isolated state even when declared.
    expect(
      normalized(
        post,
        {
          url: 'https://api.example.com/search',
          method: 'POST',
          body: '{"query":"x","limit":"20"}',
        },
        'web',
      ).ok,
    ).toBe(true);
    const graphql = parsed(
      URL_BODY_RECIPE({
        kind: 'graphql',
        operationName: 'SearchManga',
        document: 'query SearchManga($query: String!) { search(q: $query) { id title } }',
        variables: { query: { param: 'query' } },
      }),
    );
    expect(
      denied(
        normalized(
          graphql,
          {
            url: 'https://api.example.com/search',
            method: 'POST',
            body: JSON.stringify({
              operationName: 'SearchManga',
              query: 'query SearchManga($query: String!) { search(q: $query) { id title } }',
              variables: { query: 'x' },
            }),
          },
          'web',
        ),
      ).details,
    ).toMatchObject({ grant: 'body' });
    const head = parsed(recipe({}, { method: 'HEAD' }));
    expect(
      denied(normalized(head, { url: 'https://api.example.com/search?q=x', method: 'HEAD' }, 'web'))
        .details,
    ).toMatchObject({ grant: 'method' });
    const withContext = parsed(
      recipe({}, { contextHeaders: ['referer'], headers: { accept: 'application/json' } }),
    );
    expect(
      denied(
        normalized(
          withContext,
          { url: 'https://api.example.com/search?q=x', method: 'GET' },
          'web',
        ),
      ).details,
    ).toMatchObject({ grant: 'header' });
    const withState = parsed(recipe({}, { state: { cookies: 'isolated' } }));
    expect(
      denied(
        normalized(withState, { url: 'https://api.example.com/search?q=x', method: 'GET' }, 'web'),
      ).details,
    ).toMatchObject({ grant: 'state' });
    // Desktop accepts the same declarations with matching intent.
    expect(
      normalized(withState, { url: 'https://api.example.com/search?q=x', method: 'GET' }, 'desktop')
        .ok,
    ).toBe(true);
  });

  it('builds declared POST and HEAD requests in the engine and returns an empty HEAD result', async () => {
    const postRecipe = parsed(
      URL_BODY_RECIPE({
        kind: 'json',
        fields: { query: { param: 'query' }, limit: '20' },
      }),
    );
    const stub = createStubRequest(() => ({
      body: JSON.stringify({ data: [{ id: 'm1', title: 'Post title' }] }),
    }));
    const postResult = await runRecipeOperation(
      postRecipe,
      'search',
      { query: 'hello' },
      {
        request: stub.request,
      },
    );
    expect(postResult.ok).toBe(true);
    expect(stub.calls[0]).toMatchObject({
      method: 'POST',
      body: '{"query":"hello","limit":"20"}',
      operation: 'search',
    });

    const graphqlRecipe = parsed(
      URL_BODY_RECIPE({
        kind: 'graphql',
        operationName: 'SearchManga',
        document: 'query SearchManga($query: String!) { search(q: $query) { id title } }',
        variables: { query: { param: 'query' } },
      }),
    );
    const gqlStub = createStubRequest(() => ({
      body: JSON.stringify({ data: [{ id: 'g1', title: 'GraphQL title' }] }),
    }));
    const gqlResult = await runRecipeOperation(
      graphqlRecipe,
      'search',
      { query: 'hi' },
      {
        request: gqlStub.request,
      },
    );
    expect(gqlResult.ok).toBe(true);
    expect(JSON.parse(String(gqlStub.calls[0]?.body))).toEqual({
      operationName: 'SearchManga',
      query: 'query SearchManga($query: String!) { search(q: $query) { id title } }',
      variables: { query: 'hi' },
    });

    const headRecipe = parsed(recipe({}, { method: 'HEAD' }));
    const headStub = createStubRequest(() => ({ body: '' }));
    const headResult = await runRecipeOperation(
      headRecipe,
      'search',
      { query: 'x' },
      {
        request: headStub.request,
      },
    );
    expect(headResult.ok).toBe(true);
    if (!headResult.ok) return;
    expect(headResult.value).toEqual({ items: [] });
    expect(headStub.calls[0]).toMatchObject({ method: 'HEAD', operation: 'search' });
    expect(headStub.calls[0]?.body).toBeUndefined();
  });

  it('refuses a frozen v1 document with a non-GET method or body', () => {
    const v1 = validateRecipeDocument({
      schemaVersion: 1,
      id: 'v1',
      name: 'v1',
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
            params: { query: { type: 'string', required: false, default: '' } },
          },
          items: 'json.data[]',
          map: { mangaId: 'id', title: 'title' },
        },
      },
    });
    if (!v1.ok) throw new Error(v1.error.message);
    expect(
      denied(
        normalized(
          v1.value,
          { url: 'https://api.example.com/search?q=x', method: 'POST', body: '{}' },
          'desktop',
        ),
      ).details,
    ).toMatchObject({ grant: 'method' });
    expect(
      validateRecipeRequestIntent(
        v1.value,
        'search',
        { url: 'https://api.example.com/search?q=x', method: 'GET', timeoutMs: 1_000 },
        { surface: 'desktop' },
      ).ok,
    ).toBe(true);
  });
});

function graphqlRecipe(document: string, operationName = 'SearchManga'): JsonObject {
  return recipe(
    {},
    {
      method: 'POST',
      url: 'https://api.example.com/search',
      body: {
        kind: 'graphql',
        operationName,
        document,
        variables: { query: { param: 'query' } },
      },
    },
  );
}

describe('v2 GraphQL pinned document probes', () => {
  it.each([
    ['inline fragment', 'query SearchManga { search { ... on Result { id } } }'],
    ['fragment spread', 'query SearchManga { search { ...ResultFields } }'],
    [
      'fragment definition and spread',
      'query SearchManga { search { ...F } } fragment F on Result { id }',
    ],
    ['spread with whitespace', 'query SearchManga { search { ...   on Result { id } } }'],
    [
      'spread split by a line comment',
      'query SearchManga { search { ... # comment\n on Result { id } } }',
    ],
    [
      'spread with block-comment text',
      'query SearchManga { search { ... /*comment*/ on Result { id } } }',
    ],
    ['spread glued to on', 'query SearchManga { search { ...on Result { id } } }'],
    ['malformed dot split', 'query SearchManga { search { .. .ResultFields } }'],
    ['comma-separated dots', 'query SearchManga { search { .., .ResultFields } }'],
    ['inline fragment without type', 'query SearchManga { search { ... { id } } }'],
  ])('denies %s at schema validation', (_label, document) => {
    expect(invalid(graphqlRecipe(document))).toBe('operations.search.request.body.document');
  });

  it('keeps non-fragment keyword, introspection and variable probes denied', () => {
    expect(invalid(graphqlRecipe('mutation SearchManga { deleteAll }'))).toBe(
      'operations.search.request.body.document',
    );
    expect(invalid(graphqlRecipe('subscription SearchManga { changed }'))).toBe(
      'operations.search.request.body.document',
    );
    expect(invalid(graphqlRecipe('query SearchManga { search { aliased: __typename } }'))).toBe(
      'operations.search.request.body.document',
    );
    expect(
      invalid(
        graphqlRecipe('query SearchManga { search { aliased: __schema { types { name } } } }'),
      ),
    ).toBe('operations.search.request.body.document');
    expect(invalid(graphqlRecipe('query SearchManga { search { id } } query Other { id }'))).toBe(
      'operations.search.request.body.document',
    );
    expect(invalid(graphqlRecipe('query Other { search { id } }'))).toBe(
      'operations.search.request.body.document',
    );
    expect(
      invalid(graphqlRecipe('query SearchManga { search { id } } # trailing fragment keyword')),
    ).toBeUndefined();
    expect(
      invalid(graphqlRecipe('query SearchManga($other: String) { search(q: $other) { id } }')),
    ).toBe('operations.search.request.body.variables');
  });

  it('allows spread-like text inside strings, block strings and comments', () => {
    const blockString =
      'query SearchManga($query: String!) { search(q: $query, doc: ' +
      '"""' +
      '... on Result { ...Frag } fragment __typename mutation $notVar' +
      '"""' +
      ') { id } }';
    const escapedBlockString =
      'query SearchManga($query: String!) { search(q: $query, doc: ' +
      '"""' +
      'quote \\' +
      '"""' +
      ' still ... on X' +
      '"""' +
      ') { id } }';
    for (const document of [
      'query SearchManga($query: String!) { search(q: $query, filter: "... on Result { ...Frag } $notVar fragment __typename mutation") { id } }',
      blockString,
      escapedBlockString,
      'query SearchManga($query: String!) { # ... on Result { ...Frag } fragment __typename mutation\n search(q: $query) { id } }',
    ]) {
      expect(invalid(graphqlRecipe(document))).toBeUndefined();
      const parsedRecipe = parsed(graphqlRecipe(document));
      expect(
        normalized(parsedRecipe, {
          url: 'https://api.example.com/search',
          method: 'POST',
          body: JSON.stringify({
            operationName: 'SearchManga',
            query: document,
            variables: { query: '...' },
          }),
        }).ok,
      ).toBe(true);
    }
  });

  it('refuses a tampered plan document with a fragment at the host layer before I/O', () => {
    const valid = parsed(
      graphqlRecipe('query SearchManga($query: String!) { search(q: $query) { id } }'),
    );
    const operation = valid.operations.search as RecipeOperationV2 | undefined;
    if (operation === undefined || operation.request?.body?.kind !== 'graphql') {
      throw new Error('expected a GraphQL operation');
    }
    const tampered = {
      ...valid,
      operations: {
        ...valid.operations,
        search: {
          ...operation,
          request: {
            ...operation.request,
            body: {
              ...operation.request.body,
              document: 'query SearchManga { search { ... on Result { id } } }',
            },
          },
        },
      },
    } as unknown as Recipe;
    const result = validateRecipeRequestIntent(
      tampered,
      'search',
      {
        url: 'https://api.example.com/search',
        method: 'POST',
        body: JSON.stringify({
          operationName: 'SearchManga',
          query: 'query SearchManga { search { ... on Result { id } } }',
          variables: {},
        }),
        timeoutMs: 1_000,
      },
      { surface: 'desktop' },
    );
    expect(denied(result).code).toBe('extensions.recipe.grant.denied');
    expect(denied(result).details).toMatchObject({ grant: 'body' });
  });
});

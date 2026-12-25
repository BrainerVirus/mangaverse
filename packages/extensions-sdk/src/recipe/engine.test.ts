import { readdirSync, readFileSync } from 'node:fs';

import type { AppResult } from '@app/shared';
import { describe, expect, it } from 'vitest';

import { RECIPE_LIMITS } from './constants';
import { runRecipeOperation } from './engine';
import { RECIPE_ERROR_CODES } from './errors';
import { createStubRequest, singleResponse } from './__tests__/support';

type JsonObject = Record<string, unknown>;

function minimalRecipe(): JsonObject {
  return {
    schemaVersion: 1,
    id: 'engine-fixture',
    name: 'Engine fixture',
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
          url: 'https://api.example.com/search?q={query}&page={page}&limit={limit}',
          params: {
            query: { type: 'string', required: false, default: '', maxLength: 20 },
            page: { type: 'integer', min: 1, max: 10000, default: 1 },
            limit: { type: 'integer', min: 1, max: 100, default: 20 },
          },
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

function requestOf(recipe: JsonObject): JsonObject {
  return search(recipe)['request'] as JsonObject;
}

const SEARCH_BODY = JSON.stringify({ data: [{ id: 'm1', title: 'First' }] });

async function run(
  recipe: unknown,
  params: Readonly<Record<string, unknown>> = {},
  body = SEARCH_BODY,
) {
  const stub = createStubRequest(singleResponse(body));
  return {
    result: await runRecipeOperation(recipe, 'search', params, { request: stub.request }),
    stub,
  };
}

function expectErrorCode(result: AppResult<unknown>, code: string): string {
  expect(result.ok).toBe(false);
  if (result.ok) throw new Error('expected a failure');
  expect(result.error.code).toBe(code);
  return code;
}

describe('recipe engine', () => {
  it('maps a search response through the injected client', async () => {
    const { result, stub } = await run(minimalRecipe());
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value).toEqual({
      items: [{ providerMangaId: 'm1', title: 'First' }],
    });
    expect(stub.calls).toHaveLength(1);
    expect(stub.calls[0]?.method).toBe('GET');
    expect(stub.calls[0]?.url).toBe('https://api.example.com/search?q=&page=1&limit=20');
    expect(stub.calls[0]?.timeoutMs).toBe(15_000);
  });

  it('percent-encodes substituted params', async () => {
    const { result, stub } = await run(minimalRecipe(), { query: 'a b&c' });
    expect(result.ok).toBe(true);
    expect(stub.calls[0]?.url).toContain('q=a%20b%26c');
  });

  it('is a typed failure when a required param is missing', async () => {
    const recipe = minimalRecipe();
    requestOf(recipe)['params'] = { id: { type: 'string' } };
    requestOf(recipe)['url'] = 'https://api.example.com/item/{id}';
    const { result } = await run(recipe);
    expect(expectErrorCode(result, RECIPE_ERROR_CODES.paramsMissing)).toBe(
      RECIPE_ERROR_CODES.paramsMissing,
    );
    if (result.ok) return;
    expect(result.error.details?.param).toBe('id');
  });

  it('is a typed failure for an unknown param', async () => {
    const { result } = await run(minimalRecipe(), { extra: 'x' });
    expect(expectErrorCode(result, RECIPE_ERROR_CODES.paramsInvalid)).toBe(
      RECIPE_ERROR_CODES.paramsInvalid,
    );
    if (result.ok) return;
    expect(result.error.details?.param).toBe('extra');
  });

  it('enforces integer bounds', async () => {
    const { result } = await run(minimalRecipe(), { limit: 101 });
    expect(expectErrorCode(result, RECIPE_ERROR_CODES.paramsInvalid)).toBe(
      RECIPE_ERROR_CODES.paramsInvalid,
    );
    if (result.ok) return;
    expect(result.error.details?.param).toBe('limit');
  });

  it('enforces string bounds', async () => {
    const { result } = await run(minimalRecipe(), { query: 'x'.repeat(21) });
    expect(expectErrorCode(result, RECIPE_ERROR_CODES.paramsInvalid)).toBe(
      RECIPE_ERROR_CODES.paramsInvalid,
    );
  });

  it('enforces boolean params', async () => {
    const recipe = minimalRecipe();
    const params = requestOf(recipe)['params'] as JsonObject;
    params['nsfw'] = { type: 'boolean' };
    requestOf(recipe)['url'] = 'https://api.example.com/search?q={query}&nsfw={nsfw}';
    delete params['page'];
    delete params['limit'];
    const okResult = await run(recipe, { nsfw: true });
    expect(okResult.result.ok).toBe(true);
    expect(okResult.stub.calls[0]?.url).toBe('https://api.example.com/search?q=&nsfw=true');
    const bad = await run(recipe, { nsfw: 'yes' });
    expect(expectErrorCode(bad.result, RECIPE_ERROR_CODES.paramsInvalid)).toBe(
      RECIPE_ERROR_CODES.paramsInvalid,
    );
  });

  it('refuses a template that resolves to an undeclared host', async () => {
    const recipe = minimalRecipe();
    requestOf(recipe)['url'] = 'https://{sub}.example.com/search?q={query}';
    (requestOf(recipe)['params'] as JsonObject)['sub'] = { type: 'string' };
    delete (requestOf(recipe)['params'] as JsonObject)['page'];
    delete (requestOf(recipe)['params'] as JsonObject)['limit'];
    const blocked = await run(recipe, { sub: 'evil', query: '' });
    expect(expectErrorCode(blocked.result, RECIPE_ERROR_CODES.domainUndeclared)).toBe(
      RECIPE_ERROR_CODES.domainUndeclared,
    );

    const allowed = await run(recipe, { sub: 'api', query: '' });
    expect(allowed.result.ok).toBe(true);
    expect(allowed.stub.calls[0]?.url).toBe('https://api.example.com/search?q=');
  });

  it('caps page and limit at the engine bounds', async () => {
    const recipe = minimalRecipe();
    const params = requestOf(recipe)['params'] as JsonObject;
    params['limit'] = { type: 'integer', min: 1, default: 20 };
    params['page'] = { type: 'integer', min: 1, default: 1 };
    const tooMany = await run(recipe, { limit: RECIPE_LIMITS.pageLimit + 1 });
    expect(expectErrorCode(tooMany.result, RECIPE_ERROR_CODES.paramsInvalid)).toBe(
      RECIPE_ERROR_CODES.paramsInvalid,
    );
    const tooFar = await run(recipe, { page: RECIPE_LIMITS.page + 1 });
    expect(expectErrorCode(tooFar.result, RECIPE_ERROR_CODES.paramsInvalid)).toBe(
      RECIPE_ERROR_CODES.paramsInvalid,
    );
  });

  it('reports invalid JSON as a parse failure', async () => {
    const { result } = await run(minimalRecipe(), {}, '{"data":');
    expect(expectErrorCode(result, RECIPE_ERROR_CODES.parseInvalid)).toBe(
      RECIPE_ERROR_CODES.parseInvalid,
    );
  });

  it('reports a transport failure with the transport code', async () => {
    const recipe = minimalRecipe();
    const stub = createStubRequest(() => ({ body: '', status: 503 }));
    const result = await runRecipeOperation(recipe, 'search', {}, { request: stub.request });
    expect(expectErrorCode(result, RECIPE_ERROR_CODES.transportFailed)).toBe(
      RECIPE_ERROR_CODES.transportFailed,
    );
    if (result.ok) return;
    expect(result.error.details?.transport).toBe('extensions.sdk.request.http_error');
    expect(result.error.details?.status).toBe(503);
    // The event log keeps the message only, so it has to name the status.
    expect(result.error.message).toContain('(HTTP 503)');
  });

  it('maps imageReferer origin to every page referer on the pages operation', async () => {
    const makeRecipe = (imageReferer?: 'origin'): JsonObject => ({
      schemaVersion: 1,
      id: 'engine-pages',
      name: 'Engine pages',
      version: '1.0.0',
      source: 'https://example.com',
      domains: ['api.example.com', 'cdn.example.com'],
      languages: ['en'],
      contentFlags: { nsfw: false, suggestive: false, violence: false },
      capabilities: ['pages'],
      operations: {
        pages: {
          response: 'json',
          ...(imageReferer !== undefined ? { imageReferer } : {}),
          request: {
            method: 'GET',
            url: 'https://api.example.com/manga/{mangaId}/chapter/{chapterId}',
            params: { mangaId: { type: 'string' }, chapterId: { type: 'string' } },
          },
          items: 'json.pages[]',
          map: { imageUrl: 'url' },
        },
      },
    });
    const body = JSON.stringify({
      pages: [{ url: 'https://cdn.example.com/0.jpg' }, { url: 'https://cdn.example.com/1.jpg' }],
    });
    const params = { mangaId: 'm1', chapterId: 'c1' };

    const withReferer = createStubRequest(singleResponse(body));
    const opted = await runRecipeOperation(makeRecipe('origin'), 'pages', params, {
      request: withReferer.request,
    });
    expect(opted).toEqual({
      ok: true,
      value: [
        {
          index: 0,
          imageUrl: 'https://cdn.example.com/0.jpg',
          referer: 'https://api.example.com/',
        },
        {
          index: 1,
          imageUrl: 'https://cdn.example.com/1.jpg',
          referer: 'https://api.example.com/',
        },
      ],
    });

    const without = createStubRequest(singleResponse(body));
    const plain = await runRecipeOperation(makeRecipe(), 'pages', params, {
      request: without.request,
    });
    expect(plain).toEqual({
      ok: true,
      value: [
        { index: 0, imageUrl: 'https://cdn.example.com/0.jpg' },
        { index: 1, imageUrl: 'https://cdn.example.com/1.jpg' },
      ],
    });
  });

  it('reports an unsupported operation', async () => {
    const recipe = minimalRecipe();
    const stub = createStubRequest(singleResponse(SEARCH_BODY));
    const result = await runRecipeOperation(
      recipe,
      'detail',
      { mangaId: 'x' },
      {
        request: stub.request,
      },
    );
    expect(expectErrorCode(result, RECIPE_ERROR_CODES.operationUnsupported)).toBe(
      RECIPE_ERROR_CODES.operationUnsupported,
    );
  });

  it('reports an invalid recipe before any request', async () => {
    const recipe = minimalRecipe();
    search(recipe)['map'] = { mangaId: 'id', title: { path: 'title', transform: 'eval' } };
    const stub = createStubRequest(singleResponse(SEARCH_BODY));
    const result = await runRecipeOperation(recipe, 'search', {}, { request: stub.request });
    expect(expectErrorCode(result, RECIPE_ERROR_CODES.invalid)).toBe(RECIPE_ERROR_CODES.invalid);
    expect(stub.calls).toHaveLength(0);
  });

  it('reports the item limit instead of truncating', async () => {
    const data = Array.from({ length: RECIPE_LIMITS.items + 1 }, (_, index) => ({
      id: `m${index}`,
      title: `T${index}`,
    }));
    const { result } = await run(minimalRecipe(), {}, JSON.stringify({ data }));
    expect(expectErrorCode(result, RECIPE_ERROR_CODES.itemLimit)).toBe(
      RECIPE_ERROR_CODES.itemLimit,
    );
  });

  it('reports the string limit', async () => {
    const body = JSON.stringify({
      data: [{ id: 'm1', title: 'x'.repeat(RECIPE_LIMITS.stringLength + 1) }],
    });
    const { result } = await run(minimalRecipe(), {}, body);
    expect(expectErrorCode(result, RECIPE_ERROR_CODES.stringLimit)).toBe(
      RECIPE_ERROR_CODES.stringLimit,
    );
  });

  it('reports the response size limit before parsing', async () => {
    const body = `{"padding":"${'x'.repeat(RECIPE_LIMITS.responseBytes)}"}`;
    const { result } = await run(minimalRecipe(), {}, body);
    expect(expectErrorCode(result, RECIPE_ERROR_CODES.responseLimit)).toBe(
      RECIPE_ERROR_CODES.responseLimit,
    );
  });

  it('stops when the cooperative time budget is spent', async () => {
    const recipe = minimalRecipe();
    let calls = 0;
    const stub = createStubRequest(singleResponse(SEARCH_BODY));
    const result = await runRecipeOperation(
      recipe,
      'search',
      {},
      {
        request: stub.request,
        now: () => {
          calls += 1;
          return calls === 1 ? 0 : 10_000;
        },
      },
    );
    expect(expectErrorCode(result, RECIPE_ERROR_CODES.timeLimit)).toBe(
      RECIPE_ERROR_CODES.timeLimit,
    );
  });

  it('excludes network wait time from the synchronous CPU time budget', async () => {
    const recipe = minimalRecipe();
    let clock = 0;
    const result = await runRecipeOperation(
      recipe,
      'search',
      {},
      {
        now: () => clock,
        request: async () => {
          clock += RECIPE_LIMITS.timeBudgetMs + 5_000;
          return { ok: true, value: { status: 200, bodyText: SEARCH_BODY, headers: {} } };
        },
      },
    );
    expect(result.ok).toBe(true);
  });

  it('allows chapters responses above the 250-item browse cap (e.g. single-page HTML series)', async () => {
    const recipe: JsonObject = {
      ...minimalRecipe(),
      capabilities: ['chapters'],
      operations: {
        chapters: {
          response: 'json',
          request: {
            method: 'GET',
            url: 'https://api.example.com/manga/{mangaId}/chapters',
            params: { mangaId: { type: 'string', required: true } },
          },
          items: 'json.data[]',
          map: { chapterId: 'id', title: 'title', index: 'num' },
        },
      },
    };
    const data = Array.from({ length: 260 }, (_, idx) => ({
      id: `ch-${idx + 1}`,
      title: `Chapter ${idx + 1}`,
      num: idx + 1,
    }));
    const stub = createStubRequest(singleResponse(JSON.stringify({ data })));
    const result = await runRecipeOperation(
      recipe,
      'chapters',
      { mangaId: 'secret-class' },
      { request: stub.request },
    );
    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error('expected chapters result');
    expect(result.value).toHaveLength(260);
  });

  it('reports a missing map value with its field', async () => {
    const { result } = await run(minimalRecipe(), {}, JSON.stringify({ data: [{ id: 'm1' }] }));
    expect(expectErrorCode(result, RECIPE_ERROR_CODES.parseMissing)).toBe(
      RECIPE_ERROR_CODES.parseMissing,
    );
    if (result.ok) return;
    expect(result.error.details?.field).toBe('title');
  });

  it('keeps the engine source free of fetch, eval and Function', () => {
    const directory = new URL('.', import.meta.url);
    const forbidden = [
      /\bfetch\s*\(/,
      /\beval\s*\(/,
      /\bnew\s+Function\b/,
      /\bFunction\s*\(/,
      /\bWebAssembly\b/,
    ];
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      if (!entry.isFile() || !entry.name.endsWith('.ts') || entry.name.endsWith('.test.ts')) {
        continue;
      }
      const source = readFileSync(new URL(entry.name, directory), 'utf8');
      for (const pattern of forbidden) {
        expect(pattern.test(source), `${entry.name} matches ${String(pattern)}`).toBe(false);
      }
    }
  });
});

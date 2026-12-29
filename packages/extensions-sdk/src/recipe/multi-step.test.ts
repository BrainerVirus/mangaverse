import type { AppResult } from '@app/shared';
import { createAppError, err, ok } from '@app/shared';
import { describe, expect, it } from 'vitest';

import { canonicalDocumentText, canonicalTextHash } from './canonical.js';
import { RECIPE_LIMITS } from './constants.js';
import { runRecipeOperation, runRecipeOperationPage } from './engine.js';
import { RECIPE_ERROR_CODES } from './errors.js';
import { encodeChapterContinuation, parseChapterContinuation } from './paging.js';
import { validateRecipeRequestIntent } from './plan.js';
import { validateRecipeDocument, type Recipe, type RecipeOperationV2 } from './schema.js';
import { createStubRequest } from './__tests__/support.js';

type JsonObject = Record<string, unknown>;

function baseRecipe(): JsonObject {
  return {
    schemaVersion: 2,
    id: 'multi-fixture',
    name: 'Multi-step fixture',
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

function twoStepSearchRecipe(): JsonObject {
  const recipe = baseRecipe();
  recipe['capabilities'] = ['search'];
  (recipe['operations'] as JsonObject)['search'] = {
    response: 'json',
    steps: [
      {
        method: 'GET',
        url: 'https://api.example.com/lookup?q={query}',
        params: { query: { type: 'string', required: false, default: '' } },
      },
      {
        method: 'GET',
        url: 'https://api.example.com/search/{remoteId}?page={page}',
        params: {
          remoteId: {
            type: 'string',
            minLength: 1,
            maxLength: 16,
            from: '${step0.body.data.token}',
          },
          page: { type: 'integer', min: 1, max: 100, default: 1 },
        },
        headers: { accept: 'application/json' },
      },
    ],
    language: { mode: 'one', queryParam: 'language' },
    items: 'json.data[]',
    map: { mangaId: 'id', title: 'title' },
  };
  return recipe;
}

function threeStepRecipe(): JsonObject {
  const recipe = twoStepSearchRecipe();
  const search = (recipe['operations'] as JsonObject)['search'] as JsonObject;
  const steps = search['steps'] as JsonObject[];
  steps.push({
    method: 'GET',
    url: 'https://api.example.com/final/{remoteId2}',
    params: {
      remoteId2: { type: 'string', maxLength: 16, from: '${step0.body.data.token}' },
    },
  });
  return recipe;
}

function steppedChaptersRecipe(): JsonObject {
  return {
    schemaVersion: 2,
    id: 'multi-chapters',
    name: 'Multi-step chapters',
    version: '2.0.0',
    source: 'https://example.com',
    domains: ['api.example.com'],
    languages: ['en', 'es'],
    contentFlags: { nsfw: false, suggestive: false, violence: false },
    capabilities: ['chapters'],
    operations: {
      chapters: {
        response: 'json',
        steps: [
          {
            method: 'GET',
            url: 'https://api.example.com/manga/{mangaId}',
            params: { mangaId: { type: 'string', minLength: 1, maxLength: 64 } },
          },
          {
            method: 'GET',
            url: 'https://api.example.com/manga/{remoteId}/chapters?cursor={cursor}',
            params: {
              remoteId: {
                type: 'string',
                minLength: 1,
                maxLength: 64,
                from: '${step0.body.data.id}',
              },
              cursor: { type: 'string', required: false, default: '' },
            },
            language: { mode: 'one', queryParam: 'language' },
          },
        ],
        pagination: { mode: 'cursor', cursorParam: 'cursor', nextPagePath: 'json.next' },
        items: 'json.data[]',
        map: {
          chapterId: 'id',
          releaseId: 'id',
          title: 'title',
          index: 'index',
          language: 'language',
        },
      },
    },
  };
}

function steppedPageChaptersRecipe(
  options: {
    readonly paginationParam?: 'page' | 'missing' | 'wrong-type';
    readonly offset?: boolean;
    readonly limitDefault?: number;
  } = {},
): JsonObject {
  const offset = options.offset === true;
  const pagination = offset
    ? {
        mode: 'offset',
        pageParam: 'page',
        limitParam: 'limit',
        offsetParam: 'offset',
        totalPath: 'json.total',
      }
    : { mode: 'page', pageParam: 'page', limitParam: 'limit', totalPath: 'json.total' };
  const pageSpec =
    options.paginationParam === 'wrong-type'
      ? { type: 'string', required: false }
      : { type: 'integer', min: 1, default: 1 };
  const finalParams: JsonObject = {
    remoteId: { type: 'string', minLength: 1, maxLength: 64, from: '${step0.body.id}' },
    limit: { type: 'integer', min: 1, max: 100, default: options.limitDefault ?? 2 },
    ...(offset ? { offset: { type: 'integer', min: 0, default: 0 } } : {}),
    ...(options.paginationParam === 'missing' ? {} : { page: pageSpec }),
  };
  const finalQuery = offset
    ? '?page={page}&limit={limit}&offset={offset}'
    : options.paginationParam === 'missing'
      ? '?limit={limit}'
      : '?page={page}&limit={limit}';
  return {
    schemaVersion: 2,
    id: 'multi-chapters-page',
    name: 'Multi-step page chapters',
    version: '2.0.0',
    source: 'https://example.com',
    domains: ['api.example.com'],
    languages: ['en'],
    contentFlags: { nsfw: false, suggestive: false, violence: false },
    capabilities: ['chapters'],
    operations: {
      chapters: {
        response: 'json',
        steps: [
          {
            method: 'GET',
            url: 'https://api.example.com/lookup',
            params: {},
          },
          {
            method: 'GET',
            url: `https://api.example.com/chapters/{remoteId}${finalQuery}`,
            params: finalParams,
          },
        ],
        pagination,
        items: 'json.data[]',
        map: {
          chapterId: 'id',
          releaseId: 'id',
          title: 'title',
          index: 'index',
        },
      },
    },
  };
}

function parsed(document: unknown): Recipe {
  const result = validateRecipeDocument(document);
  if (!result.ok) throw new Error(result.error.message);
  return result.value;
}

function invalidPath(document: unknown): string {
  const result = validateRecipeDocument(document);
  expect(result.ok).toBe(false);
  if (result.ok) throw new Error('expected an invalid recipe');
  expect(result.error.code).toBe(RECIPE_ERROR_CODES.invalid);
  return typeof result.error.details?.path === 'string' ? result.error.details.path : '';
}

function errorCode(result: AppResult<unknown>): string {
  expect(result.ok).toBe(false);
  if (result.ok) throw new Error('expected a failure');
  return result.error.code;
}

function detailTokenRecipe(): JsonObject {
  const recipe = baseRecipe();
  recipe['capabilities'] = ['search'];
  (recipe['operations'] as JsonObject)['search'] = {
    response: 'json',
    steps: [
      {
        method: 'GET',
        url: 'https://api.example.com/lookup?q={query}',
        params: { query: { type: 'string', required: false, default: '' } },
      },
      {
        method: 'GET',
        url: 'https://api.example.com/search/{remoteId}?page={page}',
        params: {
          remoteId: { type: 'string', maxLength: 16, from: '${step0.body.data.token}' },
          page: { type: 'integer', min: 1, default: 1 },
        },
      },
    ],
    items: 'json.data[]',
    map: { mangaId: 'id', title: 'title' },
  };
  return recipe;
}

function withSecondFrom(value: unknown, extraSpec: JsonObject = {}): JsonObject {
  const recipe = detailTokenRecipe();
  const search = (recipe['operations'] as JsonObject)['search'] as JsonObject;
  const steps = search['steps'] as JsonObject[];
  const second = steps[1] as JsonObject;
  (second['params'] as JsonObject)['remoteId'] = {
    type: 'string',
    maxLength: 16,
    ...(value === undefined ? {} : { from: value }),
    ...extraSpec,
  };
  return recipe;
}

describe('v2 multi-step schema', () => {
  it('accepts a valid ordered multi-step operation and explicit one-step syntax', () => {
    expect(validateRecipeDocument(twoStepSearchRecipe()).ok).toBe(true);
    expect(validateRecipeDocument(threeStepRecipe()).ok).toBe(true);

    const one = baseRecipe();
    const search = (one['operations'] as JsonObject)['search'] as JsonObject;
    delete search['request'];
    search['steps'] = [
      {
        method: 'GET',
        url: 'https://api.example.com/search?q={query}',
        params: { query: { type: 'string', required: false, default: '' } },
      },
    ];
    expect(validateRecipeDocument(one).ok).toBe(true);
  });

  it('caps steps at three per operation and requires exactly one of request or steps', () => {
    const four = twoStepSearchRecipe();
    const steps = ((four['operations'] as JsonObject)['search'] as JsonObject)[
      'steps'
    ] as JsonObject[];
    steps.push(
      {
        method: 'GET',
        url: 'https://api.example.com/extra/{remoteId2}',
        params: { remoteId2: { type: 'string', from: '${step0.body.data.token}' } },
      },
      {
        method: 'GET',
        url: 'https://api.example.com/extra2/{remoteId3}',
        params: { remoteId3: { type: 'string', from: '${step0.body.data.token}' } },
      },
    );
    expect(validateRecipeDocument(four).ok).toBe(false);
    expect(validateRecipeDocument(four).ok).toBe(false);
    expect(invalidPath(four)).toBe('operations.search.steps');

    const both = twoStepSearchRecipe();
    ((both['operations'] as JsonObject)['search'] as JsonObject)['request'] = {
      method: 'GET',
      url: 'https://api.example.com/search?q={query}',
      params: { query: { type: 'string', required: false, default: '' } },
    };
    expect(invalidPath(both)).toBe('operations.search.steps');

    const neither = baseRecipe();
    delete ((neither['operations'] as JsonObject)['search'] as JsonObject)['request'];
    expect(invalidPath(neither)).toBe('operations.search.request');
  });

  it('keeps browse operations single-request and rejects browse steps', () => {
    const recipe = baseRecipe();
    const search = (recipe['operations'] as JsonObject)['search'] as JsonObject;
    const browse = structuredClone(search);
    delete browse['request'];
    browse['steps'] = (structuredClone(twoStepSearchRecipe())['operations'] as JsonObject)[
      'search'
    ]!
      ? ((
          (structuredClone(twoStepSearchRecipe())['operations'] as JsonObject)[
            'search'
          ] as JsonObject
        )['steps'] as JsonObject[])
      : [];
    (recipe['operations'] as JsonObject)['browseLatest'] = browse;
    recipe['capabilities'] = ['search', 'browseLatest'];
    expect(invalidPath(recipe)).toBe('operations.browseLatest.steps');
  });

  it('rejects every multi-step construct in a v1 document', () => {
    const opSteps = twoStepSearchRecipe();
    opSteps['schemaVersion'] = 1;
    expect(invalidPath(opSteps)).toContain('operations.search');

    const reqSteps = baseRecipe();
    reqSteps['schemaVersion'] = 1;
    ((reqSteps['operations'] as JsonObject)['search'] as JsonObject)['request'] = {
      ...(((reqSteps['operations'] as JsonObject)['search'] as JsonObject)[
        'request'
      ] as JsonObject),
      steps: [
        {
          method: 'GET',
          url: 'https://api.example.com/search?q={query}',
          params: { query: { type: 'string', required: false, default: '' } },
        },
      ],
    };
    expect(invalidPath(reqSteps)).toContain('operations.search.request');

    const v1From = baseRecipe();
    v1From['schemaVersion'] = 1;
    const search = (v1From['operations'] as JsonObject)['search'] as JsonObject;
    (search['request'] as JsonObject)['params'] = {
      query: { type: 'string', required: false, default: '', from: '${step0.body.x}' },
    };
    expect(invalidPath(v1From)).toContain('operations.search.request.params.query');
  });

  it.each([
    '${step0.body}',
    '${step0.headers.x}',
    '${step0.status}',
    '${step0.body.}',
    '${step0.body.x} + 1',
    'prefix ${step0.body.x}',
    '${1}',
    '${step0.body.x}${step0.body.y}',
    '${step0.body.data..x}',
    '${step0.body.*}',
    '${step0.body.x(nope)}',
    '${step00.body.x}',
    '${step0.body.x/y}',
    '${step-1.body.x}',
    '${step0.body.x}; ${step0.body.y}',
    '${step0.body.x,step0.body.y}',
    'step0.body.x',
  ])('rejects unbounded or non-field step reference syntax %s', (value) => {
    const recipe = withSecondFrom(value);
    expect(invalidPath(recipe)).toContain('operations.search.steps.1.params.remoteId.from');
  });

  it('rejects nonexistent, forward and self step references and referenced defaults', () => {
    for (const value of [
      '${step1.body.data.token}',
      '${step2.body.data.token}',
      '${step9.body.data.token}',
    ]) {
      const recipe = withSecondFrom(value);
      expect(invalidPath(recipe)).toBe('operations.search.steps.1.params.remoteId.from');
    }

    const single = baseRecipe();
    const search = (single['operations'] as JsonObject)['search'] as JsonObject;
    (search['request'] as JsonObject)['params'] = {
      query: { type: 'string', required: false, from: '${step0.body.data.token}' },
    };
    expect(invalidPath(single)).toBe('operations.search.request.params.query.from');

    const withDefault = withSecondFrom('${step0.body.data.token}', { default: 'fallback' });
    expect(invalidPath(withDefault)).toContain('operations.search.steps.1.params.remoteId.default');
  });

  it('rejects a step parameter reference to a field the prior step cannot supply only at runtime typed', async () => {
    const recipe = parsed(detailTokenRecipe());
    const stub = createStubRequest((url) =>
      url.includes('/lookup')
        ? { body: JSON.stringify({ data: { other: 'x' } }) }
        : { body: JSON.stringify({ data: [{ id: 'm1', title: 'Hit' }] }) },
    );
    const result = await runRecipeOperation(recipe, 'search', {}, { request: stub.request });
    expect(errorCode(result)).toBe(RECIPE_ERROR_CODES.paramsMissing);
    expect(stub.calls).toHaveLength(1);

    const wrongType = createStubRequest((url) =>
      url.includes('/lookup')
        ? { body: JSON.stringify({ data: { token: 42 } }) }
        : { body: JSON.stringify({ data: [{ id: 'm1', title: 'Hit' }] }) },
    );
    const typed = await runRecipeOperation(recipe, 'search', {}, { request: wrongType.request });
    expect(errorCode(typed)).toBe(RECIPE_ERROR_CODES.paramsInvalid);
    expect(wrongType.calls).toHaveLength(1);
  });
  it('still rejects the legacy request.steps spelling typed instead of guessing a shape', () => {
    const recipe = baseRecipe();
    ((recipe['operations'] as JsonObject)['search'] as JsonObject)['request'] = {
      method: 'GET',
      url: 'https://api.example.com/search?q={query}',
      params: { query: { type: 'string', required: false, default: '' } },
      steps: [{ method: 'GET', url: 'https://api.example.com/search?q={query}' }],
    };
    expect(invalidPath(recipe)).toContain('operations.search.request');
  });
});

describe('v2 multi-step engine execution', () => {
  it('runs a 2-step golden chain and applies the language mode only to the final step', async () => {
    const recipe = parsed(twoStepSearchRecipe());
    const body = JSON.stringify({ data: [{ id: 'm1', title: 'Hit' }] });
    const stub = createStubRequest((url) => ({
      body: url.includes('/lookup') ? JSON.stringify({ data: { token: 'remote-1' } }) : body,
    }));
    const result = await runRecipeOperation(
      recipe,
      'search',
      { query: 'black summoner' },
      {
        request: stub.request,
        contentSelection: { kind: 'only', tags: ['es'] },
      },
    );
    expect(result).toEqual({
      ok: true,
      value: { items: [{ providerMangaId: 'm1', title: 'Hit' }] },
    });
    expect(stub.calls).toHaveLength(2);

    const first = stub.calls[0];
    expect(first).toMatchObject({ method: 'GET', operation: 'search', stepIndex: 0 });
    const firstUrl = new URL(first!.url);
    expect(firstUrl.origin + firstUrl.pathname).toBe('https://api.example.com/lookup');
    expect(firstUrl.searchParams.get('q')).toBe('black summoner');
    expect(firstUrl.searchParams.has('language')).toBe(false);
    expect(first?.headers).toBeUndefined();

    const second = stub.calls[1];
    expect(second).toMatchObject({
      method: 'GET',
      operation: 'search',
      stepIndex: 1,
      headers: { accept: 'application/json' },
    });
    const secondUrl = new URL(second!.url);
    expect(secondUrl.origin + secondUrl.pathname).toBe('https://api.example.com/search/remote-1');
    expect(secondUrl.searchParams.get('page')).toBe('1');
    expect(secondUrl.searchParams.getAll('language')).toEqual(['es']);
  });

  it('refuses an unsupported language selection for a later step before any request', async () => {
    const recipe = parsed(twoStepSearchRecipe());
    const stub = createStubRequest(() => ({
      body: JSON.stringify({ data: [{ id: 'm1', title: 'Hit' }] }),
    }));
    const result = await runRecipeOperation(recipe, 'search', {}, { request: stub.request });
    // Missing contentSelection means all, which a one-language final step refuses.
    expect(errorCode(result)).toBe(RECIPE_ERROR_CODES.languageUnsupported);
    expect(stub.calls).toHaveLength(0);
  });

  it('propagates typed step failures, cancellation and budget limits without later fetches or partial values', async () => {
    const recipe = parsed(threeStepRecipe());
    const tokenBody = JSON.stringify({ data: { token: 'tok' } });
    const makeRequest = (
      failAt: number,
      code: string,
    ): ((input: {
      url: string;
    }) => Promise<
      AppResult<{ status: number; headers: Record<string, string>; bodyText: string }>
    >) => {
      const calls: string[] = [];
      const request = async (input: { url: string }) => {
        calls.push(input.url);
        const step = calls.length - 1;
        if (step === failAt) {
          return err(createAppError({ code, message: 'scripted failure' }));
        }
        return ok({
          status: 200,
          headers: {},
          bodyText: step === 0 ? tokenBody : JSON.stringify({ data: [{ id: 'm1', title: 'Hit' }] }),
        });
      };
      return Object.assign(request, { calls }) as never;
    };

    const transport = makeRequest(1, 'test.transport.broken');
    const transportResult = await runRecipeOperation(
      recipe,
      'search',
      {},
      {
        request: transport as never,
        contentSelection: { kind: 'only', tags: ['en'] },
      },
    );
    expect(errorCode(transportResult)).toBe(RECIPE_ERROR_CODES.transportFailed);
    expect((transport as unknown as { calls: string[] }).calls).toHaveLength(2);

    const cancelled = makeRequest(1, RECIPE_ERROR_CODES.rpcCancelled);
    const cancelledResult = await runRecipeOperation(
      recipe,
      'search',
      {},
      {
        request: cancelled as never,
        contentSelection: { kind: 'only', tags: ['en'] },
      },
    );
    expect(errorCode(cancelledResult)).toBe(RECIPE_ERROR_CODES.rpcCancelled);
    expect((cancelled as unknown as { calls: string[] }).calls).toHaveLength(2);

    const budget = makeRequest(1, RECIPE_ERROR_CODES.budgetLimit);
    const budgetResult = await runRecipeOperation(
      recipe,
      'search',
      {},
      {
        request: budget as never,
        contentSelection: { kind: 'only', tags: ['en'] },
      },
    );
    expect(errorCode(budgetResult)).toBe(RECIPE_ERROR_CODES.budgetLimit);
    expect((budget as unknown as { calls: string[] }).calls).toHaveLength(2);
  });

  it('fails typed when an intermediate step response is not JSON and when the shared deadline expires', async () => {
    const recipe = parsed(twoStepSearchRecipe());
    const nonJson = createStubRequest((url) => ({
      body: url.includes('/lookup') ? '<html>nope</html>' : JSON.stringify({ data: [] }),
    }));
    const bad = await runRecipeOperation(
      recipe,
      'search',
      {},
      { request: nonJson.request, contentSelection: { kind: 'only', tags: ['en'] } },
    );
    expect(errorCode(bad)).toBe(RECIPE_ERROR_CODES.parseInvalid);
    expect(nonJson.calls).toHaveLength(1);

    // Slow network wait inside step 1 does not exhaust the synchronous CPU budget;
    // synchronous CPU time spent after step 1 returns still trips the shared deadline.
    let call = 0;
    const timed = createStubRequest(() => ({
      body: JSON.stringify({ data: { token: 'remote-1' } }),
    }));
    const limited = await runRecipeOperation(
      recipe,
      'search',
      {},
      {
        request: timed.request,
        now: () => (call++ < 4 ? 0 : RECIPE_LIMITS.timeBudgetMs + 1),
        contentSelection: { kind: 'only', tags: ['en'] },
      },
    );
    expect(errorCode(limited)).toBe(RECIPE_ERROR_CODES.timeLimit);
    expect(timed.calls).toHaveLength(1);
  });

  it('builds a declared POST body from a prior step output', async () => {
    const recipe = baseRecipe();
    (recipe['operations'] as JsonObject)['search'] = {
      response: 'json',
      steps: [
        {
          method: 'GET',
          url: 'https://api.example.com/lookup',
          params: {},
        },
        {
          method: 'POST',
          url: 'https://api.example.com/search',
          params: {
            token: { type: 'string', maxLength: 16, from: '${step0.body.token}' },
          },
          body: { kind: 'json', fields: { token: { param: 'token' }, limit: 20 } },
        },
      ],
      items: 'json.data[]',
      map: { mangaId: 'id', title: 'title' },
    };
    const parsedRecipe = parsed(recipe);
    const stub = createStubRequest((url) =>
      url.includes('/lookup')
        ? { body: JSON.stringify({ token: 'tok-9' }) }
        : { body: JSON.stringify({ data: [{ id: 'm1', title: 'Hit' }] }) },
    );
    const result = await runRecipeOperation(parsedRecipe, 'search', {}, { request: stub.request });
    expect(result.ok).toBe(true);
    expect(stub.calls).toHaveLength(2);
    expect(stub.calls[1]).toMatchObject({ method: 'POST', stepIndex: 1 });
    expect(stub.calls[1]?.body).toBe('{"token":"tok-9","limit":20}');
    const desktop = validateRecipeRequestIntent(
      parsedRecipe,
      'search',
      {
        url: 'https://api.example.com/search',
        method: 'POST',
        body: '{"token":"tok-9","limit":20}',
        timeoutMs: 1_000,
      },
      { surface: 'desktop', stepIndex: 1 },
    );
    expect(desktop.ok).toBe(true);
    const web = validateRecipeRequestIntent(
      parsedRecipe,
      'search',
      {
        url: 'https://api.example.com/search',
        method: 'POST',
        body: '{"token":"tok-9","limit":20}',
        timeoutMs: 1_000,
      },
      { surface: 'web', stepIndex: 1 },
    );
    expect(web.ok).toBe(true);
    const webTampered = validateRecipeRequestIntent(
      parsedRecipe,
      'search',
      {
        url: 'https://api.example.com/search',
        method: 'POST',
        body: '{"token":"tok-9","limit":20,"extra":1}',
        timeoutMs: 1_000,
      },
      { surface: 'web', stepIndex: 1 },
    );
    expect(errorCode(webTampered)).toBe(RECIPE_ERROR_CODES.grantDenied);
  });
});

describe('v2 multi-step chapter continuation binding', () => {
  const binding = { providerId: 'multi-chapters', recipeDigest: 'a'.repeat(64) };

  it('binds the final step index and prior-output digest and rejects wrong-step tokens pre-fetch', async () => {
    const recipe = parsed(steppedChaptersRecipe());
    const op = recipe.operations.chapters as RecipeOperationV2;
    const step0Body = { data: { id: 'remote-1' } };
    const digest = await canonicalTextHash(canonicalDocumentText([step0Body]), 32);
    const token = await encodeChapterContinuation(
      { mode: 'cursor', cursor: 'next-page' },
      binding,
      'chapters',
      { stepIndex: 1, priorOutputsDigest: digest },
    );
    expect(token).toBeDefined();
    if (token === undefined) return;
    expect(token.split(':')).toHaveLength(7);
    const parsedToken = await parseChapterContinuation(token, op, binding, 'chapters');
    expect(parsedToken).toMatchObject({
      ok: true,
      value: {
        mode: 'cursor',
        cursor: 'next-page',
        stepIndex: 1,
        priorOutputsDigest: digest,
      },
    });

    const wrongStep = await encodeChapterContinuation(
      { mode: 'cursor', cursor: 'next-page' },
      binding,
      'chapters',
      { stepIndex: 0, priorOutputsDigest: digest },
    );
    if (wrongStep === undefined) throw new Error('expected a token');
    expect(await parseChapterContinuation(wrongStep, op, binding, 'chapters')).toMatchObject({
      ok: false,
      error: { code: RECIPE_ERROR_CODES.continuationInvalid },
    });
    const legacy = await encodeChapterContinuation(
      { mode: 'cursor', cursor: 'next-page' },
      binding,
      'chapters',
    );
    if (legacy === undefined) throw new Error('expected a token');
    expect(await parseChapterContinuation(legacy, op, binding, 'chapters')).toMatchObject({
      ok: false,
      error: { code: RECIPE_ERROR_CODES.continuationInvalid },
    });
    expect(
      await parseChapterContinuation(token, op, { ...binding, providerId: 'other' }, 'chapters'),
    ).toMatchObject({ ok: false, error: { code: RECIPE_ERROR_CODES.continuationInvalid } });
    expect(
      await parseChapterContinuation(
        token,
        op,
        { ...binding, recipeDigest: 'b'.repeat(64) },
        'chapters',
      ),
    ).toMatchObject({ ok: false, error: { code: RECIPE_ERROR_CODES.continuationInvalid } });
    expect(await parseChapterContinuation(token, op, binding, 'search')).toMatchObject({
      ok: false,
      error: { code: RECIPE_ERROR_CODES.continuationInvalid },
    });

    const stub = createStubRequest((url) => ({
      body:
        url.includes('/lookup') || url.includes('/manga/m1')
          ? JSON.stringify(step0Body)
          : JSON.stringify({ data: [] }),
    }));
    const rejected = await runRecipeOperationPage(
      recipe,
      'chapters',
      { mangaId: 'm1', continuation: wrongStep },
      { request: stub.request, continuationBinding: binding },
    );
    expect(errorCode(rejected)).toBe(RECIPE_ERROR_CODES.continuationInvalid);
    expect(stub.calls).toHaveLength(0);
  });

  it('resumes only the final step at the bound page and rejects changed prior outputs', async () => {
    const recipe = parsed(steppedChaptersRecipe());
    const step0Body = { data: { id: 'remote-1' } };
    const digest = await canonicalTextHash(canonicalDocumentText([step0Body]), 32);
    const token = await encodeChapterContinuation(
      { mode: 'cursor', cursor: 'next-page' },
      binding,
      'chapters',
      { stepIndex: 1, priorOutputsDigest: digest },
    );
    if (token === undefined) throw new Error('expected a token');
    const stub = createStubRequest((url) => ({
      body: url.includes('/manga/m1')
        ? JSON.stringify(step0Body)
        : JSON.stringify({
            data: [{ id: 'ch-2', title: 'Two', index: 2, language: 'es' }],
          }),
    }));
    const result = await runRecipeOperationPage(
      recipe,
      'chapters',
      { mangaId: 'm1', continuation: token },
      {
        request: stub.request,
        continuationBinding: binding,
        contentSelection: { kind: 'only', tags: ['es'] },
      },
    );
    expect(result).toEqual({
      ok: true,
      value: {
        items: [
          {
            id: 'ch-2',
            releaseId: 'ch-2',
            title: 'Two',
            index: 2,
            language: 'es',
          },
        ],
        complete: true,
      },
    });
    expect(stub.calls).toHaveLength(2);
    expect(stub.calls[0]).toMatchObject({ stepIndex: 0 });
    expect(new URL(stub.calls[0]!.url).searchParams.has('language')).toBe(false);
    expect(stub.calls[1]).toMatchObject({ stepIndex: 1 });
    const secondUrl = new URL(stub.calls[1]!.url);
    expect(secondUrl.pathname).toBe('/manga/remote-1/chapters');
    expect(secondUrl.searchParams.get('cursor')).toBe('next-page');
    expect(secondUrl.searchParams.getAll('language')).toEqual(['es']);

    const changedDigest = await canonicalTextHash(canonicalDocumentText([{ data: {} }]), 32);
    const wrongOutputToken = await encodeChapterContinuation(
      { mode: 'cursor', cursor: 'next-page' },
      binding,
      'chapters',
      { stepIndex: 1, priorOutputsDigest: changedDigest },
    );
    if (wrongOutputToken === undefined) throw new Error('expected a token');
    const wrongStub = createStubRequest((url) => ({
      body: url.includes('/manga/m1') ? JSON.stringify(step0Body) : JSON.stringify({ data: [] }),
    }));
    const mismatch = await runRecipeOperationPage(
      recipe,
      'chapters',
      { mangaId: 'm1', continuation: wrongOutputToken },
      {
        request: wrongStub.request,
        continuationBinding: binding,
        contentSelection: { kind: 'only', tags: ['en'] },
      },
    );
    expect(errorCode(mismatch)).toBe(RECIPE_ERROR_CODES.continuationInvalid);
    // Prior step re-ran to resolve outputs, but the mismatched digest stopped the final fetch.
    expect(wrongStub.calls).toHaveLength(1);
  });

  it('emits a step-bound continuation at the shared request cap and resumes the final page', async () => {
    const recipe = parsed(steppedChaptersRecipe());
    const step0Body = { data: { id: 'remote-1' } };
    let lookupCalls = 0;
    let finalCalls = 0;
    const stub = createStubRequest((url) => {
      if (url.includes('/manga/m1')) {
        lookupCalls += 1;
        return { body: JSON.stringify(step0Body) };
      }
      finalCalls += 1;
      const cursor = new URL(url).searchParams.get('cursor') ?? '';
      const index = cursor === '' ? 1 : Number(cursor.slice(1));
      return {
        body: JSON.stringify({
          data: [
            {
              id: `ch-${index}`,
              title: `Chapter ${index}`,
              index,
              language: 'en',
            },
          ],
          ...(index < 20 ? { next: `p${index + 1}` } : {}),
        }),
      };
    });
    const first = await runRecipeOperationPage(
      recipe,
      'chapters',
      { mangaId: 'm1' },
      {
        request: stub.request,
        continuationBinding: binding,
        contentSelection: { kind: 'only', tags: ['en'] },
      },
    );
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    const feed = first.value as { complete: boolean; next?: string; reason?: string };
    expect(feed.complete).toBe(false);
    expect(feed.reason).toBe('page-limit');
    expect(feed.next).toBeDefined();
    expect(feed.next?.split(':')).toHaveLength(7);
    expect(lookupCalls).toBe(1);
    expect(finalCalls).toBe(19);
    expect(lookupCalls + finalCalls).toBe(RECIPE_LIMITS.chapterPages);

    const beforeResume = stub.calls.length;
    const second = await runRecipeOperationPage(
      recipe,
      'chapters',
      { mangaId: 'm1', continuation: feed.next },
      {
        request: stub.request,
        continuationBinding: binding,
        contentSelection: { kind: 'only', tags: ['en'] },
      },
    );
    expect(second).toMatchObject({ ok: true, value: { complete: true } });
    // Prior step re-ran once and only the final page was fetched.
    expect(stub.calls.length - beforeResume).toBe(2);
    const resumedFinal = stub.calls[stub.calls.length - 1]!;
    expect(new URL(resumedFinal.url).searchParams.get('cursor')).toBe('p20');
    expect(resumedFinal.stepIndex).toBe(1);
  });
});

describe('v2 multi-step per-step grant probes', () => {
  function grant(recipe: Recipe, url: string, stepIndex: number, extra: JsonObject = {}) {
    return validateRecipeRequestIntent(
      recipe,
      'search',
      {
        url,
        method: 'GET',
        timeoutMs: 1_000,
        ...extra,
      },
      { surface: 'desktop', stepIndex },
    );
  }

  it('validates each step against its own template and denies step index escapes', () => {
    const recipe = parsed(detailTokenRecipe());
    expect(grant(recipe, 'https://api.example.com/lookup?q=one', 0).ok).toBe(true);
    expect(grant(recipe, 'https://api.example.com/search/remote-1?page=2', 1).ok).toBe(true);
    // A step0 URL cannot pass as step1 and vice versa.
    expect(grant(recipe, 'https://api.example.com/lookup?q=one', 1).ok).toBe(false);
    expect(grant(recipe, 'https://api.example.com/search/remote-1?page=2', 0).ok).toBe(false);
    for (const stepIndex of [-1, 2, 3, 1.5, Number.NaN]) {
      const denied = grant(recipe, 'https://api.example.com/search/remote-1?page=2', stepIndex);
      expect(errorCode(denied)).toBe(RECIPE_ERROR_CODES.grantDenied);
    }
    // Extra query keys, changed host, encoded traversal/separators and fragments deny pre-I/O.
    for (const url of [
      'https://api.example.com/search/remote-1?page=2&extra=1',
      'https://api.example.com/search/..%2f..%2fsecret?page=2',
      'https://api.example.com/search/a%2fb?page=2',
      'https://api.example.com/search/a%5cb?page=2',
      'https://api.example.com/search/%252e%252e%252fadmin?page=2',
      'https://api.example.com/search/remote-1?page=2#frag',
      'https://evil.example.com/search/remote-1?page=2',
      'https://api.example.com:8443/search/remote-1?page=2',
      'https://api.example.com/search/remote-1?page=2;extra=1',
    ]) {
      expect(errorCode(grant(recipe, url, 1))).toBe(RECIPE_ERROR_CODES.grantDenied);
    }
  });

  it('denies a substituted extra body field or method change on the final step', () => {
    const recipe = parsed(twoStepSearchRecipe());
    const accepted = grant(recipe, 'https://api.example.com/search/remote-1?page=1&language=en', 1);
    expect(accepted.ok).toBe(true);
    const webAccepted = validateRecipeRequestIntent(
      recipe,
      'search',
      {
        url: 'https://api.example.com/search/remote-1?page=1&language=en',
        method: 'GET',
        timeoutMs: 1_000,
      },
      { surface: 'web', stepIndex: 1 },
    );
    expect(webAccepted.ok).toBe(true);
    const posted = validateRecipeRequestIntent(
      recipe,
      'search',
      {
        url: 'https://api.example.com/search/remote-1?page=1&language=en',
        method: 'POST',
        body: '{}',
        timeoutMs: 1_000,
      },
      { surface: 'desktop', stepIndex: 1 },
    );
    expect(errorCode(posted)).toBe(RECIPE_ERROR_CODES.grantDenied);
  });
});

describe('v2 multi-step chapters page and offset pagination', () => {
  const binding = { providerId: 'multi-chapters-page', recipeDigest: 'a'.repeat(64) };

  function pageHandler(total = 3) {
    return (url: string) => {
      if (url.includes('/lookup')) return { body: JSON.stringify({ id: 'remote-1' }) };
      const parsedUrl = new URL(url);
      const offsetMode = parsedUrl.searchParams.has('offset');
      const page = Number(parsedUrl.searchParams.get('page') ?? '1');
      const limit = Number(parsedUrl.searchParams.get('limit') ?? '2');
      const start = offsetMode
        ? Number(parsedUrl.searchParams.get('offset') ?? '0')
        : (page - 1) * limit;
      const entries: JsonObject[] = [];
      for (let index = start + 1; index <= Math.min(start + limit, total); index += 1) {
        entries.push({ id: `ch-${index}`, title: `Chapter ${index}`, index });
      }
      return { body: JSON.stringify({ total, data: entries }) };
    };
  }

  it('runs stepped page pagination end-to-end and resumes only the final page from a token', async () => {
    const recipe = parsed(steppedPageChaptersRecipe());
    const stub = createStubRequest(pageHandler());
    const first = await runRecipeOperationPage(
      recipe,
      'chapters',
      {},
      { request: stub.request, continuationBinding: binding },
    );
    expect(first).toMatchObject({
      ok: true,
      value: {
        complete: true,
        items: [
          { id: 'ch-1', title: 'Chapter 1', index: 1 },
          { id: 'ch-2', title: 'Chapter 2', index: 2 },
          { id: 'ch-3', title: 'Chapter 3', index: 3 },
        ],
      },
    });
    expect(stub.calls.map((call) => call.stepIndex)).toEqual([0, 1, 1]);
    expect(stub.calls).toHaveLength(3);
    expect(new URL(stub.calls[1]!.url).searchParams.get('page')).toBe('1');
    expect(new URL(stub.calls[2]!.url).searchParams.get('page')).toBe('2');

    const step0Body = { id: 'remote-1' };
    const digest = await canonicalTextHash(canonicalDocumentText([step0Body]), 32);
    const token = await encodeChapterContinuation({ mode: 'page', page: 2 }, binding, 'chapters', {
      stepIndex: 1,
      priorOutputsDigest: digest,
    });
    if (token === undefined) throw new Error('expected a stepped page token');
    const resumeStub = createStubRequest(pageHandler());
    const resumed = await runRecipeOperationPage(
      recipe,
      'chapters',
      { continuation: token },
      { request: resumeStub.request, continuationBinding: binding },
    );
    expect(resumed).toMatchObject({
      ok: true,
      value: {
        complete: true,
        items: [{ id: 'ch-3', title: 'Chapter 3', index: 3 }],
      },
    });
    // Prior step re-ran once; only page 2 of the final step was fetched.
    expect(resumeStub.calls.map((call) => call.stepIndex)).toEqual([0, 1]);
    expect(new URL(resumeStub.calls[1]!.url).searchParams.get('page')).toBe('2');
  });

  it('runs stepped offset pagination deriving offset from the final step params', async () => {
    const recipe = parsed(steppedPageChaptersRecipe({ offset: true }));
    const stub = createStubRequest(pageHandler());
    const result = await runRecipeOperationPage(
      recipe,
      'chapters',
      {},
      { request: stub.request, continuationBinding: binding },
    );
    expect(result).toMatchObject({ ok: true, value: { complete: true } });
    if (!result.ok) throw new Error('expected complete offset feed');
    const value = result.value as { items: readonly { id: string }[] };
    expect(value.items.map((item) => item.id)).toEqual(['ch-1', 'ch-2', 'ch-3']);
    expect(stub.calls).toHaveLength(3);
    expect(stub.calls.map((call) => call.stepIndex)).toEqual([0, 1, 1]);
    const firstPage = new URL(stub.calls[1]!.url);
    expect(firstPage.searchParams.get('page')).toBe('1');
    expect(firstPage.searchParams.get('limit')).toBe('2');
    expect(firstPage.searchParams.get('offset')).toBe('0');
    const secondPage = new URL(stub.calls[2]!.url);
    expect(secondPage.searchParams.get('page')).toBe('2');
    expect(secondPage.searchParams.get('limit')).toBe('2');
    expect(secondPage.searchParams.get('offset')).toBe('2');
  });

  it('shares the 20-request pass cap with prior steps for page pagination and resumes to complete', async () => {
    const recipe = parsed(steppedPageChaptersRecipe({ limitDefault: 1 }));
    const stub = createStubRequest(pageHandler(20));
    const first = await runRecipeOperationPage(
      recipe,
      'chapters',
      {},
      { request: stub.request, continuationBinding: binding },
    );
    expect(first.ok).toBe(true);
    if (!first.ok) throw new Error('expected first page pass');
    const firstFeed = first.value as {
      complete: boolean;
      reason?: string;
      next?: string;
      items: readonly { id: string }[];
    };
    expect(firstFeed.complete).toBe(false);
    expect(firstFeed.reason).toBe('page-limit');
    expect(firstFeed.next).toBeDefined();
    expect(firstFeed.next?.split(':')).toHaveLength(7);
    expect(firstFeed.items).toHaveLength(19);
    expect(firstFeed.items[0]?.id).toBe('ch-1');
    expect(stub.calls).toHaveLength(20);
    expect(stub.calls.filter((call) => call.stepIndex === 0)).toHaveLength(1);
    expect(stub.calls.filter((call) => call.stepIndex === 1)).toHaveLength(19);

    const beforeResume = stub.calls.length;
    const second = await runRecipeOperationPage(
      recipe,
      'chapters',
      { continuation: firstFeed.next },
      { request: stub.request, continuationBinding: binding },
    );
    expect(second).toMatchObject({
      ok: true,
      value: { complete: true, items: [{ id: 'ch-20', index: 20 }] },
    });
    expect(stub.calls.length - beforeResume).toBe(2);
    const resumedFinal = stub.calls[stub.calls.length - 1]!;
    expect(resumedFinal.stepIndex).toBe(1);
    expect(new URL(resumedFinal.url).searchParams.get('page')).toBe('20');
  });

  it.each([
    ['missing page param', steppedPageChaptersRecipe({ paginationParam: 'missing' })],
    ['non-integer page param', steppedPageChaptersRecipe({ paginationParam: 'wrong-type' })],
  ])('refuses stepped %s typed before any fetch', async (_label, recipeDocument) => {
    const result = validateRecipeDocument(recipeDocument);
    expect(result.ok).toBe(false);
    if (result.ok) throw new Error('expected invalid pagination plan');
    expect(result.error.code).toBe(RECIPE_ERROR_CODES.invalid);
    expect(result.error.details?.path).toBe('operations.chapters.pagination');
    const stub = createStubRequest(pageHandler());
    const runResult = await runRecipeOperationPage(
      recipeDocument,
      'chapters',
      {},
      { request: stub.request, continuationBinding: binding },
    );
    expect(errorCode(runResult)).toBe(RECIPE_ERROR_CODES.invalid);
    expect(stub.calls).toHaveLength(0);
  });
});

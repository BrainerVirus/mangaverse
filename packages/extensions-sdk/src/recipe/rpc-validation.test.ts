import { describe, expect, it } from 'vitest';

import { RECIPE_LIMITS, RECIPE_RPC_VERSION } from './constants.js';
import { RECIPE_ERROR_CODES } from './errors.js';
import {
  createRecipeRpcJobMessage,
  fromRecipeRpcSafeError,
  parseRecipeRpcMessage,
  RECIPE_RPC_LIMITS,
  toRecipeRpcSafeError,
  type RecipeRpcJobFields,
} from './rpc.js';

const FIELDS: RecipeRpcJobFields = {
  jobId: 'job-1',
  instanceGeneration: 1,
  providerId: 'provider-a',
  recipeDigest: 'a'.repeat(64),
  operation: 'search',
};

function message(kind: Parameters<typeof createRecipeRpcJobMessage>[0], payload: unknown) {
  return createRecipeRpcJobMessage(kind, FIELDS, payload);
}

function expectFailure(input: unknown, code: string, field?: string): void {
  const result = parseRecipeRpcMessage(input);
  expect(result.ok).toBe(false);
  if (result.ok) throw new Error('expected a failure');
  expect(result.error.code).toBe(code);
  expect(field === undefined ? undefined : result.error.details?.['field']).toBe(field);
}

describe('recipe RPC validation', () => {
  it('fails closed on non-JSON, cyclic, non-object and unknown-kind messages', () => {
    expectFailure('not an object', RECIPE_ERROR_CODES.rpcProtocol);
    expectFailure(null, RECIPE_ERROR_CODES.rpcProtocol);
    expectFailure([], RECIPE_ERROR_CODES.rpcProtocol);
    expectFailure(Number.NaN, RECIPE_ERROR_CODES.rpcProtocol);
    expectFailure(Number.POSITIVE_INFINITY, RECIPE_ERROR_CODES.rpcProtocol);
    expectFailure(10n, RECIPE_ERROR_CODES.rpcProtocol);
    expectFailure(() => undefined, RECIPE_ERROR_CODES.rpcProtocol);

    const cyclic: Record<string, unknown> = { rpcVersion: RECIPE_RPC_VERSION, kind: 'hello' };
    cyclic['self'] = cyclic;
    expectFailure(cyclic, RECIPE_ERROR_CODES.rpcProtocol);

    expectFailure(
      { rpcVersion: RECIPE_RPC_VERSION, kind: 'not-a-kind' },
      RECIPE_ERROR_CODES.rpcProtocol,
    );
    expectFailure({ rpcVersion: RECIPE_RPC_VERSION, kind: 7 }, RECIPE_ERROR_CODES.rpcProtocol);
    expect(
      parseRecipeRpcMessage({
        rpcVersion: RECIPE_RPC_VERSION,
        kind: 'hello',
        engineVersion: '1',
        workerBuild: 'w/1',
      }).ok,
    ).toBe(true);
  });

  it('validates the hello handshake fields', () => {
    expect(
      parseRecipeRpcMessage({
        rpcVersion: RECIPE_RPC_VERSION,
        kind: 'hello',
        engineVersion: '1',
        workerBuild: 'w/1',
      }).ok,
    ).toBe(true);
    for (const hello of [
      { engineVersion: '', workerBuild: 'w' },
      { engineVersion: 'x'.repeat(33), workerBuild: 'w' },
      { engineVersion: '1', workerBuild: '' },
      { engineVersion: '1', workerBuild: 'x'.repeat(65) },
      { engineVersion: 1, workerBuild: 'w' },
    ]) {
      expectFailure(
        { rpcVersion: RECIPE_RPC_VERSION, kind: 'hello', ...hello },
        RECIPE_ERROR_CODES.rpcProtocol,
      );
    }
  });

  it('validates every job field before looking at the payload', () => {
    const base = {
      rpcVersion: RECIPE_RPC_VERSION,
      ...FIELDS,
      kind: 'run',
      payload: { params: {} },
    };
    for (const [field, value] of [
      ['jobId', undefined],
      ['jobId', ''],
      ['jobId', 'x'.repeat(RECIPE_RPC_LIMITS.idLength + 1)],
      ['jobId', 'has space'],
      ['instanceGeneration', 0],
      ['instanceGeneration', 1.5],
      ['instanceGeneration', '1'],
      ['providerId', 'Uppercase'],
      ['providerId', 'x'.repeat(65)],
      ['recipeDigest', 'has space'],
      ['recipeDigest', 'x'.repeat(161)],
      ['operation', 'download'],
    ] as const) {
      const messageValue: Record<string, unknown> = { ...base, [field]: value };
      if (value === undefined) delete messageValue[field];
      expectFailure(messageValue, RECIPE_ERROR_CODES.rpcProtocol, field);
    }
    expect(parseRecipeRpcMessage(base).ok).toBe(true);
  });

  it('validates load and loaded payloads', () => {
    expectFailure(message('load', null), RECIPE_ERROR_CODES.rpcPayloadInvalid, 'payload');
    expectFailure(
      message('load', { engineVersion: '1' }),
      RECIPE_ERROR_CODES.rpcPayloadInvalid,
      'recipe',
    );
    expectFailure(
      message('load', {
        recipe: { data: 'x'.repeat(RECIPE_LIMITS.documentBytes + 9_000) },
        engineVersion: '1',
      }),
      RECIPE_ERROR_CODES.documentTooLarge,
    );
    expectFailure(
      message('load', { recipe: {}, engineVersion: '' }),
      RECIPE_ERROR_CODES.rpcPayloadInvalid,
      'engineVersion',
    );
    expectFailure(message('loaded', null), RECIPE_ERROR_CODES.rpcPayloadInvalid, 'payload');
    expectFailure(
      message('loaded', { engineVersion: 'x'.repeat(33) }),
      RECIPE_ERROR_CODES.rpcPayloadInvalid,
      'engineVersion',
    );
    expectFailure(
      message('loaded', { engineVersion: '' }),
      RECIPE_ERROR_CODES.rpcPayloadInvalid,
      'engineVersion',
    );
    expect(parseRecipeRpcMessage(message('loaded', { engineVersion: '2' })).ok).toBe(true);
    expect(
      parseRecipeRpcMessage({
        rpcVersion: RECIPE_RPC_VERSION,
        ...FIELDS,
        kind: 'dispose',
      }).ok,
    ).toBe(true);
    expect(parseRecipeRpcMessage(message('dispose', {})).ok).toBe(true);
    expectFailure(message('dispose', []), RECIPE_ERROR_CODES.rpcPayloadInvalid, 'payload');
  });

  it('validates run payloads including params bounds, content selection and continuation', () => {
    expectFailure(message('run', null), RECIPE_ERROR_CODES.rpcPayloadInvalid, 'payload');
    expectFailure(message('run', { params: [] }), RECIPE_ERROR_CODES.rpcPayloadInvalid, 'params');
    expectFailure(
      message('run', { params: { huge: 'x'.repeat(RECIPE_RPC_LIMITS.paramsBytes + 1) } }),
      RECIPE_ERROR_CODES.rpcPayloadInvalid,
      'params',
    );
    expectFailure(
      message('run', { params: {}, continuation: 7 }),
      RECIPE_ERROR_CODES.rpcPayloadInvalid,
      'continuation',
    );
    expectFailure(
      message('run', { params: {}, continuation: '' }),
      RECIPE_ERROR_CODES.rpcPayloadInvalid,
      'continuation',
    );
    expectFailure(
      message('run', { params: {}, contentSelection: { kind: 'only', tags: ['english'] } }),
      RECIPE_ERROR_CODES.rpcPayloadInvalid,
      'contentSelection',
    );
    expect(
      parseRecipeRpcMessage(
        message('run', {
          params: { mangaId: 'm1' },
          contentSelection: { kind: 'all' },
        }),
      ).ok,
    ).toBe(true);
  });

  it('validates request payloads, headers, URL, and timeout', () => {
    const request = (payload: unknown) => message('request', payload);
    const valid = {
      requestId: 'req-1',
      url: 'https://api.example.com/search?q=x',
      method: 'GET',
      timeoutMs: 5_000,
      headers: { Accept: 'application/json' },
    };
    const accepted = parseRecipeRpcMessage(request(valid));
    expect(accepted.ok).toBe(true);
    if (!accepted.ok) throw new Error('expected an accepted request');
    expect(accepted.value.kind).toBe('request');
    if (accepted.value.kind !== 'request') throw new Error('expected a request message');
    expect(accepted.value.payload.headers).toEqual({ accept: 'application/json' });

    expectFailure(request(null), RECIPE_ERROR_CODES.rpcPayloadInvalid, 'payload');
    expectFailure(
      request({ ...valid, requestId: '' }),
      RECIPE_ERROR_CODES.rpcPayloadInvalid,
      'requestId',
    );
    expectFailure(request({ ...valid, url: 42 }), RECIPE_ERROR_CODES.rpcPayloadInvalid, 'url');
    expectFailure(
      request({ ...valid, url: `https://api.example.com/${'x'.repeat(RECIPE_LIMITS.urlLength)}` }),
      RECIPE_ERROR_CODES.rpcPayloadInvalid,
      'url',
    );
    expectFailure(
      request({ ...valid, timeoutMs: 0 }),
      RECIPE_ERROR_CODES.rpcPayloadInvalid,
      'timeoutMs',
    );
    expectFailure(
      request({ ...valid, timeoutMs: 1.5 }),
      RECIPE_ERROR_CODES.rpcPayloadInvalid,
      'timeoutMs',
    );
    expectFailure(
      request({ ...valid, timeoutMs: 60_000 }),
      RECIPE_ERROR_CODES.rpcPayloadInvalid,
      'timeoutMs',
    );
    expectFailure(
      request({ ...valid, headers: [] }),
      RECIPE_ERROR_CODES.rpcPayloadInvalid,
      'headers',
    );
    expectFailure(
      request({
        ...valid,
        headers: { accept: 'a', 'user-agent': 'b', 'accept-language': 'c', x: 'd' },
      }),
      RECIPE_ERROR_CODES.rpcPayloadInvalid,
      'headers',
    );
    expectFailure(
      request({ ...valid, headers: { accept: 1 } }),
      RECIPE_ERROR_CODES.rpcPayloadInvalid,
      'headers',
    );
    expectFailure(
      request({ ...valid, headers: { accept: 'x'.repeat(RECIPE_LIMITS.headerLength + 1) } }),
      RECIPE_ERROR_CODES.rpcPayloadInvalid,
      'headers',
    );
    expectFailure(
      request({ ...valid, headers: { Accept: 'a', accept: 'b' } }),
      RECIPE_ERROR_CODES.rpcPayloadInvalid,
      'headers',
    );
  });

  it('validates transport response outcomes', () => {
    const response = (payload: unknown) => message('response', payload);
    expect(
      parseRecipeRpcMessage(
        response({ requestId: 'r', outcome: { ok: false, error: { code: 'c', message: 'm' } } }),
      ).ok,
    ).toBe(true);
    expect(
      parseRecipeRpcMessage(
        response({ requestId: 'r', outcome: { ok: true, status: 200, bodyText: 'x' } }),
      ).ok,
    ).toBe(true);
    expectFailure(response(null), RECIPE_ERROR_CODES.rpcPayloadInvalid, 'payload');
    expectFailure(
      response({ requestId: '', outcome: { ok: true, status: 200, bodyText: '' } }),
      RECIPE_ERROR_CODES.rpcPayloadInvalid,
      'requestId',
    );
    expectFailure(
      response({ requestId: 'r', outcome: null }),
      RECIPE_ERROR_CODES.rpcPayloadInvalid,
      'outcome',
    );
    expectFailure(
      response({ requestId: 'r', outcome: {} }),
      RECIPE_ERROR_CODES.rpcPayloadInvalid,
      'outcome.ok',
    );
    expectFailure(
      response({ requestId: 'r', outcome: { ok: false, error: null } }),
      RECIPE_ERROR_CODES.rpcPayloadInvalid,
      'error',
    );
    expectFailure(
      response({ requestId: 'r', outcome: { ok: true, status: 99, bodyText: '' } }),
      RECIPE_ERROR_CODES.rpcPayloadInvalid,
      'outcome.status',
    );
    expectFailure(
      response({ requestId: 'r', outcome: { ok: true, status: 600, bodyText: '' } }),
      RECIPE_ERROR_CODES.rpcPayloadInvalid,
      'outcome.status',
    );
    expectFailure(
      response({ requestId: 'r', outcome: { ok: true, status: 200.5, bodyText: '' } }),
      RECIPE_ERROR_CODES.rpcPayloadInvalid,
      'outcome.status',
    );
    expectFailure(
      response({ requestId: 'r', outcome: { ok: true, status: 200, bodyText: 5 } }),
      RECIPE_ERROR_CODES.rpcPayloadInvalid,
      'outcome.bodyText',
    );
    expectFailure(
      response({
        requestId: 'r',
        outcome: { ok: true, status: 200, bodyText: 'x'.repeat(RECIPE_LIMITS.responseBytes + 1) },
      }),
      RECIPE_ERROR_CODES.rpcPayloadInvalid,
      'outcome.bodyText',
    );
  });

  it('validates result outcomes and every operation shape', () => {
    const resultFor = (operation: RecipeRpcJobFields['operation'], value: unknown) =>
      createRecipeRpcJobMessage(
        'result',
        { ...FIELDS, operation },
        { outcome: { ok: true, value } },
      );

    expect(parseRecipeRpcMessage(resultFor('search', { items: [], hasMore: false })).ok).toBe(true);
    expectFailure(
      resultFor('search', { items: [], hasMore: 'yes' }),
      RECIPE_ERROR_CODES.rpcPayloadInvalid,
      'value.hasMore',
    );
    expect(parseRecipeRpcMessage(resultFor('search', { items: [] })).ok).toBe(true);
    expectFailure(resultFor('search', null), RECIPE_ERROR_CODES.rpcPayloadInvalid, 'value.items');

    expect(
      parseRecipeRpcMessage(resultFor('detail', { providerMangaId: 'm1', title: 'x' })).ok,
    ).toBe(true);
    expectFailure(
      resultFor('detail', { title: 'x' }),
      RECIPE_ERROR_CODES.rpcPayloadInvalid,
      'value',
    );

    expectFailure(
      resultFor('chapters', { items: [], complete: 'yes' }),
      RECIPE_ERROR_CODES.rpcPayloadInvalid,
      'value.complete',
    );
    expectFailure(
      resultFor('chapters', { items: [] }),
      RECIPE_ERROR_CODES.rpcPayloadInvalid,
      'value.complete',
    );
    expectFailure(
      resultFor('chapters', { complete: true }),
      RECIPE_ERROR_CODES.rpcPayloadInvalid,
      'value.items',
    );
    expectFailure(
      resultFor('chapters', { items: [null], complete: true }),
      RECIPE_ERROR_CODES.rpcPayloadInvalid,
      'value.items[0]',
    );
    expectFailure(
      resultFor('chapters', { items: [{ id: 'c', language: 5 }], complete: true }),
      RECIPE_ERROR_CODES.rpcPayloadInvalid,
      'value.items[0]',
    );
    expectFailure(
      resultFor('chapters', { items: [{ id: 'c', releaseId: '' }], complete: true }),
      RECIPE_ERROR_CODES.rpcPayloadInvalid,
      'value.items[0]',
    );
    expectFailure(
      resultFor('chapters', { items: [], complete: false, next: 7 }),
      RECIPE_ERROR_CODES.rpcPayloadInvalid,
      'value.next',
    );
    expectFailure(
      resultFor('chapters', { items: [], complete: false, next: '' }),
      RECIPE_ERROR_CODES.rpcPayloadInvalid,
      'value.next',
    );
    expectFailure(
      resultFor('chapters', {
        items: [],
        complete: false,
        next: 'x'.repeat(RECIPE_LIMITS.continuationLength + 1),
      }),
      RECIPE_ERROR_CODES.rpcPayloadInvalid,
      'value.next',
    );
    expectFailure(
      resultFor('chapters', { items: [], complete: false, next: 'not allowed!' }),
      RECIPE_ERROR_CODES.rpcPayloadInvalid,
      'value.next',
    );
    expectFailure(
      resultFor('chapters', { items: [], complete: false, reason: 5 }),
      RECIPE_ERROR_CODES.rpcPayloadInvalid,
      'value.reason',
    );
    expect(
      parseRecipeRpcMessage(
        resultFor('chapters', { items: [], complete: false, reason: 'partial' }),
      ).ok,
    ).toBe(true);
    expectFailure(resultFor('chapters', 'nope'), RECIPE_ERROR_CODES.rpcPayloadInvalid, 'value');
    expect(
      parseRecipeRpcMessage(
        resultFor(
          'chapters',
          Array.from({ length: 260 }, (_, index) => ({
            providerChapterId: `c-${index}`,
            title: `Chapter ${index + 1}`,
          })),
        ),
      ).ok,
    ).toBe(true);
    expectFailure(
      resultFor(
        'chapters',
        Array.from({ length: RECIPE_LIMITS.chaptersItems + 1 }, () => ({
          id: 'c',
          title: 't',
          index: 1,
        })),
      ),
      RECIPE_ERROR_CODES.itemLimit,
    );
    expectFailure(
      resultFor('chapters', {
        items: Array.from({ length: RECIPE_LIMITS.chapterRows + 1 }, () => ({})),
        complete: false,
      }),
      RECIPE_ERROR_CODES.itemLimit,
    );

    expect(
      parseRecipeRpcMessage(
        resultFor(
          'pages',
          Array.from({ length: 260 }, (_, index) => ({
            index,
            imageUrl: `https://api.example.com/${index}.png`,
          })),
        ),
      ).ok,
    ).toBe(true);
    expectFailure(resultFor('pages', 'nope'), RECIPE_ERROR_CODES.rpcPayloadInvalid, 'value');
    expectFailure(
      resultFor(
        'pages',
        Array.from({ length: RECIPE_LIMITS.pagesItems + 1 }, () => ({})),
      ),
      RECIPE_ERROR_CODES.itemLimit,
    );
  });

  it('validates result error outcomes and error payloads', () => {
    expect(
      parseRecipeRpcMessage(
        message('result', {
          outcome: {
            ok: false,
            error: {
              code: 'extensions.recipe.parse.invalid',
              message: 'bad',
              retryable: true,
              details: { offset: 1 },
            },
          },
        }),
      ).ok,
    ).toBe(true);
    expectFailure(message('result', null), RECIPE_ERROR_CODES.rpcPayloadInvalid, 'payload');
    expectFailure(
      message('result', { outcome: { ok: false, error: null } }),
      RECIPE_ERROR_CODES.rpcPayloadInvalid,
      'error',
    );
    expectFailure(
      message('result', { outcome: {} }),
      RECIPE_ERROR_CODES.rpcPayloadInvalid,
      'outcome.ok',
    );
    expectFailure(message('error', null), RECIPE_ERROR_CODES.rpcPayloadInvalid, 'payload');

    const errorFor = (value: unknown) => message('error', { error: value });
    expectFailure(
      errorFor({ code: '', message: 'm' }),
      RECIPE_ERROR_CODES.rpcPayloadInvalid,
      'error.code',
    );
    expectFailure(
      errorFor({ code: 'x'.repeat(RECIPE_RPC_LIMITS.errorMessageLength + 1), message: 'm' }),
      RECIPE_ERROR_CODES.rpcPayloadInvalid,
      'error.code',
    );
    expectFailure(
      errorFor({ code: 'c', message: '' }),
      RECIPE_ERROR_CODES.rpcPayloadInvalid,
      'error.message',
    );
    expectFailure(
      errorFor({ code: 'c', message: 'x'.repeat(RECIPE_RPC_LIMITS.errorMessageLength + 1) }),
      RECIPE_ERROR_CODES.rpcPayloadInvalid,
      'error.message',
    );
    expectFailure(
      errorFor({ code: 'c', message: 'm', retryable: 'yes' }),
      RECIPE_ERROR_CODES.rpcPayloadInvalid,
      'error.retryable',
    );
    expectFailure(
      errorFor({ code: 'c', message: 'm', details: [] }),
      RECIPE_ERROR_CODES.rpcPayloadInvalid,
      'error.details',
    );
    expectFailure(
      errorFor({
        code: 'c',
        message: 'm',
        details: Object.fromEntries(
          Array.from({ length: RECIPE_RPC_LIMITS.errorDetails + 1 }, (_, i) => [`k${i}`, i]),
        ),
      }),
      RECIPE_ERROR_CODES.rpcPayloadInvalid,
      'error.details',
    );
    expectFailure(
      errorFor({ code: 'c', message: 'm', details: { '': 1 } }),
      RECIPE_ERROR_CODES.rpcPayloadInvalid,
      'error.details',
    );
    expectFailure(
      errorFor({ code: 'c', message: 'm', details: { ['k'.repeat(65)]: 1 } }),
      RECIPE_ERROR_CODES.rpcPayloadInvalid,
      'error.details',
    );
    expectFailure(
      errorFor({
        code: 'c',
        message: 'm',
        details: { k: 'x'.repeat(RECIPE_RPC_LIMITS.errorDetailLength + 1) },
      }),
      RECIPE_ERROR_CODES.rpcPayloadInvalid,
      'error.details',
    );
    expectFailure(
      errorFor({ code: 'c', message: 'm', details: { k: Number.NaN } }),
      RECIPE_ERROR_CODES.rpcProtocol,
    );
    expectFailure(
      errorFor({ code: 'c', message: 'm', details: { k: [] } }),
      RECIPE_ERROR_CODES.rpcPayloadInvalid,
      'error.details',
    );
    expect(
      parseRecipeRpcMessage(
        errorFor({
          code: 'c',
          message: 'm',
          retryable: false,
          details: { n: 1, b: true, z: null },
        }),
      ).ok,
    ).toBe(true);
  });

  it('validates cancel payloads and accepts each reason', () => {
    expect(parseRecipeRpcMessage(message('cancel', { reason: 'user' })).ok).toBe(true);
    expect(parseRecipeRpcMessage(message('cancel', { reason: 'timeout' })).ok).toBe(true);
    expect(parseRecipeRpcMessage(message('cancel', { reason: 'stale' })).ok).toBe(true);
    expectFailure(
      message('cancel', { reason: 'other' }),
      RECIPE_ERROR_CODES.rpcPayloadInvalid,
      'reason',
    );
    expectFailure(message('cancel', 'nope'), RECIPE_ERROR_CODES.rpcPayloadInvalid, 'payload');
  });

  it('sanitizes untrusted errors and rebuilds typed errors without a cause', () => {
    expect(toRecipeRpcSafeError(null)).toEqual({
      code: RECIPE_ERROR_CODES.rpcProtocol,
      message: 'The recipe runtime failed.',
    });
    const long = toRecipeRpcSafeError({
      code: 'c'.repeat(RECIPE_RPC_LIMITS.errorMessageLength + 5),
      message: 'm'.repeat(RECIPE_RPC_LIMITS.errorMessageLength + 5),
      retryable: true,
      details: {
        '': 'dropped',
        ['x'.repeat(65)]: 'dropped',
        n: 3,
        t: true,
        z: null,
        bad: { nested: true },
        inf: Number.POSITIVE_INFINITY,
        ...Object.fromEntries(Array.from({ length: 20 }, (_, i) => [`k${i}`, i])),
      },
    });
    expect(long.code).toHaveLength(RECIPE_RPC_LIMITS.errorMessageLength);
    expect(long.message).toHaveLength(RECIPE_RPC_LIMITS.errorMessageLength);
    expect(long.retryable).toBe(true);
    expect(long.details).toBeDefined();
    expect(Object.keys(long.details ?? {}).length).toBeLessThanOrEqual(
      RECIPE_RPC_LIMITS.errorDetails,
    );
    expect(long.details?.['n']).toBe(3);
    expect(long.details?.['t']).toBe(true);
    expect(long.details?.['z']).toBeNull();
    expect(long.details?.['bad']).toBeUndefined();
    expect(long.details?.['inf']).toBeUndefined();

    const rebuilt = fromRecipeRpcSafeError({
      code: 'extensions.recipe.parse.invalid',
      message: 'bad',
      retryable: false,
      details: { offset: 4 },
    });
    expect(rebuilt).toMatchObject({
      code: 'extensions.recipe.parse.invalid',
      message: 'bad',
      retryable: false,
    });
    expect(fromRecipeRpcSafeError({ code: 'c', message: 'm' })).not.toHaveProperty('details');
  });
});

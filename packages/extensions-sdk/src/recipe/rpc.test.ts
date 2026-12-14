import { describe, expect, it } from 'vitest';

import { RECIPE_LIMITS, RECIPE_RPC_VERSION } from './constants';
import { RECIPE_ERROR_CODES } from './errors';
import {
  createRecipeRpcJobMessage,
  fromRecipeRpcSafeError,
  parseRecipeRpcMessage,
  recipeRuntimeKey,
  RECIPE_RPC_LIMITS,
  toRecipeRpcSafeError,
  type RecipeRpcJobFields,
} from './rpc';

const FIELDS: RecipeRpcJobFields = {
  jobId: 'job-1',
  instanceGeneration: 1,
  providerId: 'comick-recipe',
  recipeDigest: 'a'.repeat(64),
  operation: 'search',
};

function expectCode(result: ReturnType<typeof parseRecipeRpcMessage>, code: string): void {
  expect(result.ok).toBe(false);
  if (result.ok) throw new Error('expected a failure');
  expect(result.error.code).toBe(code);
}

describe('recipe worker RPC contract', () => {
  it('accepts a valid hello and job message', () => {
    expect(
      parseRecipeRpcMessage({
        rpcVersion: RECIPE_RPC_VERSION,
        kind: 'hello',
        engineVersion: '1',
        workerBuild: 'w/1',
      }).ok,
    ).toBe(true);
    const load = createRecipeRpcJobMessage('load', FIELDS, { recipe: {}, engineVersion: '1' });
    expect(parseRecipeRpcMessage(load).ok).toBe(true);
  });

  it('fails closed on an unknown version', () => {
    const result = parseRecipeRpcMessage({
      rpcVersion: 999,
      kind: 'hello',
      engineVersion: '1',
      workerBuild: 'w/1',
    });
    expect(result.ok).toBe(false);
    expectCode(result, RECIPE_ERROR_CODES.rpcVersionMismatch);
  });

  it('fails closed on a message missing the job tuple', () => {
    const result = parseRecipeRpcMessage({
      rpcVersion: RECIPE_RPC_VERSION,
      kind: 'run',
      payload: { params: {} },
    });
    expect(result.ok).toBe(false);
    expectCode(result, RECIPE_ERROR_CODES.rpcProtocol);
  });

  it('fails closed on an oversized message', () => {
    const huge = 'x'.repeat(RECIPE_RPC_LIMITS.messageBytes + 1);
    const result = parseRecipeRpcMessage({
      rpcVersion: RECIPE_RPC_VERSION,
      kind: 'hello',
      engineVersion: '1',
      workerBuild: huge,
    });
    expect(result.ok).toBe(false);
    expectCode(result, RECIPE_ERROR_CODES.rpcMessageTooLarge);
  });

  it('rejects a non-GET request, an http URL, a disallowed header and an over-long URL', () => {
    const request = (overrides: Record<string, unknown> = {}) =>
      createRecipeRpcJobMessage('request', FIELDS, {
        requestId: 'req-1',
        url: 'https://api.comick.dev/search?q=x',
        method: 'GET',
        timeoutMs: 5_000,
        ...overrides,
      });

    const post = parseRecipeRpcMessage(request({ method: 'POST' }));
    expect(post.ok).toBe(false);
    expectCode(post, RECIPE_ERROR_CODES.rpcPayloadInvalid);
    expectCode(
      parseRecipeRpcMessage(request({ url: 'http://api.comick.dev/search' })),
      RECIPE_ERROR_CODES.rpcPayloadInvalid,
    );
    expectCode(
      parseRecipeRpcMessage(request({ headers: { cookie: 'secret' } })),
      RECIPE_ERROR_CODES.rpcPayloadInvalid,
    );
    expectCode(
      parseRecipeRpcMessage(
        request({ url: `https://api.comick.dev/${'x'.repeat(RECIPE_LIMITS.urlLength)}` }),
      ),
      RECIPE_ERROR_CODES.rpcPayloadInvalid,
    );
  });

  it('keeps a bounded safe error and drops its cause', () => {
    const safe = toRecipeRpcSafeError({
      code: 'extensions.recipe.parse.invalid',
      message: 'Bad JSON',
      cause: new Error('never sent'),
      details: { offset: 3, token: 'x'.repeat(RECIPE_RPC_LIMITS.errorDetailLength + 50) },
    });
    expect(safe).toEqual({
      code: 'extensions.recipe.parse.invalid',
      message: 'Bad JSON',
      details: { offset: 3, token: 'x'.repeat(RECIPE_RPC_LIMITS.errorDetailLength) },
    });
    expect(fromRecipeRpcSafeError(safe)).toMatchObject({
      code: 'extensions.recipe.parse.invalid',
      message: 'Bad JSON',
    });
  });

  it('rejects a result that is too large or the wrong shape', () => {
    const tooMany = Array.from({ length: RECIPE_LIMITS.items + 1 }, () => ({
      providerMangaId: 'm',
      title: 't',
    }));
    const tooManyResult = parseRecipeRpcMessage(
      createRecipeRpcJobMessage('result', FIELDS, {
        outcome: { ok: true, value: { items: tooMany } },
      }),
    );
    expect(tooManyResult.ok).toBe(false);
    expectCode(tooManyResult, RECIPE_ERROR_CODES.itemLimit);
    expectCode(
      parseRecipeRpcMessage(
        createRecipeRpcJobMessage('result', FIELDS, {
          outcome: { ok: true, value: { notItems: true } },
        }),
      ),
      RECIPE_ERROR_CODES.rpcPayloadInvalid,
    );
  });

  it('derives one stable key per provider and digest', () => {
    expect(recipeRuntimeKey('p', 'd')).toBe('p:d');
  });
});

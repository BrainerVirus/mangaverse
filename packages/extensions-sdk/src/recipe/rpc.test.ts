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

  it('rejects an unsupported method, a non-POST body, an http URL, a disallowed header and an over-long URL', () => {
    const request = (overrides: Record<string, unknown> = {}) =>
      createRecipeRpcJobMessage('request', FIELDS, {
        requestId: 'req-1',
        url: 'https://api.comick.dev/search?q=x',
        method: 'GET',
        timeoutMs: 5_000,
        ...overrides,
      });

    const put = parseRecipeRpcMessage(request({ method: 'PUT' }));
    expect(put.ok).toBe(false);
    expectCode(put, RECIPE_ERROR_CODES.rpcPayloadInvalid);
    const getBody = parseRecipeRpcMessage(request({ body: '{}' }));
    expect(getBody.ok).toBe(false);
    expectCode(getBody, RECIPE_ERROR_CODES.rpcPayloadInvalid);
    expect(parseRecipeRpcMessage(request({ method: 'POST', body: '{}' })).ok).toBe(true);
    expect(parseRecipeRpcMessage(request({ method: 'HEAD' })).ok).toBe(true);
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

  it('round-trips the S8 chapter identity fields without changing v1 results', () => {
    const chapters = {
      ...FIELDS,
      operation: 'chapters' as const,
    };
    const withIdentity = createRecipeRpcJobMessage('result', chapters, {
      outcome: {
        ok: true,
        value: [
          {
            id: 'ch-en',
            releaseId: 'rel-en',
            language: 'en',
            title: 'One',
            index: 1,
            publishedAt: '2026-01-01T00:00:00.000Z',
          },
          { id: 'ch-es', language: 'es', title: 'Uno', index: 1 },
        ],
      },
    });
    const parsed = parseRecipeRpcMessage(withIdentity);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok || parsed.value.kind !== 'result') return;
    expect(parsed.value.payload.outcome).toEqual({
      ok: true,
      value: [
        {
          id: 'ch-en',
          releaseId: 'rel-en',
          language: 'en',
          title: 'One',
          index: 1,
          publishedAt: '2026-01-01T00:00:00.000Z',
        },
        { id: 'ch-es', language: 'es', title: 'Uno', index: 1 },
      ],
    });

    // A v1 chapter result has neither field and still validates.
    expect(
      parseRecipeRpcMessage(
        createRecipeRpcJobMessage('result', chapters, {
          outcome: { ok: true, value: [{ id: 'ch-1', title: 'One', index: 1 }] },
        }),
      ).ok,
    ).toBe(true);
  });

  it('refuses a chapter result with a non-canonical language or an oversized release', () => {
    const chapters = { ...FIELDS, operation: 'chapters' as const };
    const invalidLanguage = parseRecipeRpcMessage(
      createRecipeRpcJobMessage('result', chapters, {
        outcome: { ok: true, value: [{ id: 'ch-1', language: 'pt-br', title: 'One', index: 1 }] },
      }),
    );
    expectCode(invalidLanguage, RECIPE_ERROR_CODES.rpcPayloadInvalid);
    expect(invalidLanguage.ok).toBe(false);

    const longRelease = parseRecipeRpcMessage(
      createRecipeRpcJobMessage('result', chapters, {
        outcome: {
          ok: true,
          value: [
            {
              id: 'ch-1',
              releaseId: 'r'.repeat(RECIPE_LIMITS.releaseIdLength + 1),
              title: 'One',
              index: 1,
            },
          ],
        },
      }),
    );
    expectCode(longRelease, RECIPE_ERROR_CODES.rpcPayloadInvalid);
  });

  it('accepts an optional v2 content selection and continuation, and refuses malformed ones', () => {
    const run = (payload: unknown) =>
      parseRecipeRpcMessage(createRecipeRpcJobMessage('run', FIELDS, payload));
    expect(
      run({
        params: { mangaId: 'm1' },
        contentSelection: { kind: 'only', tags: ['en', 'es'] },
        continuation: 'rv1:p:2',
      }).ok,
    ).toBe(true);
    expectCode(
      run({ params: {}, contentSelection: { kind: 'only', tags: ['english'] } }),
      RECIPE_ERROR_CODES.rpcPayloadInvalid,
    );
    expectCode(
      run({ params: {}, continuation: 'a'.repeat(RECIPE_LIMITS.continuationLength + 1) }),
      RECIPE_ERROR_CODES.rpcPayloadInvalid,
    );
    expectCode(
      run({ params: {}, continuation: 'not a token' }),
      RECIPE_ERROR_CODES.rpcPayloadInvalid,
    );
  });

  it('accepts a v2 paged chapter feed and refuses a malformed completion marker', () => {
    const chapters = { ...FIELDS, operation: 'chapters' as const };
    const parsed = parseRecipeRpcMessage(
      createRecipeRpcJobMessage('result', chapters, {
        outcome: {
          ok: true,
          value: {
            items: [{ id: 'ch-1', releaseId: 'r1', language: 'en', title: 'One', index: 1 }],
            complete: false,
            next: 'rv1:p:2',
            reason: 'page-limit',
          },
        },
      }),
    );
    expect(parsed.ok).toBe(true);
    expectCode(
      parseRecipeRpcMessage(
        createRecipeRpcJobMessage('result', chapters, {
          outcome: {
            ok: true,
            value: { items: [], complete: true, next: 'rv1:p:2' },
          },
        }),
      ),
      RECIPE_ERROR_CODES.rpcPayloadInvalid,
    );
    expectCode(
      parseRecipeRpcMessage(
        createRecipeRpcJobMessage('result', chapters, {
          outcome: {
            ok: true,
            value: { items: [], complete: false, reason: 'forever' },
          },
        }),
      ),
      RECIPE_ERROR_CODES.rpcPayloadInvalid,
    );
  });
});

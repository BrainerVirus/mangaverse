import { describe, expect, it, vi } from 'vitest';

import { createProviderRequestClient } from './request-client.js';
import { createRequestGate, parseRetryAfterMs, type RequestGate } from './request-gate.js';
import { matchesRecipePathTemplate, parseRecipeIntentUrl } from './recipe/request-url.js';
import { RECIPE_LIMITS, RECIPE_RPC_VERSION } from './recipe/constants.js';
import {
  createRecipeRpcJobMessage,
  parseRecipeRpcMessage,
  type RecipeRpcJobFields,
} from './recipe/rpc.js';

function fakeGate(overrides: Partial<RequestGate>): RequestGate {
  return {
    acquire: async () => undefined,
    noteResponse: () => undefined,
    blockedUntilMs: () => undefined,
    remainingWaitMs: () => 0,
    ...overrides,
  };
}

describe('request gate edge branches', () => {
  it('handles missing headers, custom sleep failures, pre-aborted signals and bounded waits', async () => {
    expect(parseRetryAfterMs(undefined, 0)).toBe(60_000);

    const failingSleep = createRequestGate({
      defaultRequestsPerMinute: 1,
      now: () => 0,
      sleep: async () => {
        throw new Error('sleep failed');
      },
    });
    await failingSleep.acquire();
    await expect(failingSleep.acquire()).rejects.toThrow('sleep failed');

    const abortedGate = createRequestGate({ defaultRequestsPerMinute: 10, now: () => 0 });
    const preAborted = new AbortController();
    preAborted.abort();
    await expect(abortedGate.acquire({ signal: preAborted.signal })).rejects.toMatchObject({
      code: 'extensions.sdk.ratelimit.blocked',
      details: { aborted: true },
    });

    const burst = createRequestGate({ defaultRequestsPerMinute: 100, now: () => 0 });
    await burst.acquire({ maxPerSecond: 1 });
    await expect(burst.acquire({ maxPerSecond: 1, maxWaitMs: 100 })).rejects.toMatchObject({
      code: 'extensions.sdk.ratelimit.blocked',
      details: { retryAfterMs: 1_000 },
    });

    const paced = createRequestGate({ defaultRequestsPerMinute: 1, now: () => 0 });
    await paced.acquire();
    await expect(paced.acquire({ maxWaitMs: 100 })).rejects.toMatchObject({
      code: 'extensions.sdk.ratelimit.blocked',
      details: { retryAfterMs: 60_000 },
    });
  });

  it('keeps the longest unscoped and scoped park horizon and expires old entries', async () => {
    let now = 1_000;
    const gate = createRequestGate({
      defaultRequestsPerMinute: 100,
      now: () => now,
      sleep: async (delayMs) => {
        now += delayMs;
      },
    });
    expect(gate.noteResponse(429, { 'retry-after': '2' })).toBe(2_000);
    expect(gate.noteResponse(429, { 'retry-after': '5' })).toBe(5_000);
    expect(gate.noteResponse(429, { 'retry-after': '1' })).toBe(1_000);
    expect(gate.blockedUntilMs()).toBe(6_000);

    gate.noteResponse(429, { 'retry-after': '1' }, 'scope-a');
    gate.noteResponse(429, { 'retry-after': '5' }, 'scope-b');
    gate.noteResponse(429, { 'retry-after': '2' }, 'scope-b');
    gate.noteResponse(429, { 'retry-after': '1' }, 'scope-c');
    expect(gate.blockedUntilMs()).toBe(6_000);

    now = 7_000;
    expect(gate.blockedUntilMs()).toBeUndefined();

    let now2 = 0;
    const mixed = createRequestGate({ defaultRequestsPerMinute: 100, now: () => now2 });
    mixed.noteResponse(429, { 'retry-after': '1' });
    mixed.noteResponse(429, { 'retry-after': '5' }, 'scope-long');
    await expect(mixed.acquire({ scope: 'scope-long', maxWaitMs: 100 })).rejects.toMatchObject({
      details: { retryAfterMs: 5_000 },
    });
    now2 = 2_000;
    mixed.noteResponse(429, { 'retry-after': '4' }, 'scope-short');
    expect(mixed.blockedUntilMs()).toBe(6_000);
  });
});

describe('request client edge branches', () => {
  it('normalizes non-typed acquire failures and passes typed gate errors through', async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () => new Response('{}', { status: 200 }));
    const throwingGate = fakeGate({
      acquire: async () => {
        throw new Error('gate exploded');
      },
    });
    const normalized = await createProviderRequestClient({
      fetchImpl,
      gate: throwingGate,
    }).request({ url: 'https://api.example.com/path?token=secret' });
    expect(normalized.ok).toBe(false);
    if (normalized.ok) throw new Error('expected failure');
    expect(normalized.error.code).toBe('extensions.sdk.unknown');
    expect(normalized.error.details).toEqual({ url: 'https://api.example.com/path' });

    const typedGate = fakeGate({
      acquire: async () => {
        throw { code: 'custom.code', message: 'typed' };
      },
    });
    const typed = await createProviderRequestClient({ fetchImpl, gate: typedGate }).request({
      url: 'https://api.example.com/x',
    });
    expect(typed.ok).toBe(false);
    if (typed.ok) throw new Error('expected failure');
    expect(typed.error.code).toBe('custom.code');
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('augments blocked errors with remaining wait when details are missing or non-numeric', async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () => new Response('{}', { status: 200 }));
    const noDetailsGate = fakeGate({
      acquire: async () => {
        throw { code: 'extensions.sdk.ratelimit.blocked', message: 'blocked' };
      },
      remainingWaitMs: () => 5_000,
    });
    const first = await createProviderRequestClient({ fetchImpl, gate: noDetailsGate }).request({
      url: 'https://api.example.com/x',
    });
    expect(first.ok).toBe(false);
    if (first.ok) throw new Error('expected failure');
    expect(first.error.details).toEqual({ retryAfterMs: 5_000 });

    const stringDetailGate = fakeGate({
      acquire: async () => {
        throw {
          code: 'extensions.sdk.ratelimit.blocked',
          message: 'blocked',
          details: { retryAfterMs: 'unknown' },
        };
      },
      remainingWaitMs: () => 3_000,
    });
    const second = await createProviderRequestClient({ fetchImpl, gate: stringDetailGate }).request(
      {
        url: 'https://api.example.com/x',
      },
    );
    expect(second.ok).toBe(false);
    if (second.ok) throw new Error('expected failure');
    expect(second.error.details).toEqual({ retryAfterMs: 3_000 });

    const zeroWaitGate = fakeGate({
      acquire: async () => {
        throw {
          code: 'extensions.sdk.ratelimit.blocked',
          message: 'blocked',
          details: { retryAfterMs: 123 },
        };
      },
      remainingWaitMs: () => 0,
    });
    const third = await createProviderRequestClient({ fetchImpl, gate: zeroWaitGate }).request({
      url: 'https://api.example.com/x',
    });
    expect(third.ok).toBe(false);
    if (third.ok) throw new Error('expected failure');
    expect(third.error.details).toEqual({ retryAfterMs: 123 });
  });

  it('passes all optional gate bounds, scope, body and step index through to fetch', async () => {
    const acquireInputs: unknown[] = [];
    const seenFetch: Array<{ body?: RequestInit['body']; stepIndex?: number }> = [];
    type StepFetch = (
      url: string | URL | Request,
      init?: RequestInit & { stepIndex?: number },
    ) => Promise<Response>;
    const fetchImpl = vi.fn<StepFetch>(
      async (url: string | URL | Request, init?: RequestInit & { stepIndex?: number }) => {
        if (String(url).endsWith('/x')) {
          seenFetch.push({
            ...(init?.body !== undefined ? { body: init.body } : {}),
            ...(init?.stepIndex !== undefined ? { stepIndex: init.stepIndex } : {}),
          });
        }
        return new Response('ok', { status: 200 });
      },
    );
    const gate = fakeGate({
      acquire: async (input) => {
        acquireInputs.push(input);
      },
    });
    const client = createProviderRequestClient({ fetchImpl, gate });
    const ok = await client.request({
      url: 'https://api.example.com/x',
      method: 'POST',
      body: '{"a":1}',
      stepIndex: 1,
      maxGateWaitMs: 100,
      maxRequestsPerSecond: 2,
    });
    expect(ok.ok).toBe(true);
    expect(seenFetch[0]).toEqual({ body: '{"a":1}', stepIndex: 1 });
    expect(acquireInputs[0]).toMatchObject({
      maxWaitMs: 100,
      maxPerSecond: 2,
      scope: 'api.example.com/x',
    });

    const noScope = await client.request({ url: 'not a url', maxGateWaitMs: 50 });
    expect(noScope.ok).toBe(true);
    expect(acquireInputs[1]).toMatchObject({ maxWaitMs: 50 });
    expect(acquireInputs[1]).not.toHaveProperty('scope');
    expect(acquireInputs[1]).not.toHaveProperty('maxPerSecond');
  });

  it('reports 429 without a gate as zero retryAfter and non-429 errors without retryAfter', async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () => new Response('', { status: 429 }));
    const noGate = await createProviderRequestClient({ fetchImpl }).request({
      url: 'https://api.example.com/x',
    });
    expect(noGate.ok).toBe(false);
    if (noGate.ok) throw new Error('expected failure');
    expect(noGate.error.details).toEqual({ status: 429, retryAfterMs: 0 });

    const serverError = vi.fn<typeof fetch>(async () => new Response('', { status: 503 }));
    const failed = await createProviderRequestClient({ fetchImpl: serverError }).request({
      url: 'https://api.example.com/x',
    });
    expect(failed.ok).toBe(false);
    if (failed.ok) throw new Error('expected failure');
    expect(failed.error.details).toEqual({ status: 503 });
  });
});

function wrapPercent(encoded: string, layers: number): string {
  let value = encoded;
  for (let index = 0; index < layers; index += 1) value = value.replaceAll('%', '%25');
  return value;
}

describe('request URL edge branches', () => {
  it('rejects missing, too long, non-URL and deeply encoded forbidden query/path payloads', () => {
    expect(parseRecipeIntentUrl(42)).toMatchObject({ ok: false });
    expect(parseRecipeIntentUrl('')).toMatchObject({ ok: false });
    expect(
      parseRecipeIntentUrl(`https://api.example.com/${'x'.repeat(RECIPE_LIMITS.urlLength)}`),
    ).toMatchObject({ ok: false });
    expect(parseRecipeIntentUrl('not a url')).toMatchObject({ ok: false });

    const semicolonAfterLoop = parseRecipeIntentUrl(
      `https://api.example.com/x?q=${wrapPercent('%3B', 7)}`,
    );
    expect(semicolonAfterLoop).toMatchObject({ ok: false });
    const residualAfterLoop = parseRecipeIntentUrl(
      `https://api.example.com/x?q=${wrapPercent('%3B', 8)}`,
    );
    expect(residualAfterLoop).toMatchObject({ ok: false });
    expect(parseRecipeIntentUrl('https://[bad')).toMatchObject({ ok: false });
  });

  it('rejects dot segments, residual percent escapes and the empty path template fallback', () => {
    expect(matchesRecipePathTemplate('/a/%2e%2e/b', '/a/{x}/b')).toBe(false);
    expect(matchesRecipePathTemplate('/a/%2e/b', '/a/{x}/b')).toBe(false);
    expect(matchesRecipePathTemplate(`/a/${wrapPercent('%2f', 3)}/b`, '/a/{x}/b')).toBe(false);
    expect(matchesRecipePathTemplate('/a', '')).toBe(false);
    expect(matchesRecipePathTemplate('/', '')).toBe(true);
    expect(matchesRecipePathTemplate('/a/%2f/b', '/a/{x}/b')).toBe(false);
  });
});

const FIELDS: RecipeRpcJobFields = {
  jobId: 'job-1',
  instanceGeneration: 1,
  providerId: 'provider-a',
  recipeDigest: 'a'.repeat(64),
  operation: 'search',
};

describe('recipe RPC edge branches', () => {
  it('reports numeric and unknown version mismatches and rejects oversized node graphs', () => {
    const numeric = parseRecipeRpcMessage({ rpcVersion: 99, kind: 'hello' });
    expect(numeric.ok).toBe(false);
    if (numeric.ok) throw new Error('expected failure');
    expect(numeric.error.code).toBe('extensions.recipe.rpc.version_mismatch');
    expect(numeric.error.details).toEqual({ expected: RECIPE_RPC_VERSION, received: 99 });

    const unknown = parseRecipeRpcMessage({ rpcVersion: '2', kind: 'hello' });
    expect(unknown.ok).toBe(false);
    if (unknown.ok) throw new Error('expected failure');
    expect(unknown.error.details).toEqual({ expected: RECIPE_RPC_VERSION, received: 'unknown' });

    const huge = createRecipeRpcJobMessage('run', FIELDS, {
      params: { list: new Array(100_001).fill(0) },
    });
    const result = parseRecipeRpcMessage(huge);
    expect(result.ok).toBe(false);
    if (result.ok) throw new Error('expected failure');
    expect(result.error.code).toBe('extensions.recipe.rpc.protocol');
  });

  it('validates step indexes, POST bodies and string error details', () => {
    const base = {
      requestId: 'req-1',
      url: 'https://api.example.com/search',
      method: 'POST',
      timeoutMs: 5_000,
      stepIndex: 1,
      body: '{"a":1}',
    };
    const accepted = parseRecipeRpcMessage(createRecipeRpcJobMessage('request', FIELDS, base));
    expect(accepted.ok).toBe(true);
    if (!accepted.ok) throw new Error('expected request');
    if (accepted.value.kind !== 'request') throw new Error('expected request');
    expect(accepted.value.payload.stepIndex).toBe(1);
    expect(accepted.value.payload.body).toBe('{"a":1}');

    const invalid = [
      { ...base, stepIndex: '1' },
      { ...base, stepIndex: -1 },
      { ...base, stepIndex: 1.5 },
      { ...base, stepIndex: RECIPE_LIMITS.steps },
      { ...base, method: 'GET' },
      { ...base, body: 5 },
      { ...base, body: 'x'.repeat(RECIPE_LIMITS.requestBodyBytes + 1) },
    ];
    for (const payload of invalid) {
      const result = parseRecipeRpcMessage(createRecipeRpcJobMessage('request', FIELDS, payload));
      expect(result.ok).toBe(false);
    }

    const outcomeNull = parseRecipeRpcMessage(
      createRecipeRpcJobMessage('result', FIELDS, { outcome: null }),
    );
    expect(outcomeNull.ok).toBe(false);

    const withStringDetail = parseRecipeRpcMessage(
      createRecipeRpcJobMessage('result', FIELDS, {
        outcome: {
          ok: false,
          error: { code: 'c', message: 'm', details: { k: 'detail' } },
        },
      }),
    );
    expect(withStringDetail.ok).toBe(true);
    if (!withStringDetail.ok) throw new Error('expected result');
    if (withStringDetail.value.kind !== 'result') throw new Error('expected result');
    expect(withStringDetail.value.payload.outcome).toMatchObject({
      ok: false,
      error: { details: { k: 'detail' } },
    });
  });
});

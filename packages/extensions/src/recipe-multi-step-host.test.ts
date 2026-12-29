import type { AppResult } from '@app/shared';
import { describe, expect, it, vi } from 'vitest';
import { validateRecipeDocument } from '@app/extensions-sdk';
import {
  createRecipeRpcJobMessage,
  createRecipeWorkerRuntime,
  encodeChapterContinuation,
  recipeDocumentDigest,
  RECIPE_ERROR_CODES,
  RECIPE_ENGINE_VERSION,
  type RecipeRpcHostMessage,
  type RecipeRpcJobFields,
  type RecipeRpcMessage,
  type RecipeRpcWorkerMessage,
} from '@app/extensions-sdk';

import { createRecipeRuntimeHost, type RecipeWorkerTransport } from './recipe-runtime-host.js';

type JsonObject = Record<string, unknown>;

function multiSearchRecipe(id = 'host-multi-search'): JsonObject {
  return {
    schemaVersion: 2,
    id,
    name: 'Host multi-step fixture',
    version: '2.0.0',
    source: 'https://example.com',
    domains: ['api.example.com'],
    languages: ['en', 'es'],
    contentFlags: { nsfw: false, suggestive: false, violence: false },
    capabilities: ['search'],
    operations: {
      search: {
        response: 'json',
        steps: [
          {
            method: 'GET',
            url: 'https://api.example.com/lookup/{mangaId}',
            params: { mangaId: { type: 'string', minLength: 1, maxLength: 64 } },
          },
          {
            method: 'GET',
            url: 'https://api.example.com/manga/{remoteId}',
            params: {
              remoteId: {
                type: 'string',
                minLength: 1,
                maxLength: 64,
                from: '${step0.body.id}',
              },
            },
          },
        ],
        items: 'json.data[]',
        map: { mangaId: 'id', title: 'title' },
      },
    },
  };
}

function postStepRecipe(): JsonObject {
  return {
    schemaVersion: 2,
    id: 'host-post-step',
    name: 'Host post-step fixture',
    version: '2.0.0',
    source: 'https://example.com',
    domains: ['api.example.com'],
    languages: ['en'],
    contentFlags: { nsfw: false, suggestive: false, violence: false },
    capabilities: ['search'],
    operations: {
      search: {
        response: 'json',
        steps: [
          {
            method: 'GET',
            url: 'https://api.example.com/lookup?q={query}',
            params: { query: { type: 'string', required: false, default: '' } },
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
      },
    },
  };
}

function steppedChaptersRecipe(): JsonObject {
  return {
    schemaVersion: 2,
    id: 'host-multi-chapters',
    name: 'Host multi-step chapters',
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
          },
        ],
        pagination: { mode: 'cursor', cursorParam: 'cursor', nextPagePath: 'json.next' },
        items: 'json.data[]',
        map: { chapterId: 'id', title: 'title', index: 'index' },
      },
    },
  };
}

function steppedPageChaptersRecipe(): JsonObject {
  return {
    schemaVersion: 2,
    id: 'host-multi-chapters-page',
    name: 'Host multi-step page chapters',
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
            url: 'https://api.example.com/manga/{mangaId}',
            params: { mangaId: { type: 'string', minLength: 1, maxLength: 64 } },
          },
          {
            method: 'GET',
            url: 'https://api.example.com/manga/{remoteId}/chapters?page={page}&limit={limit}',
            params: {
              remoteId: {
                type: 'string',
                minLength: 1,
                maxLength: 64,
                from: '${step0.body.data.id}',
              },
              page: { type: 'integer', min: 1, default: 1 },
              limit: { type: 'integer', min: 1, max: 100, default: 2 },
            },
          },
        ],
        pagination: {
          mode: 'page',
          pageParam: 'page',
          limitParam: 'limit',
          totalPath: 'json.total',
        },
        items: 'json.data[]',
        map: { chapterId: 'id', title: 'title', index: 'index' },
      },
    },
  };
}

async function installationOf(document: JsonObject) {
  const parsed = validateRecipeDocument(document);
  if (!parsed.ok) throw new Error(parsed.error.message);
  const recipe = parsed.value;
  return {
    providerId: recipe.id,
    recipe,
    digest: await recipeDocumentDigest(recipe),
    revision: 1,
  };
}

/** A transport whose worker is the real runtime, with a stub transport. */
function loopbackWorker(): RecipeWorkerTransport {
  const workerListeners = new Set<(message: unknown) => void>();
  const hostListeners = new Set<(message: unknown) => void>();
  const deliver = (listeners: Set<(message: unknown) => void>, message: unknown) => {
    void Promise.resolve().then(() => {
      for (const listener of listeners) listener(message);
    });
  };
  const runtime = createRecipeWorkerRuntime({
    engineVersion: String(RECIPE_ENGINE_VERSION),
    port: {
      post: (message) => deliver(hostListeners, message),
      subscribe: (handler) => {
        workerListeners.add(handler);
        return () => workerListeners.delete(handler);
      },
    },
  });
  return {
    post: (message) => deliver(workerListeners, message),
    subscribe: (handler) => {
      hostListeners.add(handler);
      return () => hostListeners.delete(handler);
    },
    terminate: () => runtime.dispose(),
  };
}

function fieldsOf(message: RecipeRpcMessage): RecipeRpcJobFields {
  if (message.kind === 'hello') throw new Error('hello has no job fields');
  return {
    jobId: message.jobId,
    instanceGeneration: message.instanceGeneration,
    providerId: message.providerId,
    recipeDigest: message.recipeDigest,
    operation: message.operation,
  };
}

function scriptedWorker(
  onMessage: (message: RecipeRpcHostMessage, post: (reply: RecipeRpcWorkerMessage) => void) => void,
): RecipeWorkerTransport {
  const listeners = new Set<(message: unknown) => void>();
  const transport: RecipeWorkerTransport = {
    post: (message) =>
      onMessage(message, (reply) => {
        for (const listener of listeners) listener(reply);
      }),
    subscribe: (handler) => {
      listeners.add(handler);
      return () => listeners.delete(handler);
    },
    terminate: () => listeners.clear(),
  };
  return transport;
}

function respondLoaded(
  message: RecipeRpcHostMessage,
  post: (reply: RecipeRpcWorkerMessage) => void,
): void {
  if (message.kind !== 'load') return;
  post(
    createRecipeRpcJobMessage('loaded', fieldsOf(message), {
      engineVersion: String(RECIPE_ENGINE_VERSION),
    }),
  );
}

function expectErrorCode(result: AppResult<unknown>, code: string): void {
  expect(result.ok).toBe(false);
  if (result.ok) throw new Error('expected a typed failure');
  expect(result.error.code).toBe(code);
}

function gate() {
  return {
    acquire: vi.fn<() => Promise<void>>(async () => undefined),
    noteResponse: vi.fn<() => undefined>(() => undefined),
    blockedUntilMs: () => undefined,
    remainingWaitMs: () => 0,
  };
}

describe('multi-step host grant and transport enforcement', () => {
  it.each(['../secret', '..', 'a/b', 'a\\b', '%2e%2e%2fsecret', 'a%2fb'])(
    'denies a substituted path escape (%s) at the second step with zero fetch for that step',
    async (escape) => {
      const target = await installationOf(multiSearchRecipe());
      const calls: Array<{ url: string }> = [];
      const step0Body = JSON.stringify({ id: escape });
      const host = createRecipeRuntimeHost({
        createWorker: () => loopbackWorker(),
        fetchFor: () => async (input: RequestInfo | URL) => {
          const url = String(input);
          calls.push({ url });
          if (new URL(url).pathname.startsWith('/lookup/')) {
            return new Response(step0Body, { status: 200 });
          }
          return new Response(
            JSON.stringify({ data: [{ id: 'm1', title: 'Should not be fetched' }] }),
            { status: 200 },
          );
        },
        gateFor: () => gate() as never,
        surface: 'desktop',
        idleTimeoutMs: 0,
        loadTimeoutMs: 500,
        jobTimeoutMs: 2_000,
        requestTimeoutMs: 1_000,
      });
      const result = await host.runtimeFor(target).run('search', { mangaId: 'm1' });
      expectErrorCode(result, RECIPE_ERROR_CODES.grantDenied);
      expect(calls).toHaveLength(1);
      expect(calls[0]?.url).toContain('/lookup/m1');
      host.dispose();
    },
  );

  it('runs desktop and web POST steps with host-owned content type and refuses GraphQL POST on web', async () => {
    const target = await installationOf(postStepRecipe());
    const step0Body = JSON.stringify({ token: 'tok' });
    const finalBody = JSON.stringify({ data: [{ id: 'm1', title: 'Hit' }] });

    const desktopCalls: Array<{ url: string; init?: RequestInit }> = [];
    const desktop = createRecipeRuntimeHost({
      createWorker: () => loopbackWorker(),
      fetchFor: () => async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        desktopCalls.push({ url, ...(init !== undefined ? { init } : {}) });
        return new Response(url.includes('/lookup') ? step0Body : finalBody, { status: 200 });
      },
      gateFor: () => gate() as never,
      surface: 'desktop',
      idleTimeoutMs: 0,
      loadTimeoutMs: 500,
      jobTimeoutMs: 2_000,
      requestTimeoutMs: 1_000,
    });
    const desktopResult = await desktop.runtimeFor(target).run('search', { query: 'hello' });
    expect(desktopResult).toEqual({
      ok: true,
      value: { items: [{ providerMangaId: 'm1', title: 'Hit' }] },
    });
    expect(desktopCalls).toHaveLength(2);
    expect(desktopCalls[1]?.init?.method).toBe('POST');
    expect(desktopCalls[1]?.init?.body).toBe('{"token":"tok","limit":20}');
    expect((desktopCalls[1]?.init as { operation?: string } | undefined)?.operation).toBe('search');
    expect((desktopCalls[1]?.init as { stepIndex?: number } | undefined)?.stepIndex).toBe(1);
    const headers = new Headers(desktopCalls[1]?.init?.headers);
    expect(headers.get('content-type')).toBe('application/json');
    desktop.dispose();

    const webCalls: Array<{ url: string; init?: RequestInit }> = [];
    const web = createRecipeRuntimeHost({
      createWorker: () => loopbackWorker(),
      fetchFor: () => async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        webCalls.push({ url, ...(init !== undefined ? { init } : {}) });
        return new Response(url.includes('/lookup') ? step0Body : finalBody, { status: 200 });
      },
      gateFor: () => gate() as never,
      surface: 'web',
      idleTimeoutMs: 0,
      loadTimeoutMs: 500,
      jobTimeoutMs: 2_000,
      requestTimeoutMs: 1_000,
    });
    const webResult = await web.runtimeFor(target).run('search', { query: 'hello' });
    expect(webResult).toEqual({
      ok: true,
      value: { items: [{ providerMangaId: 'm1', title: 'Hit' }] },
    });
    expect(webCalls).toHaveLength(2);
    expect(webCalls[1]?.init?.method).toBe('POST');
    expect(webCalls[1]?.init?.body).toBe('{"token":"tok","limit":20}');
    expect(new Headers(webCalls[1]?.init?.headers).get('content-type')).toBe('application/json');
    web.dispose();
  });

  it('enforces the 20-request job cap across step requests and surfaces a typed limit', async () => {
    const target = await installationOf(multiSearchRecipe());
    const fetched: string[] = [];
    let sent = 0;
    const worker = scriptedWorker((message, post) => {
      respondLoaded(message, post);
      if (message.kind === 'run') {
        sent += 1;
        post(
          createRecipeRpcJobMessage('request', fieldsOf(message), {
            requestId: `req-${sent}`,
            stepIndex: 0,
            url: 'https://api.example.com/lookup/m1',
            method: 'GET',
            timeoutMs: 1_000,
          }),
        );
      }
      if (message.kind === 'response') {
        if (!message.payload.outcome.ok) {
          post(
            createRecipeRpcJobMessage('result', fieldsOf(message), {
              outcome: { ok: false, error: message.payload.outcome.error },
            }),
          );
          return;
        }
        sent += 1;
        post(
          createRecipeRpcJobMessage('request', fieldsOf(message), {
            requestId: `req-${sent}`,
            stepIndex: 0,
            url: 'https://api.example.com/lookup/m1',
            method: 'GET',
            timeoutMs: 1_000,
          }),
        );
      }
    });
    const host = createRecipeRuntimeHost({
      createWorker: () => worker,
      fetchFor: () => async (input: RequestInfo | URL) => {
        fetched.push(String(input));
        return new Response(JSON.stringify({ id: 'ok' }), { status: 200 });
      },
      gateFor: () => gate() as never,
      surface: 'desktop',
      idleTimeoutMs: 0,
      loadTimeoutMs: 500,
      jobTimeoutMs: 5_000,
      requestTimeoutMs: 1_000,
    });
    const result = await host.runtimeFor(target).run('search', { mangaId: 'm1' });
    expectErrorCode(result, RECIPE_ERROR_CODES.rpcRequestLimit);
    expect(fetched).toHaveLength(20);
    host.dispose();
  });

  it('shares the response-byte budget across steps and refunds no partial result', async () => {
    const target = await installationOf(multiSearchRecipe());
    const step0Body = JSON.stringify({ id: 'ok' });
    const budget = new TextEncoder().encode(step0Body).byteLength;
    let fetches = 0;
    const host = createRecipeRuntimeHost({
      createWorker: () => loopbackWorker(),
      fetchFor: () => async (input: RequestInfo | URL) => {
        fetches += 1;
        const url = String(input);
        return new Response(
          url.includes('/lookup/')
            ? step0Body
            : JSON.stringify({ data: [{ id: 'm1', title: 'Would exceed budget' }] }),
          { status: 200 },
        );
      },
      gateFor: () => gate() as never,
      providerBudget: { requests: 60, responseBytes: budget, windowMs: 60_000 },
      surface: 'desktop',
      idleTimeoutMs: 0,
      loadTimeoutMs: 500,
      jobTimeoutMs: 2_000,
      requestTimeoutMs: 1_000,
    });
    const result = await host.runtimeFor(target).run('search', { mangaId: 'm1' });
    expectErrorCode(result, RECIPE_ERROR_CODES.budgetLimit);
    expect(fetches).toBe(1);
    host.dispose();
  });

  it('rejects a wrong-step continuation token before creating a worker or fetching', async () => {
    const target = await installationOf(steppedChaptersRecipe());
    const token = await encodeChapterContinuation(
      { mode: 'cursor', cursor: 'next-page' },
      { providerId: target.providerId, recipeDigest: target.digest },
      'chapters',
      { stepIndex: 0, priorOutputsDigest: 'a'.repeat(32) },
    );
    expect(token).toBeDefined();
    if (token === undefined) throw new Error('expected a continuation token');
    const createWorker = vi.fn<() => RecipeWorkerTransport>(() => scriptedWorker(() => undefined));
    const host = createRecipeRuntimeHost({
      createWorker,
      fetchFor: () => async () => new Response('{}', { status: 200 }),
      gateFor: () => gate() as never,
      idleTimeoutMs: 0,
      loadTimeoutMs: 500,
      jobTimeoutMs: 2_000,
      requestTimeoutMs: 1_000,
    });
    const result = await host
      .runtimeFor(target)
      .run('chapters', { mangaId: 'm1' }, { continuation: token });
    expectErrorCode(result, RECIPE_ERROR_CODES.continuationInvalid);
    expect(createWorker).not.toHaveBeenCalled();
    host.dispose();
  });

  it('runs stepped page pagination through the loopback host without raw rpc.protocol errors and resumes page 2', async () => {
    const target = await installationOf(steppedPageChaptersRecipe());
    const fetchCalls: Array<{ url: string; stepIndex?: number }> = [];
    const handler = (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      fetchCalls.push({
        url,
        ...(typeof (init as { stepIndex?: unknown } | undefined)?.stepIndex === 'number'
          ? { stepIndex: (init as { stepIndex: number }).stepIndex }
          : {}),
      });
      if (new URL(url).pathname === '/manga/m1') {
        return new Response(JSON.stringify({ data: { id: 'remote-1' } }), { status: 200 });
      }
      const page = Number(new URL(url).searchParams.get('page') ?? '1');
      const data =
        page === 1
          ? [
              { id: 'ch-1', title: 'Chapter 1', index: 1 },
              { id: 'ch-2', title: 'Chapter 2', index: 2 },
            ]
          : [{ id: 'ch-3', title: 'Chapter 3', index: 3 }];
      return new Response(JSON.stringify({ total: 3, data }), { status: 200 });
    };
    const host = createRecipeRuntimeHost({
      createWorker: () => loopbackWorker(),
      fetchFor: () => async (input: RequestInfo | URL, init?: RequestInit) => handler(input, init),
      gateFor: () => gate() as never,
      surface: 'desktop',
      idleTimeoutMs: 0,
      loadTimeoutMs: 500,
      jobTimeoutMs: 2_000,
      requestTimeoutMs: 1_000,
    });
    const result = await host.runtimeFor(target).run('chapters', { mangaId: 'm1' });
    expect(result).toMatchObject({
      ok: true,
      value: {
        complete: true,
        items: [
          { id: 'ch-1', index: 1 },
          { id: 'ch-2', index: 2 },
          { id: 'ch-3', index: 3 },
        ],
      },
    });
    expect(fetchCalls).toHaveLength(3);
    expect(fetchCalls.map((call) => call.stepIndex)).toEqual([0, 1, 1]);
    expect(new URL(fetchCalls[1]!.url).searchParams.get('page')).toBe('1');
    expect(new URL(fetchCalls[2]!.url).searchParams.get('page')).toBe('2');

    const { canonicalDocumentText, canonicalTextHash } = await import('@app/extensions-sdk');
    const digest = await canonicalTextHash(
      canonicalDocumentText([{ data: { id: 'remote-1' } }]),
      32,
    );
    const token = await encodeChapterContinuation(
      { mode: 'page', page: 2 },
      { providerId: target.providerId, recipeDigest: target.digest },
      'chapters',
      { stepIndex: 1, priorOutputsDigest: digest },
    );
    if (token === undefined) throw new Error('expected a stepped page token');
    fetchCalls.length = 0;
    const resumed = await host
      .runtimeFor(target)
      .run('chapters', { mangaId: 'm1' }, { continuation: token });
    expect(resumed).toMatchObject({
      ok: true,
      value: { complete: true, items: [{ id: 'ch-3', index: 3 }] },
    });
    expect(fetchCalls.map((call) => call.stepIndex)).toEqual([0, 1]);
    expect(new URL(fetchCalls[1]!.url).searchParams.get('page')).toBe('2');
    host.dispose();
  });
});

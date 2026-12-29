import { describe, expect, it, vi } from 'vitest';
import { validateRecipeDocument, type Recipe } from '@app/extensions-sdk';
import {
  createRecipeRpcJobMessage,
  createRecipeWorkerRuntime,
  encodeChapterContinuation,
  recipeDocumentDigest,
  RECIPE_ERROR_CODES,
  RECIPE_ENGINE_VERSION,
  RECIPE_LIMITS,
  type RecipeRpcHostMessage,
  type RecipeRpcJobFields,
  type RecipeRpcMessage,
  type RecipeRpcSafeError,
  type RecipeRpcWorkerMessage,
} from '@app/extensions-sdk';

import {
  createRecipeRuntimeHost,
  type RecipeProviderFetch,
  type RecipeRunEvent,
  type RecipeWorkerTransport,
} from './recipe-runtime-host.js';
import { createRecipeProvider } from './recipe-provider.js';
import type { RecipeRuntimePort } from './recipe-runtime.js';

const RECIPE_JSON = {
  schemaVersion: 1,
  id: 'host-recipe',
  name: 'Host fixture',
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
} as const;

const SEARCH_BODY = JSON.stringify({ data: [{ id: 'm1', title: 'First' }] });

const V2_RECIPE_JSON = {
  schemaVersion: 2,
  id: 'host-v2-recipe',
  name: 'Host v2 fixture',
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
      language: { mode: 'one', queryParam: 'language' },
      items: 'json.data[]',
      map: { mangaId: 'id', title: 'title' },
    },
  },
} as const;

async function v2Installation(providerId = 'host-v2-recipe', revision = 1) {
  const parsed = validateRecipeDocument(V2_RECIPE_JSON);
  if (!parsed.ok) throw new Error(parsed.error.message);
  return {
    providerId,
    recipe: parsed.value,
    digest: await recipeDocumentDigest(parsed.value),
    revision,
  };
}

const V2_PATH_RECIPE_JSON = {
  schemaVersion: 2,
  id: 'host-v2-path',
  name: 'Host v2 path fixture',
  version: '2.0.0',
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
        url: 'https://api.example.com/search/{query}',
        params: { query: { type: 'string', required: false, default: '' } },
      },
      items: 'json.data[]',
      map: { mangaId: 'id', title: 'title' },
    },
  },
} as const;

async function v2PathInstallation(providerId = 'host-v2-path', revision = 1) {
  const parsed = validateRecipeDocument(V2_PATH_RECIPE_JSON);
  if (!parsed.ok) throw new Error(parsed.error.message);
  return {
    providerId,
    recipe: parsed.value,
    digest: await recipeDocumentDigest(parsed.value),
    revision,
  };
}

const V2_CHAPTERS_RECIPE_JSON = {
  schemaVersion: 2,
  id: 'host-v2-chapters',
  name: 'Host v2 chapters fixture',
  version: '2.0.0',
  source: 'https://example.com',
  domains: ['api.example.com'],
  languages: ['en'],
  contentFlags: { nsfw: false, suggestive: false, violence: false },
  capabilities: ['chapters'],
  operations: {
    chapters: {
      response: 'json',
      request: {
        method: 'GET',
        url: 'https://api.example.com/chapters/{mangaId}?page={page}',
        params: {
          mangaId: { type: 'string', minLength: 1, maxLength: 64 },
          page: { type: 'integer', min: 1, default: 1 },
        },
      },
      pagination: { mode: 'page', pageParam: 'page' },
      items: 'json.data[]',
      map: {
        chapterId: 'id',
        releaseId: 'id',
        title: 'title',
        index: 'index',
      },
    },
  },
} as const;

async function v2ChaptersInstallation(providerId = 'host-v2-chapters', revision = 1) {
  const parsed = validateRecipeDocument(V2_CHAPTERS_RECIPE_JSON);
  if (!parsed.ok) throw new Error(parsed.error.message);
  return {
    providerId,
    recipe: parsed.value,
    digest: await recipeDocumentDigest(parsed.value),
    revision,
  };
}

const V2_BROWSE_RECIPE_JSON = {
  schemaVersion: 2,
  id: 'host-v2-browse',
  name: 'Host v2 browse fixture',
  version: '2.0.0',
  source: 'https://example.com',
  domains: ['api.example.com'],
  languages: ['en', 'es'],
  contentFlags: { nsfw: false, suggestive: false, violence: false },
  capabilities: ['browseLatest'],
  sections: { latest: { operation: 'browseLatest' } },
  operations: {
    browseLatest: {
      response: 'json',
      request: {
        method: 'GET',
        url: 'https://api.example.com/titles?page={page}&sort=latest',
        params: { page: { type: 'integer', min: 1, default: 1 } },
      },
      language: { mode: 'repeated', queryParam: 'lang' },
      pagination: { mode: 'page', pageParam: 'page' },
      items: 'json.data[]',
      map: { mangaId: 'id', title: 'title' },
    },
  },
} as const;

async function v2BrowseInstallation(providerId = 'host-v2-browse', revision = 1) {
  const parsed = validateRecipeDocument(V2_BROWSE_RECIPE_JSON);
  if (!parsed.ok) throw new Error(parsed.error.message);
  return {
    providerId,
    recipe: parsed.value,
    digest: await recipeDocumentDigest(parsed.value),
    revision,
  };
}

function parseRecipe(): Recipe {
  const parsed = validateRecipeDocument(RECIPE_JSON);
  if (!parsed.ok) throw new Error(parsed.error.message);
  return parsed.value;
}

async function installation(providerId = 'host-recipe', revision = 1) {
  const recipe = parseRecipe();
  return {
    providerId,
    recipe,
    digest: await recipeDocumentDigest(recipe),
    revision,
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

/** A transport whose worker is the real runtime, with a stub transport. */
function loopbackWorker(): RecipeWorkerTransport {
  const workerListeners = new Set<(message: unknown) => void>();
  const hostListeners = new Set<(message: unknown) => void>();
  const deliver = (listeners: Set<(message: unknown) => void>, message: unknown): void => {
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

interface ScriptedWorker {
  readonly transport: RecipeWorkerTransport;
  readonly terminated: () => boolean;
}

/**
 * A transport that speaks the protocol by hand, so a test can break the rules on
 * purpose. `onMessage` may post replies with `post`.
 */
function scriptedWorker(
  onMessage: (message: RecipeRpcHostMessage, post: (reply: RecipeRpcWorkerMessage) => void) => void,
): ScriptedWorker {
  const listeners = new Set<(message: unknown) => void>();
  let terminated = false;
  const transport: RecipeWorkerTransport = {
    post: (message) =>
      onMessage(message, (reply) => {
        for (const listener of listeners) listener(reply);
      }),
    subscribe: (handler) => {
      listeners.add(handler);
      return () => listeners.delete(handler);
    },
    terminate: () => {
      terminated = true;
      listeners.clear();
    },
  };
  return { transport, terminated: () => terminated };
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

function respondResult(
  message: RecipeRpcHostMessage,
  post: (reply: RecipeRpcWorkerMessage) => void,
  outcome:
    | { readonly ok: true; readonly value: unknown }
    | { readonly ok: false; readonly error: RecipeRpcSafeError },
): void {
  post(createRecipeRpcJobMessage('result', fieldsOf(message), { outcome }));
}

function gate() {
  return {
    acquire: vi.fn<() => Promise<void>>(async () => undefined),
    noteResponse: vi.fn<() => undefined>(() => undefined),
    blockedUntilMs: () => undefined,
    remainingWaitMs: () => 0,
  };
}

function hostFor(
  createWorker: () => RecipeWorkerTransport,
  options: {
    readonly fetchFor?: (
      providerId: string,
      onFinalUrl: (url: string) => void,
    ) => RecipeProviderFetch;
    readonly isAuthorized?: (providerId: string, digest: string, revision: number) => boolean;
    readonly gate?: ReturnType<typeof gate>;
    readonly jobTimeoutMs?: number;
    readonly providerBudget?: {
      readonly requests: number;
      readonly responseBytes: number;
      readonly windowMs: number;
    };
    readonly now?: () => number;
    readonly surface?: 'desktop' | 'web';
    readonly onEvent?: (event: RecipeRunEvent) => void;
  } = {},
) {
  return createRecipeRuntimeHost({
    createWorker,
    fetchFor:
      options.fetchFor ??
      ((_providerId, onFinalUrl) =>
        (async (input: RequestInfo | URL) => {
          onFinalUrl(String(input));
          return new Response(SEARCH_BODY, { status: 200 });
        }) as RecipeProviderFetch),
    gateFor: () => (options.gate ?? gate()) as never,
    ...(options.isAuthorized !== undefined ? { isAuthorized: options.isAuthorized } : {}),
    ...(options.providerBudget !== undefined ? { providerBudget: options.providerBudget } : {}),
    ...(options.now !== undefined ? { now: options.now } : {}),
    ...(options.surface !== undefined ? { surface: options.surface } : {}),
    ...(options.onEvent !== undefined ? { onEvent: options.onEvent } : {}),
    idleTimeoutMs: 0,
    loadTimeoutMs: 500,
    jobTimeoutMs: options.jobTimeoutMs ?? 2_000,
    requestTimeoutMs: 1_000,
  });
}

describe('recipe runtime host', () => {
  it('loads once, runs through the gate and returns the worker result', async () => {
    const gateMock = gate();
    let created = 0;
    const host = hostFor(
      () => {
        created += 1;
        return loopbackWorker();
      },
      { gate: gateMock },
    );
    const target = await installation();
    const runtime = host.runtimeFor(target);

    const first = await runtime.run('search', { query: 'one' });
    const second = await runtime.run('search', { query: 'two' });

    expect(first.ok).toBe(true);
    expect(second.ok).toBe(true);
    expect(first).toMatchObject({ ok: true, value: { items: [{ providerMangaId: 'm1' }] } });
    expect(created).toBe(1);
    expect(gateMock.acquire).toHaveBeenCalledTimes(2);
    host.dispose();
  });

  it('forwards the job operation to the host request client as a typed operation', async () => {
    const operations: (string | undefined)[] = [];
    const host = hostFor(() => loopbackWorker(), {
      fetchFor: (_providerId, onFinalUrl) =>
        (async (input: RequestInfo | URL, init?: RequestInit) => {
          operations.push((init as { readonly operation?: string } | undefined)?.operation);
          onFinalUrl(String(input));
          return new Response(SEARCH_BODY, { status: 200 });
        }) as RecipeProviderFetch,
    });
    const target = await installation();
    const result = await host.runtimeFor(target).run('search', { query: '' });
    expect(result.ok).toBe(true);
    expect(operations).toEqual(['search']);
    host.dispose();
  });

  it('tells the caller how old a cached answer is', async () => {
    const host = hostFor(() => loopbackWorker(), {
      fetchFor: () => async () => new Response(SEARCH_BODY, { headers: { age: '90' } }),
    });
    const ages: number[] = [];
    const result = await host
      .runtimeFor(await installation())
      .run('search', { query: '' }, { onAnswerAge: (ageMs) => ages.push(ageMs) });
    expect(result.ok).toBe(true);
    expect(ages).toEqual([90_000]);
    host.dispose();
  });

  it('tells an observer about each request and its results, and never about headers', async () => {
    const events: RecipeRunEvent[] = [];
    const items = Array.from({ length: 7 }, (_, index) => ({ id: `m${index}`, title: 'T' }));
    const body = JSON.stringify({ data: items, padding: 'x'.repeat(9_000) });
    const host = hostFor(() => loopbackWorker(), {
      fetchFor: () => async () => new Response(body, { headers: { 'set-cookie': 'secret' } }),
      onEvent: (event) => events.push(event),
    });
    await host.runtimeFor(await installation()).run('search', { query: 'one' });
    await Promise.resolve();
    expect(events.map(({ kind }) => kind)).toEqual(['request', 'result']);
    const [request, result] = events;
    expect(request).toMatchObject({
      providerId: 'host-recipe',
      operation: 'search',
      step: 0,
      method: 'GET',
      url: 'https://api.example.com/search?q=one',
      status: 200,
      bytes: body.length,
      bodyPreview: body.slice(0, 4096),
      durationMs: expect.any(Number) as number,
    });
    expect(JSON.stringify(request)).not.toContain('secret');
    expect(result).toMatchObject({ count: 7, results: { length: 5 } });
    host.dispose();
  });

  it('detaches and truncates large response previews without corrupting short previews', async () => {
    const events: RecipeRunEvent[] = [];
    const prefix = '{"data":[{"id":"m1","title":"T"}],"pad":"';
    const filler = 'a'.repeat(4095 - prefix.length);
    const largeBody = `${prefix}${filler}\u{1F600}${'z'.repeat(8_000)}"}`;
    const host = hostFor(() => loopbackWorker(), {
      fetchFor: () => async () => new Response(largeBody, { status: 200 }),
      onEvent: (event) => events.push(event),
    });
    await host.runtimeFor(await installation()).run('search', { query: 'large' });
    await Promise.resolve();
    const largeRequest = events.find((event) => event.kind === 'request');
    expect(largeRequest?.bodyPreview).toHaveLength(4096);
    // UTF-8 round-trip detachment replaces the lone high surrogate split across the 4096 boundary.
    expect(largeRequest?.bodyPreview).toBe(`${prefix}${filler}\uFFFD`);
    host.dispose();

    const shortEvents: RecipeRunEvent[] = [];
    const shortHost = hostFor(() => loopbackWorker(), {
      fetchFor: () => async () => new Response(SEARCH_BODY, { status: 200 }),
      onEvent: (event) => shortEvents.push(event),
    });
    await shortHost.runtimeFor(await installation()).run('search', { query: 'short' });
    await Promise.resolve();
    expect(shortEvents.find((event) => event.kind === 'request')?.bodyPreview).toBe(SEARCH_BODY);
    shortHost.dispose();
  });

  it('still completes and returns the result when an onEvent observer throws', async () => {
    const seen: RecipeRunEvent['kind'][] = [];
    const host = hostFor(() => loopbackWorker(), {
      onEvent: (event) => {
        seen.push(event.kind);
        throw new Error(`observer failed on ${event.kind}`);
      },
    });
    const result = await host.runtimeFor(await installation()).run('search', { query: 'boom' });
    await Promise.resolve();
    expect(result).toMatchObject({ ok: true, value: { items: [{ providerMangaId: 'm1' }] } });
    expect(seen).toEqual(['request', 'result']);
    host.dispose();
  });

  it('keeps an in-flight request log entry intact when a duplicate request id arrives', async () => {
    const events: RecipeRunEvent[] = [];
    let releaseFirst: ((response: Response) => void) | undefined;
    let sendDuplicate: (() => void) | undefined;
    let duplicateError: RecipeRpcSafeError | undefined;
    const worker = scriptedWorker((message, post) => {
      respondLoaded(message, post);
      if (message.kind === 'run') {
        const jobFields = fieldsOf(message);
        sendDuplicate = () =>
          post(
            createRecipeRpcJobMessage('request', jobFields, {
              requestId: 'req-dup',
              url: 'https://api.example.com/search?q=second',
              method: 'GET',
              timeoutMs: 1_000,
            }),
          );
        post(
          createRecipeRpcJobMessage('request', jobFields, {
            requestId: 'req-dup',
            url: 'https://api.example.com/search?q=first',
            method: 'GET',
            timeoutMs: 1_000,
          }),
        );
      }
      if (message.kind === 'response') {
        if (!message.payload.outcome.ok) {
          duplicateError = message.payload.outcome.error;
          releaseFirst?.(new Response(SEARCH_BODY, { status: 200 }));
        } else {
          respondResult(message, post, { ok: true, value: { items: [], hasMore: false } });
        }
      }
    });
    const host = hostFor(() => worker.transport, {
      fetchFor: (_providerId, onFinalUrl) =>
        (async (input: RequestInfo | URL) => {
          onFinalUrl(String(input));
          return new Promise<Response>((resolve) => {
            releaseFirst = resolve;
            sendDuplicate?.();
          });
        }) as RecipeProviderFetch,
      onEvent: (event) => events.push(event),
    });
    const result = await host.runtimeFor(await installation()).run('search', { query: 'first' });
    await Promise.resolve();
    expect(result.ok).toBe(true);
    expect(duplicateError?.code).toBe(RECIPE_ERROR_CODES.rpcProtocol);
    const requestEvents = events.filter((event) => event.kind === 'request');
    expect(requestEvents).toMatchObject([
      {
        kind: 'request',
        url: 'https://api.example.com/search?q=second',
        errorCode: RECIPE_ERROR_CODES.rpcProtocol,
      },
      {
        kind: 'request',
        url: 'https://api.example.com/search?q=first',
        status: 200,
        bytes: SEARCH_BODY.length,
        bodyPreview: SEARCH_BODY,
      },
    ]);
    host.dispose();
  });

  it('tells an observer what failed: the answer, the field, or a request without an answer', async () => {
    const run = async (answer: () => Promise<Response>, jobTimeoutMs?: number) => {
      const events: RecipeRunEvent[] = [];
      const host = hostFor(() => loopbackWorker(), {
        fetchFor: () => answer,
        onEvent: (event) => events.push(event),
        ...(jobTimeoutMs === undefined ? {} : { jobTimeoutMs }),
      });
      await host.runtimeFor(await installation()).run('search', { query: '' });
      await Promise.resolve();
      host.dispose();
      return events;
    };
    expect(await run(async () => new Response('no', { status: 403 }))).toMatchObject([
      { kind: 'request', status: 403, errorCode: 'extensions.sdk.request.http_error' },
      { kind: 'result', count: 0, errorCode: 'extensions.recipe.transport.failed' },
    ]);
    const untitled = JSON.stringify({ data: [{ id: 'm1' }] });
    expect(await run(async () => new Response(untitled))).toMatchObject([
      { kind: 'request', status: 200 },
      { kind: 'result', errorCode: RECIPE_ERROR_CODES.parseMissing, errorField: 'title' },
    ]);
    expect(await run(() => new Promise(() => undefined), 50)).toMatchObject([
      { kind: 'request', url: expect.stringContaining('/search') as string },
      { kind: 'result', errorCode: RECIPE_ERROR_CODES.rpcTimeout },
    ]);
  });

  it('denies an undeclared host before any I/O', async () => {
    const fetchImpl = vi.fn<() => Promise<Response>>(
      async () => new Response(SEARCH_BODY, { status: 200 }),
    );
    let requested: RecipeRpcSafeError | undefined;
    const worker = scriptedWorker((message, post) => {
      respondLoaded(message, post);
      if (message.kind === 'run') {
        post(
          createRecipeRpcJobMessage('request', fieldsOf(message), {
            requestId: 'req-1',
            url: 'https://evil.example/steal',
            method: 'GET',
            timeoutMs: 1_000,
          }),
        );
      }
      if (message.kind === 'response' && !message.payload.outcome.ok) {
        requested = message.payload.outcome.error;
        respondResult(message, post, { ok: false, error: message.payload.outcome.error });
      }
    });
    const host = hostFor(() => worker.transport, {
      fetchFor: () => fetchImpl as RecipeProviderFetch,
    });
    const target = await installation();
    const result = await host.runtimeFor(target).run('search', { query: '' });

    expect(result.ok).toBe(false);
    expect(result).toMatchObject({
      ok: false,
      error: { code: RECIPE_ERROR_CODES.rpcRequestDenied },
    });
    expect(requested?.code).toBe(RECIPE_ERROR_CODES.rpcRequestDenied);
    expect(fetchImpl).not.toHaveBeenCalled();
    host.dispose();
  });

  it('denies a redirect that leaves the declared domains', async () => {
    let finalUrl = 'https://api.example.com/search';
    const host = hostFor(() => loopbackWorker(), {
      fetchFor: (_providerId, onFinalUrl) =>
        (async () => {
          finalUrl = 'https://evil.example/elsewhere';
          onFinalUrl(finalUrl);
          return new Response(SEARCH_BODY, { status: 200 });
        }) as RecipeProviderFetch,
    });
    const target = await installation();
    const result = await host.runtimeFor(target).run('search', { query: '' });
    expect(finalUrl).toBe('https://evil.example/elsewhere');
    expect(result.ok).toBe(false);
    expect(result).toMatchObject({
      ok: false,
      error: { code: RECIPE_ERROR_CODES.rpcRequestDenied },
    });
    host.dispose();
  });

  it('terminates a wedged worker and lets the next job succeed', async () => {
    let created = 0;
    let firstTerminated = false;
    const host = hostFor(
      () => {
        created += 1;
        if (created === 1) {
          const worker = scriptedWorker((message, post) => {
            respondLoaded(message, post);
            // No result: the job must hit the watchdog.
          });
          return {
            ...worker.transport,
            terminate: () => {
              firstTerminated = true;
              worker.transport.terminate();
            },
          };
        }
        return scriptedWorker((message, post) => {
          respondLoaded(message, post);
          if (message.kind === 'run') {
            respondResult(message, post, { ok: true, value: { items: [], hasMore: false } });
          }
        }).transport;
      },
      { jobTimeoutMs: 40 },
    );
    const target = await installation();
    const runtime = host.runtimeFor(target);

    const timedOut = await runtime.run('search', { query: '' });
    expect(timedOut.ok).toBe(false);
    expect(timedOut).toMatchObject({ ok: false, error: { code: RECIPE_ERROR_CODES.rpcTimeout } });
    expect(firstTerminated).toBe(true);

    const next = await runtime.run('search', { query: '' });

    expect(next.ok).toBe(true);
    expect(created).toBe(2);
    host.dispose();
  });

  it('cancels without a result and keeps the next job usable', async () => {
    let created = 0;
    const host = hostFor(() => {
      created += 1;
      return scriptedWorker((message, post) => {
        respondLoaded(message, post);
        if (message.kind === 'run' && created > 1) {
          respondResult(message, post, { ok: true, value: { items: [], hasMore: false } });
        }
      }).transport;
    });
    const target = await installation();
    const runtime = host.runtimeFor(target);
    const controller = new AbortController();
    const pending = runtime.run('search', { query: '' }, { signal: controller.signal });
    controller.abort();
    await expect(pending).resolves.toMatchObject({
      ok: false,
      error: { code: RECIPE_ERROR_CODES.rpcCancelled },
    });

    const next = await runtime.run('search', { query: '' });

    expect(next.ok).toBe(true);
    expect(created).toBe(2);
    host.dispose();
  });

  it('fails closed when the installation is no longer authorized', async () => {
    let created = 0;
    const host = hostFor(
      () => {
        created += 1;
        return scriptedWorker((message, post) => respondLoaded(message, post)).transport;
      },
      { isAuthorized: () => false },
    );
    const target = await installation();
    const result = await host.runtimeFor(target).run('search', { query: '' });
    expect(result.ok).toBe(false);
    expect(result).toMatchObject({ ok: false, error: { code: RECIPE_ERROR_CODES.rpcStale } });
    expect(created).toBe(0);
    host.dispose();
  });

  it('fails closed when no worker can be created', async () => {
    const host = hostFor(() => {
      throw new Error('no worker');
    });
    const target = await installation();
    const result = await host.runtimeFor(target).run('search', { query: '' });
    expect(result.ok).toBe(false);
    expect(result).toMatchObject({
      ok: false,
      error: { code: RECIPE_ERROR_CODES.rpcWorkerUnavailable },
    });
    host.dispose();
  });

  it('fails only the bad installation, not another provider', async () => {
    const bad = await installation('bad-recipe');
    const good = await installation('good-recipe');
    let created = 0;
    const host = hostFor(() => {
      created += 1;
      if (created === 1) {
        return scriptedWorker((message, post) => {
          if (message.kind === 'load') {
            post(
              createRecipeRpcJobMessage('error', fieldsOf(message), {
                error: { code: RECIPE_ERROR_CODES.parseInvalid, message: 'Broken recipe.' },
              }),
            );
          }
        }).transport;
      }
      return scriptedWorker((message, post) => {
        respondLoaded(message, post);
        if (message.kind === 'run') {
          respondResult(message, post, { ok: true, value: { items: [], hasMore: false } });
        }
      }).transport;
    });

    const badResult = await host.runtimeFor(bad).run('search', { query: '' });
    const goodRuntime = host.runtimeFor(good);
    const goodResult = await goodRuntime.run('search', { query: '' });

    expect(badResult.ok).toBe(false);
    expect(badResult).toMatchObject({
      ok: false,
      error: { code: RECIPE_ERROR_CODES.parseInvalid },
    });
    expect(goodResult.ok).toBe(true);
    host.dispose();
  });

  it('refuses a reply for a different job or generation', async () => {
    let runtimePort: RecipeRuntimePort | undefined;
    const host = hostFor(() => {
      const worker = scriptedWorker((message, post) => {
        if (message.kind === 'load') {
          post(
            createRecipeRpcJobMessage(
              'loaded',
              { ...fieldsOf(message), instanceGeneration: 99 },
              {
                engineVersion: String(RECIPE_ENGINE_VERSION),
              },
            ),
          );
        }
      });
      return worker.transport;
    });
    const target = await installation();
    runtimePort = host.runtimeFor(target);
    const result = await runtimePort.run('search', { query: '' });
    expect(result.ok).toBe(false);
    expect(result).toMatchObject({ ok: false, error: { code: RECIPE_ERROR_CODES.rpcProtocol } });
    host.dispose();
  });

  it('keeps a slow source from blocking another provider', async () => {
    const slow = await installation('slow-recipe');
    const fast = await installation('fast-recipe');
    let created = 0;
    const host = hostFor(
      () => {
        created += 1;
        if (created === 1) {
          return scriptedWorker((message, post) => {
            respondLoaded(message, post);
            // Never answers the run: only this provider waits for the watchdog.
          }).transport;
        }
        return scriptedWorker((message, post) => {
          respondLoaded(message, post);
          if (message.kind === 'run') {
            respondResult(message, post, { ok: true, value: { items: [], hasMore: false } });
          }
        }).transport;
      },
      { jobTimeoutMs: 60 },
    );

    const slowRun = host.runtimeFor(slow).run('search', { query: '' });
    const fastResult = await host.runtimeFor(fast).run('search', { query: '' });
    expect(fastResult.ok).toBe(true);

    const slowResult = await slowRun;
    expect(slowResult).toMatchObject({ ok: false, error: { code: RECIPE_ERROR_CODES.rpcTimeout } });
    host.dispose();
  });

  it('rejects while the gate is blocked and makes no request', async () => {
    const fetchImpl = vi.fn<() => Promise<Response>>(async () => new Response(SEARCH_BODY));
    const blocked = gate();
    blocked.acquire.mockRejectedValue(
      Object.assign(new Error('blocked'), { code: 'extensions.sdk.ratelimit.blocked' }),
    );
    const host = hostFor(() => loopbackWorker(), {
      fetchFor: () => fetchImpl as unknown as RecipeProviderFetch,
      gate: blocked,
    });
    const target = await installation();
    const result = await host.runtimeFor(target).run('search', { query: '' });
    expect(result.ok).toBe(false);
    expect(fetchImpl).not.toHaveBeenCalled();
    host.dispose();
  });

  it('passes a resolved content selection through the host to a v2 worker', async () => {
    let requestedUrl: string | undefined;
    const host = hostFor(() => loopbackWorker(), {
      fetchFor: (_providerId, onFinalUrl) =>
        (async (input: RequestInfo | URL) => {
          requestedUrl = String(input);
          onFinalUrl(String(input));
          return new Response(SEARCH_BODY, { status: 200 });
        }) as RecipeProviderFetch,
    });
    const target = await v2Installation();
    const result = await host.runtimeFor(target).run(
      'search',
      { query: '' },
      {
        contentSelection: { kind: 'only', tags: ['en'] },
      },
    );
    expect(result.ok).toBe(true);
    expect(requestedUrl).toBeDefined();
    expect(new URL(requestedUrl ?? '').searchParams.getAll('language')).toEqual(['en']);
    host.dispose();
  });

  it('rejects an oversized response at the host boundary', async () => {
    const body = 'x'.repeat(RECIPE_LIMITS.responseBytes + 1);
    const host = hostFor(() => loopbackWorker(), {
      fetchFor: () => (async () => new Response(body, { status: 200 })) as RecipeProviderFetch,
    });
    const target = await installation();
    const result = await host.runtimeFor(target).run('search', { query: '' });
    expect(result.ok).toBe(false);
    expect(result).toMatchObject({ ok: false, error: { code: RECIPE_ERROR_CODES.responseLimit } });
    host.dispose();
  });

  it.each<[string, string, Record<string, string> | undefined]>([
    ['a path outside the operation', 'https://api.example.com/admin?q=x', undefined],
    ['an undeclared query parameter', 'https://api.example.com/search?q=x&extra=1', undefined],
    [
      'a header the operation did not declare',
      'https://api.example.com/search?q=x',
      { accept: 'application/json' },
    ],
    [
      'too many language values for a one-language grant',
      'https://api.example.com/search?q=x&language=en&language=es',
      undefined,
    ],
  ])('denies %s before I/O', async (_label, url, headers) => {
    const fetchImpl = vi.fn<() => Promise<Response>>(async () => new Response(SEARCH_BODY));
    let requested: RecipeRpcSafeError | undefined;
    const worker = scriptedWorker((message, post) => {
      respondLoaded(message, post);
      if (message.kind === 'run') {
        post(
          createRecipeRpcJobMessage('request', fieldsOf(message), {
            requestId: 'req-1',
            url,
            method: 'GET',
            ...(headers !== undefined ? { headers } : {}),
            timeoutMs: 1_000,
          }),
        );
      }
      if (message.kind === 'response' && !message.payload.outcome.ok) {
        requested = message.payload.outcome.error;
        respondResult(message, post, { ok: false, error: message.payload.outcome.error });
      }
    });
    const host = hostFor(() => worker.transport, {
      fetchFor: () => fetchImpl as RecipeProviderFetch,
    });
    const target = await v2Installation();
    const result = await host.runtimeFor(target).run('search', { query: '' });

    expect(result.ok).toBe(false);
    expect(result).toMatchObject({
      ok: false,
      error: { code: RECIPE_ERROR_CODES.grantDenied },
    });
    expect(requested?.code).toBe(RECIPE_ERROR_CODES.grantDenied);
    expect(fetchImpl).not.toHaveBeenCalled();
    host.dispose();
  });

  it('forwards a browse job operation and denies an out-of-plan browse request before I/O', async () => {
    const operations: (string | undefined)[] = [];
    const worker = scriptedWorker((message, post) => {
      respondLoaded(message, post);
      if (message.kind === 'run') {
        post(
          createRecipeRpcJobMessage('request', fieldsOf(message), {
            requestId: 'req-1',
            url: 'https://api.example.com/titles?page=1&sort=latest&lang=en&extra=1',
            method: 'GET',
            timeoutMs: 1_000,
          }),
        );
      }
      if (message.kind === 'response' && !message.payload.outcome.ok) {
        respondResult(message, post, { ok: false, error: message.payload.outcome.error });
      }
    });
    const host = hostFor(() => worker.transport, {
      fetchFor: (_providerId, onFinalUrl) =>
        (async (input: RequestInfo | URL, init?: RequestInit) => {
          operations.push((init as { readonly operation?: string } | undefined)?.operation);
          onFinalUrl(String(input));
          return new Response(SEARCH_BODY, { status: 200 });
        }) as RecipeProviderFetch,
    });
    const target = await v2BrowseInstallation();
    const result = await host
      .runtimeFor(target)
      .run('browseLatest', { page: 1 }, { contentSelection: { kind: 'only', tags: ['en'] } });
    expect(result).toMatchObject({
      ok: false,
      error: { code: RECIPE_ERROR_CODES.grantDenied },
    });
    expect(operations).toEqual([]);
    host.dispose();
  });

  it('runs an in-plan browse request with the typed browse operation', async () => {
    const operations: (string | undefined)[] = [];
    const host = hostFor(() => loopbackWorker(), {
      fetchFor: (_providerId, onFinalUrl) =>
        (async (input: RequestInfo | URL, init?: RequestInit) => {
          operations.push((init as { readonly operation?: string } | undefined)?.operation);
          onFinalUrl(String(input));
          return new Response(JSON.stringify({ data: [{ id: 'm1', title: 'First' }] }), {
            status: 200,
          });
        }) as RecipeProviderFetch,
    });
    const target = await v2BrowseInstallation();
    const result = await host
      .runtimeFor(target)
      .run('browseLatest', { page: 1 }, { contentSelection: { kind: 'only', tags: ['en'] } });
    expect(result.ok).toBe(true);
    expect(result).toMatchObject({
      ok: true,
      value: { items: [{ providerMangaId: 'm1', title: 'First' }] },
    });
    expect(operations).toEqual(['browseLatest']);
    host.dispose();
  });

  it('stops a single job at the raised per-job request cap', async () => {
    let sent = 0;
    let denied: RecipeRpcSafeError | undefined;
    const worker = scriptedWorker((message, post) => {
      respondLoaded(message, post);
      if (message.kind === 'run') {
        sent += 1;
        post(
          createRecipeRpcJobMessage('request', fieldsOf(message), {
            requestId: `req-${sent}`,
            url: 'https://api.example.com/search/x',
            method: 'GET',
            timeoutMs: 1_000,
          }),
        );
      }
      if (message.kind === 'response' && !message.payload.outcome.ok) {
        denied = message.payload.outcome.error;
        respondResult(message, post, { ok: false, error: message.payload.outcome.error });
      } else if (message.kind === 'response') {
        sent += 1;
        post(
          createRecipeRpcJobMessage('request', fieldsOf(message), {
            requestId: `req-${sent}`,
            url: 'https://api.example.com/search/x',
            method: 'GET',
            timeoutMs: 1_000,
          }),
        );
      }
    });
    const host = hostFor(() => worker.transport);
    const target = await installation();
    const result = await host.runtimeFor(target).run('search', { query: '' });
    expect(result.ok).toBe(false);
    expect(result).toMatchObject({
      ok: false,
      error: { code: RECIPE_ERROR_CODES.rpcRequestLimit },
    });
    expect(denied?.code).toBe(RECIPE_ERROR_CODES.rpcRequestLimit);
    expect(sent).toBe(21);
    host.dispose();
  });

  it('enforces the provider rolling request budget across one job', async () => {
    let sent = 0;
    const worker = scriptedWorker((message, post) => {
      respondLoaded(message, post);
      if (message.kind === 'response' && !message.payload.outcome.ok) {
        respondResult(message, post, { ok: false, error: message.payload.outcome.error });
        return;
      }
      if (message.kind === 'run' || message.kind === 'response') {
        sent += 1;
        post(
          createRecipeRpcJobMessage('request', fieldsOf(message), {
            requestId: `req-${sent}`,
            url: 'https://api.example.com/search/x',
            method: 'GET',
            timeoutMs: 1_000,
          }),
        );
      }
    });
    const host = hostFor(() => worker.transport, {
      providerBudget: { requests: 1, responseBytes: 1_000_000, windowMs: 60_000 },
    });
    const target = await installation();
    const result = await host.runtimeFor(target).run('search', { query: '' });
    expect(result.ok).toBe(false);
    expect(result).toMatchObject({
      ok: false,
      error: { code: RECIPE_ERROR_CODES.budgetLimit },
    });
    host.dispose();
  });

  it.each([
    'https://api.example.com/search/..%2f..%2fsecret',
    'https://api.example.com/search/a%2fb',
    'https://api.example.com/search/foo%5cbar',
    'https://api.example.com/search/%2e%2e%2fadmin',
    'https://api.example.com/search/a%252fb',
    'https://api.example.com/search/%252e%252e%252fadmin',
  ])('denies an encoded path probe with zero fetch: %s', async (url) => {
    const fetchImpl = vi.fn<() => Promise<Response>>(async () => new Response(SEARCH_BODY));
    const worker = scriptedWorker((message, post) => {
      respondLoaded(message, post);
      if (message.kind === 'run') {
        post(
          createRecipeRpcJobMessage('request', fieldsOf(message), {
            requestId: 'req-1',
            url,
            method: 'GET',
            timeoutMs: 1_000,
          }),
        );
      }
      if (message.kind === 'response' && !message.payload.outcome.ok) {
        respondResult(message, post, { ok: false, error: message.payload.outcome.error });
      }
    });
    const host = hostFor(() => worker.transport, {
      fetchFor: () => fetchImpl as RecipeProviderFetch,
    });
    const target = await v2PathInstallation();
    const result = await host.runtimeFor(target).run('search', { query: '' });
    expect(result.ok).toBe(false);
    expect(result).toMatchObject({
      ok: false,
      error: { code: RECIPE_ERROR_CODES.grantDenied },
    });
    expect(fetchImpl).not.toHaveBeenCalled();
    host.dispose();
  });

  it.each([
    'https://api.example.com:8443/search?q=x',
    'https://api.example.com/search?q=x;undeclared=2',
    'https://api.example.com/search?q=x%3Bundeclared=2',
    'https://api.example.com/search?q=x%0d%0aSet-Cookie:1',
    'https://api.example.com/search?q=x y',
    'https://api.example.com/search?q=x\ty',
    'https://api.example.com/search?q=x#frag',
    'https://user:pass@api.example.com/search?q=x',
  ])('denies an RPC URL probe with zero fetch: %s', async (url) => {
    const fetchImpl = vi.fn<() => Promise<Response>>(async () => new Response(SEARCH_BODY));
    const worker = scriptedWorker((message, post) => {
      respondLoaded(message, post);
      if (message.kind === 'run') {
        post(
          createRecipeRpcJobMessage('request', fieldsOf(message), {
            requestId: 'req-1',
            url,
            method: 'GET',
            timeoutMs: 1_000,
          }),
        );
      }
      if (message.kind === 'response' && !message.payload.outcome.ok) {
        respondResult(message, post, { ok: false, error: message.payload.outcome.error });
      }
    });
    const host = hostFor(() => worker.transport, {
      fetchFor: () => fetchImpl as RecipeProviderFetch,
    });
    const target = await v2Installation();
    const result = await host.runtimeFor(target).run('search', { query: '' });
    expect(result.ok).toBe(false);
    expect(result).toMatchObject({
      ok: false,
      error: { code: RECIPE_ERROR_CODES.grantDenied },
    });
    expect(fetchImpl).not.toHaveBeenCalled();
    host.dispose();
  });

  it('denies a redirect whose final URL carries a non-default port', async () => {
    const host = hostFor(() => loopbackWorker(), {
      fetchFor: (_providerId, onFinalUrl) =>
        (async (input: RequestInfo | URL) => {
          onFinalUrl(String(input));
          onFinalUrl('https://api.example.com:8443/search?q=x');
          return new Response(SEARCH_BODY, { status: 200 });
        }) as RecipeProviderFetch,
    });
    const target = await v2PathInstallation();
    const result = await host.runtimeFor(target).run('search', { query: 'x' });
    expect(result.ok).toBe(false);
    expect(result).toMatchObject({
      ok: false,
      error: { code: RECIPE_ERROR_CODES.rpcRequestDenied },
    });
    host.dispose();
  });

  it('rejects cross-provider and bit-flipped continuations before creating a worker', async () => {
    let created = 0;
    const host = hostFor(() => {
      created += 1;
      return loopbackWorker();
    });
    const target = await v2ChaptersInstallation();
    const otherProvider = await encodeChapterContinuation(
      { mode: 'page', page: 2 },
      { providerId: 'other-provider', recipeDigest: target.digest },
      'chapters',
    );
    expect(otherProvider).toBeDefined();
    if (otherProvider === undefined) return;
    const cross = await host
      .runtimeFor(target)
      .run('chapters', { mangaId: 'm1' }, { continuation: otherProvider });
    expect(cross.ok).toBe(false);
    expect(cross).toMatchObject({
      ok: false,
      error: { code: RECIPE_ERROR_CODES.continuationInvalid },
    });

    const valid = await encodeChapterContinuation(
      { mode: 'page', page: 2 },
      { providerId: target.providerId, recipeDigest: target.digest },
      'chapters',
    );
    expect(valid).toBeDefined();
    if (valid === undefined) return;
    const flipped = `${valid.slice(0, -1)}${valid.endsWith('0') ? '1' : '0'}`;
    const bitFlip = await host
      .runtimeFor(target)
      .run('chapters', { mangaId: 'm1' }, { continuation: flipped });
    expect(bitFlip.ok).toBe(false);
    expect(bitFlip).toMatchObject({
      ok: false,
      error: { code: RECIPE_ERROR_CODES.continuationInvalid },
    });
    expect(created).toBe(0);
    host.dispose();
  });

  it('counts non-2xx error bodies against per-job and rolling byte budgets', async () => {
    let sent = 0;
    let lastError: RecipeRpcSafeError | undefined;
    const fetchImpl = vi.fn<() => Promise<Response>>(
      async () => new Response('e'.repeat(100), { status: 500 }),
    );
    const worker = scriptedWorker((message, post) => {
      respondLoaded(message, post);
      if (message.kind === 'run') {
        sent += 1;
        post(
          createRecipeRpcJobMessage('request', fieldsOf(message), {
            requestId: `req-${sent}`,
            url: 'https://api.example.com/search/x',
            method: 'GET',
            timeoutMs: 1_000,
          }),
        );
        return;
      }
      if (message.kind === 'response' && !message.payload.outcome.ok) {
        lastError = message.payload.outcome.error;
        if (message.payload.outcome.error.code === RECIPE_ERROR_CODES.budgetLimit || sent >= 2) {
          respondResult(message, post, { ok: false, error: message.payload.outcome.error });
          return;
        }
        sent += 1;
        post(
          createRecipeRpcJobMessage('request', fieldsOf(message), {
            requestId: `req-${sent}`,
            url: 'https://api.example.com/search/x',
            method: 'GET',
            timeoutMs: 1_000,
          }),
        );
      }
    });
    const host = hostFor(() => worker.transport, {
      fetchFor: () => fetchImpl as RecipeProviderFetch,
      providerBudget: { requests: 10, responseBytes: 150, windowMs: 1_000 },
    });
    const target = await v2PathInstallation();
    const result = await host.runtimeFor(target).run('search', { query: 'x' });
    expect(result.ok).toBe(false);
    expect(result).toMatchObject({
      ok: false,
      error: { code: RECIPE_ERROR_CODES.budgetLimit },
    });
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(lastError?.code).toBe(RECIPE_ERROR_CODES.budgetLimit);
    host.dispose();
  });

  it('uses a true sliding provider request window', async () => {
    const clock = { value: 0 };
    let fetchCount = 0;
    const host = hostFor(() => loopbackWorker(), {
      now: () => clock.value,
      providerBudget: { requests: 2, responseBytes: 1_000_000, windowMs: 1_000 },
      fetchFor: (_providerId, onFinalUrl) =>
        (async (input: RequestInfo | URL) => {
          fetchCount += 1;
          onFinalUrl(String(input));
          return new Response(SEARCH_BODY, { status: 200 });
        }) as RecipeProviderFetch,
    });
    const target = await installation();
    const runtime = host.runtimeFor(target);
    const runAt = async (at: number) => {
      clock.value = at;
      return runtime.run('search', { query: '' });
    };
    expect((await runAt(0)).ok).toBe(true);
    expect((await runAt(400)).ok).toBe(true);
    const denied = await runAt(900);
    expect(denied.ok).toBe(false);
    expect(denied).toMatchObject({ ok: false, error: { code: RECIPE_ERROR_CODES.budgetLimit } });
    expect(fetchCount).toBe(2);
    expect((await runAt(1001)).ok).toBe(true);
    expect(fetchCount).toBe(3);
    host.dispose();
  });

  it('denies the fourth call at t=0,990,1001,1002 under a two-request sliding window', async () => {
    const clock = { value: 0 };
    let fetchCount = 0;
    const host = hostFor(() => loopbackWorker(), {
      now: () => clock.value,
      providerBudget: { requests: 2, responseBytes: 1_000_000, windowMs: 1_000 },
      fetchFor: (_providerId, onFinalUrl) =>
        (async (input: RequestInfo | URL) => {
          fetchCount += 1;
          onFinalUrl(String(input));
          return new Response(SEARCH_BODY, { status: 200 });
        }) as RecipeProviderFetch,
    });
    const target = await installation();
    const runtime = host.runtimeFor(target);
    const runAt = async (at: number) => {
      clock.value = at;
      return runtime.run('search', { query: '' });
    };
    expect((await runAt(0)).ok).toBe(true);
    expect((await runAt(990)).ok).toBe(true);
    expect((await runAt(1001)).ok).toBe(true);
    const denied = await runAt(1002);
    expect(denied.ok).toBe(false);
    expect(denied).toMatchObject({ ok: false, error: { code: RECIPE_ERROR_CODES.budgetLimit } });
    expect(fetchCount).toBe(3);
    host.dispose();
  });

  it('ages byte spend out of the sliding provider window', async () => {
    const clock = { value: 0 };
    let fetchCount = 0;
    const host = hostFor(() => loopbackWorker(), {
      now: () => clock.value,
      providerBudget: { requests: 10, responseBytes: 10, windowMs: 1_000 },
      fetchFor: (_providerId, onFinalUrl) =>
        (async (input: RequestInfo | URL) => {
          fetchCount += 1;
          onFinalUrl(String(input));
          return new Response('x'.repeat(10), { status: 200 });
        }) as RecipeProviderFetch,
    });
    const target = await installation();
    const runtime = host.runtimeFor(target);
    const runAt = async (at: number) => {
      clock.value = at;
      return runtime.run('search', { query: '' });
    };
    await runAt(0);
    expect(fetchCount).toBe(1);
    const denied = await runAt(900);
    expect(denied.ok).toBe(false);
    expect(denied).toMatchObject({ ok: false, error: { code: RECIPE_ERROR_CODES.budgetLimit } });
    expect(fetchCount).toBe(1);
    await runAt(1001);
    expect(fetchCount).toBe(2);
    host.dispose();
  });
});

describe('recipe runtime host v2 transport surfaces', () => {
  const POST_JSON = {
    schemaVersion: 2,
    id: 'host-v2-post',
    name: 'Host v2 post fixture',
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
          method: 'POST',
          url: 'https://api.example.com/search',
          params: { query: { type: 'string', required: false, default: '' } },
          body: { kind: 'json', fields: { query: { param: 'query' }, limit: 20 } },
          contextHeaders: ['referer', 'user-agent'],
        },
        items: 'json.data[]',
        map: { mangaId: 'id', title: 'title' },
      },
    },
  } as const;

  const HEAD_JSON = {
    schemaVersion: 2,
    id: 'host-v2-head',
    name: 'Host v2 head fixture',
    version: '2.0.0',
    source: 'https://example.com',
    domains: ['api.example.com'],
    languages: ['en'],
    contentFlags: { nsfw: false, suggestive: false, violence: false },
    capabilities: ['search'],
    operations: {
      search: {
        response: 'json',
        request: {
          method: 'HEAD',
          url: 'https://api.example.com/search?q={query}',
          params: { query: { type: 'string', required: false, default: '' } },
        },
        items: 'json.data[]',
        map: { mangaId: 'id', title: 'title' },
      },
    },
  } as const;

  async function transportInstallation(document: unknown, revision = 1) {
    const parsedRecipe = validateRecipeDocument(document);
    if (!parsedRecipe.ok) throw new Error(parsedRecipe.error.message);
    return {
      providerId: parsedRecipe.value.id,
      recipe: parsedRecipe.value,
      digest: await recipeDocumentDigest(parsedRecipe.value),
      revision,
    };
  }

  it('lets desktop run a declared POST with the host-owned content type', async () => {
    const calls: RequestInit[] = [];
    const host = hostFor(() => loopbackWorker(), {
      surface: 'desktop',
      fetchFor: (_providerId, onFinalUrl) =>
        (async (input: RequestInfo | URL, init?: RequestInit) => {
          onFinalUrl(String(input));
          const method = init?.method ?? 'GET';
          calls.push(init ?? {});
          return method === 'HEAD'
            ? new Response(null, { status: 200, headers: { 'content-type': 'application/json' } })
            : new Response(SEARCH_BODY, {
                status: 200,
                headers: { 'content-type': 'application/json' },
              });
        }) as RecipeProviderFetch,
    });
    const target = await transportInstallation(POST_JSON);
    const result = await host.runtimeFor(target).run('search', { query: 'hello' });
    expect(result.ok).toBe(true);
    expect(calls[0]).toMatchObject({
      method: 'POST',
      body: '{"query":"hello","limit":20}',
    });
    const headers = new Headers(calls[0]?.headers);
    expect(headers.get('content-type')).toBe('application/json');
    expect(headers.get('referer')).toBeNull();
    expect(headers.get('user-agent')).toBeNull();
    host.dispose();
  });

  it('allows reviewed form/JSON POST on the web surface and still refuses HEAD and GraphQL before I/O', async () => {
    const calls: Array<{ url: string; init?: RequestInit }> = [];
    const host = hostFor(() => loopbackWorker(), {
      surface: 'web',
      fetchFor: (_providerId, onFinalUrl) =>
        (async (input: RequestInfo | URL, init?: RequestInit) => {
          const url = String(input);
          onFinalUrl(url);
          calls.push({ url, ...(init !== undefined ? { init } : {}) });
          return new Response(SEARCH_BODY, {
            status: 200,
            headers: { 'content-type': 'application/json' },
          });
        }) as RecipeProviderFetch,
    });
    const { contextHeaders: _desktopOnly, ...webPostRequest } = POST_JSON.operations.search.request;
    const target = await transportInstallation({
      ...POST_JSON,
      id: 'host-v2-web-post',
      operations: {
        search: {
          ...POST_JSON.operations.search,
          request: webPostRequest,
        },
      },
    });
    const post = await host.runtimeFor(target).run('search', { query: 'hello' });
    expect(post.ok).toBe(true);
    expect(calls).toHaveLength(1);
    expect(calls[0]?.init?.method).toBe('POST');
    expect(calls[0]?.init?.body).toBe('{"query":"hello","limit":20}');
    expect(new Headers(calls[0]?.init?.headers).get('content-type')).toBe('application/json');

    // Desktop-only contextHeaders remain refused on web before I/O.
    const contextTarget = await transportInstallation(POST_JSON);
    const withContext = await host.runtimeFor(contextTarget).run('search', { query: 'hello' });
    expect(withContext.ok).toBe(false);
    expect(calls).toHaveLength(1);

    // Madara-style POST /manga/{mangaId}/ajax/chapters/ with X-Requested-With on web surface.
    const madaraCalls: Array<{ url: string; init?: RequestInit }> = [];
    const madaraHost = hostFor(() => loopbackWorker(), {
      surface: 'web',
      fetchFor: (_providerId, onFinalUrl) =>
        (async (input: RequestInfo | URL, init?: RequestInit) => {
          const url = String(input);
          onFinalUrl(url);
          madaraCalls.push({ url, ...(init !== undefined ? { init } : {}) });
          return new Response(
            '<ul><li class="wp-manga-chapter"><a href="https://mangasushi.org/manga/solo/chapter-1/">Chapter 1</a></li></ul>',
            { status: 200, headers: { 'content-type': 'text/html' } },
          );
        }) as RecipeProviderFetch,
    });
    const madaraTarget = await transportInstallation({
      schemaVersion: 2,
      id: 'mangasushi',
      name: 'MangaSushi',
      version: '1.0.0',
      source: 'https://mangasushi.org',
      domains: ['mangasushi.org'],
      languages: ['en'],
      contentFlags: { nsfw: false, suggestive: false, violence: false },
      capabilities: ['chapters'],
      operations: {
        chapters: {
          response: 'html',
          request: {
            method: 'POST',
            url: 'https://mangasushi.org/manga/{mangaId}/ajax/chapters/',
            params: { mangaId: { type: 'string', minLength: 1, maxLength: 120 } },
            headers: { 'x-requested-with': 'XMLHttpRequest' },
            body: { kind: 'form', fields: { action: 'manga_get_chapters' } },
          },
          items: 'li.wp-manga-chapter',
          map: {
            chapterId: {
              selector: 'a',
              attr: 'href',
              transform: { name: 'path-segment', index: 2 },
            },
            title: { selector: 'a', transform: 'trim' },
            index: { selector: 'a', transform: 'number' },
          },
        },
      },
    });
    const chapters = await madaraHost.runtimeFor(madaraTarget).run('chapters', { mangaId: 'solo' });
    expect(chapters.ok).toBe(true);
    expect(madaraCalls).toHaveLength(1);
    expect(madaraCalls[0]?.url).toBe('https://mangasushi.org/manga/solo/ajax/chapters/');
    expect(madaraCalls[0]?.init?.method).toBe('POST');
    expect(madaraCalls[0]?.init?.body).toBe('action=manga_get_chapters');
    const madaraHeaders = new Headers(madaraCalls[0]?.init?.headers);
    expect(madaraHeaders.get('content-type')).toBe('application/x-www-form-urlencoded');
    expect(madaraHeaders.get('x-requested-with')).toBe('XMLHttpRequest');
    madaraHost.dispose();

    const blockedFetch = vi.fn<(input: RequestInfo | URL, init?: RequestInit) => Promise<Response>>(
      async () => new Response(SEARCH_BODY, { status: 200 }),
    );
    const headHost = hostFor(() => loopbackWorker(), {
      surface: 'web',
      fetchFor: () => blockedFetch as unknown as RecipeProviderFetch,
    });
    const headTarget = await transportInstallation(HEAD_JSON);
    const head = await headHost.runtimeFor(headTarget).run('search', { query: 'x' });
    expect(head.ok).toBe(false);
    expect(blockedFetch).not.toHaveBeenCalled();

    const graphqlTarget = await transportInstallation({
      ...POST_JSON,
      id: 'transport-gql',
      operations: {
        search: {
          ...POST_JSON.operations.search,
          request: {
            method: 'POST',
            url: 'https://api.example.com/graphql',
            params: { query: { type: 'string', required: false, default: '' } },
            body: {
              kind: 'graphql',
              operationName: 'SearchManga',
              document: 'query SearchManga($query: String!) { search(q: $query) { id title } }',
              variables: { query: { param: 'query' } },
            },
          },
        },
      },
    });
    const gql = await headHost.runtimeFor(graphqlTarget).run('search', { query: 'hello' });
    expect(gql.ok).toBe(false);
    expect(blockedFetch).not.toHaveBeenCalled();
    host.dispose();
    headHost.dispose();
  });

  it('counts a POST body against the job byte budget before I/O', async () => {
    const fetchImpl = vi.fn<() => Promise<Response>>(
      async () => new Response(SEARCH_BODY, { status: 200 }),
    );
    const host = hostFor(() => loopbackWorker(), {
      surface: 'desktop',
      providerBudget: { requests: 10, responseBytes: 5, windowMs: 60_000 },
      fetchFor: () => fetchImpl as unknown as RecipeProviderFetch,
    });
    const target = await transportInstallation(POST_JSON);
    const result = await host.runtimeFor(target).run('search', { query: 'hello' });
    expect(result.ok).toBe(false);
    expect(fetchImpl).not.toHaveBeenCalled();
    host.dispose();
  });

  it('runs a declared HEAD on desktop and charges response headers against the byte budget', async () => {
    const calls: RequestInit[] = [];
    const host = hostFor(() => loopbackWorker(), {
      surface: 'desktop',
      fetchFor: (_providerId, onFinalUrl) =>
        (async (input: RequestInfo | URL, init?: RequestInit) => {
          onFinalUrl(String(input));
          calls.push(init ?? {});
          return new Response(null, {
            status: 200,
            headers: { 'content-type': 'application/json' },
          });
        }) as RecipeProviderFetch,
    });
    const target = await transportInstallation(HEAD_JSON);
    const result = await host.runtimeFor(target).run('search', { query: 'x' });
    expect(result.ok).toBe(true);
    expect(calls[0]).toMatchObject({ method: 'HEAD' });
    host.dispose();

    const tinyBudget = hostFor(() => loopbackWorker(), {
      surface: 'desktop',
      providerBudget: { requests: 10, responseBytes: 2, windowMs: 60_000 },
      fetchFor: (_providerId, onFinalUrl) =>
        (async (input: RequestInfo | URL) => {
          onFinalUrl(String(input));
          return new Response(null, {
            status: 200,
            headers: { 'content-type': 'application/json' },
          });
        }) as RecipeProviderFetch,
    });
    const denied = await tinyBudget.runtimeFor(target).run('search', { query: 'x' });
    expect(denied.ok).toBe(false);
    tinyBudget.dispose();
  });
});

describe('pages re-resolve charges the shared provider budget', () => {
  const PAGES_RECIPE = {
    schemaVersion: 1,
    id: 'host-pages-refresh',
    name: 'Host pages fixture',
    version: '1.0.0',
    source: 'https://example.com',
    domains: ['api.example.com'],
    languages: ['en'],
    contentFlags: { nsfw: false, suggestive: false, violence: false },
    capabilities: ['pages'],
    operations: {
      pages: {
        response: 'json',
        request: {
          method: 'GET',
          url: 'https://api.example.com/at-home/{chapterId}',
          params: { chapterId: { type: 'string', minLength: 1, maxLength: 128 } },
        },
        items: 'json.chapter.data[]',
        context: { baseUrl: 'json.baseUrl', hash: 'json.chapter.hash' },
        map: {
          imageUrl: {
            template: '{baseUrl}/data/{hash}/{item}',
            transform: 'absolute-url',
          },
        },
      },
    },
  } as const;

  async function pagesInstallation() {
    const parsed = validateRecipeDocument(PAGES_RECIPE);
    if (!parsed.ok) throw new Error(parsed.error.message);
    return {
      providerId: parsed.value.id,
      recipe: parsed.value,
      digest: await recipeDocumentDigest(parsed.value),
      revision: 1,
    };
  }

  it('Given a rolling request budget of one, When a pages refresh runs after the first resolve, Then it is refused typed without I/O', async () => {
    const fetchImpl = vi.fn<(input: RequestInfo | URL, init?: RequestInit) => Promise<Response>>(
      async (input) => {
        expect(String(input)).toContain('/at-home/chapter-1');
        return new Response(
          JSON.stringify({
            baseUrl: 'https://api.example.com',
            chapter: { hash: 'h', data: ['0.jpg'] },
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      },
    );
    const host = createRecipeRuntimeHost({
      createWorker: () => {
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
          post: (message: RecipeRpcHostMessage) => deliver(workerListeners, message),
          subscribe: (handler: (message: unknown) => void) => {
            hostListeners.add(handler);
            return () => hostListeners.delete(handler);
          },
          terminate: () => runtime.dispose(),
        } satisfies RecipeWorkerTransport;
      },
      fetchFor: (_providerId, onFinalUrl) =>
        (async (input: RequestInfo | URL) => {
          onFinalUrl(String(input));
          return fetchImpl(input);
        }) as RecipeProviderFetch,
      gateFor: () => gate() as never,
      providerBudget: { requests: 1, responseBytes: 1_000_000, windowMs: 60_000 },
      idleTimeoutMs: 0,
      loadTimeoutMs: 500,
      jobTimeoutMs: 2_000,
      requestTimeoutMs: 1_000,
    });
    const runtime = host.runtimeFor(await pagesInstallation());
    const initial = await runtime.run('pages', { chapterId: 'chapter-1' });
    expect(initial).toMatchObject({
      ok: true,
      value: [
        {
          index: 0,
          imageUrl: 'https://api.example.com/data/h/0.jpg',
        },
      ],
    });
    const refresh = await runtime.run('pages', { chapterId: 'chapter-1' });
    expect(refresh).toMatchObject({
      ok: false,
      error: { code: RECIPE_ERROR_CODES.budgetLimit },
    });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    host.dispose();
  });

  it('preserves unrelated queued jobs when the active job is cancelled', async () => {
    let created = 0;
    let firstStarted!: () => void;
    const activeStarted = new Promise<void>((resolve) => {
      firstStarted = resolve;
    });
    const host = hostFor(() => {
      created += 1;
      const gen = created;
      return scriptedWorker((message, post) => {
        respondLoaded(message, post);
        if (message.kind === 'run') {
          if (gen === 1) {
            firstStarted();
            // Intentionally stays pending until cancelled.
            return;
          }
          respondResult(message, post, {
            ok: true,
            value: { items: [{ id: 'm1', title: 'Queued Survived' }], hasMore: false },
          });
        }
      }).transport;
    });
    const target = await installation();
    const runtime = host.runtimeFor(target);
    const controller = new AbortController();

    const active = runtime.run('search', { query: 'first' }, { signal: controller.signal });
    const queued = runtime.run('search', { query: 'second' });
    await activeStarted;

    controller.abort();

    await expect(active).resolves.toMatchObject({
      ok: false,
      error: { code: RECIPE_ERROR_CODES.rpcCancelled },
    });
    await expect(queued).resolves.toMatchObject({
      ok: true,
      value: { items: [{ id: 'm1', title: 'Queued Survived' }] },
    });
    expect(created).toBe(2);
    host.dispose();
  });

  it('runs multiple jobs concurrently when maxConcurrentJobs > 1 and isolates single-job cancellation', async () => {
    let created = 0;
    const runs = new Map<string, () => void>();
    const host = createRecipeRuntimeHost({
      createWorker: () => {
        created += 1;
        return scriptedWorker((message, post) => {
          respondLoaded(message, post);
          if (message.kind === 'run') {
            runs.set(String(message.payload.params['query']), () =>
              respondResult(message, post, {
                ok: true,
                value: { items: [{ id: String(message.payload.params['query']) }], hasMore: false },
              }),
            );
          }
        }).transport;
      },
      fetchFor: () =>
        (async () => new Response(SEARCH_BODY, { status: 200 })) as RecipeProviderFetch,
      gateFor: () => gate() as never,
      maxConcurrentJobs: 3,
      idleTimeoutMs: 0,
      loadTimeoutMs: 500,
      jobTimeoutMs: 2_000,
      requestTimeoutMs: 1_000,
    });
    const target = await installation();
    const runtime = host.runtimeFor(target);
    const controller = new AbortController();

    const first = runtime.run('search', { query: 'a' }, { signal: controller.signal });
    const second = runtime.run('search', { query: 'b' });
    await vi.waitFor(() => expect(runs.size).toBe(2));

    controller.abort();
    await expect(first).resolves.toMatchObject({
      ok: false,
      error: { code: RECIPE_ERROR_CODES.rpcCancelled },
    });

    runs.get('b')?.();
    await expect(second).resolves.toMatchObject({
      ok: true,
      value: { items: [{ id: 'b' }] },
    });
    expect(created).toBe(1);
    host.dispose();
  });

  it('caches clientFilter static catalog searches in the worker across repeated queries and pagination', async () => {
    let clock = 5_000_000;
    const clientFilterRecipeJson = {
      schemaVersion: 2,
      id: 'olympus-worker',
      name: 'Olympus Worker Fixture',
      version: '1.0.0',
      source: 'https://olympus.example',
      domains: ['api.olympus.example'],
      languages: ['es'],
      contentFlags: { nsfw: false, suggestive: false, violence: false },
      capabilities: ['search'],
      operations: {
        search: {
          response: 'json',
          request: {
            method: 'GET',
            url: 'https://api.olympus.example/api/series',
          },
          clientFilter: {
            fields: ['title', 'altTitles'],
            match: 'tokens',
            cacheTtlMs: 300_000,
          },
          items: 'json.data[]',
          map: {
            mangaId: 'slug',
            title: 'name',
            altTitles: 'alts[]',
          },
        },
      },
    } as const;
    const parsed = validateRecipeDocument(clientFilterRecipeJson);
    if (!parsed.ok) throw new Error(parsed.error.message);
    const digest = await recipeDocumentDigest(parsed.value);

    const fetchedUrls: string[] = [];
    const catalogPayload = () =>
      JSON.stringify({
        data: [
          { slug: 'solo-leveling', name: 'Solo Leveling', alts: ['Na Honjaman Level Up'] },
          { slug: 'solo-ragnarok', name: 'Solo Leveling: Ragnarok', alts: ['Ragnarok'] },
          { slug: 'accion-total', name: 'Acción Total', alts: ['Total Action'] },
        ],
      });

    const createClockedLoopbackWorker = (): RecipeWorkerTransport => {
      const workerListeners = new Set<(message: unknown) => void>();
      const hostListeners = new Set<(message: unknown) => void>();
      const deliver = (listeners: Set<(message: unknown) => void>, message: unknown): void => {
        void Promise.resolve().then(() => {
          for (const listener of listeners) listener(message);
        });
      };
      const runtime = createRecipeWorkerRuntime({
        engineVersion: String(RECIPE_ENGINE_VERSION),
        now: () => clock,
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
    };

    const host = createRecipeRuntimeHost({
      createWorker: createClockedLoopbackWorker,
      fetchFor: () =>
        (async (input) => {
          fetchedUrls.push(String(input));
          return new Response(catalogPayload(), { status: 200 });
        }) as RecipeProviderFetch,
      gateFor: () => gate() as never,
      now: () => clock,
      idleTimeoutMs: 0,
      loadTimeoutMs: 500,
      jobTimeoutMs: 2_000,
      requestTimeoutMs: 1_000,
    });
    const runtime = host.runtimeFor({
      providerId: 'olympus-worker',
      recipe: parsed.value,
      digest,
      revision: 1,
    });
    const provider = createRecipeProvider(parsed.value, {
      manifest: {
        id: 'olympus-worker',
        name: 'Olympus Worker Fixture',
        version: '1.0.0',
        minAppVersion: '0.1.0',
        sourceUrl: 'https://olympus.example',
        languages: ['es'],
        domains: ['api.olympus.example'],
        capabilities: {
          discovery: { search: true },
        },
        contentFlags: { nsfw: false, suggestive: false, violence: false },
      },
      digest,
      runtime,
    });
    const ctx = {
      manifest: provider.manifest,
      providerId: 'olympus-worker',
    };

    const first = await provider.search!(ctx, { query: 'accion' });
    expect(first).toEqual({
      items: [{ providerMangaId: 'accion-total', title: 'Acción Total' }],
      hasMore: false,
    });

    const page1 = await provider.search!(ctx, { query: 'solo', page: 1, limit: 1 });
    expect(page1).toEqual({
      items: [{ providerMangaId: 'solo-leveling', title: 'Solo Leveling' }],
      hasMore: true,
    });

    const page2 = await provider.search!(ctx, { query: 'solo', page: 2, limit: 1 });
    expect(page2).toEqual({
      items: [{ providerMangaId: 'solo-ragnarok', title: 'Solo Leveling: Ragnarok' }],
      hasMore: false,
    });

    const altMatch = await provider.search!(ctx, { query: 'honjaman' });
    expect(altMatch).toEqual({
      items: [{ providerMangaId: 'solo-leveling', title: 'Solo Leveling' }],
      hasMore: false,
    });

    // Four distinct searches and local pagination hit upstream ONLY ONCE while cache is warm!
    expect(fetchedUrls).toEqual(['https://api.olympus.example/api/series']);

    // Advance past 5-minute TTL: next search re-fetches upstream once
    clock += 300_001;
    const afterExpiry = await provider.search!(ctx, { query: 'accion' });
    expect(afterExpiry.items.map((item) => item.providerMangaId)).toEqual(['accion-total']);
    expect(fetchedUrls).toHaveLength(2);

    host.dispose();
  });
});

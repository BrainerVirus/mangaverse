import { describe, expect, it, vi } from 'vitest';
import { validateRecipeDocument, type Recipe } from '@app/extensions-sdk';
import {
  createRecipeRpcJobMessage,
  createRecipeWorkerRuntime,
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
  type RecipeWorkerTransport,
} from './recipe-runtime-host.js';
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
            url: 'https://api.example.com/search?q=x',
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
            url: 'https://api.example.com/search?q=x',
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
            url: 'https://api.example.com/search?q=x',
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
});

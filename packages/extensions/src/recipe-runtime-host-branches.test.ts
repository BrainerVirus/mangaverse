import { describe, expect, it, vi } from 'vitest';
import {
  createRecipeRpcJobMessage,
  createRecipeWorkerRuntime,
  recipeDocumentDigest,
  RECIPE_ERROR_CODES,
  RECIPE_ENGINE_VERSION,
  type RecipeRpcHostMessage,
  type RecipeRpcJobFields,
  type RecipeRpcMessage,
  type RecipeRpcWorkerMessage,
} from '@app/extensions-sdk';
import { validateRecipeDocument } from '@app/extensions-sdk';

import {
  createRecipeRuntimeHost,
  type RecipeProviderFetch,
  type RecipeWorkerTransport,
} from './recipe-runtime-host.js';

const RECIPE_JSON = {
  schemaVersion: 1,
  id: 'host-branch',
  name: 'Host branch fixture',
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

const V2_SEARCH_JSON = {
  schemaVersion: 2,
  id: 'host-v2-branch',
  name: 'Host v2 branch',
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
        url: 'https://api.example.com/search?q={query}',
        params: { query: { type: 'string', required: false, default: '' } },
      },
      items: 'json.data[]',
      map: { mangaId: 'id', title: 'title' },
    },
  },
} as const;

const SEARCH_BODY = JSON.stringify({ data: [{ id: 'm1', title: 'First' }] });

async function installation(
  providerId = 'host-branch',
  recipeJson: unknown = RECIPE_JSON,
  revision = 1,
) {
  const document = { ...(recipeJson as Record<string, unknown>), id: providerId };
  const parsed = validateRecipeDocument(document);
  if (!parsed.ok) throw new Error(parsed.error.message);
  return {
    providerId,
    recipe: parsed.value,
    digest: await recipeDocumentDigest(parsed.value),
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

function gate() {
  return {
    acquire: vi.fn<() => Promise<void>>(async () => undefined),
    noteResponse: vi.fn<() => undefined>(() => undefined),
    blockedUntilMs: () => undefined,
    remainingWaitMs: () => 0,
  };
}

function loopbackWorker() {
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
  let terminated = false;
  return {
    transport: {
      post: (message: RecipeRpcHostMessage) => deliver(workerListeners, message),
      subscribe: (handler: (message: unknown) => void) => {
        hostListeners.add(handler);
        return () => hostListeners.delete(handler);
      },
      terminate: () => {
        terminated = true;
        runtime.dispose();
      },
    } satisfies RecipeWorkerTransport,
    terminated: () => terminated,
  };
}

interface ScriptedWorker {
  readonly transport: RecipeWorkerTransport;
  readonly terminated: () => boolean;
  readonly messages: readonly RecipeRpcHostMessage[];
  readonly listener: () => ((message: unknown) => void) | undefined;
}

function scriptedWorker(
  onMessage: (message: RecipeRpcHostMessage, post: (reply: RecipeRpcWorkerMessage) => void) => void,
  options: { readonly keepListenerOnTerminate?: boolean } = {},
): ScriptedWorker {
  const listeners = new Set<(message: unknown) => void>();
  const messages: RecipeRpcHostMessage[] = [];
  let terminated = false;
  const transport: RecipeWorkerTransport = {
    post: (message) => {
      messages.push(message);
      onMessage(message, (reply) => {
        for (const listener of [...listeners]) listener(reply);
      });
    },
    subscribe: (handler) => {
      listeners.add(handler);
      return () => {
        if (options.keepListenerOnTerminate !== true) listeners.delete(handler);
      };
    },
    terminate: () => {
      terminated = true;
      if (options.keepListenerOnTerminate !== true) listeners.clear();
    },
  };
  return {
    transport,
    terminated: () => terminated,
    messages,
    listener: () => [...listeners][0],
  };
}

function respondLoaded(
  message: RecipeRpcHostMessage,
  post: (reply: RecipeRpcWorkerMessage) => void,
  engineVersion = String(RECIPE_ENGINE_VERSION),
): void {
  if (message.kind !== 'load') return;
  post(createRecipeRpcJobMessage('loaded', fieldsOf(message), { engineVersion }));
}

function respondResult(
  message: RecipeRpcHostMessage,
  post: (reply: RecipeRpcWorkerMessage) => void,
  outcome:
    | { readonly ok: true; readonly value: unknown }
    | { readonly ok: false; readonly error: { readonly code: string; readonly message: string } },
): void {
  post(createRecipeRpcJobMessage('result', fieldsOf(message), { outcome }));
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
    readonly loadTimeoutMs?: number;
    readonly idleTimeoutMs?: number;
    readonly maxWorkers?: number;
    readonly providerBudget?: {
      readonly requests: number;
      readonly responseBytes: number;
      readonly windowMs: number;
    };
    readonly now?: () => number;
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
    ...(options.maxWorkers !== undefined ? { maxWorkers: options.maxWorkers } : {}),
    idleTimeoutMs: options.idleTimeoutMs ?? 0,
    loadTimeoutMs: options.loadTimeoutMs ?? 500,
    jobTimeoutMs: options.jobTimeoutMs ?? 2_000,
    requestTimeoutMs: 1_000,
  });
}

function flush(ms = 0): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitUntil(predicate: () => boolean, timeoutMs = 500): Promise<void> {
  const started = Date.now();
  while (!predicate()) {
    if (Date.now() - started > timeoutMs) throw new Error('waitUntil timed out');
    await flush(1);
  }
}

describe('recipe runtime host branch behavior', () => {
  it('handles a streamless no-content response and ages out fully expired provider spend', async () => {
    const fetchImpl = vi.fn<() => Promise<Response>>(
      async () => new Response(null, { status: 204 }),
    );
    const host = hostFor(() => loopbackWorker().transport, {
      fetchFor: () => fetchImpl as unknown as RecipeProviderFetch,
    });
    const target = await installation();
    const result = await host.runtimeFor(target).run('search', { query: '' });
    expect(result.ok).toBe(false);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    host.dispose();

    const clock = { value: 0 };
    const fetches = vi.fn<() => Promise<Response>>(
      async () => new Response(SEARCH_BODY, { status: 200 }),
    );
    const host2 = hostFor(() => loopbackWorker().transport, {
      now: () => clock.value,
      providerBudget: { requests: 1, responseBytes: 1_000_000, windowMs: 100 },
      fetchFor: (_pid, onFinalUrl) =>
        ((input: RequestInfo | URL) => {
          void fetches();
          onFinalUrl(String(input));
          return Promise.resolve(new Response(SEARCH_BODY, { status: 200 }));
        }) as RecipeProviderFetch,
    });
    const target2 = await installation('host-branch-2');
    expect((await host2.runtimeFor(target2).run('search', { query: '' })).ok).toBe(true);
    clock.value = 101;
    expect((await host2.runtimeFor(target2).run('search', { query: '' })).ok).toBe(true);
    expect(fetches).toHaveBeenCalledTimes(2);
    host2.dispose();
  });

  it('fails a digest mismatch and a load timeout, and cleans up when disposed before load', async () => {
    let created = 0;
    const worker = scriptedWorker((message, post) => respondLoaded(message, post));
    const host = hostFor(() => {
      created += 1;
      return worker.transport;
    });
    const target = await installation();
    const mismatched = { ...target, digest: 'wrong-digest' };
    const result = await host.runtimeFor(mismatched).run('search', { query: '' });
    expect(result).toMatchObject({
      ok: false,
      error: { code: RECIPE_ERROR_CODES.rpcDigestMismatch },
    });
    expect(worker.terminated()).toBe(true);
    expect(created).toBe(1);
    host.dispose();

    let loadCreated = 0;
    const silent = scriptedWorker(() => {
      /* never answers load */
    });
    const host2 = hostFor(
      () => {
        loadCreated += 1;
        return silent.transport;
      },
      { loadTimeoutMs: 10 },
    );
    const timedOut = await host2.runtimeFor(target).run('search', { query: '' });
    expect(timedOut).toMatchObject({
      ok: false,
      error: { code: RECIPE_ERROR_CODES.rpcLoadFailed },
    });
    expect(loadCreated).toBe(1);
    host2.dispose();

    let disposedCreated = 0;
    const host3 = hostFor(() => {
      disposedCreated += 1;
      return loopbackWorker().transport;
    });
    const runtime3 = host3.runtimeFor(target);
    const pending = runtime3.run('search', { query: '' });
    await Promise.resolve();
    host3.dispose();
    await expect(pending).resolves.toMatchObject({
      ok: false,
      error: { code: RECIPE_ERROR_CODES.rpcCancelled },
    });
    expect(disposedCreated).toBeLessThanOrEqual(1);
  });

  it('evicts idle workers over capacity and clears idle timers on revoke', async () => {
    const workers: Array<{ terminated: () => boolean }> = [];
    const host = hostFor(
      () => {
        const worker = loopbackWorker();
        workers.push(worker);
        return worker.transport;
      },
      { maxWorkers: 1 },
    );
    const first = await installation('cap-one');
    const second = await installation('cap-two');
    expect((await host.runtimeFor(first).run('search', { query: '' })).ok).toBe(true);
    expect(workers).toHaveLength(1);
    expect(workers[0]?.terminated()).toBe(false);
    expect((await host.runtimeFor(second).run('search', { query: '' })).ok).toBe(true);
    expect(workers).toHaveLength(2);
    expect(workers[0]?.terminated()).toBe(true);
    expect(workers[1]?.terminated()).toBe(false);
    host.dispose();

    const idleWorker = loopbackWorker();
    const host2 = hostFor(() => idleWorker.transport, { idleTimeoutMs: 30 });
    const target = await installation('idle-one');
    const runtime = host2.runtimeFor(target);
    expect((await runtime.run('search', { query: '' })).ok).toBe(true);
    host2.revoke('idle-one');
    expect(idleWorker.terminated()).toBe(true);
    host2.dispose();
  });

  it('terminates an idle worker on its timer and reuses the worker when a job arrives first', async () => {
    let created = 0;
    const workers: Array<{ terminated: () => boolean }> = [];
    const host = hostFor(
      () => {
        created += 1;
        const worker = loopbackWorker();
        workers.push(worker);
        return worker.transport;
      },
      { idleTimeoutMs: 15 },
    );
    const target = await installation('idle-timer');
    const runtime = host.runtimeFor(target);
    expect((await runtime.run('search', { query: '' })).ok).toBe(true);
    expect((await runtime.run('search', { query: '' })).ok).toBe(true);
    expect(created).toBe(1);
    await flush(30);
    expect(workers[0]?.terminated()).toBe(true);
    host.dispose();
  });

  it('rejects active and queued jobs when the active job times out', async () => {
    let release: (() => void) | undefined;
    const worker = scriptedWorker((message, post) => {
      respondLoaded(message, post);
      if (message.kind === 'run') {
        release = () => respondResult(message, post, { ok: true, value: { items: [] } });
      }
    });
    const host = hostFor(() => worker.transport, { jobTimeoutMs: 15 });
    const target = await installation('timeout-queue');
    const runtime = host.runtimeFor(target);
    const active = runtime.run('search', { query: '' });
    await waitUntil(() => release !== undefined);
    const queued = runtime.run('search', { query: '' });
    await expect(active).resolves.toMatchObject({
      ok: false,
      error: { code: RECIPE_ERROR_CODES.rpcTimeout },
    });
    await expect(queued).resolves.toMatchObject({
      ok: false,
      error: { code: RECIPE_ERROR_CODES.rpcTimeout },
    });
    release?.();
    host.dispose();
  });

  it('denies duplicate request ids and stale requests/results with typed host refusals', async () => {
    const fetchImpl = vi.fn<() => Promise<Response>>(
      async () => new Response(SEARCH_BODY, { status: 200 }),
    );
    const duplicate = scriptedWorker((message, post) => {
      respondLoaded(message, post);
      if (message.kind === 'run') {
        const reply = createRecipeRpcJobMessage('request', fieldsOf(message), {
          requestId: 'req-dup',
          url: 'https://api.example.com/search/x',
          method: 'GET',
          timeoutMs: 1_000,
        });
        post(reply);
        post(reply);
      }
      if (message.kind === 'response' && !message.payload.outcome.ok) {
        respondResult(message, post, { ok: false, error: message.payload.outcome.error });
      }
    });
    const host = hostFor(() => duplicate.transport, {
      fetchFor: () => fetchImpl as unknown as RecipeProviderFetch,
    });
    const target = await installation('dup-request');
    const duplicateResult = await host.runtimeFor(target).run('search', { query: '' });
    expect(duplicateResult).toMatchObject({
      ok: false,
      error: { code: RECIPE_ERROR_CODES.rpcProtocol },
    });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    host.dispose();

    let authCalls = 0;
    const staleRequestWorker = scriptedWorker((message, post) => {
      respondLoaded(message, post);
      if (message.kind === 'run') {
        post(
          createRecipeRpcJobMessage('request', fieldsOf(message), {
            requestId: 'req-stale',
            url: 'https://api.example.com/search/x',
            method: 'GET',
            timeoutMs: 1_000,
          }),
        );
      }
      if (message.kind === 'response' && !message.payload.outcome.ok) {
        respondResult(message, post, { ok: false, error: message.payload.outcome.error });
      }
    });
    const fetchStale = vi.fn<() => Promise<Response>>(
      async () => new Response(SEARCH_BODY, { status: 200 }),
    );
    const host2 = hostFor(() => staleRequestWorker.transport, {
      isAuthorized: () => ++authCalls <= 2,
      fetchFor: () => fetchStale as unknown as RecipeProviderFetch,
    });
    const staleResult = await host2.runtimeFor(target).run('search', { query: '' });
    expect(staleResult).toMatchObject({
      ok: false,
      error: { code: RECIPE_ERROR_CODES.rpcStale },
    });
    expect(fetchStale).not.toHaveBeenCalled();
    host2.dispose();

    let afterFetchAuth = 0;
    const staleAfterFetch = scriptedWorker((message, post) => {
      respondLoaded(message, post);
      if (message.kind === 'run') {
        post(
          createRecipeRpcJobMessage('request', fieldsOf(message), {
            requestId: 'req-after',
            url: 'https://api.example.com/search/x',
            method: 'GET',
            timeoutMs: 1_000,
          }),
        );
      }
      if (message.kind === 'response' && !message.payload.outcome.ok) {
        respondResult(message, post, { ok: false, error: message.payload.outcome.error });
      }
    });
    const host3 = hostFor(() => staleAfterFetch.transport, {
      isAuthorized: () => ++afterFetchAuth <= 3,
    });
    const afterResult = await host3.runtimeFor(target).run('search', { query: '' });
    expect(afterResult).toMatchObject({
      ok: false,
      error: { code: RECIPE_ERROR_CODES.rpcStale },
    });
    host3.dispose();
  });

  it('drops a fetch result after the worker was revoked and rejects a stale loaded message', async () => {
    let resolveFetch: ((response: Response) => void) | undefined;
    const worker = scriptedWorker((message, post) => {
      respondLoaded(message, post);
      if (message.kind === 'run') {
        post(
          createRecipeRpcJobMessage('request', fieldsOf(message), {
            requestId: 'req-gone',
            url: 'https://api.example.com/search/x',
            method: 'GET',
            timeoutMs: 1_000,
          }),
        );
      }
    });
    const host = hostFor(() => worker.transport, {
      fetchFor: () =>
        (async () =>
          new Promise<Response>((resolve) => {
            resolveFetch = resolve;
          })) as RecipeProviderFetch,
    });
    const target = await installation('revoked-fetch');
    const runtime = host.runtimeFor(target);
    const pending = runtime.run('search', { query: '' });
    await waitUntil(() => resolveFetch !== undefined);
    host.revoke('revoked-fetch');
    resolveFetch?.(new Response(SEARCH_BODY, { status: 200 }));
    await expect(pending).resolves.toMatchObject({
      ok: false,
      error: { code: RECIPE_ERROR_CODES.rpcStale },
    });
    await flush(0);
    host.dispose();

    let authCalls = 0;
    const staleWorker = scriptedWorker((message, post) => respondLoaded(message, post));
    const host2 = hostFor(() => staleWorker.transport, {
      isAuthorized: () => ++authCalls <= 2,
    });
    const stale = await host2.runtimeFor(target).run('search', { query: '' });
    expect(stale).toMatchObject({ ok: false, error: { code: RECIPE_ERROR_CODES.rpcStale } });
    host2.dispose();
  });

  it('refuses a worker with a different engine version on hello and loaded', async () => {
    const hello = scriptedWorker((message, post) => {
      if (message.kind === 'load') {
        post({
          rpcVersion: 1,
          kind: 'hello',
          engineVersion: '0',
          workerBuild: 'other',
        });
      }
    });
    const host = hostFor(() => hello.transport);
    const target = await installation('wrong-hello');
    const helloResult = await host.runtimeFor(target).run('search', { query: '' });
    expect(helloResult).toMatchObject({
      ok: false,
      error: { code: RECIPE_ERROR_CODES.rpcProtocol },
    });
    host.dispose();

    const loaded = scriptedWorker((message, post) => respondLoaded(message, post, '0'));
    const host2 = hostFor(() => loaded.transport);
    const loadedResult = await host2.runtimeFor(target).run('search', { query: '' });
    expect(loadedResult).toMatchObject({
      ok: false,
      error: { code: RECIPE_ERROR_CODES.rpcProtocol },
    });
    host2.dispose();
  });

  it('ignores a late result when no job is active and a stale generator message after revoke', async () => {
    const late = scriptedWorker((message, post) => {
      respondLoaded(message, post);
      if (message.kind === 'run') {
        respondResult(message, post, { ok: true, value: { items: [] } });
        respondResult(message, post, { ok: false, error: { code: 'late', message: 'late' } });
      }
    });
    const host = hostFor(() => late.transport);
    const target = await installation('late-result');
    const result = await host.runtimeFor(target).run('search', { query: '' });
    expect(result.ok).toBe(true);
    host.dispose();

    const staleListener = scriptedWorker(
      (message, post) => {
        respondLoaded(message, post);
        if (message.kind === 'run') {
          respondResult(message, post, { ok: true, value: { items: [] } });
        }
      },
      { keepListenerOnTerminate: true },
    );
    const host2 = hostFor(() => staleListener.transport);
    const runtime = host2.runtimeFor(target);
    expect((await runtime.run('search', { query: '' })).ok).toBe(true);
    host2.revoke(target.providerId);
    expect(() => staleListener.listener()?.({ invalid: true })).not.toThrow();
    host2.dispose();
  });

  it('rejects a queued job whose authorization changed and a reply after authorization was lost', async () => {
    let release: (() => void) | undefined;
    const worker = scriptedWorker((message, post) => {
      respondLoaded(message, post);
      if (message.kind === 'run') {
        release = () => respondResult(message, post, { ok: true, value: { items: [] } });
      }
    });
    let authCalls = 0;
    const host = hostFor(() => worker.transport, {
      isAuthorized: () => ++authCalls <= 5,
    });
    const target = await installation('queued-auth');
    const runtime = host.runtimeFor(target);
    const first = runtime.run('search', { query: '' });
    await waitUntil(() => release !== undefined);
    const second = runtime.run('search', { query: '' });
    release?.();
    await expect(first).resolves.toMatchObject({ ok: true });
    await expect(second).resolves.toMatchObject({
      ok: false,
      error: { code: RECIPE_ERROR_CODES.rpcStale },
    });
    host.dispose();
  });

  it('rejects v2 chapter continuations without a chapters operation and pre-aborted signals', async () => {
    let created = 0;
    const host = hostFor(() => {
      created += 1;
      return loopbackWorker().transport;
    });
    const v2 = await installation('v2-no-chapters', V2_SEARCH_JSON);
    const unsupported = await host
      .runtimeFor(v2)
      .run('chapters', { mangaId: 'm1' }, { continuation: 'rc2:token' });
    expect(unsupported).toMatchObject({
      ok: false,
      error: { code: RECIPE_ERROR_CODES.operationUnsupported },
    });

    const target = await installation('abort-signal');
    const controller = new AbortController();
    controller.abort();
    const aborted = await host
      .runtimeFor(target)
      .run('search', { query: '' }, { signal: controller.signal });
    expect(aborted).toMatchObject({
      ok: false,
      error: { code: RECIPE_ERROR_CODES.rpcCancelled },
    });
    expect(created).toBe(0);
    host.dispose();
  });

  it('handles abort after settlement, queued abort, and active abort with cancel message', async () => {
    const settledWorker = loopbackWorker();
    const host = hostFor(() => settledWorker.transport);
    const target = await installation('abort-settled');
    const settledController = new AbortController();
    const runtime = host.runtimeFor(target);
    expect(
      (await runtime.run('search', { query: '' }, { signal: settledController.signal })).ok,
    ).toBe(true);
    expect(() => settledController.abort()).not.toThrow();
    host.dispose();

    const releases: Array<() => void> = [];
    const deferred = scriptedWorker((message, post) => {
      respondLoaded(message, post);
      if (message.kind === 'run') {
        releases.push(() => respondResult(message, post, { ok: true, value: { items: [] } }));
      }
    });
    const host2 = hostFor(() => deferred.transport);
    const runtime2 = host2.runtimeFor(target);
    const first = runtime2.run('search', { query: '' });
    await waitUntil(() => releases.length > 0);
    const queuedController = new AbortController();
    const queued = runtime2.run('search', { query: '' }, { signal: queuedController.signal });
    queuedController.abort();
    await expect(queued).resolves.toMatchObject({
      ok: false,
      error: { code: RECIPE_ERROR_CODES.rpcCancelled },
    });
    releases[0]?.();
    await expect(first).resolves.toMatchObject({ ok: true });
    host2.dispose();

    const activeWorker = scriptedWorker((message, post) => {
      respondLoaded(message, post);
    });
    const host3 = hostFor(() => activeWorker.transport);
    const runtime3 = host3.runtimeFor(target);
    const activeController = new AbortController();
    const active = runtime3.run('search', { query: '' }, { signal: activeController.signal });
    await waitUntil(() => activeWorker.messages.some((message) => message.kind === 'run'));
    activeController.abort();
    await expect(active).resolves.toMatchObject({
      ok: false,
      error: { code: RECIPE_ERROR_CODES.rpcCancelled },
    });
    expect(
      activeWorker.messages.some(
        (message) => message.kind === 'cancel' && message.payload.reason === 'user',
      ),
    ).toBe(true);
    host3.dispose();
  });

  it('retains, revokes, and disposes active workers and queued jobs', async () => {
    let created = 0;
    const host = hostFor(() => {
      created += 1;
      return loopbackWorker().transport;
    });
    const target = await installation('retain-demo');
    const runOnce = async () => (await host.runtimeFor(target).run('search', { query: '' })).ok;
    expect(await runOnce()).toBe(true);
    host.retain([{ providerId: target.providerId, digest: target.digest }]);
    expect(await runOnce()).toBe(true);
    expect(created).toBe(1);
    host.retain([]);
    expect(await runOnce()).toBe(true);
    expect(created).toBe(2);
    host.revoke('other-provider');
    expect(await runOnce()).toBe(true);
    host.revoke(target.providerId);
    expect(await runOnce()).toBe(true);
    expect(created).toBe(3);
    host.dispose();

    const releases: Array<() => void> = [];
    const deferred = scriptedWorker((message, post) => {
      respondLoaded(message, post);
      if (message.kind === 'run') {
        releases.push(() => respondResult(message, post, { ok: true, value: { items: [] } }));
      }
    });
    const host2 = hostFor(() => deferred.transport);
    const runtime2 = host2.runtimeFor(target);
    const active = runtime2.run('search', { query: '' });
    await waitUntil(() => releases.length > 0);
    const queued = runtime2.run('search', { query: '' });
    host2.dispose();
    await expect(active).resolves.toMatchObject({
      ok: false,
      error: { code: RECIPE_ERROR_CODES.rpcCancelled },
    });
    await expect(queued).resolves.toMatchObject({
      ok: false,
      error: { code: RECIPE_ERROR_CODES.rpcCancelled },
    });
    expect(deferred.terminated()).toBe(true);
    releases[0]?.();
  });

  it('retains stale failures for active and queued jobs on retain removal', async () => {
    const releases: Array<() => void> = [];
    const deferred = scriptedWorker((message, post) => {
      respondLoaded(message, post);
      if (message.kind === 'run') {
        releases.push(() => respondResult(message, post, { ok: true, value: { items: [] } }));
      }
    });
    const host = hostFor(() => deferred.transport);
    const target = await installation('retain-active');
    const runtime = host.runtimeFor(target);
    const active = runtime.run('search', { query: '' });
    await waitUntil(() => releases.length > 0);
    const queued = runtime.run('search', { query: '' });
    host.retain([]);
    await expect(active).resolves.toMatchObject({
      ok: false,
      error: { code: RECIPE_ERROR_CODES.rpcStale },
    });
    await expect(queued).resolves.toMatchObject({
      ok: false,
      error: { code: RECIPE_ERROR_CODES.rpcStale },
    });
    host.dispose();
  });
});

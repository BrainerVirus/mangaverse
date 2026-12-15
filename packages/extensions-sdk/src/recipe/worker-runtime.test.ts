import { describe, expect, it, vi } from 'vitest';

import { recipeDocumentDigest } from './canonical';
import { RECIPE_ENGINE_VERSION } from './constants';
import { runRecipeOperation } from './engine';
import { RECIPE_ERROR_CODES } from './errors';
import { createStubRequest, loadJson, singleResponse } from './__tests__/support';
import {
  createRecipeRpcJobMessage,
  type RecipeRpcJobFields,
  type RecipeRpcJobMessage,
  type RecipeRpcMessage,
  type RecipeRpcWorkerMessage,
} from './rpc';
import { createRecipeWorkerRuntime, type RecipeWorkerRuntime } from './worker-runtime';

const RECIPE = {
  schemaVersion: 1,
  id: 'loop-recipe',
  name: 'Loop fixture',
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

type HostHandler = (message: RecipeRpcWorkerMessage) => void;

interface Loopback {
  readonly runtime: RecipeWorkerRuntime;
  readonly hostMessages: RecipeRpcWorkerMessage[];
  postToWorker(message: RecipeRpcMessage): void;
  onHostMessage(handler: HostHandler): () => void;
  dispose(): void;
}

function loopback(): Loopback {
  const workerListeners = new Set<HostHandler>();
  const hostListeners = new Set<HostHandler>();
  const deliver = (listeners: Set<HostHandler>, message: unknown): void => {
    void Promise.resolve().then(() => {
      for (const listener of listeners) listener(message as RecipeRpcWorkerMessage);
    });
  };
  const hostMessages: RecipeRpcWorkerMessage[] = [];
  const runtime = createRecipeWorkerRuntime({
    engineVersion: String(RECIPE_ENGINE_VERSION),
    port: {
      post: (message) => {
        hostMessages.push(message);
        deliver(hostListeners, message);
      },
      subscribe: (handler) => {
        const listener = handler as HostHandler;
        workerListeners.add(listener);
        return () => workerListeners.delete(listener);
      },
    },
  });
  return {
    runtime,
    hostMessages,
    postToWorker: (message) => deliver(workerListeners, message),
    onHostMessage: (handler) => {
      hostListeners.add(handler);
      return () => hostListeners.delete(handler);
    },
    dispose: () => runtime.dispose(),
  };
}

let runCounter = 0;

function fields(overrides: Partial<RecipeRpcJobFields> = {}): RecipeRpcJobFields {
  return {
    jobId: `job-${++runCounter}`,
    instanceGeneration: 1,
    providerId: 'loop-recipe',
    recipeDigest: '',
    operation: 'search',
    ...overrides,
  };
}

async function digestOf(recipe: unknown = RECIPE): Promise<string> {
  return recipeDocumentDigest(recipe);
}

/** Resolves the first worker message that matches, after `post` is called. */
function nextMessage(
  link: Loopback,
  match: (message: RecipeRpcWorkerMessage) => boolean,
): Promise<RecipeRpcWorkerMessage> {
  return new Promise((resolve) => {
    const unsubscribe = link.onHostMessage((message) => {
      if (!match(message)) return;
      unsubscribe();
      resolve(message);
    });
  });
}

async function load(
  link: Loopback,
  recipeDigest: string,
  operation: RecipeRpcJobFields['operation'] = 'search',
) {
  const loaded = nextMessage(
    link,
    (message) => message.kind === 'loaded' || message.kind === 'error',
  );
  link.postToWorker(
    createRecipeRpcJobMessage('load', fields({ recipeDigest, operation }), {
      recipe: RECIPE,
      engineVersion: String(RECIPE_ENGINE_VERSION),
    }),
  );
  return loaded;
}

function fieldsOf(message: RecipeRpcJobMessage): RecipeRpcJobFields {
  return {
    jobId: message.jobId,
    instanceGeneration: message.instanceGeneration,
    providerId: message.providerId,
    recipeDigest: message.recipeDigest,
    operation: message.operation,
  };
}

/** Answers every request from the worker with one recorded body. */
function serve(link: Loopback, body: string, status = 200): void {
  link.onHostMessage((message) => {
    if (message.kind !== 'request') return;
    link.postToWorker(
      createRecipeRpcJobMessage('response', fieldsOf(message), {
        requestId: message.payload.requestId,
        outcome: { ok: true, status, bodyText: body },
      }),
    );
  });
}

async function runSearch(
  link: Loopback,
  recipeDigest: string,
  query = '',
  operation: RecipeRpcJobFields['operation'] = 'search',
): Promise<RecipeRpcWorkerMessage> {
  const result = nextMessage(
    link,
    (message) => message.kind === 'result' || message.kind === 'error',
  );
  link.postToWorker(
    createRecipeRpcJobMessage('run', fields({ recipeDigest, operation }), { params: { query } }),
  );
  return result;
}

describe('recipe worker runtime', () => {
  it('returns the same normalized result as the direct engine for the same fixture', async () => {
    const link = loopback();
    const recipeDigest = await digestOf();
    serve(link, SEARCH_BODY);
    await load(link, recipeDigest);
    const workerResult = await runSearch(link, recipeDigest, 'first');

    const direct = await runRecipeOperation(
      RECIPE,
      'search',
      { query: 'first' },
      { request: createStubRequest(singleResponse(SEARCH_BODY)).request },
    );

    expect(workerResult).toMatchObject({
      kind: 'result',
      payload: { outcome: { ok: true, value: direct.ok ? direct.value : null } },
    });
    link.dispose();
  });

  it('loads a reviewed recipe and maps a search response', async () => {
    const link = loopback();
    const recipeDigest = await digestOf();
    serve(link, SEARCH_BODY);

    const loaded = await load(link, recipeDigest);
    expect(loaded.kind).toBe('loaded');
    const result = await runSearch(link, recipeDigest, 'first');
    expect(result.kind).toBe('result');
    if (result.kind !== 'result' || !result.payload.outcome.ok)
      throw new Error('expected a result');
    expect(result.payload.outcome.value).toEqual({
      items: [{ providerMangaId: 'm1', title: 'First' }],
    });
    const request = link.hostMessages.find((message) => message.kind === 'request');
    if (request?.kind !== 'request') throw new Error('expected a request');
    expect(request.payload.url).toBe('https://api.example.com/search?q=first');
    expect(request.payload.method).toBe('GET');
    link.dispose();
  });

  it('refuses a document whose digest changed after review', async () => {
    const link = loopback();
    const loaded = await load(link, 'b'.repeat(64));
    expect(loaded.kind).toBe('error');
    if (loaded.kind !== 'error') return;
    expect(loaded.payload.error.code).toBe(RECIPE_ERROR_CODES.rpcDigestMismatch);

    const result = await runSearch(link, 'b'.repeat(64));
    expect(result.kind).toBe('error');
    if (result.kind !== 'error') return;
    expect(result.payload.error.code).toBe(RECIPE_ERROR_CODES.rpcProtocol);
    link.dispose();
  });

  it('preserves a host policy refusal as a typed structural error', async () => {
    const link = loopback();
    const recipeDigest = await digestOf();
    link.onHostMessage((message) => {
      if (message.kind !== 'request') return;
      link.postToWorker(
        createRecipeRpcJobMessage('response', fieldsOf(message), {
          requestId: message.payload.requestId,
          outcome: {
            ok: false,
            error: {
              code: RECIPE_ERROR_CODES.rpcRequestDenied,
              message: 'The recipe requested an undeclared host.',
            },
          },
        }),
      );
    });
    await load(link, recipeDigest);
    const result = await runSearch(link, recipeDigest);
    expect(result.kind).toBe('result');
    if (result.kind !== 'result' || result.payload.outcome.ok) {
      throw new Error('expected a result error');
    }
    expect(result.payload.outcome.error.code).toBe(RECIPE_ERROR_CODES.rpcRequestDenied);
    link.dispose();
  });

  it('isolates one bad recipe from another runtime', async () => {
    const bad = loopback();
    const good = loopback();
    const recipeDigest = await digestOf();
    serve(bad, 'this is not json');
    serve(good, SEARCH_BODY);
    await Promise.all([load(bad, recipeDigest), load(good, recipeDigest)]);

    const [badResult, goodResult] = await Promise.all([
      runSearch(bad, recipeDigest),
      runSearch(good, recipeDigest),
    ]);
    expect(badResult).toMatchObject({
      kind: 'result',
      payload: { outcome: { ok: false, error: { code: RECIPE_ERROR_CODES.parseInvalid } } },
    });
    expect(goodResult).toMatchObject({
      kind: 'result',
      payload: {
        outcome: { ok: true, value: { items: [{ providerMangaId: 'm1' }] } },
      },
    });
    bad.dispose();
    good.dispose();
  });

  it('emits no result after cancel and keeps the runtime usable', async () => {
    const link = loopback();
    const recipeDigest = await digestOf();
    const pending: Extract<RecipeRpcWorkerMessage, { kind: 'request' }>[] = [];
    link.onHostMessage((message) => {
      if (message.kind === 'request') pending.push(message);
    });
    await load(link, recipeDigest);
    const resultPromise = runSearch(link, recipeDigest);
    while (pending.length === 0) await Promise.resolve();
    const request = pending[0];
    if (request === undefined) throw new Error('expected a request');

    link.postToWorker(createRecipeRpcJobMessage('cancel', fieldsOf(request), { reason: 'user' }));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(link.hostMessages.some((message) => message.kind === 'result')).toBe(false);

    serve(link, SEARCH_BODY);
    const later = await runSearch(link, recipeDigest, 'later');
    expect(later.kind).toBe('result');
    void resultPromise;
    link.dispose();
  });

  it('never calls ambient fetch', async () => {
    const link = loopback();
    const recipeDigest = await digestOf();
    serve(link, SEARCH_BODY);
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    await load(link, recipeDigest);
    await runSearch(link, recipeDigest);
    expect(fetchSpy).not.toHaveBeenCalled();
    fetchSpy.mockRestore();
    link.dispose();
  });

  it('returns a typed error for an operation the recipe does not declare', async () => {
    const link = loopback();
    const recipeDigest = await digestOf();
    await load(link, recipeDigest, 'pages');
    const result = await runSearch(link, recipeDigest, '', 'pages');
    expect(result.kind).toBe('result');
    if (result.kind !== 'result' || result.payload.outcome.ok) throw new Error('expected an error');
    expect(result.payload.outcome.error.code).toBe(RECIPE_ERROR_CODES.operationUnsupported);
    link.dispose();
  });

  it('pins the committed parity fixture: direct engine, worker loopback and golden agree', async () => {
    // The same JSON drives the Electron (packaged and unpackaged) and Chromium
    // worker parity suites; this test is its committed anchor in Node.
    const fixture = loadJson('./parity-fixture.json') as {
      recipe: Record<string, unknown> & { id: string };
      bodyText: string;
      golden: unknown;
    };
    const recipeDigest = await digestOf(fixture.recipe);
    expect(recipeDigest).toBe('17ae14c8b6374465dae729521b6da2b4679442bc5290f00a2ed1c24e155be71e');

    const direct = await runRecipeOperation(
      fixture.recipe,
      'search',
      { query: 'first' },
      { request: createStubRequest(singleResponse(fixture.bodyText)).request },
    );
    if (!direct.ok) throw new Error('the direct engine rejected the parity fixture');
    expect(direct.value).toEqual(fixture.golden);

    const link = loopback();
    serve(link, fixture.bodyText);
    const loaded = nextMessage(
      link,
      (message) => message.kind === 'loaded' || message.kind === 'error',
    );
    link.postToWorker(
      createRecipeRpcJobMessage('load', fields({ providerId: fixture.recipe.id, recipeDigest }), {
        recipe: fixture.recipe,
        engineVersion: String(RECIPE_ENGINE_VERSION),
      }),
    );
    expect((await loaded).kind).toBe('loaded');
    const worked = nextMessage(
      link,
      (message) => message.kind === 'result' || message.kind === 'error',
    );
    link.postToWorker(
      createRecipeRpcJobMessage('run', fields({ providerId: fixture.recipe.id, recipeDigest }), {
        params: { query: 'first' },
      }),
    );
    const workerResult = await worked;
    expect(workerResult.kind).toBe('result');
    if (workerResult.kind !== 'result' || !workerResult.payload.outcome.ok) {
      throw new Error('expected a worker result');
    }
    expect(workerResult.payload.outcome.value).toEqual(direct.value);
    expect(workerResult.payload.outcome.value).toEqual(fixture.golden);
    link.dispose();
  });

  it('refuses a run from a different worker generation', async () => {
    const link = loopback();
    const recipeDigest = await digestOf();
    await load(link, recipeDigest);
    const result = nextMessage(
      link,
      (message) => message.kind === 'error' || message.kind === 'result',
    );
    link.postToWorker(
      createRecipeRpcJobMessage('run', fields({ recipeDigest, instanceGeneration: 99 }), {
        params: {},
      }),
    );
    const message = await result;
    expect(message.kind).toBe('error');
    if (message.kind !== 'error') return;
    expect(message.payload.error.code).toBe(RECIPE_ERROR_CODES.rpcProtocol);
    link.dispose();
  });
});

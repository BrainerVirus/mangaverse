import { describe, expect, it } from 'vitest';

import { recipeDocumentDigest } from './canonical.js';
import { RECIPE_ENGINE_VERSION } from './constants.js';
import { RECIPE_ERROR_CODES } from './errors.js';
import {
  createRecipeRpcJobMessage,
  type RecipeRpcJobFields,
  type RecipeRpcJobMessage,
  type RecipeRpcMessage,
  type RecipeRpcWorkerMessage,
} from './rpc.js';
import { validateRecipeDocument } from './schema.js';
import { createRecipeWorkerRuntime, type RecipeWorkerRuntime } from './worker-runtime.js';
import type { RecipeRpcWorkerMessage as WorkerMessage } from './rpc.js';

type JsonObject = Record<string, unknown>;

const V1_RECIPE: JsonObject = {
  schemaVersion: 1,
  id: 'edge-recipe',
  name: 'Edge recipe',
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
};

const SEARCH_BODY = JSON.stringify({ data: [{ id: 'm1', title: 'First' }] });

interface Link {
  readonly runtime: RecipeWorkerRuntime;
  readonly messages: RecipeRpcWorkerMessage[];
  readonly closed: () => number;
  post(message: unknown): void;
  on(handler: (message: RecipeRpcWorkerMessage) => void): () => void;
}

function createLink(
  options: { engineVersion?: string; createRequestId?: () => string; maxLoaded?: number } = {},
): Link {
  const workerListeners = new Set<(message: unknown) => void>();
  const hostListeners = new Set<(message: RecipeRpcWorkerMessage) => void>();
  const messages: RecipeRpcWorkerMessage[] = [];
  let closes = 0;
  const deliver = (message: unknown): void => {
    void Promise.resolve().then(() => {
      for (const listener of workerListeners) listener(message);
    });
  };
  const runtime = createRecipeWorkerRuntime({
    ...(options.engineVersion !== undefined ? { engineVersion: options.engineVersion } : {}),
    ...(options.createRequestId !== undefined ? { createRequestId: options.createRequestId } : {}),
    ...(options.maxLoaded !== undefined ? { maxLoaded: options.maxLoaded } : {}),
    port: {
      post: (message) => {
        messages.push(message);
        void Promise.resolve().then(() => {
          for (const listener of hostListeners) listener(message);
        });
      },
      subscribe: (handler) => {
        workerListeners.add(handler);
        return () => workerListeners.delete(handler);
      },
      close: () => {
        closes += 1;
      },
    },
  });
  return {
    runtime,
    messages,
    closed: () => closes,
    post: (message) => deliver(message),
    on: (handler) => {
      hostListeners.add(handler);
      return () => hostListeners.delete(handler);
    },
  };
}

let counter = 0;
function fields(overrides: Partial<RecipeRpcJobFields> = {}): RecipeRpcJobFields {
  return {
    jobId: `edge-job-${++counter}`,
    instanceGeneration: 1,
    providerId: 'edge-recipe',
    recipeDigest: '',
    operation: 'search',
    ...overrides,
  };
}

function nextMessage(
  link: Link,
  match: (message: RecipeRpcWorkerMessage) => boolean,
): Promise<RecipeRpcWorkerMessage> {
  return new Promise((resolve) => {
    const unsubscribe = link.on((message) => {
      if (!match(message)) return;
      unsubscribe();
      resolve(message);
    });
  });
}

async function loadRecipe(
  link: Link,
  recipe: JsonObject = V1_RECIPE,
  options: { digest?: string; providerId?: string; engineVersion?: string } = {},
): Promise<RecipeRpcWorkerMessage> {
  const digest = options.digest ?? (await recipeDocumentDigest(recipe));
  const loaded = nextMessage(
    link,
    (message) => message.kind === 'loaded' || message.kind === 'error',
  );
  link.post(
    createRecipeRpcJobMessage(
      'load',
      fields({ recipeDigest: digest, providerId: options.providerId ?? String(recipe['id']) }),
      { recipe, engineVersion: options.engineVersion ?? String(RECIPE_ENGINE_VERSION) },
    ),
  );
  return loaded;
}

async function runRecipe(
  link: Link,
  digest: string,
  payload: object = { params: { query: 'x' } },
  overrides: Partial<RecipeRpcJobFields> = {},
): Promise<RecipeRpcWorkerMessage> {
  const done = nextMessage(
    link,
    (message) => message.kind === 'result' || message.kind === 'error',
  );
  link.post(
    createRecipeRpcJobMessage(
      'run',
      fields({ recipeDigest: digest, providerId: 'edge-recipe', ...overrides }),
      payload,
    ),
  );
  return done;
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

function v2SteppedRecipe(): JsonObject {
  return {
    schemaVersion: 2,
    id: 'edge-recipe',
    name: 'V2 stepped edge',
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
            headers: { accept: 'application/json' },
          },
          {
            method: 'POST',
            url: 'https://api.example.com/search',
            params: {},
            body: { kind: 'json', fields: { fixed: 'x' } },
          },
        ],
        items: 'json.data[]',
        map: { mangaId: 'id', title: 'title' },
      },
    },
  };
}

function v2ChaptersRecipe(): JsonObject {
  return {
    schemaVersion: 2,
    id: 'edge-recipe',
    name: 'V2 chapters edge',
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
          url: 'https://api.example.com/chapters/{mangaId}?page={page}&limit={limit}',
          params: {
            mangaId: { type: 'string' },
            page: { type: 'integer', min: 1, default: 1 },
            limit: { type: 'integer', min: 1, default: 20 },
          },
        },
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

describe('recipe worker runtime edge branches', () => {
  it('uses defaults for engine version and request ids and emits hello', async () => {
    const link = createLink();
    const hello = link.messages[0];
    expect(hello).toMatchObject({
      kind: 'hello',
      engineVersion: String(RECIPE_ENGINE_VERSION),
    });
    link.runtime.dispose();
    link.runtime.dispose();
    expect(link.closed()).toBe(1);
  });

  it('refuses load on version mismatch, invalid recipe and id mismatch', async () => {
    const link = createLink();
    const digest = await recipeDocumentDigest(V1_RECIPE);
    const version = await loadRecipe(link, V1_RECIPE, { digest, engineVersion: 'other' });
    expect(version).toMatchObject({
      kind: 'error',
      payload: { error: { code: RECIPE_ERROR_CODES.rpcVersionMismatch } },
    });
    const invalid = await loadRecipe(link, { ...V1_RECIPE, name: '' }, { digest });
    expect(invalid).toMatchObject({
      kind: 'error',
      payload: { error: { code: RECIPE_ERROR_CODES.invalid } },
    });
    const wrongId = await loadRecipe(link, V1_RECIPE, { digest, providerId: 'other-recipe' });
    expect(wrongId).toMatchObject({
      kind: 'error',
      payload: { error: { code: RECIPE_ERROR_CODES.rpcProtocol } },
    });
    link.runtime.dispose();
  });

  it('evicts old recipes, keeps reloaded keys and handles a zero cache', async () => {
    const second = { ...V1_RECIPE, id: 'edge-recipe-two' };
    const secondDigest = await recipeDocumentDigest(second);
    const link = createLink({ maxLoaded: 1 });
    const digest = await recipeDocumentDigest(V1_RECIPE);
    expect((await loadRecipe(link, V1_RECIPE)).kind).toBe('loaded');
    expect((await loadRecipe(link, V1_RECIPE)).kind).toBe('loaded');
    expect((await loadRecipe(link, second, { digest: secondDigest })).kind).toBe('loaded');

    const evicted = await runRecipe(
      link,
      digest,
      { params: { query: 'x' } },
      { providerId: 'edge-recipe' },
    );
    expect(evicted).toMatchObject({
      kind: 'error',
      payload: { error: { code: RECIPE_ERROR_CODES.rpcProtocol } },
    });
    link.runtime.dispose();

    const zero = createLink({ maxLoaded: 0 });
    expect((await loadRecipe(zero, V1_RECIPE, { digest })).kind).toBe('loaded');
    zero.runtime.dispose();
  });

  it('rejects a duplicate running job id and answers with a custom request id', async () => {
    const link = createLink({ createRequestId: () => 'fixed-request' });
    const digest = await recipeDocumentDigest(V1_RECIPE);
    await loadRecipe(link, V1_RECIPE, { digest });
    const pending = nextMessage(link, (message) => message.kind === 'request');
    const jobFields = fields({ recipeDigest: digest, providerId: 'edge-recipe' });
    link.post(createRecipeRpcJobMessage('run', jobFields, { params: { query: 'first' } }));
    const request = await pending;
    expect(request).toMatchObject({
      kind: 'request',
      payload: { requestId: 'fixed-request', method: 'GET' },
    });
    if (request.kind !== 'request') throw new Error('expected request');

    const duplicate = nextMessage(link, (message) => message.kind === 'error');
    link.post(createRecipeRpcJobMessage('run', jobFields, { params: { query: 'second' } }));
    expect(await duplicate).toMatchObject({
      kind: 'error',
      payload: { error: { code: RECIPE_ERROR_CODES.rpcProtocol } },
    });

    const second = nextMessage(
      link,
      (message) => message.kind === 'result' || message.kind === 'error',
    );
    const laterFields = fields({ recipeDigest: digest, providerId: 'edge-recipe' });
    const requestLaterPromise = nextMessage(
      link,
      (message) => message.kind === 'request' && message.jobId === laterFields.jobId,
    );
    link.post(createRecipeRpcJobMessage('run', laterFields, { params: { query: 'later' } }));
    const requestLater = await requestLaterPromise;
    if (requestLater.kind !== 'request') throw new Error('expected second request');
    link.post(
      createRecipeRpcJobMessage('response', fieldsOf(requestLater), {
        requestId: requestLater.payload.requestId,
        outcome: { ok: true, status: 200, bodyText: SEARCH_BODY },
      }),
    );
    expect((await second).kind).toBe('result');
    link.runtime.dispose();
  });

  it('ignores stale response tuples and unknown requests or jobs', async () => {
    const link = createLink();
    const digest = await recipeDocumentDigest(V1_RECIPE);
    await loadRecipe(link, V1_RECIPE, { digest });
    const requestPromise = nextMessage(link, (message) => message.kind === 'request');
    const jobFields = fields({ recipeDigest: digest, providerId: 'edge-recipe' });
    link.post(createRecipeRpcJobMessage('run', jobFields, { params: { query: 'x' } }));
    const request = await requestPromise;
    if (request.kind !== 'request') throw new Error('expected request');

    for (const mismatched of [
      { ...fieldsOf(request), operation: 'detail' as const },
      { ...fieldsOf(request), providerId: 'other-provider' },
      { ...fieldsOf(request), instanceGeneration: 9 },
      { ...fieldsOf(request), recipeDigest: 'f'.repeat(64) },
    ]) {
      link.post(
        createRecipeRpcJobMessage('response', mismatched, {
          requestId: request.payload.requestId,
          outcome: { ok: true, status: 200, bodyText: SEARCH_BODY },
        }),
      );
    }
    link.post(
      createRecipeRpcJobMessage('response', fieldsOf(request), {
        requestId: 'unknown-request',
        outcome: { ok: true, status: 200, bodyText: SEARCH_BODY },
      }),
    );
    link.post(
      createRecipeRpcJobMessage(
        'response',
        { ...fieldsOf(request), jobId: 'missing-job' },
        {
          requestId: request.payload.requestId,
          outcome: { ok: true, status: 200, bodyText: SEARCH_BODY },
        },
      ),
    );

    const result = nextMessage(
      link,
      (message) => message.kind === 'result' || message.kind === 'error',
    );
    link.post(
      createRecipeRpcJobMessage('response', fieldsOf(request), {
        requestId: request.payload.requestId,
        outcome: { ok: true, status: 200, bodyText: SEARCH_BODY },
      }),
    );
    expect((await result).kind).toBe('result');
    link.post(
      createRecipeRpcJobMessage(
        'cancel',
        { ...fieldsOf(request), jobId: 'missing-job' },
        {
          reason: 'user',
        },
      ),
    );
    link.post(
      createRecipeRpcJobMessage('response', fieldsOf(request), {
        requestId: request.payload.requestId,
        outcome: { ok: true, status: 200, bodyText: SEARCH_BODY },
      }),
    );
    await Promise.resolve();
    link.runtime.dispose();
  });

  it('runs v2 stepped operations with headers, body and step index over the RPC', async () => {
    const recipe = v2SteppedRecipe();
    const parsed = validateRecipeDocument(recipe);
    expect(parsed.ok).toBe(true);
    const digest = await recipeDocumentDigest(recipe);
    const link = createLink({
      createRequestId: (() => {
        let id = 0;
        return () => `step-req-${++id}`;
      })(),
    });
    link.on((message) => {
      if (message.kind !== 'request') return;
      link.post(
        createRecipeRpcJobMessage('response', fieldsOf(message), {
          requestId: message.payload.requestId,
          outcome: { ok: true, status: 200, bodyText: SEARCH_BODY },
        }),
      );
    });
    expect((await loadRecipe(link, recipe, { digest })).kind).toBe('loaded');
    const result = await runRecipe(link, digest, { params: { query: 'q' } });
    expect(result.kind).toBe('result');
    const requests = link.messages.filter(
      (message): message is Extract<WorkerMessage, { kind: 'request' }> =>
        message.kind === 'request',
    );
    expect(requests).toHaveLength(2);
    expect(requests[0]?.payload).toMatchObject({
      method: 'GET',
      headers: { accept: 'application/json' },
      timeoutMs: expect.any(Number),
    });
    expect(requests[1]?.payload).toMatchObject({
      method: 'POST',
      body: '{"fixed":"x"}',
      stepIndex: 1,
    });
    link.runtime.dispose();
  });

  it('runs v2 chapter feeds through the paged engine path', async () => {
    const recipe = v2ChaptersRecipe();
    const digest = await recipeDocumentDigest(recipe);
    const link = createLink();
    link.on((message) => {
      if (message.kind !== 'request') return;
      link.post(
        createRecipeRpcJobMessage('response', fieldsOf(message), {
          requestId: message.payload.requestId,
          outcome: {
            ok: true,
            status: 200,
            bodyText: JSON.stringify({
              total: 1,
              data: [{ id: 'c1', title: 'One', index: 1 }],
            }),
          },
        }),
      );
    });
    expect((await loadRecipe(link, recipe, { digest })).kind).toBe('loaded');
    const result = await runRecipe(
      link,
      digest,
      { params: { mangaId: 'm1' } },
      { operation: 'chapters' },
    );
    expect(result).toMatchObject({
      kind: 'result',
      payload: {
        outcome: {
          ok: true,
          value: { items: [{ id: 'c1', title: 'One', index: 1 }], complete: true },
        },
      },
    });
    link.runtime.dispose();
  });
});

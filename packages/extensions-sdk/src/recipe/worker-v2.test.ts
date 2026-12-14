import { describe, expect, it } from 'vitest';

import { recipeDocumentDigest } from './canonical.js';
import { RECIPE_ENGINE_VERSION } from './constants.js';
import { encodeChapterContinuation } from './paging.js';
import {
  createRecipeRpcJobMessage,
  type RecipeRpcJobFields,
  type RecipeRpcMessage,
  type RecipeRpcWorkerMessage,
} from './rpc.js';
import { createRecipeWorkerRuntime } from './worker-runtime.js';

type JsonObject = Record<string, unknown>;

function searchRecipe(schemaVersion: 1 | 2): JsonObject {
  return {
    schemaVersion,
    id: `loop-v${schemaVersion}`,
    name: 'Loop fixture',
    version: '1.0.0',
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
        ...(schemaVersion === 2 ? { language: { mode: 'one', queryParam: 'language' } } : {}),
        items: 'json.data[]',
        map: { mangaId: 'id', title: 'title' },
      },
    },
  };
}

function chaptersRecipe(): JsonObject {
  return {
    schemaVersion: 2,
    id: 'loop-chapters',
    name: 'Loop chapters',
    version: '1.0.0',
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
          url: 'https://api.example.com/chapters/{mangaId}',
          params: { mangaId: { type: 'string' } },
        },
        items: 'json.data[]',
        map: {
          chapterId: 'id',
          releaseId: 'id',
          language: 'language',
          title: 'title',
          index: 'index',
        },
      },
    },
  };
}

function pagedChaptersRecipe(): JsonObject {
  return {
    schemaVersion: 2,
    id: 'loop-paged-chapters',
    name: 'Loop paged chapters',
    version: '1.0.0',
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
            mangaId: { type: 'string', minLength: 1 },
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
  };
}

const SEARCH_BODY = JSON.stringify({ data: [{ id: 'm1', title: 'First' }] });
const CHAPTER_BODY = JSON.stringify({
  data: [{ id: 'ch-1', language: 'en', title: 'One', index: 1 }],
});

function workerLoop() {
  const workerListeners = new Set<(message: unknown) => void>();
  const hostListeners = new Set<(message: RecipeRpcWorkerMessage) => void>();
  const deliver = (listeners: Set<(message: unknown) => void>, message: unknown) => {
    void Promise.resolve().then(() => {
      for (const listener of listeners) listener(message);
    });
  };
  const requests: RecipeRpcWorkerMessage[] = [];
  const runtime = createRecipeWorkerRuntime({
    engineVersion: String(RECIPE_ENGINE_VERSION),
    port: {
      post: (message) => {
        requests.push(message);
        deliver(hostListeners as Set<(message: unknown) => void>, message);
      },
      subscribe: (handler) => {
        workerListeners.add(handler);
        return () => workerListeners.delete(handler);
      },
    },
  });
  const next = (match: (message: RecipeRpcWorkerMessage) => boolean) =>
    new Promise<RecipeRpcWorkerMessage>((resolve) => {
      const handler = (message: RecipeRpcWorkerMessage) => {
        if (!match(message)) return;
        hostListeners.delete(handler);
        resolve(message);
      };
      hostListeners.add(handler);
    });
  return {
    runtime,
    requests,
    onHostMessage: (handler: (message: RecipeRpcWorkerMessage) => void) => {
      hostListeners.add(handler);
      return () => hostListeners.delete(handler);
    },
    postToWorker: (message: RecipeRpcMessage) => deliver(workerListeners, message),
    next,
    dispose: () => runtime.dispose(),
  };
}

function fields(
  providerId: string,
  digest: string,
  operation: RecipeRpcJobFields['operation'] = 'search',
): RecipeRpcJobFields {
  return {
    jobId: `job-${providerId}-${operation}`,
    instanceGeneration: 1,
    providerId,
    recipeDigest: digest,
    operation,
  };
}

async function loadAndRun(
  recipe: JsonObject,
  operation: RecipeRpcJobFields['operation'],
  options: { readonly contentSelection?: unknown; readonly body?: string } = {},
) {
  const link = workerLoop();
  const providerId = String(recipe['id']);
  const digest = await recipeDocumentDigest(recipe);
  link.onHostMessage((message) => {
    if (message.kind !== 'request') return;
    link.postToWorker(
      createRecipeRpcJobMessage('response', fields(providerId, digest, operation), {
        requestId: message.payload.requestId,
        outcome: { ok: true, status: 200, bodyText: options.body ?? SEARCH_BODY },
      }),
    );
  });
  const loaded = link.next((message) => message.kind === 'loaded' || message.kind === 'error');
  link.postToWorker(
    createRecipeRpcJobMessage('load', fields(providerId, digest, operation), {
      recipe,
      engineVersion: String(RECIPE_ENGINE_VERSION),
    }),
  );
  const loadMessage = await loaded;
  expect(loadMessage.kind).toBe('loaded');
  const resultPromise = link.next(
    (message) => message.kind === 'result' || message.kind === 'error',
  );
  link.postToWorker(
    createRecipeRpcJobMessage('run', fields(providerId, digest, operation), {
      params: operation === 'chapters' ? { mangaId: 'm1' } : { query: '' },
      ...(options.contentSelection !== undefined
        ? { contentSelection: options.contentSelection }
        : {}),
    }),
  );
  const result = await resultPromise;
  const request = link.requests.find((message) => message.kind === 'request');
  link.dispose();
  return { result, request };
}

describe('worker v1 and v2 documents', () => {
  it('loads v1 and v2 documents and applies the v2 language selection', async () => {
    const v1 = await loadAndRun(searchRecipe(1), 'search');
    expect(v1.result).toMatchObject({
      kind: 'result',
      payload: { outcome: { ok: true, value: { items: [{ providerMangaId: 'm1' }] } } },
    });
    if (v1.request?.kind !== 'request') throw new Error('expected a request');
    expect(new URL(v1.request.payload.url).searchParams.has('language')).toBe(false);

    const v2 = await loadAndRun(searchRecipe(2), 'search', {
      contentSelection: { kind: 'only', tags: ['es'] },
    });
    expect(v2.result).toMatchObject({
      kind: 'result',
      payload: { outcome: { ok: true, value: { items: [{ providerMangaId: 'm1' }] } } },
    });
    if (v2.request?.kind !== 'request') throw new Error('expected a request');
    expect(new URL(v2.request.payload.url).searchParams.getAll('language')).toEqual(['es']);
  });

  it('returns the paged feed shape for a v2 chapter operation', async () => {
    const { result } = await loadAndRun(chaptersRecipe(), 'chapters', { body: CHAPTER_BODY });
    expect(result).toMatchObject({
      kind: 'result',
      payload: {
        outcome: {
          ok: true,
          value: {
            complete: true,
            items: [{ id: 'ch-1', releaseId: 'ch-1', language: 'en', title: 'One', index: 1 }],
          },
        },
      },
    });
  });

  it('rejects a cross-provider and bit-flipped continuation before any request', async () => {
    const recipe = pagedChaptersRecipe();
    const providerId = 'loop-paged-chapters';
    const digest = await recipeDocumentDigest(recipe);
    const link = workerLoop();
    const loaded = link.next((message) => message.kind === 'loaded' || message.kind === 'error');
    link.postToWorker(
      createRecipeRpcJobMessage('load', fields(providerId, digest, 'chapters'), {
        recipe,
        engineVersion: String(RECIPE_ENGINE_VERSION),
      }),
    );
    expect((await loaded).kind).toBe('loaded');

    const otherProvider = await encodeChapterContinuation(
      { mode: 'page', page: 2 },
      { providerId: 'other-provider', recipeDigest: digest },
      'chapters',
    );
    expect(otherProvider).toBeDefined();
    if (otherProvider === undefined) return;
    const crossPromise = link.next(
      (message) => message.kind === 'result' || message.kind === 'error',
    );
    link.postToWorker(
      createRecipeRpcJobMessage('run', fields(providerId, digest, 'chapters'), {
        params: { mangaId: 'm1' },
        continuation: otherProvider,
      }),
    );
    const cross = await crossPromise;
    expect(cross).toMatchObject({
      kind: 'result',
      payload: {
        outcome: { ok: false, error: { code: 'extensions.recipe.continuation.invalid' } },
      },
    });

    const valid = await encodeChapterContinuation(
      { mode: 'page', page: 2 },
      { providerId, recipeDigest: digest },
      'chapters',
    );
    expect(valid).toBeDefined();
    if (valid === undefined) return;
    const flipped = `${valid.slice(0, -1)}${valid.endsWith('0') ? '1' : '0'}`;
    const flipPromise = link.next(
      (message) => message.kind === 'result' || message.kind === 'error',
    );
    link.postToWorker(
      createRecipeRpcJobMessage('run', fields(providerId, digest, 'chapters'), {
        params: { mangaId: 'm1' },
        continuation: flipped,
      }),
    );
    const flip = await flipPromise;
    expect(flip).toMatchObject({
      kind: 'result',
      payload: {
        outcome: { ok: false, error: { code: 'extensions.recipe.continuation.invalid' } },
      },
    });
    expect(link.requests.filter((message) => message.kind === 'request')).toHaveLength(0);
    link.dispose();
  });
});

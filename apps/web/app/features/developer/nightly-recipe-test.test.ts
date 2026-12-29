import type {
  RecipeInstallReview,
  RecipeRuntimeHost,
  RecipeWorkerTransport,
} from '@app/extensions';
import { createRecipeRuntimeHost, RECIPE_DEFAULT_RATE_LIMIT_RPM } from '@app/extensions';
import {
  createRecipeWorkerRuntime,
  RECIPE_ENGINE_VERSION,
  RECIPE_ERROR_CODES,
  recipeDocumentDigest,
  validateRecipeDocument,
  type Recipe,
} from '@app/extensions-sdk';
import type { GatewayRequestOptions, WebGatewayConfig } from '@app/platform';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  clearRequestLog,
  readRequestLog,
  recordRecipeEvent,
  setRequestRecording,
} from '@/lib/recipe-request-log.js';

import {
  declaredRecipeOperations,
  defaultRecipeTestOperation,
  runNightlyGatewayRecipeTest,
  type NightlyRecipeTestDeps,
} from './nightly-recipe-test.js';

const FULL_RECIPE_JSON = {
  schemaVersion: 2,
  id: 'demo-source',
  name: 'Demo Source',
  version: '1.0.0',
  source: 'https://demo.example',
  domains: ['api.demo.example'],
  languages: ['en'],
  contentFlags: { nsfw: false, suggestive: false, violence: false },
  capabilities: ['search', 'browseLatest', 'detail', 'chapters', 'pages'],
  sections: { latest: { operation: 'browseLatest' } },
  operations: {
    search: {
      response: 'json',
      request: {
        method: 'GET',
        url: 'https://api.demo.example/search?q={query}&page={page}',
        params: {
          query: { type: 'string', required: false, default: '' },
          page: { type: 'integer', min: 1, default: 1 },
        },
      },
      items: 'json.data[]',
      map: { mangaId: 'id', title: 'title' },
    },
    browseLatest: {
      response: 'json',
      request: {
        method: 'GET',
        url: 'https://api.demo.example/latest?page={page}',
        params: { page: { type: 'integer', min: 1, default: 1 } },
      },
      items: 'json.data[]',
      map: { mangaId: 'id', title: 'title' },
    },
    detail: {
      response: 'json',
      request: {
        method: 'GET',
        url: 'https://api.demo.example/manga/{mangaId}',
        params: { mangaId: { type: 'string', minLength: 1, maxLength: 64 } },
      },
      items: 'json.manga',
      map: { mangaId: 'id', title: 'title' },
    },
    chapters: {
      response: 'json',
      request: {
        method: 'GET',
        url: 'https://api.demo.example/manga/{mangaId}/chapters',
        params: { mangaId: { type: 'string', minLength: 1, maxLength: 64 } },
      },
      items: 'json.chapters[]',
      map: { chapterId: 'id', releaseId: 'id', title: 'title', index: 'index' },
    },
    pages: {
      response: 'json',
      request: {
        method: 'GET',
        url: 'https://api.demo.example/chapters/{chapterId}/pages',
        params: { chapterId: { type: 'string', minLength: 1, maxLength: 64 } },
      },
      items: 'json.pages[]',
      map: { imageUrl: 'url' },
    },
  },
} as const;

const POST_RECIPE_JSON = {
  schemaVersion: 2,
  id: 'post-source',
  name: 'Post Source',
  version: '1.0.0',
  source: 'https://post.example',
  domains: ['api.post.example'],
  languages: ['en'],
  contentFlags: { nsfw: false, suggestive: false, violence: false },
  capabilities: ['search'],
  operations: {
    search: {
      response: 'json',
      request: {
        method: 'POST',
        url: 'https://api.post.example/search',
        params: { query: { type: 'string', required: false, default: '' } },
        body: { kind: 'json', fields: { q: { param: 'query' } } },
      },
      items: 'json.data[]',
      map: { mangaId: 'id', title: 'title' },
    },
  },
} as const;

async function makeReview(raw: unknown = FULL_RECIPE_JSON): Promise<RecipeInstallReview> {
  const parsed = validateRecipeDocument(raw);
  if (!parsed.ok) throw new Error(parsed.error.message);
  const recipe: Recipe = parsed.value;
  const checksum = await recipeDocumentDigest(recipe);
  return {
    state: 'install',
    recipe,
    providerId: recipe.id,
    name: recipe.name,
    version: recipe.version,
    previousVersion: null,
    sourceUrl: recipe.source,
    manifestUrl: null,
    checksum,
    domains: recipe.domains,
    permissions: ['network'],
    languages: recipe.languages,
    contentFlags: recipe.contentFlags,
    capabilities: recipe.capabilities,
    update: null,
    authenticity: { status: 'unverified', reason: 'unsigned-manual' },
  };
}

function createLoopbackWorker(onTerminate?: () => void): RecipeWorkerTransport {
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
    terminate: () => {
      onTerminate?.();
      runtime.dispose();
    },
  };
}

function makePassThroughGate() {
  return {
    acquire: vi.fn<() => Promise<void>>(async () => undefined),
    noteResponse: vi.fn<() => undefined>(() => undefined),
    blockedUntilMs: () => undefined,
    remainingWaitMs: () => 0,
  };
}

function makeDeps(
  overrides: {
    readonly config?: WebGatewayConfig | null;
    readonly fetchThroughGateway?: (
      config: WebGatewayConfig,
      options: GatewayRequestOptions,
    ) => Promise<Response>;
    readonly onDispose?: () => void;
    readonly onTerminate?: () => void;
  } = {},
): {
  readonly deps: NightlyRecipeTestDeps;
  readonly gatewaySpy: ReturnType<
    typeof vi.fn<(config: WebGatewayConfig, options: GatewayRequestOptions) => Promise<Response>>
  >;
  readonly disposeSpy: ReturnType<typeof vi.fn<() => void>>;
} {
  const gatewaySpy = vi.fn<
    (config: WebGatewayConfig, options: GatewayRequestOptions) => Promise<Response>
  >(
    overrides.fetchThroughGateway ??
      (async () =>
        new Response(
          JSON.stringify({
            data: [
              { id: 'm-1', title: 'One Piece' },
              { id: 'm-2', title: 'One-Punch Man' },
            ],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        )),
  );
  const disposeSpy = vi.fn<() => void>(() => {
    overrides.onDispose?.();
  });
  const config: WebGatewayConfig | null =
    overrides.config !== undefined
      ? overrides.config
      : {
          url: 'https://gateway-nightly.mangaverse.moe',
          getAccessToken: () => 'tok-1',
          preferGateway: true,
        };

  const deps: NightlyRecipeTestDeps = {
    readGatewayConfig: () => config,
    fetchThroughGateway: gatewaySpy,
    createWorker: () => createLoopbackWorker(overrides.onTerminate),
    gateFor: () => makePassThroughGate(),
    onEvent: recordRecipeEvent,
    loadRuntimeHost: async () => ({
      RECIPE_DEFAULT_RATE_LIMIT_RPM,
      createRecipeRuntimeHost: (hostOptions) => {
        const inner: RecipeRuntimeHost = createRecipeRuntimeHost(hostOptions);
        return {
          ...inner,
          dispose: () => {
            disposeSpy();
            inner.dispose();
          },
        };
      },
    }),
  };

  return { deps, gatewaySpy, disposeSpy };
}

beforeEach(() => {
  setRequestRecording(false);
  clearRequestLog();
});

afterEach(() => {
  vi.restoreAllMocks();
  setRequestRecording(false);
  clearRequestLog();
});

describe('nightly-recipe-test helpers', () => {
  it('lists declared operations in stable order and picks the preferred default', async () => {
    const review = await makeReview();
    const ops = declaredRecipeOperations(review);
    expect(ops).toEqual(['search', 'browseLatest', 'detail', 'chapters', 'pages']);
    expect(defaultRecipeTestOperation(ops)).toBe('search');
    expect(defaultRecipeTestOperation(['chapters', 'browsePopular', 'browseLatest'])).toBe(
      'browseLatest',
    );
    expect(defaultRecipeTestOperation(['pages', 'detail'])).toBe('pages');
    expect(defaultRecipeTestOperation([])).toBeNull();
  });
});

describe('runNightlyGatewayRecipeTest', () => {
  it('routes exclusively through fetchThroughGateway without version/digest, records log events, and disposes host', async () => {
    const directFetch = vi.spyOn(globalThis, 'fetch');
    setRequestRecording(true);
    let workerTerminated = false;
    const { deps, gatewaySpy, disposeSpy } = makeDeps({
      onTerminate: () => {
        workerTerminated = true;
      },
    });
    const review = await makeReview();

    const result = await runNightlyGatewayRecipeTest(
      { review, operation: 'search', query: 'one' },
      deps,
    );
    await Promise.resolve();

    expect(result).toEqual({
      ok: true,
      value: {
        operation: 'search',
        count: 2,
        previews: ['One Piece', 'One-Punch Man'],
      },
    });
    expect(directFetch).not.toHaveBeenCalled();
    expect(gatewaySpy).toHaveBeenCalledTimes(1);
    const [calledConfig, calledOptions] = gatewaySpy.mock.calls[0]!;
    expect(calledConfig.url).toBe('https://gateway-nightly.mangaverse.moe');
    expect(calledOptions).toMatchObject({
      providerId: 'demo-source',
      operation: 'search',
      targetUrl: 'https://api.demo.example/search?q=one&page=1',
      accessToken: 'tok-1',
    });
    expect(calledOptions.version).toBeUndefined();
    expect(calledOptions.digest).toBeUndefined();
    expect(disposeSpy).toHaveBeenCalledTimes(1);
    expect(workerTerminated).toBe(true);

    const log = readRequestLog();
    expect(log.map((entry) => entry.kind)).toEqual(['result', 'request']);
    expect(log[0]).toMatchObject({ kind: 'result', providerId: 'demo-source', count: 2 });
    expect(log[1]).toMatchObject({
      kind: 'request',
      providerId: 'demo-source',
      operation: 'search',
      status: 200,
    });
  });

  it('refuses when no gateway is configured without calling fetch or spawning a worker', async () => {
    const directFetch = vi.spyOn(globalThis, 'fetch');
    const { deps, gatewaySpy, disposeSpy } = makeDeps({ config: null });
    const review = await makeReview();

    const result = await runNightlyGatewayRecipeTest({ review, operation: 'search' }, deps);

    expect(result.ok).toBe(false);
    expect(result).toMatchObject({
      ok: false,
      error: {
        code: 'platform.gateway-refused',
        details: { gatewayError: 'not_configured' },
      },
    });
    expect(gatewaySpy).not.toHaveBeenCalled();
    expect(directFetch).not.toHaveBeenCalled();
    expect(disposeSpy).not.toHaveBeenCalled();
  });

  it('refuses when signed out without calling fetch or spawning a worker', async () => {
    const directFetch = vi.spyOn(globalThis, 'fetch');
    const { deps, gatewaySpy, disposeSpy } = makeDeps({
      config: {
        url: 'https://gateway-nightly.mangaverse.moe',
        getAccessToken: () => undefined,
        preferGateway: true,
      },
    });
    const review = await makeReview();

    const result = await runNightlyGatewayRecipeTest({ review, operation: 'search' }, deps);

    expect(result).toMatchObject({
      ok: false,
      error: {
        code: 'platform.gateway-refused',
        message: 'Sign in to test live requests through the nightly gateway.',
        details: { gatewayError: 'signed_out' },
      },
    });
    expect(gatewaySpy).not.toHaveBeenCalled();
    expect(directFetch).not.toHaveBeenCalled();
    expect(disposeSpy).not.toHaveBeenCalled();
  });

  it.each([
    ['plan_not_found', 403, { error: 'plan_not_found' }, /no active reviewed plan/i],
    ['plan_denied', 403, { error: 'plan_denied' }, /not allowed on the nightly gateway/i],
    ['route_disabled', 503, { error: 'route_disabled' }, /not allowed on the nightly gateway/i],
    ['not_invited', 403, { error: 'not_invited' }, /not active for the nightly gateway/i],
    ['unauthenticated', 403, { error: 'unauthenticated' }, /sign in/i],
    [
      'rate_limited',
      429,
      { error: 'rate_limited', scope: 'user_rate', retryAfterSeconds: 30 },
      /30s/,
    ],
    ['budget_reached', 429, { error: 'budget_reached' }, /at its limit/i],
  ] as const)(
    'maps gateway JSON refusal %s to a typed AppError, logs it, and disposes the host',
    async (gatewayError, status, payload, messagePattern) => {
      setRequestRecording(true);
      const { deps, disposeSpy } = makeDeps({
        fetchThroughGateway: async () =>
          new Response(JSON.stringify(payload), {
            status,
            headers: { 'content-type': 'application/json' },
          }),
      });
      const review = await makeReview();

      const result = await runNightlyGatewayRecipeTest({ review, operation: 'search' }, deps);
      await Promise.resolve();

      expect(result.ok).toBe(false);
      expect(result).toMatchObject({
        ok: false,
        error: {
          code: 'platform.gateway-refused',
          message: expect.stringMatching(messagePattern) as string,
          details: { status, gatewayError },
        },
      });
      expect(disposeSpy).toHaveBeenCalledTimes(1);
      expect(readRequestLog().some((entry) => entry.errorCode === 'platform.gateway-refused')).toBe(
        true,
      );
    },
  );

  it('retries once on 401 when getAccessToken returns a fresh token', async () => {
    const getAccessToken = vi.fn<(options?: { readonly refusedToken?: string }) => string>(
      (options) => (options?.refusedToken === 'tok-old' ? 'tok-fresh' : 'tok-old'),
    );
    const { deps, gatewaySpy, disposeSpy } = makeDeps({
      config: {
        url: 'https://gateway-nightly.mangaverse.moe',
        getAccessToken: getAccessToken as WebGatewayConfig['getAccessToken'],
        preferGateway: true,
      },
      fetchThroughGateway: async (_cfg, options) => {
        if (options.accessToken === 'tok-old') {
          return new Response(JSON.stringify({ error: 'unauthenticated' }), { status: 401 });
        }
        return new Response(JSON.stringify({ data: [{ id: 'm-9', title: 'Refreshed Title' }] }), {
          status: 200,
        });
      },
    });
    const review = await makeReview();

    const result = await runNightlyGatewayRecipeTest({ review, operation: 'search' }, deps);

    expect(result).toEqual({
      ok: true,
      value: { operation: 'search', count: 1, previews: ['Refreshed Title'] },
    });
    expect(getAccessToken).toHaveBeenCalledWith({ refusedToken: 'tok-old' });
    expect(gatewaySpy).toHaveBeenCalledTimes(2);
    expect(disposeSpy).toHaveBeenCalledTimes(1);
  });

  it('returns platform.session-expired when 401 refresh returns the same token or fails again', async () => {
    const getAccessToken = vi.fn<() => string>(() => 'tok-stuck');
    const { deps, gatewaySpy, disposeSpy } = makeDeps({
      config: {
        url: 'https://gateway-nightly.mangaverse.moe',
        getAccessToken,
        preferGateway: true,
      },
      fetchThroughGateway: async () =>
        new Response(JSON.stringify({ error: 'unauthenticated' }), { status: 401 }),
    });
    const review = await makeReview();

    const result = await runNightlyGatewayRecipeTest({ review, operation: 'search' }, deps);

    expect(result).toMatchObject({
      ok: false,
      error: { code: 'platform.session-expired' },
    });
    expect(gatewaySpy).toHaveBeenCalledTimes(1);
    expect(disposeSpy).toHaveBeenCalledTimes(1);
  });

  it('forwards reviewed POST requests with body and contentType to the gateway', async () => {
    const { deps, gatewaySpy, disposeSpy } = makeDeps();
    const review = await makeReview(POST_RECIPE_JSON);

    const result = await runNightlyGatewayRecipeTest(
      { review, operation: 'search', query: 'solo' },
      deps,
    );

    expect(result).toEqual({
      ok: true,
      value: {
        operation: 'search',
        count: 2,
        previews: ['One Piece', 'One-Punch Man'],
      },
    });
    expect(gatewaySpy).toHaveBeenCalledTimes(1);
    const [, calledOptions] = gatewaySpy.mock.calls[0]!;
    expect(calledOptions).toMatchObject({
      providerId: 'post-source',
      operation: 'search',
      targetUrl: 'https://api.post.example/search',
      method: 'POST',
      body: JSON.stringify({ q: 'solo' }),
      contentType: 'application/json',
      accessToken: 'tok-1',
    });
    expect(disposeSpy).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['DELETE request', { method: 'DELETE' }],
    ['PUT request', { method: 'PUT', body: '{}' }],
    ['GET request with body', { method: 'GET', body: 'unexpected' }],
    ['POST request with non-string body', { method: 'POST', body: new Uint8Array([1, 2, 3]) }],
  ] as const)(
    'rejects unsupported %s with 405 method_not_allowed without calling the gateway',
    async (_label, requestInit) => {
      const { deps: baseDeps, gatewaySpy, disposeSpy } = makeDeps();
      const review = await makeReview();
      const deps: NightlyRecipeTestDeps = {
        ...baseDeps,
        loadRuntimeHost: async () => ({
          RECIPE_DEFAULT_RATE_LIMIT_RPM,
          createRecipeRuntimeHost: (hostOptions) => {
            const fetchFn = hostOptions.fetchFor(review.providerId, () => {});
            return {
              runtimeFor: () => ({
                run: async () => {
                  await fetchFn('https://api.demo.example/search', requestInit);
                  return { ok: true as const, value: { items: [], hasMore: false } };
                },
              }),
              retain: () => {},
              dispose: disposeSpy,
            } as unknown as RecipeRuntimeHost;
          },
        }),
      };

      const result = await runNightlyGatewayRecipeTest({ review, operation: 'search' }, deps);

      expect(result).toMatchObject({
        ok: false,
        error: {
          code: 'platform.gateway-refused',
          details: { status: 405, gatewayError: 'method_not_allowed' },
        },
      });
      expect(gatewaySpy).not.toHaveBeenCalled();
      expect(disposeSpy).toHaveBeenCalledTimes(1);
    },
  );

  it('validates required IDs and supports detail, chapters, pages, and browseLatest', async () => {
    const review = await makeReview();
    const { deps: missingDeps, gatewaySpy: missingSpy } = makeDeps();

    const missingManga = await runNightlyGatewayRecipeTest(
      { review, operation: 'detail', mangaId: '   ' },
      missingDeps,
    );
    expect(missingManga).toMatchObject({
      ok: false,
      error: { code: 'developer.recipe_test.input_required' },
    });
    expect(missingSpy).not.toHaveBeenCalled();

    const missingChapter = await runNightlyGatewayRecipeTest(
      { review, operation: 'pages', chapterId: '' },
      missingDeps,
    );
    expect(missingChapter).toMatchObject({
      ok: false,
      error: { code: 'developer.recipe_test.input_required' },
    });

    const { deps: detailDeps } = makeDeps({
      fetchThroughGateway: async () =>
        new Response(JSON.stringify({ manga: { id: 'm-1', title: 'Detail Title' } }), {
          status: 200,
        }),
    });
    expect(
      await runNightlyGatewayRecipeTest(
        { review, operation: 'detail', mangaId: 'm-1' },
        detailDeps,
      ),
    ).toEqual({
      ok: true,
      value: { operation: 'detail', count: 1, previews: ['Detail Title'] },
    });

    const { deps: chaptersDeps } = makeDeps({
      fetchThroughGateway: async () =>
        new Response(
          JSON.stringify({
            chapters: [
              { id: 'c-1', title: 'Chapter 1', index: 1 },
              { id: 'c-2', title: 'Chapter 2', index: 2 },
            ],
          }),
          { status: 200 },
        ),
    });
    expect(
      await runNightlyGatewayRecipeTest(
        { review, operation: 'chapters', mangaId: 'm-1' },
        chaptersDeps,
      ),
    ).toEqual({
      ok: true,
      value: { operation: 'chapters', count: 2, previews: ['Chapter 1', 'Chapter 2'] },
    });

    const { deps: latestDeps, gatewaySpy: latestSpy } = makeDeps({
      fetchThroughGateway: async () =>
        new Response(JSON.stringify({ data: [{ id: 'm-latest', title: 'Latest Manga' }] }), {
          status: 200,
        }),
    });
    expect(
      await runNightlyGatewayRecipeTest({ review, operation: 'browseLatest' }, latestDeps),
    ).toEqual({
      ok: true,
      value: { operation: 'browseLatest', count: 1, previews: ['Latest Manga'] },
    });
    expect(latestSpy.mock.calls[0]?.[1]).toMatchObject({
      operation: 'browseLatest',
      targetUrl: 'https://api.demo.example/latest?page=1',
    });

    const { deps: pagesDeps } = makeDeps({
      fetchThroughGateway: async () =>
        new Response(
          JSON.stringify({
            pages: [{ index: 0, url: 'https://api.demo.example/p1.jpg' }],
          }),
          { status: 200 },
        ),
    });
    expect(
      await runNightlyGatewayRecipeTest(
        { review, operation: 'pages', chapterId: 'c-1' },
        pagesDeps,
      ),
    ).toEqual({
      ok: true,
      value: { operation: 'pages', count: 1, previews: ['https://api.demo.example/p1.jpg'] },
    });
  });

  it('cancels an in-flight test via AbortSignal and disposes the host', async () => {
    const controller = new AbortController();
    const { deps, disposeSpy } = makeDeps({
      fetchThroughGateway: (_cfg, options) =>
        new Promise<Response>((_resolve, reject) => {
          options.signal?.addEventListener(
            'abort',
            () => reject(new DOMException('Aborted', 'AbortError')),
            { once: true },
          );
          controller.abort();
        }),
    });
    const review = await makeReview();

    const result = await runNightlyGatewayRecipeTest(
      { review, operation: 'search', signal: controller.signal },
      deps,
    );

    expect(result).toMatchObject({
      ok: false,
      error: { code: RECIPE_ERROR_CODES.rpcCancelled },
    });
    expect(disposeSpy).toHaveBeenCalledTimes(1);
  });
});

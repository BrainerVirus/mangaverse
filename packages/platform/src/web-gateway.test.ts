import { describe, expect, it, vi } from 'vitest';
import type { PlatformAdapter, WebGatewayConfig } from './types.js';
import { createWebPlatformAdapter } from './web.js';

type FetchFn = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

async function setup(options: {
  fetchImpl: FetchFn;
  gateway?: WebGatewayConfig;
  communityRecipe?: boolean;
  approvedForWeb?: boolean;
}): Promise<PlatformAdapter> {
  const adapter = createWebPlatformAdapter({
    fetch: options.fetchImpl,
    ...(options.gateway !== undefined ? { gateway: options.gateway } : {}),
  });
  await adapter.providerNetwork.replaceProviders(
    [
      {
        providerId: options.communityRecipe ? 'comick-recipe' : 'mangadex',
        domains: options.communityRecipe
          ? ['api.comick.dev', 'meo.comick.pictures']
          : ['api.mangadex.org', 'uploads.mangadex.org'],
        ...(options.approvedForWeb === undefined ? {} : { approvedForWeb: options.approvedForWeb }),
        ...(options.communityRecipe ? {} : { gateway: { version: '0.1.3' } }),
      },
    ],
    1,
  );
  return adapter;
}

function gatewayConfig(overrides: Partial<WebGatewayConfig> = {}): WebGatewayConfig {
  return {
    url: 'https://gateway.test',
    getAccessToken: () => 'session-token',
    ...overrides,
  };
}

/** What a gateway call names; the target is in the body, never in the URL. */
function gatewayFields(call: Parameters<FetchFn> | undefined): URLSearchParams {
  expect(String(call?.[0])).toBe('https://gateway.test/fetch');
  return new URLSearchParams(String(call?.[1]?.body));
}

const API_URL = 'https://api.mangadex.org/manga?title=solo';
const API_ORIGIN = 'https://api.mangadex.org/';
const IMAGE_URL = 'https://uploads.mangadex.org/a.jpg';

describe('web gateway routing', () => {
  it.each([true, false])(
    'never contacts a gateway-only host directly (configured: %s)',
    async (configured) => {
      const fetchImpl = vi.fn<FetchFn>(async () => new Response('data'));
      const adapter = createWebPlatformAdapter({
        fetch: fetchImpl,
        ...(configured ? { gateway: gatewayConfig() } : {}),
      });
      await adapter.providerNetwork.replaceProviders(
        [
          {
            providerId: 'official',
            domains: ['source.test'],
            gateway: { required: true, version: '1.0.0', digest: 'a'.repeat(64) },
          },
        ],
        1,
      );
      const metadata = await adapter.providerNetwork.request({
        providerId: 'official',
        url: 'https://source.test/search',
        operation: 'search',
      });
      const image = await adapter.network.fetchBytes('https://source.test/page.jpg', {
        providerId: 'official',
      });
      expect([metadata.ok, image.ok]).toEqual([configured, configured]);
      expect(fetchImpl).toHaveBeenCalledTimes(configured ? 2 : 0);
      for (const call of fetchImpl.mock.calls) {
        expect(gatewayFields(call).get('digest')).toBe('a'.repeat(64));
        expect(new Headers(call[1]?.headers).get('authorization')).toBe('Bearer session-token');
      }
      expect(fetchImpl.mock.calls.map((call) => gatewayFields(call).get('operation'))).toEqual(
        configured ? ['search', null] : [],
      );
    },
  );

  it('falls back to the gateway when the direct request fails with a network error', async () => {
    const fetchImpl = vi.fn<FetchFn>(async (input) => {
      const url = String(input);
      if (url.startsWith(API_ORIGIN)) {
        throw new TypeError('Failed to fetch');
      }
      return new Response(JSON.stringify({ data: [] }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    });
    const adapter = await setup({ fetchImpl, gateway: gatewayConfig() });

    const result = await adapter.providerNetwork.request({
      providerId: 'mangadex',
      url: API_URL,
    });

    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error('expected the gateway to serve the request');
    expect(result.value.status).toBe(200);
    const gatewayCall = fetchImpl.mock.calls.find(([input]) =>
      String(input).startsWith('https://gateway.test/fetch'),
    );
    expect(gatewayCall).toBeDefined();
    expect(gatewayFields(gatewayCall).get('url')).toBe(API_URL);
    expect(new Headers(gatewayCall?.[1]?.headers).get('authorization')).toBe(
      'Bearer session-token',
    );
  });

  it('never routes a community recipe through the gateway even with a legacy approval flag', async () => {
    const fetchImpl = vi.fn<FetchFn>(async (input) => {
      if (String(input).startsWith('https://api.comick.dev/')) {
        throw new TypeError('Failed to fetch');
      }
      return new Response('{}', { status: 200 });
    });
    const adapter = await setup({
      fetchImpl,
      gateway: gatewayConfig(),
      communityRecipe: true,
      approvedForWeb: true,
    });

    const result = await adapter.providerNetwork.request({
      providerId: 'comick-recipe',
      url: 'https://api.comick.dev/v1.0/search?q=solo',
    });

    expect(result.ok).toBe(false);
    expect(
      fetchImpl.mock.calls.some(([input]) => String(input).startsWith('https://gateway.test/')),
    ).toBe(false);
  });

  it('never routes without a session token', async () => {
    const fetchImpl = vi.fn<FetchFn>(async (input) => {
      if (String(input).startsWith(API_ORIGIN)) {
        throw new TypeError('Failed to fetch');
      }
      return new Response('{}', { status: 200 });
    });
    const adapter = await setup({
      fetchImpl,
      gateway: gatewayConfig({ getAccessToken: () => undefined }),
    });

    const result = await adapter.providerNetwork.request({
      providerId: 'mangadex',
      url: API_URL,
    });

    expect(result.ok).toBe(false);
    expect(
      fetchImpl.mock.calls.some(([input]) => String(input).startsWith('https://gateway.test/')),
    ).toBe(false);
  });

  it('awaits an async token source and sends its token to the gateway', async () => {
    const fetchImpl = vi.fn<FetchFn>(async (input) => {
      if (String(input).startsWith(API_ORIGIN)) {
        throw new TypeError('Failed to fetch');
      }
      return new Response('{}', { status: 200 });
    });
    const adapter = await setup({
      fetchImpl,
      gateway: gatewayConfig({ getAccessToken: async () => 'refreshed-token' }),
    });

    const result = await adapter.providerNetwork.request({
      providerId: 'mangadex',
      url: API_URL,
    });

    expect(result.ok).toBe(true);
    const gatewayCall = fetchImpl.mock.calls.find(([input]) =>
      String(input).startsWith('https://gateway.test/fetch'),
    );
    expect(new Headers(gatewayCall?.[1]?.headers).get('authorization')).toBe(
      'Bearer refreshed-token',
    );
  });

  it.each([
    { mode: 'answers nothing', getAccessToken: async () => undefined },
    { mode: 'rejects', getAccessToken: () => Promise.reject(new Error('host unavailable')) },
  ])('keeps the direct error when the async token source $mode', async ({ getAccessToken }) => {
    const fetchImpl = vi.fn<FetchFn>(async (input) => {
      if (String(input).startsWith(API_ORIGIN)) {
        throw new TypeError('Failed to fetch');
      }
      return new Response('{}', { status: 200 });
    });
    const adapter = await setup({ fetchImpl, gateway: gatewayConfig({ getAccessToken }) });

    const result = await adapter.providerNetwork.request({
      providerId: 'mangadex',
      url: API_URL,
    });

    expect(result.ok).toBe(false);
    if (result.ok) throw new Error('expected the direct failure');
    expect(result.error.message).toBe('Provider request failed.');
    expect(
      fetchImpl.mock.calls.some(([input]) => String(input).startsWith('https://gateway.test/')),
    ).toBe(false);
  });

  it('never asks for the token while the direct route works', async () => {
    const getAccessToken = vi.fn<() => Promise<string>>(async () => 'session-token');
    const fetchImpl = vi.fn<FetchFn>(async () => new Response('{}', { status: 200 }));
    const adapter = await setup({ fetchImpl, gateway: gatewayConfig({ getAccessToken }) });

    const result = await adapter.providerNetwork.request({
      providerId: 'mangadex',
      url: API_URL,
    });

    expect(result.ok).toBe(true);
    expect(getAccessToken).not.toHaveBeenCalled();
  });

  it('keeps the direct route when it works, without calling the gateway', async () => {
    const fetchImpl = vi.fn<FetchFn>(
      async () =>
        new Response('{"direct":true}', {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
    );
    const adapter = await setup({
      fetchImpl,
      gateway: gatewayConfig({ getAccessToken: () => 'session-token' }),
    });

    const result = await adapter.providerNetwork.request({
      providerId: 'mangadex',
      url: API_URL,
    });

    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error('expected the direct request to succeed');
    expect(result.value.bodyText).toBe('{"direct":true}');
    expect(
      fetchImpl.mock.calls.some(([input]) => String(input).startsWith('https://gateway.test/')),
    ).toBe(false);
  });

  it('uses the gateway first when preferGateway is configured', async () => {
    const fetchImpl = vi.fn<FetchFn>(async (input) => {
      if (String(input).startsWith('https://gateway.test/')) {
        return new Response('{"gateway":true}', { status: 200 });
      }
      return new Response('{"direct":true}', { status: 200 });
    });
    const adapter = await setup({
      fetchImpl,
      gateway: gatewayConfig({ preferGateway: true }),
    });

    const result = await adapter.providerNetwork.request({
      providerId: 'mangadex',
      url: API_URL,
    });

    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error('expected the gateway request to succeed');
    expect(result.value.bodyText).toBe('{"gateway":true}');
  });

  it.each(['cover', 'page'] as const)(
    'never asks MangaDex for a %s directly: its placeholder is a valid 200 image',
    async (operation) => {
      const fetchImpl = vi.fn<FetchFn>(
        async (input) =>
          new Response(
            new Uint8Array(String(input).startsWith('https://gateway.test/') ? [1, 2] : [9, 9, 9]),
            { status: 200, headers: { 'content-type': 'image/jpeg' } },
          ),
      );
      const adapter = await setup({ fetchImpl, gateway: gatewayConfig({ preferGateway: true }) });

      const image = await adapter.network.fetchBytes(IMAGE_URL, {
        providerId: 'mangadex',
        operation,
      });

      if (!image.ok) throw new Error('expected image bytes');
      expect(image.value?.data.byteLength).toBe(2);
      expect(fetchImpl).toHaveBeenCalledTimes(1);
      const fields = gatewayFields(fetchImpl.mock.calls[0]);
      expect(fields.get('operation')).toBe(operation);
      expect(fields.get('url')).toBe(IMAGE_URL);
    },
  );

  it('refuses a signed-out image without a direct attempt', async () => {
    const fetchImpl = vi.fn<FetchFn>(async () => new Response('direct'));
    const adapter = await setup({
      fetchImpl,
      gateway: gatewayConfig({ preferGateway: true, getAccessToken: () => undefined }),
    });
    const image = await adapter.network.fetchBytes(IMAGE_URL, { providerId: 'mangadex' });
    expect(image).toMatchObject({ ok: false, error: { details: { gatewayError: 'signed_out' } } });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('keeps signed-out behavior unchanged with preferGateway: no direct API attempt', async () => {
    const fetchImpl = vi.fn<FetchFn>(async (input) => {
      if (String(input).startsWith(API_ORIGIN)) {
        return new Response('{"direct":true}', { status: 200 });
      }
      return new Response('{}', { status: 200 });
    });
    const adapter = await setup({
      fetchImpl,
      gateway: gatewayConfig({ preferGateway: true, getAccessToken: () => undefined }),
    });

    const result = await adapter.providerNetwork.request({
      providerId: 'mangadex',
      url: API_URL,
    });

    expect(result.ok).toBe(false);
    if (result.ok) throw new Error('expected a signed-out refusal');
    expect(result.error.code).toBe('platform.gateway-refused');
    expect(result.error.details).toMatchObject({ gatewayError: 'signed_out' });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('falls back when a browser hides a redirect (opaque redirect)', async () => {
    const fetchImpl = vi.fn<FetchFn>(async (input) => {
      if (String(input).startsWith(API_ORIGIN)) {
        const response = new Response(null);
        Object.defineProperty(response, 'type', { value: 'opaqueredirect' });
        Object.defineProperty(response, 'status', { value: 0 });
        return response;
      }
      return new Response('{"via":"gateway"}', { status: 200 });
    });
    const adapter = await setup({ fetchImpl, gateway: gatewayConfig() });

    const result = await adapter.providerNetwork.request({
      providerId: 'mangadex',
      url: API_URL,
    });

    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error('expected the gateway to serve the request');
    expect(result.value.bodyText).toBe('{"via":"gateway"}');
  });

  it('retries once through the gateway when the direct request answers 403', async () => {
    const fetchImpl = vi.fn<FetchFn>(async (input) => {
      if (String(input).startsWith(API_ORIGIN)) {
        return new Response('forbidden', { status: 403 });
      }
      return new Response('{"gateway":true}', {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    });
    const adapter = await setup({ fetchImpl, gateway: gatewayConfig() });

    const result = await adapter.providerNetwork.request({
      providerId: 'mangadex',
      url: API_URL,
    });

    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error('expected the gateway to serve the 403');
    expect(result.value.status).toBe(200);
    expect(result.value.bodyText).toBe('{"gateway":true}');
    const gatewayCalls = fetchImpl.mock.calls.filter(([input]) =>
      String(input).startsWith('https://gateway.test/fetch'),
    );
    expect(gatewayCalls).toHaveLength(1);
    expect(gatewayFields(gatewayCalls[0]).get('url')).toBe(API_URL);
  });

  it('surfaces a direct 403 without a session and never calls the gateway', async () => {
    const fetchImpl = vi.fn<FetchFn>(async (input) => {
      if (String(input).startsWith(API_ORIGIN)) {
        return new Response('forbidden', { status: 403 });
      }
      return new Response('{}', { status: 200 });
    });
    const adapter = await setup({
      fetchImpl,
      gateway: gatewayConfig({ getAccessToken: () => undefined }),
    });

    const result = await adapter.providerNetwork.request({
      providerId: 'mangadex',
      url: API_URL,
    });

    // The platform keeps the 403 as a normal response; the SDK's request client
    // turns a non-ok reply into the typed `extensions.sdk.request.http_error`.
    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error('expected the direct 403 response');
    expect(result.value.status).toBe(403);
    expect(
      fetchImpl.mock.calls.some(([input]) => String(input).startsWith('https://gateway.test/')),
    ).toBe(false);
  });

  it('leaves a direct 401 alone: these APIs are unauthenticated, so the gateway cannot cure it', async () => {
    const fetchImpl = vi.fn<FetchFn>(async (input) => {
      if (String(input).startsWith(API_ORIGIN)) {
        return new Response('unauthorized', { status: 401 });
      }
      return new Response('{"gateway":true}', { status: 200 });
    });
    const adapter = await setup({ fetchImpl, gateway: gatewayConfig() });

    const result = await adapter.providerNetwork.request({
      providerId: 'mangadex',
      url: API_URL,
    });

    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error('expected the direct 401 response');
    expect(result.value.status).toBe(401);
    expect(
      fetchImpl.mock.calls.some(([input]) => String(input).startsWith('https://gateway.test/')),
    ).toBe(false);
  });

  it('surfaces a gateway 403 once without a retry loop', async () => {
    const fetchImpl = vi.fn<FetchFn>(async (input) => {
      if (String(input).startsWith(API_ORIGIN)) {
        return new Response('forbidden', { status: 403 });
      }
      return new Response('gateway forbidden', { status: 403 });
    });
    const adapter = await setup({ fetchImpl, gateway: gatewayConfig() });

    const result = await adapter.providerNetwork.request({
      providerId: 'mangadex',
      url: API_URL,
    });

    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error('expected the gateway 403 response');
    expect(result.value.status).toBe(403);
    expect(result.value.bodyText).toBe('gateway forbidden');
    const gatewayCalls = fetchImpl.mock.calls.filter(([input]) =>
      String(input).startsWith('https://gateway.test/fetch'),
    );
    expect(gatewayCalls).toHaveLength(1);
  });

  it('does not retry a direct timeout through the gateway', async () => {
    const fetchImpl = vi.fn<FetchFn>(
      (_input, init) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () =>
            reject(new DOMException('timeout', 'AbortError')),
          );
        }),
    );
    const adapter = await setup({ fetchImpl, gateway: gatewayConfig() });

    const result = await adapter.providerNetwork.request({
      providerId: 'mangadex',
      url: API_URL,
      timeoutMs: 5,
    });

    expect(result.ok).toBe(false);
    expect(
      fetchImpl.mock.calls.some(([input]) => String(input).startsWith('https://gateway.test/')),
    ).toBe(false);
  });

  it('routes image bytes through the gateway when the direct fetch yields nothing', async () => {
    const fetchImpl = vi.fn<FetchFn>(async (input) => {
      if (String(input) === IMAGE_URL) {
        throw new TypeError('Failed to fetch');
      }
      return new Response(new Uint8Array([1, 2, 3]), {
        status: 200,
        headers: { 'content-type': 'image/jpeg' },
      });
    });
    const adapter = await setup({ fetchImpl, gateway: gatewayConfig() });

    const result = await adapter.network.fetchBytes(IMAGE_URL, {
      providerId: 'mangadex',
    });

    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error('expected image bytes');
    expect(result.value?.mimeType).toBe('image/jpeg');
    expect(result.value?.data.byteLength).toBe(3);
  });

  it('does not route community recipe image bytes even with a legacy approval flag', async () => {
    const fetchImpl = vi.fn<FetchFn>(async (input) => {
      if (String(input).startsWith('https://meo.comick.pictures/')) {
        throw new TypeError('Failed to fetch');
      }
      return new Response(new Uint8Array([1]), { status: 200 });
    });
    const adapter = await setup({
      fetchImpl,
      gateway: gatewayConfig(),
      communityRecipe: true,
      approvedForWeb: true,
    });

    const result = await adapter.network.fetchBytes('https://meo.comick.pictures/a.jpg', {
      providerId: 'comick-recipe',
    });

    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error('expected an ok result');
    expect(result.value).toBeUndefined();
    expect(
      fetchImpl.mock.calls.some(([input]) => String(input).startsWith('https://gateway.test/')),
    ).toBe(false);
  });

  it('stops requests after MangaDex is revoked', async () => {
    const fetchImpl = vi.fn<FetchFn>(async () => {
      throw new TypeError('Failed to fetch');
    });
    const adapter = await setup({ fetchImpl, gateway: gatewayConfig() });
    await adapter.providerNetwork.revokeProvider('mangadex', 2);

    const result = await adapter.providerNetwork.request({
      providerId: 'mangadex',
      url: API_URL,
    });

    expect(result.ok).toBe(false);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('sends the reviewed provider plan identity and keeps the gateway bearer token-free', async () => {
    const fetchImpl = vi.fn<FetchFn>(async (input) => {
      if (String(input).startsWith(API_ORIGIN)) throw new TypeError('Failed to fetch');
      return new Response('{"via":"gateway"}', {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    });
    const adapter = await setup({ fetchImpl, gateway: gatewayConfig() });
    const result = await adapter.providerNetwork.request({
      providerId: 'mangadex',
      url: API_URL,
      operation: 'search',
    });
    expect(result.ok).toBe(true);
    const gatewayCall = fetchImpl.mock.calls.find(([input]) =>
      String(input).startsWith('https://gateway.test/fetch'),
    );
    expect(gatewayCall).toBeDefined();
    const fields = gatewayFields(gatewayCall);
    expect(fields.get('provider')).toBe('mangadex');
    expect(fields.get('version')).toBe('0.1.3');
    expect(fields.get('operation')).toBe('search');
    expect(fields.get('url')).toBe(API_URL);
    const headers = new Headers(gatewayCall?.[1]?.headers);
    expect(headers.get('authorization')).toBe('Bearer session-token');
    expect(headers.get('cookie')).toBeNull();
  });

  it.each([
    ['route_disabled', 403, "This source isn't available on web right now."],
    ['plan_not_found', 403, "This source isn't available on web right now."],
    ['plan_denied', 403, "This source isn't available on web right now."],
    ['gateway_disabled', 503, 'The source gateway is unavailable. Try again later.'],
    ['limiter_unavailable', 503, 'The source gateway is unavailable. Try again later.'],
    ['auth_unavailable', 503, 'The source gateway is unavailable. Try again later.'],
    ['not_configured', 503, 'The source gateway is unavailable. Try again later.'],
    ['session_revoked', 403, 'This account is not active for the gateway.'],
    ['budget_reached', 503, 'The shared gateway is busy or at its limit. Try again later.'],
  ])(
    'maps a gateway %s refusal to a typed failure and never retries direct',
    async (gatewayError, status, message) => {
      const directCalls: string[] = [];
      const fetchImpl = vi.fn<FetchFn>(async (input) => {
        if (String(input).startsWith(API_ORIGIN)) {
          directCalls.push(String(input));
          return new Response('forbidden', { status: 403 });
        }
        return new Response(JSON.stringify({ error: gatewayError }), {
          status,
          headers: { 'content-type': 'application/json' },
        });
      });
      const adapter = await setup({ fetchImpl, gateway: gatewayConfig() });

      const result = await adapter.providerNetwork.request({
        providerId: 'mangadex',
        url: API_URL,
      });

      expect(result.ok).toBe(false);
      if (result.ok) throw new Error('expected a gateway refusal');
      expect(result.error.code).toBe('platform.gateway-refused');
      expect(result.error.message).toBe(message);
      expect(result.error.details).toMatchObject({ status, gatewayError });
      expect(directCalls).toHaveLength(1);
      const gatewayCalls = fetchImpl.mock.calls.filter(([input]) =>
        String(input).startsWith('https://gateway.test/fetch'),
      );
      expect(gatewayCalls).toHaveLength(1);
    },
  );

  it('Given the source redirects to an undeclared site, Then the answer stays an HTTP 403 of the source', async () => {
    const fetchImpl = vi.fn<FetchFn>(
      async () => new Response(JSON.stringify({ error: 'redirect_not_allowed' }), { status: 403 }),
    );
    const adapter = await setup({
      fetchImpl,
      gateway: gatewayConfig({ preferGateway: true }),
    });
    const result = await adapter.providerNetwork.request({ providerId: 'mangadex', url: API_URL });
    // A moved domain is the source's failure, so it must not look like a gateway refusal.
    expect(result).toMatchObject({ ok: true, value: { status: 403 } });
  });

  it('never falls back to direct when gateway-first preferGateway is refused', async () => {
    const directCalls: string[] = [];
    const fetchImpl = vi.fn<FetchFn>(async (input) => {
      if (String(input).startsWith(API_ORIGIN)) {
        directCalls.push(String(input));
        return new Response('{"direct":true}', { status: 200 });
      }
      return new Response(JSON.stringify({ error: 'gateway_disabled' }), {
        status: 503,
        headers: { 'content-type': 'application/json' },
      });
    });
    const adapter = await setup({
      fetchImpl,
      gateway: gatewayConfig({ preferGateway: true }),
    });
    const result = await adapter.providerNetwork.request({
      providerId: 'mangadex',
      url: API_URL,
    });
    expect(result.ok).toBe(false);
    if (result.ok) throw new Error('expected a gateway refusal');
    expect(result.error.code).toBe('platform.gateway-refused');
    expect(directCalls).toHaveLength(0);
  });

  it('preserves gateway quota 429 details and the longest retry-after horizon', async () => {
    const fetchImpl = vi.fn<FetchFn>(async (input) => {
      if (String(input).startsWith(API_ORIGIN)) throw new TypeError('Failed to fetch');
      return new Response(
        JSON.stringify({
          error: 'rate_limited',
          source: 'gateway_quota',
          scope: 'user_rate',
          host: 'api.mangadex.org',
          endpoint: 'api.mangadex.org/manga',
          retryAfterMs: 12_000,
          retryAfterSeconds: 12,
        }),
        {
          status: 429,
          headers: { 'content-type': 'application/json', 'retry-after': '15' },
        },
      );
    });
    const adapter = await setup({ fetchImpl, gateway: gatewayConfig() });

    const result = await adapter.providerNetwork.request({ providerId: 'mangadex', url: API_URL });

    expect(result.ok).toBe(false);
    if (result.ok) throw new Error('expected a gateway refusal');
    expect(result.error.code).toBe('platform.gateway-refused');
    expect(result.error.message).toBe(
      'Your shared gateway allowance is used up. Try again in 15s.',
    );
    expect(result.error.details).toEqual({
      status: 429,
      gatewayError: 'rate_limited',
      source: 'gateway_quota',
      scope: 'user_rate',
      host: 'api.mangadex.org',
      endpoint: 'api.mangadex.org/manga',
      retryAfterMs: 15_000,
      retryAfterSeconds: 15,
    });
  });

  it('classifies an upstream MangaDex park separately and honors a Retry-After HTTP date', async () => {
    const retryAt = new Date(Date.now() + 30_000).toUTCString();
    const fetchImpl = vi.fn<FetchFn>(async (input) => {
      if (String(input).startsWith(API_ORIGIN)) throw new TypeError('Failed to fetch');
      return new Response(
        JSON.stringify({
          error: 'rate_limited',
          source: 'upstream_mangadex',
          scope: 'endpoint_parked',
          host: 'api.mangadex.org',
          endpoint: 'api.mangadex.org/manga',
          retryAfterSeconds: 30,
        }),
        { status: 429, headers: { 'retry-after': retryAt } },
      );
    });
    const adapter = await setup({ fetchImpl, gateway: gatewayConfig() });

    const result = await adapter.providerNetwork.request({ providerId: 'mangadex', url: API_URL });

    expect(result.ok).toBe(false);
    if (result.ok) throw new Error('expected a gateway refusal');
    expect(result.error.message).toContain('MangaDex is limiting requests.');
    expect(result.error.message).toContain('Try again in 30s.');
    expect(result.error.details).toMatchObject({
      status: 429,
      gatewayError: 'rate_limited',
      source: 'upstream_mangadex',
      scope: 'endpoint_parked',
      retryAfterSeconds: 30,
    });
  });

  it('classifies the 503 budget refusal with its scope and horizon', async () => {
    const fetchImpl = vi.fn<FetchFn>(async (input) => {
      if (String(input).startsWith(API_ORIGIN)) throw new TypeError('Failed to fetch');
      return new Response(
        JSON.stringify({
          error: 'budget_reached',
          source: 'gateway_quota',
          scope: 'budget',
          retryAfterSeconds: 45,
        }),
        { status: 503, headers: { 'content-type': 'application/json', 'retry-after': '45' } },
      );
    });
    const adapter = await setup({ fetchImpl, gateway: gatewayConfig() });

    const result = await adapter.providerNetwork.request({ providerId: 'mangadex', url: API_URL });

    expect(result.ok).toBe(false);
    if (result.ok) throw new Error('expected a budget refusal');
    expect(result.error.message).toBe(
      'The shared gateway is at its limit right now. Try again in 45s.',
    );
    expect(result.error.details).toEqual({
      status: 503,
      gatewayError: 'budget_reached',
      source: 'gateway_quota',
      scope: 'budget',
      retryAfterMs: 45_000,
      retryAfterSeconds: 45,
    });
  });

  it('never falls back to direct when gateway-first image bytes are refused', async () => {
    const directCalls: string[] = [];
    const fetchImpl = vi.fn<FetchFn>(async (input) => {
      if (!String(input).startsWith('https://gateway.test/')) {
        directCalls.push(String(input));
        return new Response(new Uint8Array([1, 2, 3]), {
          status: 200,
          headers: { 'content-type': 'image/jpeg' },
        });
      }
      return new Response(JSON.stringify({ error: 'route_disabled' }), {
        status: 403,
        headers: { 'content-type': 'application/json' },
      });
    });
    const adapter = await setup({
      fetchImpl,
      gateway: gatewayConfig({ preferGateway: true }),
    });
    const result = await adapter.network.fetchBytes(IMAGE_URL, { providerId: 'mangadex' });
    expect(result.ok).toBe(false);
    if (result.ok) throw new Error('expected a gateway refusal');
    expect(result.error.code).toBe('platform.gateway-refused');
    expect(directCalls).toHaveLength(0);
  });

  it('refuses POST to a gateway-eligible provider before any network call', async () => {
    const fetchImpl = vi.fn<FetchFn>(async () => new Response('{}', { status: 200 }));
    const adapter = await setup({ fetchImpl, gateway: gatewayConfig() });
    const result = await adapter.providerNetwork.request({
      providerId: 'mangadex',
      url: API_URL,
      method: 'POST',
      body: '{}',
    });
    expect(result.ok).toBe(false);
    if (result.ok) throw new Error('expected POST refusal');
    expect(result.error.code).toBe('platform.gateway-refused');
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('names the operation of each call, and repeats the target after a 401', async () => {
    let tokenCalls = 0;
    const fetchImpl = vi.fn<FetchFn>(async (input, init) => {
      const url = String(input);
      if (!url.startsWith('https://gateway.test/')) {
        throw new TypeError('Failed to fetch');
      }
      const headers = new Headers(init?.headers);
      const target = new URLSearchParams(String(init?.body)).get('url') ?? '';
      if (target.includes('retry-401') && headers.get('authorization') === 'Bearer stale-token') {
        return new Response(JSON.stringify({ error: 'unauthenticated' }), {
          status: 401,
          headers: { 'content-type': 'application/json' },
        });
      }
      if (target.includes('uploads.mangadex.org')) {
        return new Response(new Uint8Array([1, 2, 3]), {
          status: 200,
          headers: { 'content-type': 'image/jpeg' },
        });
      }
      return new Response('{"ok":true}', {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    });
    const adapter = await setup({
      fetchImpl,
      gateway: gatewayConfig({
        preferGateway: true,
        getAccessToken: () => {
          tokenCalls += 1;
          return tokenCalls === 1 ? 'stale-token' : 'fresh-token';
        },
      }),
    });

    const retried = await adapter.providerNetwork.request({
      providerId: 'mangadex',
      url: 'https://api.mangadex.org/manga?title=retry-401',
      operation: 'search',
    });
    expect(retried.ok).toBe(true);
    for (const call of fetchImpl.mock.calls.slice(0, 2)) {
      expect(gatewayFields(call).get('url')).toContain('retry-401');
    }

    await adapter.providerNetwork.request({
      providerId: 'mangadex',
      url: 'https://api.mangadex.org/at-home/server/ch-1',
      operation: 'pages',
    });
    expect(gatewayFields(fetchImpl.mock.calls[2]).get('operation')).toBe('pages');

    await adapter.network.fetchBytes('https://uploads.mangadex.org/covers/m1/c.jpg', {
      providerId: 'mangadex',
      operation: 'cover',
    });
    expect(gatewayFields(fetchImpl.mock.calls[3]).get('operation')).toBe('cover');

    await adapter.network.fetchBytes('https://uploads.mangadex.org/data/hash/1.jpg', {
      providerId: 'mangadex',
      operation: 'page',
    });
    expect(gatewayFields(fetchImpl.mock.calls[4]).get('operation')).toBe('page');
  });

  it('propagates caller abort signals and maps gateway timeouts and 5xx image failures to typed retryable errors', async () => {
    let seenSignal: AbortSignal | null | undefined;
    const fetchImpl = vi.fn<FetchFn>(async (_input, init) => {
      seenSignal = init?.signal;
      return new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener(
          'abort',
          () => reject(new DOMException('Aborted', 'AbortError')),
          { once: true },
        );
      });
    });
    const adapter = await setup({ fetchImpl, gateway: gatewayConfig({ preferGateway: true }) });
    const controller = new AbortController();
    const pending = adapter.providerNetwork.request({
      providerId: 'mangadex',
      url: API_URL,
      operation: 'search',
      signal: controller.signal,
    });
    await vi.waitFor(() => expect(seenSignal).toBeDefined());
    controller.abort();
    await expect(pending).resolves.toMatchObject({
      ok: false,
      error: { code: 'platform.cancelled' },
    });
    expect(seenSignal?.aborted).toBe(true);

    const timedOut = await adapter.providerNetwork.request({
      providerId: 'mangadex',
      url: API_URL,
      operation: 'search',
      timeoutMs: 10,
    });
    expect(timedOut).toMatchObject({
      ok: false,
      error: { code: 'network.timeout', retryable: true },
    });

    const image502Adapter = await setup({
      fetchImpl: vi.fn<FetchFn>(
        async () =>
          new Response(JSON.stringify({ error: 'upstream_timeout' }), {
            status: 502,
            headers: { 'content-type': 'application/json' },
          }),
      ),
      gateway: gatewayConfig({ preferGateway: true }),
    });
    const cover502 = await image502Adapter.network.fetchBytes(IMAGE_URL, {
      providerId: 'mangadex',
      operation: 'cover',
    });
    expect(cover502).toMatchObject({
      ok: false,
      error: { code: 'network.http-status', retryable: true, details: { status: 502 } },
    });

    const image404Adapter = await setup({
      fetchImpl: vi.fn<FetchFn>(async () => new Response('missing', { status: 404 })),
      gateway: gatewayConfig({ preferGateway: true }),
    });
    const cover404 = await image404Adapter.network.fetchBytes(IMAGE_URL, {
      providerId: 'mangadex',
      operation: 'cover',
    });
    expect(cover404).toMatchObject({
      ok: false,
      error: { code: 'network.http-status', retryable: false, details: { status: 404 } },
    });
  });

  it('routes reviewed POST operations strictly through the gateway and refuses direct/untyped POST', async () => {
    const fetchImpl = vi.fn<FetchFn>(
      async () =>
        new Response('<ul><li>Ch 1</li></ul>', {
          status: 200,
          headers: { 'content-type': 'text/html' },
        }),
    );
    const adapter = createWebPlatformAdapter({
      fetch: fetchImpl,
      gateway: gatewayConfig(),
    });
    await adapter.providerNetwork.replaceProviders(
      [
        {
          providerId: 'mangasushi',
          domains: ['mangasushi.org'],
          gateway: { required: true, version: '1.0.0', digest: 'c'.repeat(64) },
        },
      ],
      1,
    );

    const postOk = await adapter.providerNetwork.request({
      providerId: 'mangasushi',
      url: 'https://mangasushi.org/manga/solo/ajax/chapters/',
      method: 'POST',
      operation: 'chapters',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: 'action=manga_get_chapters',
    });
    expect(postOk.ok).toBe(true);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const fields = gatewayFields(fetchImpl.mock.calls[0]);
    expect(fields.get('provider')).toBe('mangasushi');
    expect(fields.get('operation')).toBe('chapters');
    expect(fields.get('method')).toBe('POST');
    expect(fields.get('body')).toBe('action=manga_get_chapters');
    expect(fields.get('contentType')).toBe('application/x-www-form-urlencoded');
    expect(fields.get('url')).toBe('https://mangasushi.org/manga/solo/ajax/chapters/');

    // Missing operation on POST is refused before any network call.
    const untyped = await adapter.providerNetwork.request({
      providerId: 'mangasushi',
      url: 'https://mangasushi.org/manga/solo/ajax/chapters/',
      method: 'POST',
      body: 'action=manga_get_chapters',
    });
    expect(untyped).toMatchObject({
      ok: false,
      error: { code: 'platform.gateway-refused', details: { gatewayError: 'method_not_allowed' } },
    });
    expect(fetchImpl).toHaveBeenCalledTimes(1);

    // Signed-out POST is refused without contacting the site directly.
    const signedOutAdapter = createWebPlatformAdapter({
      fetch: fetchImpl,
      gateway: gatewayConfig({ getAccessToken: () => undefined }),
    });
    const signedOut = await signedOutAdapter.providerNetwork.request({
      providerId: 'mangasushi',
      url: 'https://mangasushi.org/manga/solo/ajax/chapters/',
      method: 'POST',
      operation: 'chapters',
      body: 'action=manga_get_chapters',
    });
    expect(signedOut).toMatchObject({
      ok: false,
      error: { code: 'platform.gateway-refused', details: { gatewayError: 'signed_out' } },
    });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });
});

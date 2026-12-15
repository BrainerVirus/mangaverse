import { describe, expect, it, vi } from 'vitest';
import { PROVIDER_OPERATION_NAMES } from '@app/extensions-sdk/contract-types';
import { ok, err, createAppError } from '@app/shared';

const { request, fetchBytes, state } = vi.hoisted(() => ({
  request: vi.fn<(...args: unknown[]) => unknown>(),
  fetchBytes: vi.fn<(...args: unknown[]) => unknown>(),
  state: { desktop: true },
}));

vi.mock('../../features/diagnostics/create-app-platform-adapter.js', () => ({
  hasDesktopBridge: () => state.desktop,
  createAppPlatformAdapter: () => ({
    providerNetwork: { request },
    network: { fetchBytes },
  }),
}));

import { createProviderFetch, createUserInitiatedFetch } from '../provider-fetch.js';

describe('createProviderFetch', () => {
  it('turns a provider request into IPC and adapts the reply to a Response', async () => {
    request.mockResolvedValue(
      ok({
        status: 200,
        headers: { 'content-type': 'application/json' },
        bodyText: '{"data":[]}',
        finalUrl: 'https://api.mangadex.org/manga',
      }),
    );
    const providerFetch = createProviderFetch('mangadex');

    const response = await providerFetch('https://api.mangadex.org/manga?limit=1', {
      method: 'POST',
      headers: { accept: 'application/json' },
      body: '{"q":"x"}',
    });

    expect(request).toHaveBeenCalledWith({
      providerId: 'mangadex',
      url: 'https://api.mangadex.org/manga?limit=1',
      method: 'POST',
      headers: { accept: 'application/json' },
      body: '{"q":"x"}',
    });
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe('application/json');
    expect(await response.text()).toBe('{"data":[]}');
  });

  it.each(PROVIDER_OPERATION_NAMES)(
    'forwards the typed operation %s from the request init to the platform transport',
    async (operation) => {
      request.mockClear();
      request.mockResolvedValue(
        ok({
          status: 200,
          headers: {},
          bodyText: '{}',
          finalUrl: 'https://api.mangadex.org/manga',
        }),
      );
      const providerFetch = createProviderFetch('mangadex');

      await providerFetch('https://api.mangadex.org/manga?limit=1', {
        method: 'GET',
        operation,
      } as RequestInit & { operation: string });

      expect(request).toHaveBeenCalledWith({
        providerId: 'mangadex',
        url: 'https://api.mangadex.org/manga?limit=1',
        method: 'GET',
        operation,
      });
    },
  );

  it.each([
    'unknown-op',
    'SEARCH',
    'BrowseLatest',
    'browseLatestX',
    'BROWSELATEST',
    'browsePopular ',
    'search ',
    '',
    null,
    1,
  ])(
    'refuses an invalid operation value %p with a typed failure before any network request',
    async (operation) => {
      request.mockClear();
      const providerFetch = createProviderFetch('mangadex');

      await expect(
        providerFetch('https://api.mangadex.org/manga?limit=1', {
          method: 'GET',
          operation,
        } as RequestInit & { operation: unknown }),
      ).rejects.toMatchObject({
        code: 'platform.invalid-request',
        message: 'The provider request named an unsupported operation.',
        retryable: false,
        details: { field: 'operation' },
      });
      expect(request).not.toHaveBeenCalled();
    },
  );

  it('keeps an absent operation on the legacy untyped path', async () => {
    request.mockClear();
    request.mockResolvedValue(
      ok({
        status: 200,
        headers: {},
        bodyText: '{}',
        finalUrl: 'https://api.mangadex.org/manga',
      }),
    );
    const providerFetch = createProviderFetch('mangadex');

    await providerFetch('https://api.mangadex.org/manga?limit=1', { method: 'GET' });

    expect(request).toHaveBeenCalledWith({
      providerId: 'mangadex',
      url: 'https://api.mangadex.org/manga?limit=1',
      method: 'GET',
    });
  });

  it('keeps a non-2xx status as a normal Response so the SDK decides', async () => {
    request.mockResolvedValue(
      ok({ status: 404, headers: {}, bodyText: 'nope', finalUrl: 'https://api.mangadex.org/x' }),
    );

    const response = await createProviderFetch('mangadex')('https://api.mangadex.org/x');

    expect(response.status).toBe(404);
    expect(response.ok).toBe(false);
  });

  it('throws a typed failure and honours an aborted signal', async () => {
    request.mockResolvedValue(
      err(
        createAppError({
          code: 'platform.invalid-url',
          message: 'Provider may not reach this host.',
        }),
      ),
    );
    const providerFetch = createProviderFetch('mangadex');

    await expect(providerFetch('https://evil.example/')).rejects.toThrow(
      'Provider may not reach this host.',
    );

    const controller = new AbortController();
    controller.abort();
    await expect(
      providerFetch('https://api.mangadex.org/x', { signal: controller.signal }),
    ).rejects.toThrow(/aborted/i);
  });
});

describe('createUserInitiatedFetch', () => {
  it('fetches manifest bytes through the platform and returns a Response', async () => {
    fetchBytes.mockResolvedValue(
      ok({ data: new TextEncoder().encode('{"id":"x"}').buffer, mimeType: 'application/json' }),
    );

    const response = await createUserInitiatedFetch()('https://registry.example/doc.json');

    expect(fetchBytes).toHaveBeenCalledWith('https://registry.example/doc.json');
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe('application/json');
    expect(await response.text()).toBe('{"id":"x"}');
  });

  it('throws when the platform refuses or returns no bytes', async () => {
    fetchBytes.mockResolvedValue(ok(undefined));
    await expect(createUserInitiatedFetch()('https://registry.example/doc.json')).rejects.toThrow(
      'Could not fetch',
    );
  });
});

describe('createProviderFetch edge cases', () => {
  const reply = {
    status: 200,
    headers: { 'content-type': 'text/plain' },
    bodyText: 'body',
    finalUrl: 'https://api.mangadex.org/final',
  };

  it('accepts URL, Request, valid step indexes, header iterables, URLSearchParams and custom methods', async () => {
    request.mockReset();
    request.mockResolvedValue(ok(reply));
    const onFinalUrl = vi.fn<(...args: any[]) => any>();
    const providerFetch = createProviderFetch('mangadex', { onFinalUrl });

    const fromUrl = await providerFetch(new URL('https://api.mangadex.org/url'), {
      method: 'post',
      headers: new Headers([['x-test', '1']]),
      body: new URLSearchParams({ q: 'a b' }),
      operation: 'search',
      stepIndex: 2,
    } as RequestInit & { operation: string; stepIndex: number });
    expect(fromUrl.status).toBe(200);
    expect(request).toHaveBeenLastCalledWith({
      providerId: 'mangadex',
      url: 'https://api.mangadex.org/url',
      method: 'POST',
      headers: { 'x-test': '1' },
      body: 'q=a+b',
      operation: 'search',
      stepIndex: 2,
    });
    expect(onFinalUrl).toHaveBeenCalledWith('https://api.mangadex.org/final');

    const fromRequest = await providerFetch(new Request('https://api.mangadex.org/req'), {
      method: 'TRACE',
      headers: {},
      body: 42 as never,
      stepIndex: 0,
    });
    expect(fromRequest.status).toBe(200);
    expect(request).toHaveBeenLastCalledWith({
      providerId: 'mangadex',
      url: 'https://api.mangadex.org/req',
      method: 'GET',
      stepIndex: 0,
    });
  });

  it.each([-1, 1.5, 3, '0', null])('rejects invalid step index %p', async (stepIndex) => {
    request.mockReset();
    await expect(
      createProviderFetch('mangadex')('https://api.mangadex.org/x', {
        stepIndex,
      } as RequestInit & { stepIndex: unknown }),
    ).rejects.toMatchObject({ code: 'platform.invalid-request' });
    expect(request).not.toHaveBeenCalled();
  });

  it.each([201, 204, 205, 304])('maps body presence for status %i', async (status) => {
    request.mockReset();
    request.mockResolvedValue(ok({ ...reply, status }));
    const response = await createProviderFetch('mangadex')('https://api.mangadex.org/x');
    const expectedBody = status === 204 || status === 205 || status === 304 ? '' : 'body';
    expect(await response.text()).toBe(expectedBody);
  });

  it('rejects with the abort reason for an in-flight Error abort and wraps non-Errors', async () => {
    request.mockReset();
    request.mockImplementation(() => new Promise(() => {}));
    const errorController = new AbortController();
    const withError = createProviderFetch('mangadex')('https://api.mangadex.org/x', {
      signal: errorController.signal,
    });
    errorController.abort(new Error('timeout'));
    await expect(withError).rejects.toThrow('timeout');

    const stringController = new AbortController();
    const withString = createProviderFetch('mangadex')('https://api.mangadex.org/x', {
      signal: stringController.signal,
    });
    stringController.abort('stop');
    await expect(withString).rejects.toThrow(/aborted/i);
  });

  it('uses the page fetch on web and surfaces fetchBytes errors on desktop', async () => {
    state.desktop = false;
    const fakeFetch = vi.fn<(...args: any[]) => any>(async () => new Response('web'));
    vi.stubGlobal('fetch', fakeFetch);
    try {
      const response = await createUserInitiatedFetch()('https://registry.example/doc.json');
      expect(fakeFetch).toHaveBeenCalledWith('https://registry.example/doc.json');
      expect(await response.text()).toBe('web');
    } finally {
      state.desktop = true;
      vi.unstubAllGlobals();
    }

    fetchBytes.mockResolvedValueOnce(
      err(createAppError({ code: 'platform.unexpected', message: 'blocked' })),
    );
    await expect(createUserInitiatedFetch()('https://registry.example/doc.json')).rejects.toThrow(
      'blocked',
    );
  });
});

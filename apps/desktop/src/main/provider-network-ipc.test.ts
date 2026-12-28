import { describe, expect, it, vi } from 'vitest';
import {
  WEB_TRAFFIC_ACCEPT,
  WEB_TRAFFIC_ACCEPT_LANGUAGE,
  WEB_TRAFFIC_USER_AGENT,
} from '@app/shared';
import { PLATFORM_IPC } from '@app/platform';
import type { RequestHop } from './main-process-fetch.js';
import { createProviderAllowlist } from './provider-allowlist.js';
import { registerProviderNetworkIpc } from './provider-network-ipc.js';

function register(opts: { trusted?: boolean; requestHop?: RequestHop; online?: boolean } = {}) {
  const put = vi.fn<(...args: unknown[]) => Promise<string>>(async () => 'page://store/abc');
  const handlers = new Map<string, (...args: unknown[]) => Promise<unknown>>();
  const ipcMain = {
    handle: (channel: string, fn: (...args: unknown[]) => Promise<unknown>) => {
      handlers.set(channel, fn);
    },
  };
  const allowlist = createProviderAllowlist();
  const requestHop =
    opts.requestHop ??
    vi.fn<RequestHop>(async () => ({
      kind: 'response',
      status: 200,
      headers: { 'content-type': 'application/json', 'set-cookie': 'secret=1' },
      body: Buffer.from('{"ok":true}'),
      finalUrl: 'https://api.mangadex.org/manga',
    }));
  const log = vi.fn<(event: { code: string; url?: string }) => void>();
  registerProviderNetworkIpc({
    ipcMain: ipcMain as never,
    allowlist,
    isTrustedFrame: (() => opts.trusted !== false) as never,
    networkTransport: {
      resolveHostAddresses: async (hostname) =>
        hostname === 'missing.example'
          ? []
          : hostname === 'api.mangadex.org' ||
              hostname === 'example.com' ||
              hostname === 'img.mangagoku.com' ||
              hostname === 'img-r1.2xstorage.com' ||
              hostname === 'www.mangagoku.com'
            ? ['93.184.216.34']
            : ['127.0.0.1'],
      requestHop,
      log,
    },
    pageStore: {
      put,
      urlFor: async () => undefined,
      delete: async () => undefined,
      listKeys: async () => [],
      resolve: async () => ({ kind: 'refused' as const, status: 404 as const }),
    },
    isOnline: () => opts.online !== false,
  });
  const call = (channel: string, ...args: unknown[]) =>
    handlers.get(channel)!({ senderFrame: {} as never }, ...args);
  const replace = (
    providers: readonly { providerId: string; domains: readonly string[] }[],
    revision = 1,
  ) => call(PLATFORM_IPC.PROVIDER_NETWORK_REPLACE, { providers, revision });
  return { allowlist, call, replace, requestHop, log, put };
}

describe('registerProviderNetworkIpc', () => {
  it('replaces the table with manifest domains and lets only those hosts through', async () => {
    const { allowlist, replace } = register();

    const result = (await replace([
      { providerId: 'mangadex', domains: ['api.mangadex.org', '*.mangadex.network'] },
    ])) as { ok: boolean };

    expect(result.ok).toBe(true);
    expect(allowlist.allowsUrl('mangadex', 'https://api.mangadex.org/manga')).toBe(true);
    expect(allowlist.allowsUrl('mangadex', 'https://evil.example/manga')).toBe(false);
  });

  it('removes every provider the snapshot omits', async () => {
    const { allowlist, replace } = register();
    await replace([
      { providerId: 'mangadex', domains: ['api.mangadex.org'] },
      { providerId: 'other', domains: ['api.other.example'] },
    ]);
    expect(allowlist.size()).toBe(2);

    await replace([{ providerId: 'mangadex', domains: ['api.mangadex.org'] }], 2);

    expect(allowlist.size()).toBe(1);
    expect(allowlist.allowsUrl('other', 'https://api.other.example/x')).toBe(false);
  });

  it('ignores a stale revision so an older snapshot cannot re-register a disabled provider', async () => {
    const { allowlist, replace } = register();
    await replace([{ providerId: 'mangadex', domains: ['api.mangadex.org'] }], 2);

    const stale = (await replace([{ providerId: 'stale', domains: ['api.stale.example'] }], 1)) as {
      ok: boolean;
    };

    expect(stale.ok).toBe(false);
    expect(allowlist.allowsUrl('mangadex', 'https://api.mangadex.org/manga')).toBe(true);
    expect(allowlist.allowsUrl('stale', 'https://api.stale.example/x')).toBe(false);
  });

  it('refuses a payload that carries a scheme or an invalid provider id', async () => {
    const { call } = register();

    const badDomain = (await call(PLATFORM_IPC.PROVIDER_NETWORK_REPLACE, {
      revision: 1,
      providers: [{ providerId: 'mangadex', domains: ['https://api.mangadex.org'] }],
    })) as { ok: boolean };
    const badId = (await call(PLATFORM_IPC.PROVIDER_NETWORK_REPLACE, {
      revision: 1,
      providers: [{ providerId: 'bad id', domains: ['api.mangadex.org'] }],
    })) as { ok: boolean };

    expect(badDomain.ok).toBe(false);
    expect(badId.ok).toBe(false);
  });

  it('runs a registered provider request in main and filters the response headers', async () => {
    const { replace, call, requestHop } = register();
    await replace([{ providerId: 'mangadex', domains: ['api.mangadex.org'] }]);

    const result = (await call(PLATFORM_IPC.PROVIDER_NETWORK_REQUEST, {
      providerId: 'mangadex',
      url: 'https://api.mangadex.org/manga',
      headers: { accept: 'application/json' },
    })) as {
      ok: boolean;
      value?: { status: number; headers: Record<string, string>; bodyText: string };
    };

    expect(result.ok).toBe(true);
    expect(result.value).toMatchObject({ status: 200, bodyText: '{"ok":true}' });
    expect(result.value?.headers).toEqual({ 'content-type': 'application/json' });
    expect(result.value?.headers).not.toHaveProperty('set-cookie');
    expect(requestHop).toHaveBeenCalledOnce();
    expect(requestHop.mock.calls[0]?.[0]).toMatchObject({
      address: '93.184.216.34',
      method: 'GET',
      headers: { accept: 'application/json' },
    });
  });

  it('refuses a request for an unknown provider or an undeclared host', async () => {
    const { replace, call, requestHop } = register();
    await replace([{ providerId: 'mangadex', domains: ['api.mangadex.org'] }]);

    const unknownProvider = (await call(PLATFORM_IPC.PROVIDER_NETWORK_REQUEST, {
      providerId: 'other',
      url: 'https://api.mangadex.org/manga',
    })) as { ok: boolean; error?: { code?: string } };
    const undeclaredHost = (await call(PLATFORM_IPC.PROVIDER_NETWORK_REQUEST, {
      providerId: 'mangadex',
      url: 'https://evil.example/manga',
    })) as { ok: boolean };

    expect(unknownProvider.ok).toBe(false);
    expect(unknownProvider.error?.code).toBe('network.blocked-url');
    expect(undeclaredHost.ok).toBe(false);
    expect(requestHop).not.toHaveBeenCalled();
  });

  it('sends only the failed hostname to the renderer for the DNS suggestion', async () => {
    const { replace, call, requestHop } = register();
    await replace([{ providerId: 'provider', domains: ['missing.example'] }]);

    const result = await call(PLATFORM_IPC.PROVIDER_NETWORK_REQUEST, {
      providerId: 'provider',
      url: 'https://missing.example/private-path?token=do-not-send',
    });

    expect(result).toMatchObject({
      ok: false,
      error: { code: 'network.dns-failed', details: { dnsHostname: 'missing.example' } },
    });
    expect(JSON.stringify(result)).not.toMatch(/private-path|do-not-send/);
    expect(requestHop).not.toHaveBeenCalled();
  });

  it('refuses a redirect to a host the provider did not declare, before that hop', async () => {
    const requestHop = vi.fn<RequestHop>(async () => ({
      kind: 'redirect',
      location: 'https://evil.example/steal',
      status: 302,
    }));
    const { replace, call } = register({ requestHop });
    await replace([{ providerId: 'mangadex', domains: ['api.mangadex.org'] }]);

    const result = (await call(PLATFORM_IPC.PROVIDER_NETWORK_REQUEST, {
      providerId: 'mangadex',
      url: 'https://api.mangadex.org/manga',
    })) as { ok: boolean; error?: { code?: string } };

    expect(result.ok).toBe(false);
    expect(result.error?.code).toBe('network.blocked-url');
    expect(requestHop).toHaveBeenCalledOnce();
  });

  it('returns a non-2xx provider response as a status, not an IPC error', async () => {
    const requestHop = vi.fn<RequestHop>(async () => ({
      kind: 'response',
      status: 404,
      headers: { 'content-type': 'application/json' },
      body: Buffer.from('{"error":"not_found"}'),
      finalUrl: 'https://api.mangadex.org/manga',
    }));
    const { replace, call } = register({ requestHop });
    await replace([{ providerId: 'mangadex', domains: ['api.mangadex.org'] }]);

    const result = (await call(PLATFORM_IPC.PROVIDER_NETWORK_REQUEST, {
      providerId: 'mangadex',
      url: 'https://api.mangadex.org/manga',
    })) as { ok: boolean; value?: { status: number } };

    expect(result.ok).toBe(true);
    expect(result.value?.status).toBe(404);
  });

  it('fetches and stores a page in main, returning only its URL and size', async () => {
    const requestHop = vi.fn<RequestHop>(async () => ({
      kind: 'response',
      status: 200,
      headers: { 'content-type': 'image/jpeg' },
      body: Buffer.from([0xff, 0xd8, 0xff]),
      finalUrl: 'https://api.mangadex.org/page.png',
    }));
    const { replace, call, put } = register({ requestHop });
    await replace([{ providerId: 'mangadex', domains: ['api.mangadex.org'] }]);

    const result = (await call(PLATFORM_IPC.PROVIDER_NETWORK_STORE, {
      providerId: 'mangadex',
      url: 'https://api.mangadex.org/page.png',
      key: 'page:mangadex:m:c:0',
    })) as {
      ok: boolean;
      value?: { url: string; mimeType: string; byteSize: number };
    };

    expect(result.ok).toBe(true);
    expect(result.value).toEqual({ url: 'page://store/abc', mimeType: 'image/jpeg', byteSize: 3 });
    expect(result.value).not.toHaveProperty('data');
    expect(requestHop).toHaveBeenCalledOnce();
    expect(put).toHaveBeenCalledWith('page:mangadex:m:c:0', expect.any(Uint8Array), 'image/jpeg');
  });

  it('sends a declared page referer on the main fetch and refuses a foreign or non-root referer', async () => {
    const requestHop = vi.fn<RequestHop>(async (request) => ({
      kind: 'response',
      status: 200,
      headers: { 'content-type': 'image/jpeg' },
      body: Buffer.from([0xff, 0xd8, 0xff]),
      finalUrl: request.url.toString(),
    }));
    const { replace, call, put } = register({ requestHop });
    await replace([
      { providerId: 'mangagoku', domains: ['www.mangagoku.com', 'img.mangagoku.com'] },
    ]);

    const stored = (await call(PLATFORM_IPC.PROVIDER_NETWORK_STORE, {
      providerId: 'mangagoku',
      url: 'https://img.mangagoku.com/page.jpg',
      key: 'page:mangagoku:m:c:0',
      referer: 'https://www.mangagoku.com/',
    })) as { ok: boolean };
    expect(stored.ok).toBe(true);
    expect(requestHop).toHaveBeenCalledOnce();
    expect(requestHop.mock.calls[0]?.[0]).toMatchObject({
      headers: { referer: 'https://www.mangagoku.com/' },
    });
    expect(put).toHaveBeenCalledOnce();

    requestHop.mockClear();
    put.mockClear();
    const foreign = (await call(PLATFORM_IPC.PROVIDER_NETWORK_STORE, {
      providerId: 'mangagoku',
      url: 'https://img.mangagoku.com/page.jpg',
      key: 'page:mangagoku:m:c:1',
      referer: 'https://evil.example/',
    })) as { ok: boolean; error?: { code?: string } };
    expect(foreign).toMatchObject({ ok: false, error: { code: 'network.request-denied' } });

    const chapterPage = (await call(PLATFORM_IPC.PROVIDER_NETWORK_STORE, {
      providerId: 'mangagoku',
      url: 'https://img.mangagoku.com/page.jpg',
      key: 'page:mangagoku:m:c:2',
      referer: 'https://www.mangagoku.com/series/1',
    })) as { ok: boolean; error?: { code?: string } };
    expect(chapterPage).toMatchObject({ ok: false, error: { code: 'network.request-denied' } });
    expect(requestHop).not.toHaveBeenCalled();
    expect(put).not.toHaveBeenCalled();
  });

  it('sends the declared cover referer on a cover store call and leaves un-opted covers referer-less', async () => {
    const requestHop = vi.fn<RequestHop>(async (request) => ({
      kind: 'response',
      status: 200,
      headers: { 'content-type': 'image/jpeg' },
      body: Buffer.from([0xff, 0xd8, 0xff]),
      finalUrl: request.url.toString(),
    }));
    const { replace, call, put } = register({ requestHop });
    await replace([
      {
        providerId: 'mangagoku',
        domains: ['www.mangagoku.com', 'img-r1.2xstorage.com'],
      },
      { providerId: 'mangadex', domains: ['api.mangadex.org'] },
    ]);

    const stored = (await call(PLATFORM_IPC.PROVIDER_NETWORK_STORE, {
      providerId: 'mangagoku',
      url: 'https://img-r1.2xstorage.com/thumb/solo-leveling.webp',
      key: 'page:cover:mangagoku:m1',
      referer: 'https://www.mangagoku.com/',
    })) as { ok: boolean };
    expect(stored.ok).toBe(true);
    expect(requestHop.mock.calls[0]?.[0]).toMatchObject({
      headers: {
        'user-agent': WEB_TRAFFIC_USER_AGENT,
        accept: WEB_TRAFFIC_ACCEPT.image,
        'accept-language': WEB_TRAFFIC_ACCEPT_LANGUAGE,
        referer: 'https://www.mangagoku.com/',
      },
    });
    expect(put).toHaveBeenCalledWith(
      'page:cover:mangagoku:m1',
      expect.any(Uint8Array),
      'image/jpeg',
    );

    requestHop.mockClear();
    put.mockClear();
    const foreign = (await call(PLATFORM_IPC.PROVIDER_NETWORK_STORE, {
      providerId: 'mangagoku',
      url: 'https://img-r1.2xstorage.com/thumb/solo-leveling.webp',
      key: 'page:cover:mangagoku:m2',
      referer: 'https://evil.example/',
    })) as { ok: boolean; error?: { code?: string } };
    expect(foreign).toMatchObject({ ok: false, error: { code: 'network.request-denied' } });
    expect(requestHop).not.toHaveBeenCalled();
    expect(put).not.toHaveBeenCalled();

    const plain = (await call(PLATFORM_IPC.PROVIDER_NETWORK_STORE, {
      providerId: 'mangadex',
      url: 'https://api.mangadex.org/cover.jpg',
      key: 'page:cover:mangadex:m1',
    })) as { ok: boolean };
    expect(plain.ok).toBe(true);
    expect(requestHop.mock.calls[0]?.[0]).toMatchObject({
      headers: {
        'user-agent': WEB_TRAFFIC_USER_AGENT,
        accept: WEB_TRAFFIC_ACCEPT.image,
        'accept-language': WEB_TRAFFIC_ACCEPT_LANGUAGE,
      },
    });
    expect(requestHop.mock.calls[0]?.[0].headers?.referer).toBeUndefined();
    expect(put).toHaveBeenCalledWith(
      'page:cover:mangadex:m1',
      expect.any(Uint8Array),
      'image/jpeg',
    );
  });

  it('refuses JXL bytes typed even when the server labels them image/jpeg, and never writes the store', async () => {
    const requestHop = vi.fn<RequestHop>(async () => ({
      kind: 'response',
      status: 200,
      headers: { 'content-type': 'image/jpeg' },
      body: Buffer.from([0xff, 0x0a, 0x00, 0x01]),
      finalUrl: 'https://api.mangadex.org/page.jpg',
    }));
    const { replace, call, put } = register({ requestHop });
    await replace([{ providerId: 'mangadex', domains: ['api.mangadex.org'] }]);

    const mismatch = (await call(PLATFORM_IPC.PROVIDER_NETWORK_STORE, {
      providerId: 'mangadex',
      url: 'https://api.mangadex.org/page.jpg',
      key: 'page:mangadex:m:c:0',
    })) as { ok: boolean; error?: { code?: string } };
    expect(mismatch).toMatchObject({ ok: false, error: { code: 'image.mime-mismatch' } });
    expect(put).not.toHaveBeenCalled();

    const boxed = vi.fn<RequestHop>(async () => ({
      kind: 'response',
      status: 200,
      headers: { 'content-type': 'image/jxl' },
      body: Buffer.from([0, 0, 0, 0x0c, 0x4a, 0x58, 0x4c, 0x20, 0x0d, 0x0a, 0x87, 0x0a]),
      finalUrl: 'https://api.mangadex.org/page.jxl',
    }));
    const second = register({ requestHop: boxed });
    await second.replace([{ providerId: 'mangadex', domains: ['api.mangadex.org'] }]);
    const unsupported = (await second.call(PLATFORM_IPC.PROVIDER_NETWORK_STORE, {
      providerId: 'mangadex',
      url: 'https://api.mangadex.org/page.jxl',
      key: 'page:mangadex:m:c:1',
    })) as { ok: boolean; error?: { code?: string } };
    expect(unsupported).toMatchObject({ ok: false, error: { code: 'image.unsupported-format' } });
    expect(second.put).not.toHaveBeenCalled();
  });

  it('normalizes benign raster MIME aliases to the sniffed type when storing', async () => {
    const webp = Buffer.from([0x52, 0x49, 0x46, 0x46, 0x10, 0, 0, 0, 0x57, 0x45, 0x42, 0x50, 0, 0]);
    const requestHop = vi.fn<RequestHop>(async () => ({
      kind: 'response',
      status: 200,
      headers: { 'content-type': 'image/jpeg' },
      body: webp,
      finalUrl: 'https://api.mangadex.org/page.jpg',
    }));
    const { replace, call, put } = register({ requestHop });
    await replace([{ providerId: 'mangadex', domains: ['api.mangadex.org'] }]);

    const result = (await call(PLATFORM_IPC.PROVIDER_NETWORK_STORE, {
      providerId: 'mangadex',
      url: 'https://api.mangadex.org/page.jpg',
      key: 'page:mangadex:m:c:0',
    })) as { ok: boolean; value?: { mimeType?: string } };
    expect(result).toMatchObject({ ok: true, value: { mimeType: 'image/webp' } });
    expect(put).toHaveBeenCalledWith('page:mangadex:m:c:0', expect.any(Uint8Array), 'image/webp');
  });

  it('refuses bytes whose Content-Type declares a non-raster image type', async () => {
    const requestHop = vi.fn<RequestHop>(async () => ({
      kind: 'response',
      status: 200,
      headers: { 'content-type': 'image/svg+xml' },
      body: Buffer.from([0xff, 0xd8, 0xff, 0xe0]),
      finalUrl: 'https://api.mangadex.org/page.svg',
    }));
    const { replace, call, put } = register({ requestHop });
    await replace([{ providerId: 'mangadex', domains: ['api.mangadex.org'] }]);

    const result = (await call(PLATFORM_IPC.PROVIDER_NETWORK_STORE, {
      providerId: 'mangadex',
      url: 'https://api.mangadex.org/page.svg',
      key: 'page:mangadex:m:c:0',
    })) as { ok: boolean; error?: { code?: string } };
    expect(result).toMatchObject({ ok: false, error: { code: 'image.mime-mismatch' } });
    expect(put).not.toHaveBeenCalled();
  });

  it('refuses to store from a host the provider did not declare', async () => {
    const { replace, call, put, requestHop } = register();
    await replace([{ providerId: 'mangadex', domains: ['api.mangadex.org'] }]);

    const result = (await call(PLATFORM_IPC.PROVIDER_NETWORK_STORE, {
      providerId: 'mangadex',
      url: 'https://evil.example/page.png',
      key: 'page:mangadex:m:c:0',
    })) as { ok: boolean };

    expect(result.ok).toBe(false);
    expect(put).not.toHaveBeenCalled();
    expect(requestHop).not.toHaveBeenCalled();
  });

  it('Given a user-supplied public cover on a non-provider host, When storing it, Then main stores it', async () => {
    const requestHop = vi.fn<RequestHop>(async () => ({
      kind: 'response',
      status: 200,
      headers: { 'content-type': 'image/jpeg' },
      body: Buffer.from([0xff, 0xd8, 0xff]),
      finalUrl: 'https://example.com/cover.jpg',
    }));
    const { call, put, replace } = register({ requestHop });
    await replace([{ providerId: 'mangadex', domains: ['api.mangadex.org'] }]);

    const result = (await call(PLATFORM_IPC.PROVIDER_NETWORK_STORE_USER_INITIATED, {
      url: 'https://example.com/cover.jpg',
      key: 'page:cover:mangadex:m',
    })) as {
      ok: boolean;
      value?: { url: string; mimeType: string; byteSize: number };
    };

    expect(result.ok).toBe(true);
    expect(result.value).toEqual({ url: 'page://store/abc', mimeType: 'image/jpeg', byteSize: 3 });
    expect(result.value).not.toHaveProperty('data');
    expect(requestHop).toHaveBeenCalledOnce();
    expect(put).toHaveBeenCalledWith('page:cover:mangadex:m', expect.any(Uint8Array), 'image/jpeg');
  });

  it('Given a user-supplied private cover, When storing it, Then main refuses before any connection', async () => {
    const { call, put, requestHop } = register();

    const result = (await call(PLATFORM_IPC.PROVIDER_NETWORK_STORE_USER_INITIATED, {
      url: 'http://private.test/cover.jpg',
      key: 'page:cover:mangadex:m',
    })) as { ok: boolean; error?: { code?: string } };

    expect(result.ok).toBe(false);
    expect(result.error?.code).toBe('network.blocked-address');
    expect(put).not.toHaveBeenCalled();
    expect(requestHop).not.toHaveBeenCalled();
  });

  it('Given a registered provider host, When a custom cover names it, Then main refuses before any request', async () => {
    const { replace, call, put, requestHop, log } = register();
    await replace([{ providerId: 'mangadex', domains: ['api.mangadex.org'] }]);

    const result = (await call(PLATFORM_IPC.PROVIDER_NETWORK_STORE_USER_INITIATED, {
      url: 'https://api.mangadex.org/cover.jpg',
      key: 'page:cover:mangadex:m',
    })) as { ok: boolean; error?: { code?: string } };

    expect(result.ok).toBe(false);
    expect(result.error?.code).toBe('network.blocked-url');
    expect(requestHop).not.toHaveBeenCalled();
    expect(put).not.toHaveBeenCalled();
    expect(log).toHaveBeenCalledWith(
      expect.objectContaining({
        code: 'network.blocked-url',
        url: 'https://api.mangadex.org/cover.jpg',
      }),
    );
  });

  it('Given a public cover that redirects to a provider host, When storing it, Then main refuses the redirect', async () => {
    const requestHop = vi.fn<RequestHop>(async () => ({
      kind: 'redirect' as const,
      location: 'https://api.mangadex.org/at-home/server/x',
      status: 302,
    }));
    const { replace, call, put } = register({ requestHop });
    await replace([{ providerId: 'mangadex', domains: ['api.mangadex.org'] }]);

    const result = (await call(PLATFORM_IPC.PROVIDER_NETWORK_STORE_USER_INITIATED, {
      url: 'https://example.com/cover.jpg',
      key: 'page:cover:mangadex:m',
    })) as { ok: boolean };

    expect(result.ok).toBe(false);
    expect(requestHop).toHaveBeenCalledOnce();
    expect(put).not.toHaveBeenCalled();
  });

  it('Given an allowed provider, When it is revoked, Then its next request is refused', async () => {
    const { replace, call, requestHop } = register();
    await replace([{ providerId: 'mangadex', domains: ['api.mangadex.org'] }], 5);

    const revoked = (await call(PLATFORM_IPC.PROVIDER_NETWORK_REVOKE, {
      providerId: 'mangadex',
      revision: 6,
    })) as { ok: boolean };
    const request = (await call(PLATFORM_IPC.PROVIDER_NETWORK_REQUEST, {
      providerId: 'mangadex',
      url: 'https://api.mangadex.org/manga',
    })) as { ok: boolean };

    expect(revoked.ok).toBe(true);
    expect(request.ok).toBe(false);
    expect(requestHop).not.toHaveBeenCalled();
  });

  it('applies a revoke with an older revision and fences snapshots older than it', async () => {
    const { allowlist, replace, call } = register();
    await replace([{ providerId: 'mangadex', domains: ['api.mangadex.org'] }], 10);

    await call(PLATFORM_IPC.PROVIDER_NETWORK_REVOKE, { providerId: 'mangadex', revision: 3 });
    expect(allowlist.allowsUrl('mangadex', 'https://api.mangadex.org/manga')).toBe(false);

    await call(PLATFORM_IPC.PROVIDER_NETWORK_REVOKE, { providerId: 'other', revision: 20 });
    // A snapshot taken before the revoke, still carrying the provider, arrives late.
    await replace([{ providerId: 'mangadex', domains: ['api.mangadex.org'] }], 15);
    expect(allowlist.allowsUrl('mangadex', 'https://api.mangadex.org/manga')).toBe(false);
  });

  it('refuses a snapshot at the same revision as an earlier revoke', async () => {
    const { allowlist, replace, call } = register();
    await replace([{ providerId: 'mangadex', domains: ['api.mangadex.org'] }], 10);

    // The revoke carries an older revision but still fences the newest one seen.
    await call(PLATFORM_IPC.PROVIDER_NETWORK_REVOKE, { providerId: 'mangadex', revision: 3 });
    const fenced = (await replace(
      [{ providerId: 'mangadex', domains: ['api.mangadex.org'] }],
      10,
    )) as { ok: boolean };
    expect(fenced.ok).toBe(false);
    expect(allowlist.allowsUrl('mangadex', 'https://api.mangadex.org/manga')).toBe(false);

    // A strictly newer snapshot is a legitimate re-enable and restores access.
    const reenabled = (await replace(
      [{ providerId: 'mangadex', domains: ['api.mangadex.org'] }],
      11,
    )) as { ok: boolean };
    expect(reenabled.ok).toBe(true);
    expect(allowlist.allowsUrl('mangadex', 'https://api.mangadex.org/manga')).toBe(true);
  });

  it('assigns strictly increasing revisions from main', async () => {
    const { call } = register();
    const first = (await call(PLATFORM_IPC.PROVIDER_NETWORK_NEXT_REVISION)) as {
      ok: boolean;
      value?: number;
    };
    const second = (await call(PLATFORM_IPC.PROVIDER_NETWORK_NEXT_REVISION)) as {
      ok: boolean;
      value?: number;
    };

    expect(first.ok).toBe(true);
    expect(second.ok).toBe(true);
    expect(second.value).toBeGreaterThan(first.value ?? 0);
  });

  it('refuses a revoke from a frame that is not the app frame', async () => {
    const { call } = register({ trusted: false });

    const result = (await call(PLATFORM_IPC.PROVIDER_NETWORK_REVOKE, {
      providerId: 'mangadex',
      revision: 1,
    })) as { ok: boolean };

    expect(result.ok).toBe(false);
  });

  it('refuses a registration from a frame that is not the app frame', async () => {
    const { allowlist, replace } = register({ trusted: false });

    const result = (await replace([{ providerId: 'mangadex', domains: ['api.mangadex.org'] }])) as {
      ok: boolean;
    };

    expect(result.ok).toBe(false);
    expect(allowlist.size()).toBe(0);
  });

  it('probes only the neutral control host or a registered provider', async () => {
    const { replace, call, requestHop } = register();
    await replace([{ providerId: 'mangadex', domains: ['api.mangadex.org'] }]);

    const neutral = (await call(PLATFORM_IPC.NETWORK_PROBE, { target: 'neutral' })) as {
      ok: boolean;
      value?: { outcome: string };
    };
    const registered = (await call(PLATFORM_IPC.NETWORK_PROBE, { target: 'mangadex' })) as {
      ok: boolean;
      value?: { outcome: string };
    };
    const unregistered = (await call(PLATFORM_IPC.NETWORK_PROBE, {
      target: 'evil.example',
    })) as { ok: boolean };

    expect(neutral).toMatchObject({ ok: true, value: { outcome: 'reachable' } });
    expect(registered).toMatchObject({ ok: true, value: { outcome: 'reachable' } });
    expect(unregistered.ok).toBe(false);
    expect(requestHop.mock.calls.map(([request]) => request.url.hostname)).toEqual([
      'example.com',
      'api.mangadex.org',
    ]);
  });

  it('cannot probe a provider that only declares wildcard domains', async () => {
    const { replace, call, requestHop } = register();
    await replace([{ providerId: 'mangadex', domains: ['*.mangadex.network'] }]);

    const result = (await call(PLATFORM_IPC.NETWORK_PROBE, { target: 'mangadex' })) as {
      ok: boolean;
    };

    expect(result.ok).toBe(false);
    expect(requestHop).not.toHaveBeenCalled();
  });

  it('reports offline without touching the network when the device is offline', async () => {
    const { replace, call, requestHop } = register({ online: false });
    await replace([{ providerId: 'mangadex', domains: ['api.mangadex.org'] }]);

    const result = (await call(PLATFORM_IPC.NETWORK_PROBE, { target: 'mangadex' })) as {
      ok: boolean;
      value?: { outcome: string; cause?: string };
    };

    expect(result).toMatchObject({ ok: true, value: { outcome: 'offline', cause: 'offline' } });
    expect(requestHop).not.toHaveBeenCalled();
  });

  it('maps a 403 probe answer to refused without reading its body', async () => {
    const requestHop = vi.fn<RequestHop>(async (request) => ({
      kind: 'response' as const,
      status: 403,
      headers: { 'content-type': 'text/html' },
      body: Buffer.alloc(0),
      finalUrl: request.url.toString(),
    }));
    const { replace, call } = register({ requestHop });
    await replace([{ providerId: 'mangadex', domains: ['api.mangadex.org'] }]);

    const result = (await call(PLATFORM_IPC.NETWORK_PROBE, { target: 'mangadex' })) as {
      ok: boolean;
      value?: { outcome: string; cause?: string };
    };

    expect(result).toMatchObject({ ok: true, value: { outcome: 'refused', cause: 'blocked' } });
    expect(requestHop.mock.calls[0]?.[0]).toMatchObject({ readBody: false, method: 'GET' });
    expect(requestHop.mock.calls[0]?.[0]?.url.toString()).toBe('https://api.mangadex.org/');
  });
});

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PLATFORM_IPC, providerTransportPolicySchema } from '@app/platform';
import type { ProviderNetworkRegistration, ProviderTransportPolicy } from '@app/platform';
import type { HopReply, HopRequest, RequestHop } from './main-process-fetch.js';
import { createProviderAllowlist } from './provider-allowlist.js';
import { registerProviderNetworkIpc } from './provider-network-ipc.js';
import { authorizeProviderRequest } from './provider-transport-policy.js';
import { createProviderSessionStore } from './provider-session-store.js';
import type {
  ProviderClearanceSolveResult,
  ProviderClearanceSolver,
} from './provider-clearance-window.js';
import type { ElectronSafeStorageLike } from './secure-storage.js';

const cleanups: (() => void)[] = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
});

function tempDirectory(): string {
  const directory = mkdtempSync(join(tmpdir(), 'mangaverse-provider-ipc-'));
  cleanups.push(() => rmSync(directory, { recursive: true, force: true }));
  return directory;
}

function fakeStorage(): ElectronSafeStorageLike & { getSelectedStorageBackend: () => string } {
  return {
    isAsyncEncryptionAvailable: async () => true,
    encryptStringAsync: async (value: string) =>
      Buffer.from(value, 'utf8').toString('base64') as never,
    decryptStringAsync: async (encrypted: Buffer) => ({
      result: Buffer.from(encrypted.toString('utf8'), 'base64').toString('utf8'),
    }),
    getSelectedStorageBackend: () => 'gnome_libsecret',
  };
}

function policy(
  overrides: Partial<ProviderTransportPolicy['operations']> = {},
): ProviderTransportPolicy {
  return {
    sourceUrl: 'https://example.com/reader?token=never-refer',
    operations: {
      search: {
        method: 'POST',
        url: 'https://api.example.com/search?q={query}',
        params: { query: { type: 'string', minLength: 1, maxLength: 32 } },
        query: { q: { dynamic: true, maxValues: 16 } },
        headers: { accept: 'application/json' },
        contextHeaders: ['referer', 'origin', 'user-agent'],
        state: {
          cookies: 'isolated',
          token: { slot: 'api', header: 'authorization', scheme: 'bearer' },
        },
        body: {
          kind: 'json',
          fields: { q: { param: 'query' }, limit: 20 },
        },
      },
      detail: {
        method: 'GET',
        url: 'https://api.example.com/manga/{id}',
        params: { id: { type: 'string', minLength: 1, maxLength: 64 } },
        headers: { accept: 'application/json' },
      },
      pages: {
        method: 'HEAD',
        url: 'https://api.example.com/at-home/{id}',
        params: { id: { type: 'string', minLength: 1, maxLength: 64 } },
      },
      ...overrides,
    },
  };
}

function register(
  options: {
    readonly requestHop?: RequestHop;
    readonly clearanceSolver?: ProviderClearanceSolver;
  } = {},
) {
  const directory = tempDirectory();
  const handlers = new Map<string, (...args: unknown[]) => Promise<unknown>>();
  const ipcMain = {
    handle: (channel: string, fn: (...args: unknown[]) => Promise<unknown>) => {
      handlers.set(channel, fn);
    },
  };
  const allowlist = createProviderAllowlist();
  const requestHop =
    options.requestHop ??
    vi.fn<RequestHop>(async (request) => ({
      kind: 'response',
      status: 200,
      headers: { 'content-type': 'application/json' },
      body: Buffer.from('{"data":[]}'),
      finalUrl: request.url.toString(),
    }));
  const partitions = {
    ensure: vi.fn<(partition: string) => void>(),
    clear: vi.fn<(partition: string) => void>(),
  };
  const sessions = createProviderSessionStore({
    directory,
    storage: fakeStorage(),
    platform: 'darwin',
    now: () => 10_000,
  });
  registerProviderNetworkIpc({
    ipcMain: ipcMain as never,
    allowlist,
    isTrustedFrame: (() => true) as never,
    networkTransport: {
      resolveHostAddresses: async (hostname) =>
        hostname === 'api.alpha.example' ||
        hostname === 'example.com' ||
        hostname.endsWith('.example.com')
          ? ['93.184.216.34']
          : ['127.0.0.1'],
      requestHop,
    },
    pageStore: {
      put: async () => 'page://store/x',
      urlFor: async () => undefined,
      delete: async () => undefined,
      listKeys: async () => [],
      resolve: async () => ({ kind: 'refused' as const, status: 404 as const }),
    },
    isOnline: () => true,
    sessions,
    partitions,
    userAgent: 'MangaVerse/test',
    ...(options.clearanceSolver !== undefined ? { clearanceSolver: options.clearanceSolver } : {}),
  });
  const call = (channel: string, ...args: unknown[]) =>
    handlers.get(channel)!({ senderFrame: {} as never }, ...args);
  const replace = (providers: readonly ProviderNetworkRegistration[], revision = 1) =>
    call(PLATFORM_IPC.PROVIDER_NETWORK_REPLACE, { providers, revision });
  const request = (input: Record<string, unknown>) =>
    call(PLATFORM_IPC.PROVIDER_NETWORK_REQUEST, {
      providerId: 'alpha',
      url: 'https://api.example.com/search?q=hello',
      ...input,
    });
  return { allowlist, call, replace, request, requestHop, partitions, sessions, directory };
}

const DIGEST_A = 'a'.repeat(64);
const DIGEST_B = 'b'.repeat(64);
const DIGEST_C = 'c'.repeat(64);

function postSearch(overrides: Record<string, unknown> = {}) {
  return {
    providerId: 'alpha',
    url: 'https://api.example.com/search?q=hello',
    operation: 'search',
    method: 'POST',
    headers: { accept: 'application/json', 'content-type': 'application/json' },
    body: '{"q":"hello","limit":20}',
    ...overrides,
  };
}

describe('desktop provider transport v2', () => {
  it('authorizes declared POST, GET and HEAD operations with host-owned context headers and slot state', async () => {
    const requestHop = vi.fn<RequestHop>(async (request) => ({
      kind: 'response',
      status: 200,
      headers: {
        'content-type': 'application/json',
        'set-cookie': 'sid=alpha; Path=/; Secure; Max-Age=3600',
      },
      body:
        request.method === 'HEAD'
          ? Buffer.alloc(0)
          : Buffer.from('{"data":[{"id":"m1","title":"First"}]}'),
      finalUrl: request.url.toString(),
    }));
    const ctx = register({ requestHop });
    await ctx.replace([
      { providerId: 'alpha', domains: ['api.example.com'], digest: DIGEST_A, transport: policy() },
    ]);
    const partition = 'persist:mv-provider-alpha-aaaaaaaaaaaaaaaaaaaaaaaa';
    expect(ctx.partitions.ensure).toHaveBeenCalledWith(partition);
    await ctx.sessions.setToken(partition, 'api', 'token-a');

    const post = (await ctx.request(postSearch())) as {
      ok: boolean;
      value?: Record<string, unknown>;
    };
    expect(post.ok).toBe(true);
    const postRequest = requestHop.mock.calls[0]?.[0];
    expect(postRequest).toMatchObject({
      method: 'POST',
      body: '{"q":"hello","limit":20}',
      address: '93.184.216.34',
    });
    expect(postRequest?.headers).toMatchObject({
      accept: 'application/json',
      'content-type': 'application/json',
      referer: 'https://example.com/reader',
      origin: 'https://api.example.com',
      'user-agent': 'MangaVerse/test',
      authorization: 'Bearer token-a',
    });
    expect(postRequest?.headers?.['referer']).not.toContain('never-refer');
    expect(post.value).not.toHaveProperty('setCookie');
    expect(JSON.stringify(post.value)).not.toContain('sid=alpha');

    const get = (await ctx.request({
      providerId: 'alpha',
      url: 'https://api.example.com/manga/m1',
      operation: 'detail',
      method: 'GET',
      headers: { accept: 'application/json' },
    })) as { ok: boolean };
    expect(get.ok).toBe(true);
    expect(requestHop.mock.calls[1]?.[0]).toMatchObject({ method: 'GET' });
    expect(requestHop.mock.calls[1]?.[0]?.headers).not.toHaveProperty('cookie');

    const head = (await ctx.request({
      providerId: 'alpha',
      url: 'https://api.example.com/at-home/c1',
      operation: 'pages',
      method: 'HEAD',
    })) as { ok: boolean; value?: { bodyText: string } };
    expect(head.ok).toBe(true);
    expect(head.value?.bodyText).toBe('');
    const headHop = requestHop.mock.calls[2]?.[0];
    expect(headHop).toMatchObject({ method: 'HEAD', readBody: false });
    expect(headHop?.headers).not.toHaveProperty('authorization');
  });

  it('registers and authorizes browseLatest/browsePopular policies through the IPC schema', async () => {
    const requestHop = vi.fn<RequestHop>(async (request) => ({
      kind: 'response',
      status: 200,
      headers: { 'content-type': 'application/json' },
      body: Buffer.from('{"data":[]}'),
      finalUrl: request.url.toString(),
    }));
    const ctx = register({ requestHop });
    const browsePolicy: ProviderTransportPolicy = {
      sourceUrl: 'https://example.com',
      operations: {
        browseLatest: {
          method: 'GET',
          url: 'https://api.example.com/titles?page={page}&sort=latest',
          params: { page: { type: 'integer', min: 1, max: 100 } },
          query: {
            page: { dynamic: true, maxValues: 16 },
            sort: { literalValues: ['latest'] },
          },
        },
        browsePopular: {
          method: 'GET',
          url: 'https://api.example.com/titles?page={page}&sort=popular',
          params: { page: { type: 'integer', min: 1, max: 100 } },
          query: {
            page: { dynamic: true, maxValues: 16 },
            sort: { literalValues: ['popular'] },
          },
        },
      },
    };
    const replaced = (await ctx.replace([
      {
        providerId: 'alpha',
        domains: ['api.example.com'],
        digest: DIGEST_A,
        transport: browsePolicy,
      },
    ])) as { ok: boolean };
    expect(replaced.ok).toBe(true);

    const parsed = providerTransportPolicySchema.parse(browsePolicy);
    const directGet = authorizeProviderRequest(
      {
        providerId: 'alpha',
        domains: ['api.example.com'],
        digest: DIGEST_A,
        transport: parsed,
      },
      {
        url: 'https://api.example.com/titles?page=1&sort=latest',
        operation: 'browseLatest',
        method: 'GET',
      },
      { userAgent: 'MangaVerse/test' },
    );
    expect(directGet.ok).toBe(true);
    expect(directGet.ok ? directGet.value.operation : null).toBe('browseLatest');

    const directPost = authorizeProviderRequest(
      {
        providerId: 'alpha',
        domains: ['api.example.com'],
        digest: DIGEST_A,
        transport: parsed,
      },
      {
        url: 'https://api.example.com/titles?page=1&sort=latest',
        operation: 'browseLatest',
        method: 'POST',
      },
      { userAgent: 'MangaVerse/test' },
    );
    expect(directPost.ok).toBe(false);
    expect(directPost.ok ? 'ok' : directPost.error.code).toBe('network.request-denied');

    const get = (await ctx.request({
      providerId: 'alpha',
      url: 'https://api.example.com/titles?page=1&sort=latest',
      operation: 'browseLatest',
      method: 'GET',
    })) as { ok: boolean };
    expect(get.ok).toBe(true);
    expect(requestHop).toHaveBeenCalledTimes(1);

    const post = (await ctx.request({
      providerId: 'alpha',
      url: 'https://api.example.com/titles?page=1&sort=latest',
      operation: 'browseLatest',
      method: 'POST',
    })) as { ok: boolean; error?: { code?: string } };
    expect(post.ok).toBe(false);
    expect(post.error?.code).toBe('network.request-denied');
    expect(requestHop).toHaveBeenCalledTimes(1);
  });

  it('refuses method, path, query, header, content-type and body escalation before I/O', async () => {
    const requestHop = vi.fn<RequestHop>(async (request) => ({
      kind: 'response',
      status: 200,
      headers: { 'content-type': 'application/json' },
      body: Buffer.from('{}'),
      finalUrl: request.url.toString(),
    }));
    const ctx = register({ requestHop });
    await ctx.replace([
      { providerId: 'alpha', domains: ['api.example.com'], digest: DIGEST_A, transport: policy() },
    ]);

    const cases: Record<string, unknown>[] = [
      postSearch({ method: 'GET', body: undefined, headers: { accept: 'application/json' } }),
      postSearch({ operation: undefined }),
      postSearch({ operation: 'unknown' }),
      postSearch({ headers: { accept: 'application/json', 'content-type': 'text/plain' } }),
      postSearch({ headers: { accept: 'application/json' } }),
      postSearch({ body: undefined }),
      postSearch({ body: '{"q":"hello","limit":20,"extra":1}' }),
      postSearch({ body: '{"q":"hello","limit":21}' }),
      postSearch({ body: '{"q":5,"limit":20}' }),
      postSearch({ body: '{"q":"hello"}' }),
      postSearch({ url: 'https://api.example.com/admin?q=hello' }),
      postSearch({ url: 'https://api.example.com/search?q=hello&extra=1' }),
      postSearch({ url: 'https://api.example.com/search?q=hello;x=1' }),
      postSearch({ url: 'https://evil.example/search?q=hello' }),
      postSearch({
        headers: {
          accept: 'application/json',
          'content-type': 'application/json',
          cookie: 'secret=1',
        },
      }),
      postSearch({
        headers: {
          accept: 'application/json',
          'content-type': 'application/json',
          referer: 'https://evil.example/',
        },
      }),
      postSearch({
        headers: { accept: 'application/json', 'content-type': 'application/json', 'x-evil': '1' },
      }),
      {
        providerId: 'alpha',
        url: 'https://api.example.com/manga/m1',
        operation: 'detail',
        method: 'GET',
        body: '{}',
      },
    ];
    for (const input of cases) {
      const result = (await ctx.request(input)) as { ok: boolean; error?: { code?: string } };
      expect(result.ok).toBe(false);
      // An unknown operation is refused at the shared IPC schema boundary before main
      // authorization; the rest are denied by main's plan check.
      expect(['network.request-denied', 'network.blocked-url', 'platform.invalid-url']).toContain(
        result.error?.code,
      );
    }
    expect(requestHop).not.toHaveBeenCalled();
  });

  it('isolates cookies and token slots by installation partition and rotates on digest change or revoke', async () => {
    let hopCount = 0;
    const requestHop = vi.fn<RequestHop>(async (request) => {
      const cookie = hopCount === 0 ? 'sid=alpha' : hopCount === 1 ? 'sid=beta' : undefined;
      hopCount += 1;
      return {
        kind: 'response',
        status: 200,
        headers: {
          'content-type': 'application/json',
          ...(cookie !== undefined
            ? { 'set-cookie': `${cookie}; Path=/; Secure; Max-Age=3600` }
            : {}),
        },
        body: Buffer.from('{}'),
        finalUrl: request.url.toString(),
      };
    });
    const ctx = register({ requestHop });
    const sharedPolicy = (): ProviderTransportPolicy => ({
      sourceUrl: 'https://example.com',
      operations: {
        search: {
          method: 'GET',
          url: 'https://api.alpha.example/search',
          state: { cookies: 'isolated' },
        },
      },
    });
    await ctx.replace([
      {
        providerId: 'alpha',
        domains: ['api.alpha.example'],
        digest: DIGEST_A,
        transport: sharedPolicy(),
      },
      {
        providerId: 'beta',
        domains: ['api.alpha.example'],
        digest: DIGEST_B,
        transport: sharedPolicy(),
      },
    ]);
    const alphaPartition = 'persist:mv-provider-alpha-aaaaaaaaaaaaaaaaaaaaaaaa';
    const betaPartition = 'persist:mv-provider-beta-bbbbbbbbbbbbbbbbbbbbbbbb';
    await ctx.sessions.setToken(alphaPartition, 'api', 'token-alpha');
    await ctx.sessions.setToken(betaPartition, 'api', 'token-beta');

    await ctx.request({
      providerId: 'alpha',
      url: 'https://api.alpha.example/search',
      operation: 'search',
      method: 'GET',
    });
    await ctx.request({
      providerId: 'beta',
      url: 'https://api.alpha.example/search',
      operation: 'search',
      method: 'GET',
    });
    await ctx.request({
      providerId: 'alpha',
      url: 'https://api.alpha.example/search',
      operation: 'search',
      method: 'GET',
    });
    await ctx.request({
      providerId: 'beta',
      url: 'https://api.alpha.example/search',
      operation: 'search',
      method: 'GET',
    });
    expect(requestHop.mock.calls[0]?.[0]?.headers?.['cookie']).toBeUndefined();
    expect(requestHop.mock.calls[1]?.[0]?.headers?.['cookie']).toBeUndefined();
    expect(requestHop.mock.calls[2]?.[0]?.headers?.['cookie']).toBe('sid=alpha');
    expect(requestHop.mock.calls[3]?.[0]?.headers?.['cookie']).toBe('sid=beta');

    // Digest rotation clears the old partition and starts without its cookies.
    ctx.partitions.clear.mockClear();
    await ctx.replace(
      [
        {
          providerId: 'alpha',
          domains: ['api.alpha.example'],
          digest: DIGEST_C,
          transport: sharedPolicy(),
        },
      ],
      2,
    );
    const newAlphaPartition = 'persist:mv-provider-alpha-cccccccccccccccccccccccc';
    expect(ctx.partitions.clear).toHaveBeenCalledWith(alphaPartition);
    expect(ctx.partitions.ensure).toHaveBeenCalledWith(newAlphaPartition);
    await ctx.request({
      providerId: 'alpha',
      url: 'https://api.alpha.example/search',
      operation: 'search',
      method: 'GET',
    });
    expect(requestHop.mock.calls[4]?.[0]?.headers?.['cookie']).toBeUndefined();

    // Revoke clears the active partition and refuses subsequent traffic.
    ctx.partitions.clear.mockClear();
    await ctx.call(PLATFORM_IPC.PROVIDER_NETWORK_REVOKE, {
      providerId: 'alpha',
      revision: 3,
    });
    expect(ctx.partitions.clear).toHaveBeenCalledWith(newAlphaPartition);
    const refused = (await ctx.request({
      providerId: 'alpha',
      url: 'https://api.alpha.example/search',
      operation: 'search',
      method: 'GET',
    })) as { ok: boolean };
    expect(refused.ok).toBe(false);
    expect(requestHop).toHaveBeenCalledTimes(5);
  });

  it('keeps token slots out of responses and only injects a declared bearer header', async () => {
    const requestHop = vi.fn<RequestHop>(async (request) => ({
      kind: 'response',
      status: 200,
      headers: { 'content-type': 'application/json' },
      body: Buffer.from('{"secret":"never"}'),
      finalUrl: request.url.toString(),
    }));
    const ctx = register({ requestHop });
    const policyWithToken: ProviderTransportPolicy = {
      operations: {
        search: {
          method: 'GET',
          url: 'https://api.example.com/search',
          state: {
            token: { slot: 'api', header: 'authorization', scheme: 'bearer' },
          },
        },
      },
    };
    await ctx.replace([
      {
        providerId: 'alpha',
        domains: ['api.example.com'],
        digest: DIGEST_A,
        transport: policyWithToken,
      },
    ]);
    const partition = 'persist:mv-provider-alpha-aaaaaaaaaaaaaaaaaaaaaaaa';
    await ctx.sessions.setToken(partition, 'api', 'top-secret');
    const result = (await ctx.request({
      providerId: 'alpha',
      url: 'https://api.example.com/search',
      operation: 'search',
      method: 'GET',
    })) as { ok: boolean; value?: Record<string, unknown> };
    expect(result.ok).toBe(true);
    expect(requestHop.mock.calls[0]?.[0]?.headers?.['authorization']).toBe('Bearer top-secret');
    expect(JSON.stringify(result)).not.toContain('top-secret');
  });
});

describe('desktop GraphQL transport probes', () => {
  it('rejects fragment policies at registration and at request authorization', async () => {
    const requestHop = vi.fn<RequestHop>(async (request) => ({
      kind: 'response',
      status: 200,
      headers: { 'content-type': 'application/json' },
      body: Buffer.from('{}'),
      finalUrl: request.url.toString(),
    }));
    const ctx = register({ requestHop });
    const fragmentDocument = 'query SearchManga { search { ... on Result { id } } }';
    const fragmentPolicy: ProviderTransportPolicy = {
      operations: {
        search: {
          method: 'POST',
          url: 'https://api.example.com/search',
          params: { query: { type: 'string', maxLength: 64 } },
          body: {
            kind: 'graphql',
            operationName: 'SearchManga',
            document: fragmentDocument,
            variables: { query: { param: 'query' } },
          },
        },
      },
    };
    const replaced = (await ctx.replace([
      {
        providerId: 'alpha',
        domains: ['api.example.com'],
        digest: DIGEST_A,
        transport: fragmentPolicy,
      },
    ])) as { ok: boolean };
    expect(replaced.ok).toBe(false);
    expect(ctx.allowlist.size()).toBe(0);
    const request = (await ctx.request({
      providerId: 'alpha',
      url: 'https://api.example.com/search',
      operation: 'search',
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        operationName: 'SearchManga',
        query: fragmentDocument,
        variables: { query: 'x' },
      }),
    })) as { ok: boolean };
    expect(request.ok).toBe(false);
    expect(requestHop).not.toHaveBeenCalled();

    const direct = authorizeProviderRequest(
      {
        providerId: 'alpha',
        domains: ['api.example.com'],
        digest: DIGEST_A,
        transport: fragmentPolicy,
      },
      {
        url: 'https://api.example.com/search',
        operation: 'search',
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          operationName: 'SearchManga',
          query: fragmentDocument,
          variables: { query: 'x' },
        }),
      },
      { userAgent: 'MangaVerse/test' },
    );
    expect(direct.ok).toBe(false);
    expect(direct.ok ? 'ok' : direct.error.code).toBe('network.request-denied');
  });

  it('allows a GraphQL policy whose string literal only mentions fragment text', async () => {
    const requestHop = vi.fn<RequestHop>(async (request) => ({
      kind: 'response',
      status: 200,
      headers: { 'content-type': 'application/json' },
      body: Buffer.from('{"data":[]}'),
      finalUrl: request.url.toString(),
    }));
    const ctx = register({ requestHop });
    const document =
      'query SearchManga($query: String!) { search(q: $query, filter: "... on Result { ...Frag }") { id } }';
    const stringPolicy: ProviderTransportPolicy = {
      operations: {
        search: {
          method: 'POST',
          url: 'https://api.example.com/search',
          params: { query: { type: 'string', maxLength: 64 } },
          body: {
            kind: 'graphql',
            operationName: 'SearchManga',
            document,
            variables: { query: { param: 'query' } },
          },
        },
      },
    };
    const replaced = (await ctx.replace([
      {
        providerId: 'alpha',
        domains: ['api.example.com'],
        digest: DIGEST_A,
        transport: stringPolicy,
      },
    ])) as { ok: boolean };
    expect(replaced.ok).toBe(true);
    const result = (await ctx.request({
      providerId: 'alpha',
      url: 'https://api.example.com/search',
      operation: 'search',
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        operationName: 'SearchManga',
        query: document,
        variables: { query: '...' },
      }),
    })) as { ok: boolean };
    expect(result.ok).toBe(true);
    expect(requestHop).toHaveBeenCalledTimes(1);
  });

  it('authorizes multi-step policies per declared step index and denies step/method/body escapes', async () => {
    const multiPolicy: ProviderTransportPolicy = {
      sourceUrl: 'https://example.com',
      operations: {
        search: {
          steps: [
            {
              method: 'GET',
              url: 'https://api.example.com/lookup?q={query}',
              params: { query: { type: 'string', maxLength: 32 } },
              query: { q: { dynamic: true, maxValues: 16 } },
            },
            {
              method: 'POST',
              url: 'https://api.example.com/search',
              params: { token: { type: 'string', maxLength: 32 } },
              body: { kind: 'json', fields: { token: { param: 'token' }, limit: 20 } },
            },
          ],
        },
      },
    };
    const parsed = providerTransportPolicySchema.parse(multiPolicy);
    const entry = {
      providerId: 'alpha',
      domains: ['api.example.com'],
      digest: DIGEST_A,
      transport: parsed,
    };
    const allowedStep0 = authorizeProviderRequest(
      entry,
      {
        url: 'https://api.example.com/lookup?q=hello',
        operation: 'search',
        method: 'GET',
        stepIndex: 0,
      },
      { userAgent: 'MangaVerse/test' },
    );
    expect(allowedStep0.ok).toBe(true);
    const missingIndex = authorizeProviderRequest(
      entry,
      {
        url: 'https://api.example.com/lookup?q=hello',
        operation: 'search',
        method: 'GET',
      },
      { userAgent: 'MangaVerse/test' },
    );
    expect(missingIndex.ok).toBe(false);
    const wrongStep = authorizeProviderRequest(
      entry,
      {
        url: 'https://api.example.com/lookup?q=hello',
        operation: 'search',
        method: 'GET',
        stepIndex: 1,
      },
      { userAgent: 'MangaVerse/test' },
    );
    expect(wrongStep.ok).toBe(false);
    const allowedStep1 = authorizeProviderRequest(
      entry,
      {
        url: 'https://api.example.com/search',
        operation: 'search',
        method: 'POST',
        stepIndex: 1,
        headers: { 'content-type': 'application/json' },
        body: '{"token":"tok","limit":20}',
      },
      { userAgent: 'MangaVerse/test' },
    );
    expect(allowedStep1.ok).toBe(true);
    const extraBody = authorizeProviderRequest(
      entry,
      {
        url: 'https://api.example.com/search',
        operation: 'search',
        method: 'POST',
        stepIndex: 1,
        headers: { 'content-type': 'application/json' },
        body: '{"token":"tok","limit":20,"extra":1}',
      },
      { userAgent: 'MangaVerse/test' },
    );
    expect(extraBody.ok).toBe(false);
  });
});

describe('desktop redirect cookie chains', () => {
  const API_START = 'https://api.example.com/start';
  const PARTITION = 'persist:mv-provider-alpha-aaaaaaaaaaaaaaaaaaaaaaaa';
  const CHAIN_DOMAINS = ['api.example.com', 'cdn.example.com', 'other.example.com'];

  function cookiePolicy(): ProviderTransportPolicy {
    return {
      sourceUrl: 'https://example.com/reader',
      operations: {
        search: {
          method: 'GET',
          url: API_START,
          headers: { accept: 'application/json' },
          state: { cookies: 'isolated' },
        },
        detail: {
          method: 'GET',
          url: API_START,
          headers: { accept: 'application/json' },
        },
      },
    };
  }

  function redirectHop(location: string, setCookie?: string | string[]): HopReply {
    return {
      kind: 'redirect',
      location,
      status: 302,
      ...(setCookie !== undefined ? { headers: { 'set-cookie': setCookie } } : {}),
    };
  }

  function finalHop(request: HopRequest, setCookie?: string | string[]): HopReply {
    return {
      kind: 'response',
      status: 200,
      headers: {
        'content-type': 'application/json',
        ...(setCookie !== undefined ? { 'set-cookie': setCookie } : {}),
      },
      body: Buffer.from('{}'),
      finalUrl: request.url.toString(),
    };
  }

  function cookieNames(header: string | undefined): string[] {
    if (header === undefined) return [];
    return header
      .split('; ')
      .map((pair) => pair.slice(0, pair.indexOf('=')))
      .sort();
  }

  async function chainContext(
    requestHop: RequestHop,
    transport: ProviderTransportPolicy = cookiePolicy(),
  ) {
    const ctx = register({ requestHop });
    const replaced = (await ctx.replace([
      {
        providerId: 'alpha',
        domains: CHAIN_DOMAINS,
        digest: DIGEST_A,
        transport,
      },
    ])) as { ok: boolean };
    expect(replaced.ok).toBe(true);
    return ctx;
  }

  async function runOperation(
    ctx: ReturnType<typeof register>,
    operation = 'search',
  ): Promise<{
    ok: boolean;
    value?: Record<string, unknown>;
    error?: { code?: string; retryable?: boolean };
  }> {
    return (await ctx.request({
      providerId: 'alpha',
      url: API_START,
      operation,
      method: 'GET',
      headers: { accept: 'application/json' },
    })) as {
      ok: boolean;
      value?: Record<string, unknown>;
      error?: { code?: string; retryable?: boolean };
    };
  }

  it('captures redirect cookies per hop host, never leaks another host cookie and seals intermediate state', async () => {
    const seen: Array<string | undefined> = [];
    const requestHop = vi.fn<RequestHop>(async (request) => {
      seen.push(request.headers?.['cookie']);
      if (request.url.pathname === '/start') {
        return redirectHop('https://api.example.com/next', [
          'a=1; Path=/; Secure; Max-Age=3600',
          'forbidden=1; Domain=cdn.example.com; Path=/; Secure; Max-Age=3600',
        ]);
      }
      if (request.url.pathname === '/next') {
        return redirectHop('https://cdn.example.com/final', 'next=1; Path=/; Secure; Max-Age=3600');
      }
      return finalHop(request, 'cdn=1; Path=/; Secure; Max-Age=3600');
    });
    const ctx = await chainContext(requestHop);

    const result = await runOperation(ctx);

    expect(result.ok).toBe(true);
    expect(result.value?.headers).toEqual({ 'content-type': 'application/json' });
    expect(JSON.stringify(result)).not.toContain('set-cookie');
    expect(seen).toEqual([undefined, 'a=1', undefined]);
    await expect(
      ctx.sessions.cookiesFor(PARTITION, new URL('https://api.example.com/any')),
    ).resolves.toBe('a=1; next=1');
    await expect(
      ctx.sessions.cookiesFor(PARTITION, new URL('https://cdn.example.com/any')),
    ).resolves.toBe('cdn=1');
    await expect(
      ctx.sessions.cookiesFor(PARTITION, new URL('https://other.example.com/any')),
    ).resolves.toBeUndefined();

    const restarted = createProviderSessionStore({
      directory: ctx.directory,
      storage: fakeStorage(),
      platform: 'darwin',
      now: () => 10_000,
    });
    await expect(
      restarted.cookiesFor(PARTITION, new URL('https://api.example.com/any')),
    ).resolves.toBe('a=1; next=1');
    await expect(
      restarted.cookiesFor(PARTITION, new URL('https://cdn.example.com/any')),
    ).resolves.toBe('cdn=1');
  });

  it('composes cross-origin credential stripping with previously stored cookies for the new origin', async () => {
    const requestHop = vi.fn<RequestHop>(async (request) => {
      if (request.url.hostname === 'api.example.com') {
        return redirectHop('https://cdn.example.com/final', 'api=1; Path=/; Secure; Max-Age=3600');
      }
      return finalHop(request);
    });
    const ctx = await chainContext(requestHop);
    await ctx.sessions.storeSetCookie(
      PARTITION,
      new URL('https://cdn.example.com/start'),
      'cdnprior=1; Path=/; Secure; Max-Age=3600',
    );
    await ctx.sessions.storeSetCookie(
      PARTITION,
      new URL('https://other.example.com/start'),
      'other=1; Path=/; Secure; Max-Age=3600',
    );

    const result = await runOperation(ctx);

    expect(result.ok).toBe(true);
    expect(requestHop.mock.calls[0]?.[0]?.headers?.['cookie']).toBeUndefined();
    expect(requestHop.mock.calls[1]?.[0]?.headers?.['cookie']).toBe('cdnprior=1');
  });

  it('re-evaluates path matching and intermediate path cookies on same-origin redirects', async () => {
    const seen: Array<string | undefined> = [];
    const requestHop = vi.fn<RequestHop>(async (request) => {
      seen.push(request.headers?.['cookie']);
      if (request.url.pathname === '/start') {
        return redirectHop('https://api.example.com/v1/next', [
          'scoped=1; Path=/v1; Secure; Max-Age=3600',
          'root=1; Path=/; Secure; Max-Age=3600',
        ]);
      }
      if (request.url.pathname === '/v1/next') {
        return redirectHop(
          'https://api.example.com/admin/final',
          'admin=1; Path=/admin; Secure; Max-Age=3600',
        );
      }
      return finalHop(request);
    });
    const ctx = await chainContext(requestHop);

    const result = await runOperation(ctx);

    expect(result.ok).toBe(true);
    expect(cookieNames(seen[0])).toEqual([]);
    expect(cookieNames(seen[1])).toEqual(['root', 'scoped']);
    expect(cookieNames(seen[2])).toEqual(['admin', 'root']);
  });

  it('deletes a prior cookie when an intermediate hop answers Max-Age=0', async () => {
    const requestHop = vi.fn<RequestHop>(async (request) => {
      if (request.url.pathname === '/start') {
        return redirectHop('https://api.example.com/next', 'sid=gone; Path=/; Max-Age=0');
      }
      return finalHop(request);
    });
    const ctx = await chainContext(requestHop);
    await ctx.sessions.storeSetCookie(
      PARTITION,
      new URL(API_START),
      'sid=old; Path=/; Secure; Max-Age=3600',
    );

    const result = await runOperation(ctx);

    expect(result.ok).toBe(true);
    expect(requestHop.mock.calls[0]?.[0]?.headers?.['cookie']).toBe('sid=old');
    expect(requestHop.mock.calls[1]?.[0]?.headers?.['cookie']).toBeUndefined();
    await expect(
      ctx.sessions.cookiesFor(PARTITION, new URL('https://api.example.com/any')),
    ).resolves.toBeUndefined();
  });

  it('lets a later hop override an earlier same-name cookie for following hops', async () => {
    const seen: Array<string | undefined> = [];
    const requestHop = vi.fn<RequestHop>(async (request) => {
      seen.push(request.headers?.['cookie']);
      if (request.url.pathname === '/start') {
        return redirectHop(
          'https://api.example.com/next',
          'sid=first; Path=/; Secure; Max-Age=3600',
        );
      }
      if (request.url.pathname === '/next') {
        return redirectHop(
          'https://api.example.com/final',
          'sid=second; Path=/; Secure; Max-Age=3600',
        );
      }
      return finalHop(request);
    });
    const ctx = await chainContext(requestHop);

    const result = await runOperation(ctx);

    expect(result.ok).toBe(true);
    expect(seen).toEqual([undefined, 'sid=first', 'sid=second']);
    await expect(
      ctx.sessions.cookiesFor(PARTITION, new URL('https://api.example.com/any')),
    ).resolves.toBe('sid=second');
  });

  it('writes nothing at any hop when the operation does not declare cookie capture', async () => {
    let hop = 0;
    const requestHop = vi.fn<RequestHop>(async (request) => {
      hop += 1;
      if (hop === 1) {
        return redirectHop('https://api.example.com/next', 'leak=1; Path=/; Secure; Max-Age=3600');
      }
      if (hop === 2) {
        return finalHop(request, 'final=1; Path=/; Secure; Max-Age=3600');
      }
      return finalHop(request);
    });
    const ctx = await chainContext(requestHop);

    const undeclared = await runOperation(ctx, 'detail');
    expect(undeclared.ok).toBe(true);
    expect(requestHop.mock.calls[0]?.[0]?.headers?.['cookie']).toBeUndefined();
    expect(requestHop.mock.calls[1]?.[0]?.headers?.['cookie']).toBeUndefined();
    await expect(
      ctx.sessions.cookiesFor(PARTITION, new URL('https://api.example.com/any')),
    ).resolves.toBeUndefined();

    const declared = await runOperation(ctx);
    expect(declared.ok).toBe(true);
    expect(requestHop.mock.calls[2]?.[0]?.headers?.['cookie']).toBeUndefined();
  });

  it('refuses a POST redirect without persisting its cookies while still capturing a final POST response', async () => {
    const refusedHop = vi.fn<RequestHop>(async () =>
      redirectHop('https://api.example.com/next', 'refused=1; Path=/; Secure; Max-Age=3600'),
    );
    const refusedCtx = await chainContext(refusedHop, policy());
    const refused = (await refusedCtx.request(postSearch())) as {
      ok: boolean;
      error?: { code?: string; retryable?: boolean };
    };
    expect(refused.ok).toBe(false);
    expect(refused.error?.code).toBe('network.redirect-refused');
    expect(refused.error?.retryable).toBe(false);
    expect(refusedHop).toHaveBeenCalledTimes(1);
    await expect(
      refusedCtx.sessions.cookiesFor(PARTITION, new URL('https://api.example.com/search')),
    ).resolves.toBeUndefined();

    const finalPostHop = vi.fn<RequestHop>(async (request) =>
      finalHop(request, 'posted=1; Path=/; Secure; Max-Age=3600'),
    );
    const finalCtx = await chainContext(finalPostHop, policy());
    const completed = (await finalCtx.request(postSearch())) as { ok: boolean };
    expect(completed.ok).toBe(true);
    await expect(
      finalCtx.sessions.cookiesFor(PARTITION, new URL('https://api.example.com/search')),
    ).resolves.toBe('posted=1');
  });

  it('refuses a cookie chain typed when the per-chain count cap is exceeded', async () => {
    const many = Array.from(
      { length: 17 },
      (_unused, index) => `c${index}=${index}; Path=/; Secure; Max-Age=3600`,
    );
    const requestHop = vi.fn<RequestHop>(async () =>
      redirectHop('https://api.example.com/next', many),
    );
    const ctx = await chainContext(requestHop);

    const result = await runOperation(ctx);

    expect(result.ok).toBe(false);
    expect(result.error?.code).toBe('network.cookie-limit');
    expect(result.error?.retryable).toBe(false);
    expect(requestHop).toHaveBeenCalledTimes(1);
    await expect(
      ctx.sessions.cookiesFor(PARTITION, new URL('https://api.example.com/any')),
    ).resolves.toBeUndefined();
  });

  it('caps cookies across a redirect loop before the redirect hop bound is reached', async () => {
    let hop = 0;
    const requestHop = vi.fn<RequestHop>(async () => {
      hop += 1;
      const headers = Array.from(
        { length: 5 },
        (_unused, index) => `c${hop}_${index}=1; Path=/; Secure; Max-Age=3600`,
      );
      return redirectHop(`https://api.example.com/step${hop}`, headers);
    });
    const ctx = await chainContext(requestHop);

    const result = await runOperation(ctx);

    expect(result.ok).toBe(false);
    expect(result.error?.code).toBe('network.cookie-limit');
    // Three hops store 5 cookies each (15 total); the fourth hop would exceed 16.
    expect(requestHop).toHaveBeenCalledTimes(4);
    const stored = await ctx.sessions.cookiesFor(PARTITION, new URL('https://api.example.com/any'));
    expect(stored?.split('; ')).toHaveLength(15);
  });

  it('refuses an oversized Set-Cookie header or value typed and stores nothing', async () => {
    const headers = [
      `big=${'x'.repeat(4097)}; Path=/; Secure; Max-Age=3600`,
      `huge=${'x'.repeat(8192)}; Path=/; Secure; Max-Age=3600`,
    ];
    for (const header of headers) {
      const requestHop = vi.fn<RequestHop>(async (request) => finalHop(request, header));
      const ctx = await chainContext(requestHop);

      const result = await runOperation(ctx);

      expect(result.ok).toBe(false);
      expect(result.error?.code).toBe('network.cookie-limit');
      expect(result.error?.retryable).toBe(false);
      expect(requestHop).toHaveBeenCalledTimes(1);
      await expect(
        ctx.sessions.cookiesFor(PARTITION, new URL('https://api.example.com/any')),
      ).resolves.toBeUndefined();
    }
  });

  it('sends a Secure intermediate cookie only to https hops', async () => {
    const seen: Array<string | undefined> = [];
    const requestHop = vi.fn<RequestHop>(async (request) => {
      seen.push(request.headers?.['cookie']);
      if (request.url.pathname === '/start') {
        return redirectHop(
          'https://api.example.com/next',
          'secure=1; Path=/; Secure; Max-Age=3600',
        );
      }
      return finalHop(request);
    });
    const ctx = await chainContext(requestHop);

    const result = await runOperation(ctx);

    expect(result.ok).toBe(true);
    expect(seen).toEqual([undefined, 'secure=1']);
    await expect(
      ctx.sessions.cookiesFor(PARTITION, new URL('https://api.example.com/next')),
    ).resolves.toBe('secure=1');
    await expect(
      ctx.sessions.cookiesFor(PARTITION, new URL('http://api.example.com/next')),
    ).resolves.toBeUndefined();
  });
});

describe('desktop provider clearance solving', () => {
  const CLEARANCE = {
    kind: 'browser-session' as const,
    challenge: { statuses: [403], bodyIncludesAny: ['Browser verification'] },
  };

  function challengeHop(request: HopRequest) {
    return {
      kind: 'response' as const,
      status: 403,
      headers: { 'content-type': 'text/html' },
      body: Buffer.from('<html>Browser verification</html>'),
      finalUrl: request.url.toString(),
    };
  }

  function successHop(request: HopRequest) {
    return {
      kind: 'response' as const,
      status: 200,
      headers: { 'content-type': 'application/json' },
      body: Buffer.from('{"data":[]}'),
      finalUrl: request.url.toString(),
    };
  }

  function solveSuccess() {
    return {
      ok: true as const,
      cookies: [
        {
          name: 'clearance',
          value: 'yes',
          domain: '.example.com',
          hostOnly: false,
          path: '/',
          secure: true,
        },
      ],
      userAgent: 'CapturedBrowser/1.0',
    };
  }

  it('solves an HTTP 200 challenge once, stores cookies/UA sealed, retries once and replays them on later requests', async () => {
    let calls = 0;
    const requestHop = vi.fn<RequestHop>(async (request) => {
      calls += 1;
      if (calls === 1) {
        return {
          kind: 'response',
          status: 200,
          headers: { 'content-type': 'text/html' },
          body: Buffer.from('<html>Please complete Browser Verification</html>'),
          finalUrl: request.url.toString(),
        };
      }
      return successHop(request);
    });
    const solve = vi.fn<() => Promise<ProviderClearanceSolveResult>>(async () => solveSuccess());
    const solver: ProviderClearanceSolver = { solve };
    const ctx = register({ requestHop, clearanceSolver: solver });
    await ctx.replace([
      {
        providerId: 'alpha',
        domains: ['api.example.com', 'example.com'],
        digest: DIGEST_A,
        clearance: CLEARANCE,
      },
    ]);

    const result = (await ctx.request({
      providerId: 'alpha',
      url: 'https://api.example.com/search?q=hello',
      method: 'GET',
      headers: { accept: 'application/json' },
    })) as { ok: boolean; value?: { status: number } };

    expect(result.ok).toBe(true);
    expect(result.value?.status).toBe(200);
    expect(solve).toHaveBeenCalledTimes(1);
    expect(solve.mock.calls[0]?.[0]).toMatchObject({
      providerId: 'alpha',
      url: 'https://api.example.com/search?q=hello',
      domains: ['api.example.com', 'example.com'],
      clearance: CLEARANCE,
    });
    expect(requestHop).toHaveBeenCalledTimes(2);
    expect(requestHop.mock.calls[0]?.[0]?.headers?.['cookie']).toBeUndefined();
    expect(requestHop.mock.calls[0]?.[0]?.headers?.['user-agent']).toBe('MangaVerse/test');
    expect(requestHop.mock.calls[1]?.[0]?.headers?.['cookie']).toBe('clearance=yes');
    expect(requestHop.mock.calls[1]?.[0]?.headers?.['user-agent']).toBe('CapturedBrowser/1.0');
    expect(JSON.stringify(result)).not.toContain('clearance=yes');
    expect(JSON.stringify(result)).not.toContain('CapturedBrowser');

    const future = (await ctx.request({
      providerId: 'alpha',
      url: 'https://api.example.com/search?q=next',
      method: 'GET',
      headers: { accept: 'application/json' },
    })) as { ok: boolean };
    expect(future.ok).toBe(true);
    expect(requestHop).toHaveBeenCalledTimes(3);
    expect(solve).toHaveBeenCalledTimes(1);
    expect(requestHop.mock.calls[2]?.[0]?.headers?.['cookie']).toBe('clearance=yes');
    expect(requestHop.mock.calls[2]?.[0]?.headers?.['user-agent']).toBe('CapturedBrowser/1.0');

    await expect(
      ctx.sessions.clearanceUserAgent('persist:mv-provider-alpha-aaaaaaaaaaaaaaaaaaaaaaaa'),
    ).resolves.toBe('CapturedBrowser/1.0');
  });

  it('fails typed without looping when the solver fails or the retry is challenged again', async () => {
    const secondChallengeHop = vi.fn<RequestHop>(async (request) => challengeHop(request));
    const solve = vi.fn<() => Promise<ProviderClearanceSolveResult>>(async () => solveSuccess());
    const solver: ProviderClearanceSolver = { solve };
    const ctx = register({ requestHop: secondChallengeHop, clearanceSolver: solver });
    await ctx.replace([
      {
        providerId: 'alpha',
        domains: ['api.example.com', 'example.com'],
        digest: DIGEST_A,
        clearance: CLEARANCE,
      },
    ]);

    const failed = (await ctx.request({
      providerId: 'alpha',
      url: 'https://api.example.com/search?q=hello',
      method: 'GET',
      headers: { accept: 'application/json' },
    })) as { ok: boolean; error?: { code?: string; retryable?: boolean } };

    expect(failed.ok).toBe(false);
    expect(failed.error?.code).toBe('network.clearance-failed');
    expect(failed.error?.retryable).toBe(false);
    expect(solve).toHaveBeenCalledTimes(1);
    expect(secondChallengeHop).toHaveBeenCalledTimes(2);
    expect(JSON.stringify(failed)).not.toContain('clearance=yes');
    expect(JSON.stringify(failed)).not.toContain('Browser verification');

    const failSolve = vi.fn<() => Promise<ProviderClearanceSolveResult>>(async () => ({
      ok: false as const,
      reason: 'timeout' as const,
    }));
    const failHop = vi.fn<RequestHop>(async (request) => challengeHop(request));
    const failCtx = register({
      requestHop: failHop,
      clearanceSolver: { solve: failSolve },
    });
    await failCtx.replace([
      {
        providerId: 'alpha',
        domains: ['api.example.com', 'example.com'],
        digest: DIGEST_A,
        clearance: CLEARANCE,
      },
    ]);
    const unavailable = (await failCtx.request({
      providerId: 'alpha',
      url: 'https://api.example.com/search?q=hello',
      method: 'GET',
      headers: { accept: 'application/json' },
    })) as { ok: boolean; error?: { code?: string; retryable?: boolean } };
    expect(unavailable.ok).toBe(false);
    expect(unavailable.error).toMatchObject({
      code: 'network.clearance-failed',
      retryable: false,
    });
    expect(failSolve).toHaveBeenCalledTimes(1);
    expect(failHop).toHaveBeenCalledTimes(1);

    const noSolverHop = vi.fn<RequestHop>(async (request) => challengeHop(request));
    const noSolverCtx = register({ requestHop: noSolverHop });
    await noSolverCtx.replace([
      {
        providerId: 'alpha',
        domains: ['api.example.com', 'example.com'],
        digest: DIGEST_A,
        clearance: CLEARANCE,
      },
    ]);
    const missing = (await noSolverCtx.request({
      providerId: 'alpha',
      url: 'https://api.example.com/search?q=hello',
      method: 'GET',
      headers: { accept: 'application/json' },
    })) as { ok: boolean; error?: { code?: string } };
    expect(missing.ok).toBe(false);
    expect(missing.error?.code).toBe('network.clearance-failed');
    expect(noSolverHop).toHaveBeenCalledTimes(1);
  });

  it('never invokes the solver on 429 even when 429 is declared, and clears clearance state on digest rotation or revoke', async () => {
    const requestHop = vi.fn<RequestHop>(async (request) => ({
      kind: 'response',
      status: 429,
      headers: { 'content-type': 'text/html' },
      body: Buffer.from('Browser verification'),
      finalUrl: request.url.toString(),
    }));
    const solve = vi.fn<() => Promise<ProviderClearanceSolveResult>>(async () => solveSuccess());
    const ctx = register({ requestHop, clearanceSolver: { solve } });
    await ctx.replace([
      {
        providerId: 'alpha',
        domains: ['api.example.com', 'example.com'],
        digest: DIGEST_A,
        clearance: {
          kind: 'browser-session',
          challenge: { statuses: [403, 429], bodyIncludesAny: ['Browser verification'] },
        },
      },
    ]);

    const limited = (await ctx.request({
      providerId: 'alpha',
      url: 'https://api.example.com/search?q=hello',
      method: 'GET',
      headers: { accept: 'application/json' },
    })) as { ok: boolean; value?: { status: number } };
    expect(limited.ok).toBe(true);
    expect(limited.value?.status).toBe(429);
    expect(solve).not.toHaveBeenCalled();
    expect(requestHop).toHaveBeenCalledTimes(1);

    const partition = 'persist:mv-provider-alpha-aaaaaaaaaaaaaaaaaaaaaaaa';
    await ctx.sessions.storeClearanceCookies(partition, solveSuccess().cookies, [
      'api.example.com',
      'example.com',
    ]);
    await ctx.sessions.setClearanceUserAgent(partition, 'CapturedBrowser/1.0');
    await ctx.replace(
      [
        {
          providerId: 'alpha',
          domains: ['api.example.com', 'example.com'],
          digest: DIGEST_B,
          clearance: CLEARANCE,
        },
      ],
      2,
    );
    await expect(
      ctx.sessions.cookiesFor(partition, new URL('https://api.example.com/')),
    ).resolves.toBeUndefined();
    await expect(ctx.sessions.clearanceUserAgent(partition)).resolves.toBeUndefined();

    const rotatedPartition = 'persist:mv-provider-alpha-bbbbbbbbbbbbbbbbbbbbbbbb';
    await ctx.sessions.storeClearanceCookies(rotatedPartition, solveSuccess().cookies, [
      'api.example.com',
      'example.com',
    ]);
    await ctx.sessions.setClearanceUserAgent(rotatedPartition, 'CapturedBrowser/1.0');
    await ctx.call(PLATFORM_IPC.PROVIDER_NETWORK_REVOKE, {
      revision: 3,
      providerId: 'alpha',
    });
    await expect(
      ctx.sessions.cookiesFor(rotatedPartition, new URL('https://api.example.com/')),
    ).resolves.toBeUndefined();
    await expect(ctx.sessions.clearanceUserAgent(rotatedPartition)).resolves.toBeUndefined();
  });

  it('detects a challenge from the final URL phrase when the body is empty', async () => {
    let calls = 0;
    const requestHop = vi.fn<RequestHop>(async (request) => {
      calls += 1;
      if (calls === 1) {
        return {
          kind: 'response',
          status: 200,
          headers: { 'content-type': 'text/html' },
          body: Buffer.alloc(0),
          finalUrl: 'https://mangadex.org/edge/challenge?next=%2F',
        };
      }
      return successHop(request);
    });
    const solve = vi.fn<() => Promise<ProviderClearanceSolveResult>>(async () => solveSuccess());
    const ctx = register({ requestHop, clearanceSolver: { solve } });
    await ctx.replace([
      {
        providerId: 'alpha',
        domains: ['api.example.com', 'example.com', 'mangadex.org'],
        digest: DIGEST_A,
        clearance: {
          kind: 'browser-session',
          challenge: { bodyIncludesAny: ['/edge/challenge'] },
        },
      },
    ]);

    const result = (await ctx.request({
      providerId: 'alpha',
      url: 'https://api.example.com/search?q=hello',
      method: 'GET',
      headers: { accept: 'application/json' },
    })) as { ok: boolean };
    expect(result.ok).toBe(true);
    expect(solve).toHaveBeenCalledTimes(1);
    expect(requestHop).toHaveBeenCalledTimes(2);
  });
});

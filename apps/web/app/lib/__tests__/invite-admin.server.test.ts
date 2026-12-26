import { describe, expect, it, vi } from 'vitest';
import {
  cloudflareRevocationStore,
  createInviteAdmin,
  handleInviteAdminRequest,
  normalizeInviteEmail,
  parseDisabledUsers,
  type InviteAdminDeps,
  type InviteAdminHandlerDeps,
  type InviteAdminServerEnv,
  type InviteeSummary,
  type RevocationStore,
} from '../invite-admin.server.js';

const API = 'https://proj.supabase.co';
const OWNER = '11111111-1111-4111-8111-111111111111';
const OTHER = '22222222-2222-4222-8222-222222222222';
const NOW = new Date('2026-12-15T12:00:00.000Z');
const OVERRIDE_OWNER_ID = OWNER;

function response(body: unknown, status = 200): Response {
  return new Response(body === undefined ? null : JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function emptyResponse(status = 200): Response {
  return new Response(null, { status });
}

type Route = (url: string, init?: RequestInit) => Response | Promise<Response>;

function fetcher(handler: Route) {
  return vi.fn<typeof fetch>(async (input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    return handler(url, init);
  });
}

function makeAdmin(overrides: Partial<InviteAdminDeps> = {}) {
  const audit = vi.fn<InviteAdminDeps['audit']>();
  const fetchImpl = overrides.fetchImpl ?? fetcher(() => response([]));
  const deps: InviteAdminDeps = {
    apiUrl: `${API}///`,
    serviceKey: 'service-secret',
    anonKey: 'anon-key',
    fetchImpl,
    ownerUserId: OWNER,
    actor: 'owner:test',
    audit,
    now: () => NOW,
    randomSecret: () => 'secret-password',
    ...overrides,
  };
  return { deps, admin: createInviteAdmin(deps), audit, fetchImpl };
}

function adminUser(overrides: Record<string, unknown> = {}) {
  return {
    id: OTHER,
    email: 'reader@example.test',
    email_confirmed_at: '2026-12-01T00:00:00Z',
    created_at: '2026-11-01T00:00:00Z',
    last_sign_in_at: '2026-12-02T00:00:00Z',
    banned_until: null,
    app_metadata: {},
    ...overrides,
  };
}

function standardRoutes(
  overrides: {
    users?: unknown;
    markers?: unknown;
    disabled?: string[];
    calls?: { url: string; init?: RequestInit }[];
  } = {},
): Route {
  return (url, init) => {
    overrides.calls?.push({ url, init });
    const method = init?.method ?? 'GET';
    if (url.startsWith(`${API}/auth/v1/admin/users?page=1`)) {
      const users = overrides.users ?? [adminUser()];
      return response(users);
    }
    if (url === `${API}/auth/v1/admin/users` && method === 'POST') {
      return response({ id: OTHER });
    }
    if (url.startsWith(`${API}/auth/v1/admin/users/`) && method === 'DELETE') {
      return emptyResponse(200);
    }
    if (url.startsWith(`${API}/auth/v1/admin/users/`) && method === 'PUT') {
      return emptyResponse(200);
    }
    if (url === `${API}/auth/v1/user`) return response({ id: OVERRIDE_OWNER_ID });
    if (url.startsWith(`${API}/auth/v1/admin/users/`)) {
      const userId = url.slice(`${API}/auth/v1/admin/users/`.length);
      return response(
        adminUser({
          id: userId,
          email: userId === OWNER ? 'owner@example.test' : 'reader@example.test',
        }),
      );
    }
    if (url.startsWith(`${API}/rest/v1/accounts`) && method === 'GET') {
      return response(overrides.markers ?? [{ user_id: OTHER.toUpperCase(), generation: 4 }]);
    }
    if (url.startsWith(`${API}/rest/v1/accounts`) && method === 'POST') {
      return emptyResponse(201);
    }
    if (url.startsWith(`${API}/rest/v1/accounts`) && method === 'DELETE') {
      return emptyResponse(204);
    }
    if (url === `${API}/auth/v1/otp`) return emptyResponse(200);
    return response({ error: 'unexpected' }, 500);
  };
}

describe('normalizeInviteEmail', () => {
  it('normalizes and validates email input', () => {
    expect(normalizeInviteEmail('  Reader@Example.TEST  ')).toBe('reader@example.test');
    expect(() => normalizeInviteEmail(42)).toThrowError(
      expect.objectContaining({ code: 'invalid_email' }),
    );
    expect(() => normalizeInviteEmail('   ')).toThrowError(
      expect.objectContaining({ code: 'invalid_email' }),
    );
    expect(() => normalizeInviteEmail('bad@')).toThrowError(
      expect.objectContaining({ code: 'invalid_email' }),
    );
    expect(() => normalizeInviteEmail(`${'a'.repeat(250)}@x.test`)).toThrowError(
      expect.objectContaining({ code: 'invalid_email' }),
    );
  });
});

describe('parseDisabledUsers', () => {
  it('parses valid lists and rejects malformed input fail-closed', async () => {
    expect(await parseDisabledUsers('   ')).toEqual([]);
    expect(await parseDisabledUsers('[" A ", "b"]')).toEqual(['a', 'b']);
    expect(await parseDisabledUsers(' A \n\n b \r\n')).toEqual(['a', 'b']);
    expect(await parseDisabledUsers('A, b')).toEqual(['a', 'b']);
    for (const malformed of [
      '[" A ", "b", 4, "", null]',
      '[1, 2]',
      '[not json',
      '{"users":["a"]}',
      '<html>error</html>',
    ]) {
      await expect(parseDisabledUsers(malformed)).rejects.toMatchObject({
        code: 'upstream',
        message: 'gateway disabled-users list is malformed',
      });
    }
  });
});

describe('cloudflareRevocationStore', () => {
  it('reads legacy and per-user keys, writes atomic per-user keys, and errors on malformed/non-ok', async () => {
    const kvKeysResponse = (names: string[], cursor = '') =>
      response({
        success: true,
        result: names.map((name) => ({ name })),
        result_info: { cursor },
      });
    const fetchImpl = fetcher((url, init) => {
      if (url.includes('/keys?')) return kvKeysResponse([]);
      if (init?.method === 'PUT' || init?.method === 'DELETE') return emptyResponse(200);
      return emptyResponse(404);
    });
    const store = cloudflareRevocationStore({
      accountId: 'acc/1',
      apiToken: 'tok',
      namespaceId: 'ns 1',
      fetchImpl,
    });
    expect(await store.read()).toEqual([]);
    await store.write(['a', 'b']);
    const putCall = fetchImpl.mock.calls.find(([, init]) => init?.method === 'PUT')!;
    expect(String(putCall[0])).toContain(
      '/accounts/acc%2F1/storage/kv/namespaces/ns%201/values/disabled-users',
    );
    expect(putCall[1]).toMatchObject({
      method: 'PUT',
      headers: { Authorization: 'Bearer tok', 'Content-Type': 'text/plain' },
      body: '["a","b"]',
    });

    await store.add?.('User-A');
    const addCall = fetchImpl.mock.calls.at(-1)!;
    expect(String(addCall[0])).toContain('/values/disabled-user%3Auser-a');
    expect(addCall[1]).toMatchObject({ method: 'PUT', body: '1' });

    await store.remove?.('User-A');
    expect(
      fetchImpl.mock.calls.some(
        ([u, init]) =>
          String(u).includes('/values/disabled-user%3Auser-a') && init?.method === 'DELETE',
      ),
    ).toBe(true);

    const textFetcher = fetcher((url) => {
      if (url.includes('/keys?')) {
        if (url.includes('cursor=page2')) return kvKeysResponse(['disabled-user:c']);
        return kvKeysResponse(['disabled-user:b'], 'page2');
      }
      return new Response('a\nB\n', { status: 200 });
    });
    const textStore = cloudflareRevocationStore({
      accountId: 'acc',
      apiToken: 'tok',
      namespaceId: 'ns',
      fetchImpl: textFetcher,
    });
    expect(await textStore.read()).toEqual(['a', 'b', 'c']);

    // Removing a user present in legacy disabled-users cleans up the legacy list too.
    const legacyCleanupCalls: { url: string; method?: string; body?: string }[] = [];
    const legacyCleanup = cloudflareRevocationStore({
      accountId: 'acc',
      apiToken: 'tok',
      namespaceId: 'ns',
      fetchImpl: fetcher((url, init) => {
        legacyCleanupCalls.push({
          url,
          method: init?.method,
          body: init?.body === undefined ? undefined : String(init.body),
        });
        if (url.endsWith('/values/disabled-users') && (init?.method ?? 'GET') === 'GET') {
          return new Response('["u1","u2"]', { status: 200 });
        }
        return emptyResponse(200);
      }),
    });
    await legacyCleanup.remove?.('u1');
    expect(
      legacyCleanupCalls.find(
        (call) => call.url.endsWith('/values/disabled-users') && call.method === 'PUT',
      )?.body,
    ).toBe('["u2"]');

    // Malformed legacy list refuses remove without deleting or overwriting anything.
    const malformedCalls: string[] = [];
    const malformedStore = cloudflareRevocationStore({
      accountId: 'acc',
      apiToken: 'tok',
      namespaceId: 'ns',
      fetchImpl: fetcher((url, init) => {
        malformedCalls.push(`${init?.method ?? 'GET'} ${url}`);
        if (url.endsWith('/values/disabled-users'))
          return new Response('[corrupt', { status: 200 });
        return kvKeysResponse([]);
      }),
    });
    await expect(malformedStore.remove?.('u1')).rejects.toMatchObject({ code: 'upstream' });
    expect(malformedCalls.some((c) => c.startsWith('PUT ') || c.startsWith('DELETE '))).toBe(false);

    const failRead = cloudflareRevocationStore({
      accountId: 'acc',
      apiToken: 'tok',
      namespaceId: 'ns',
      fetchImpl: fetcher(() => emptyResponse(500)),
    });
    await expect(failRead.read()).rejects.toThrow('kv read failed (500)');
    const failWrite = cloudflareRevocationStore({
      accountId: 'acc',
      apiToken: 'tok',
      namespaceId: 'ns',
      fetchImpl: fetcher(() => emptyResponse(403)),
    });
    await expect(failWrite.write(['a'])).rejects.toThrow('kv write failed (403)');
    await expect(failWrite.add?.('a')).rejects.toThrow('kv write failed (403)');
  });
});

describe('createInviteAdmin list', () => {
  it('lists users with statuses, markers, gateway flags and sorting', async () => {
    const users = [
      adminUser({
        id: OTHER,
        email: undefined,
        email_confirmed_at: null,
        created_at: undefined,
        last_sign_in_at: undefined,
      }),
      adminUser({
        id: OWNER,
        email: 'owner@example.test',
        last_sign_in_at: null,
        email_confirmed_at: null,
        banned_until: '2027-01-01T00:00:00Z',
      }),
      adminUser({
        id: '33333333-3333-4333-8333-333333333333',
        email: 'marker@example.test',
        last_sign_in_at: '2026-12-03T00:00:00Z',
      }),
      adminUser({
        id: '44444444-4444-4444-8444-444444444444',
        email: 'disabled@example.test',
        app_metadata: { mangaverse_disabled: { at: '2026-12-04T00:00:00Z', generation: -2 } },
      }),
      adminUser({
        id: '55555555-5555-4555-8555-555555555555',
        email: 'futureban@example.test',
        app_metadata: { mangaverse_disabled: { at: '2026-12-05T00:00:00Z', generation: 1.5 } },
      }),
      adminUser({
        id: '66666666-6666-4666-8666-666666666666',
        email: 'oldban@example.test',
        banned_until: '2020-01-01T00:00:00Z',
        app_metadata: { mangaverse_disabled: { generation: 1 } },
      }),
      adminUser({
        id: '77777777-7777-4777-8777-777777777777',
        email: 'odd@example.test',
        app_metadata: { mangaverse_disabled: 'bad' },
      }),
      { id: 5, email: 'ignored@example.test' },
    ];
    const calls: { url: string; init?: RequestInit }[] = [];
    const fetchImpl = fetcher((url, init) => {
      if (url.includes('/rest/v1/accounts')) {
        return response([{ user_id: '33333333-3333-4333-8333-333333333333', generation: 2 }]);
      }
      calls.push({ url, init });
      if (url.includes('page=1')) return response(users);
      return response([]);
    });
    const { admin } = makeAdmin({
      fetchImpl,
      revocations: {
        read: async () => [' 22222222-2222-4222-8222-222222222222 ', ''],
        write: async () => {},
      },
    });
    const result = await admin.list();
    expect(result.map((u: InviteeSummary) => u.email)).toEqual([
      '',
      'disabled@example.test',
      'futureban@example.test',
      'marker@example.test',
      'odd@example.test',
      'oldban@example.test',
      'owner@example.test',
    ]);
    const byEmail = new Map(result.map((u) => [u.email, u]));
    expect(byEmail.get('')).toMatchObject({
      status: 'no_marker',
      createdAt: null,
      lastSignInAt: null,
    });
    expect(byEmail.get('owner@example.test')).toMatchObject({
      status: 'disabled',
      gatewayDisabled: false,
      disabledAt: null,
    });
    expect(byEmail.get('marker@example.test')).toMatchObject({
      status: 'active',
      hasSyncMarker: true,
    });
    expect(byEmail.get('disabled@example.test')).toMatchObject({
      status: 'disabled',
      disabledAt: '2026-12-04T00:00:00Z',
      hasSyncMarker: false,
    });
    expect(byEmail.get('oldban@example.test')).toMatchObject({
      status: 'no_marker',
      disabledAt: null,
    });
    expect(byEmail.get('futureban@example.test')).toMatchObject({
      status: 'disabled',
      disabledAt: '2026-12-05T00:00:00Z',
    });
    expect(calls[0]!.url).toBe(`${API}/auth/v1/admin/users?page=1&per_page=200`);
  });

  it('reports gatewayDisabled null without revocations and paginates users', async () => {
    const firstPage = Array.from({ length: 200 }, (_, index) =>
      adminUser({
        id: `00000000-0000-4000-8000-${String(index).padStart(12, '0')}`,
        email: `user-${String(index).padStart(3, '0')}@example.test`,
      }),
    );
    const secondPage = [adminUser({ id: OTHER, email: 'last@example.test' })];
    const fetchImpl = fetcher((url) => {
      if (url.includes('/rest/v1/accounts')) return response([{ bad: true }, { user_id: OTHER }]);
      if (url.includes('?page=2&')) return response(secondPage);
      if (url.includes('?page=1&')) return response(firstPage);
      return response({ users: [] });
    });
    const { admin } = makeAdmin({ fetchImpl, revocations: undefined });
    const result = await admin.list();
    expect(result).toHaveLength(201);
    expect(result.every((u) => u.gatewayDisabled === null)).toBe(true);
    expect(result.find((u) => u.email === 'last@example.test')?.hasSyncMarker).toBe(true);
  });

  it('accepts object-shaped pages and stops at page 1000', async () => {
    const fetchImpl = fetcher((url) => {
      if (url.includes('/rest/v1/accounts')) return response([]);
      if (url.includes('?page=1&')) return response({ users: [adminUser()] });
      return response({ data: [] });
    });
    const { admin } = makeAdmin({ fetchImpl });
    expect(await admin.list()).toHaveLength(1);

    // Only `id` is required by the parser; a shared static body avoids rebuilding
    // 200 full user records per page on the way to the 1000-page cap.
    const fullPageBody = JSON.stringify({
      users: Array.from({ length: 200 }, () => ({ id: 'u' })),
    });
    let pages = 0;
    const capped = makeAdmin({
      fetchImpl: fetcher((url) => {
        if (url.includes('/rest/v1/accounts')) return response([]);
        pages += 1;
        return new Response(fullPageBody, {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }),
    });
    const many = await capped.admin.list();
    expect(many).toHaveLength(1000 * 200);
    expect(pages).toBe(1000);
  });

  it('renders empty list when pages are malformed and fails when gateway read fails', async () => {
    const malformed = makeAdmin({
      fetchImpl: fetcher((url) => {
        if (url.includes('/rest/v1/accounts')) return response([]);
        return response('not-object');
      }),
    });
    expect(await malformed.admin.list()).toEqual([]);

    const failing = makeAdmin({
      fetchImpl: fetcher(standardRoutes()),
      revocations: {
        read: async () => {
          throw new Error('kv down');
        },
        write: async () => {},
      },
    });
    await expect(failing.admin.list()).rejects.toMatchObject({
      code: 'upstream',
      message: 'gateway disabled-users read failed',
    });
    expect(failing.audit).toHaveBeenCalledWith(
      expect.objectContaining({ op: 'list', outcome: 'failed', code: 'upstream' }),
    );
  });

  it('surfaces network failures, HTTP failures and cancelled bodies', async () => {
    const network = makeAdmin({
      fetchImpl: fetcher((url) => {
        if (url.includes('/auth/v1/admin/users')) throw new Error('offline');
        return response([]);
      }),
    });
    await expect(network.admin.list()).rejects.toMatchObject({
      code: 'upstream',
      message: 'admin list users failed (network)',
    });

    const cancelReject = {
      ok: false,
      status: 500,
      body: { cancel: async () => Promise.reject(new Error('ignore')) },
    } as unknown as Response;
    const failed = makeAdmin({
      fetchImpl: fetcher((url) => {
        if (url.includes('/auth/v1/admin/users')) return cancelReject;
        return response([]);
      }),
    });
    await expect(failed.admin.list()).rejects.toMatchObject({
      code: 'upstream',
      status: 500,
    });

    const invalidJson = makeAdmin({
      fetchImpl: fetcher((url) =>
        url.includes('/auth/v1/admin/users')
          ? new Response('{broken', {
              status: 200,
              headers: { 'Content-Type': 'application/json' },
            })
          : response([]),
      ),
    });
    await expect(createInviteAdmin({ ...invalidJson.deps }).list()).resolves.toEqual([]);
  });
});

describe('createInviteAdmin invite', () => {
  it('creates a user, inserts a marker and requests a code', async () => {
    const calls: { url: string; init?: RequestInit }[] = [];
    const { admin, audit } = makeAdmin({
      fetchImpl: fetcher((url, init) => {
        if (url.startsWith(`${API}/auth/v1/admin/users?page=1`)) return response([]);
        return standardRoutes({ calls })(url, init);
      }),
    });
    const result = await admin.invite('  New@Example.Test ');
    expect(result).toEqual({
      userId: OTHER,
      email: 'new@example.test',
      created: true,
      codeRequest: 'sent',
    });
    const create = calls.find((c) => c.url === `${API}/auth/v1/admin/users`);
    expect(create?.init).toMatchObject({ method: 'POST' });
    expect(JSON.parse(String(create?.init?.body))).toEqual({
      email: 'new@example.test',
      password: 'secret-password',
      email_confirm: true,
    });
    const marker = calls.find(
      (c) => c.url === `${API}/rest/v1/accounts` && c.init?.method === 'POST',
    );
    expect(marker?.init?.headers).toMatchObject({
      'Accept-Profile': 'sync',
      'Content-Profile': 'sync',
      Prefer: 'resolution=ignore-duplicates,return=minimal',
    });
    expect(JSON.parse(String(marker?.init?.body))).toEqual([{ user_id: OTHER }]);
    expect(audit).toHaveBeenCalledWith(
      expect.objectContaining({ op: 'invite', target: OTHER, outcome: 'ok' }),
    );
  });

  it('reuses existing active accounts and supports skipping the code request', async () => {
    const fetchImpl = fetcher((url, init) => {
      if (url.startsWith(`${API}/auth/v1/admin/users?page=1`)) {
        return response([adminUser({ email: ' Reader@Example.Test ' })]);
      }
      return standardRoutes()(url, init);
    });
    const { admin } = makeAdmin({ fetchImpl, anonKey: undefined });
    expect(await admin.invite('reader@example.test', { sendCode: false })).toEqual({
      userId: OTHER,
      email: 'reader@example.test',
      created: false,
      codeRequest: 'skipped',
    });

    const noAnon = makeAdmin({ fetchImpl, anonKey: '' });
    expect(await noAnon.admin.invite('reader@example.test')).toEqual({
      userId: OTHER,
      email: 'reader@example.test',
      created: false,
      codeRequest: 'not_configured',
    });
  });

  it('re-reads after a concurrent create race and fails if it still disappears', async () => {
    let listCalls = 0;
    const race = makeAdmin({
      fetchImpl: fetcher((url, init) => {
        if (url.startsWith(`${API}/auth/v1/admin/users?page=1`)) {
          listCalls += 1;
          return response(listCalls === 1 ? [] : [adminUser()]);
        }
        if (url === `${API}/auth/v1/admin/users`) return emptyResponse(422);
        return standardRoutes()(url, init);
      }),
    });
    expect(await race.admin.invite('reader@example.test', { sendCode: false })).toEqual({
      userId: OTHER,
      email: 'reader@example.test',
      created: false,
      codeRequest: 'skipped',
    });

    const vanished = makeAdmin({
      fetchImpl: fetcher((url, init) => {
        if (url === `${API}/auth/v1/admin/users`) {
          const cancel = vi.fn<() => Promise<undefined>>(async () => undefined);
          return { status: 422, ok: false, body: { cancel } } as unknown as Response;
        }
        return standardRoutes({ users: [] })(url, init);
      }),
    });
    await expect(vanished.admin.invite('reader@example.test')).rejects.toMatchObject({
      code: 'upstream',
      status: 422,
    });
  });

  it('refuses disabled accounts and malformed create responses', async () => {
    const banned = makeAdmin({
      fetchImpl: fetcher((url, init) => {
        if (url.startsWith(`${API}/auth/v1/admin/users?page=1`)) {
          return response([adminUser({ banned_until: '2027-01-01T00:00:00Z' })]);
        }
        return standardRoutes()(url, init);
      }),
    });
    await expect(banned.admin.invite('reader@example.test')).rejects.toMatchObject({
      code: 'disabled',
    });

    const metadataDisabled = makeAdmin({
      fetchImpl: fetcher((url, init) => {
        if (url.startsWith(`${API}/auth/v1/admin/users?page=1`)) {
          return response([
            adminUser({ app_metadata: { mangaverse_disabled: { at: '2026-01-01T00:00:00Z' } } }),
          ]);
        }
        return standardRoutes()(url, init);
      }),
    });
    await expect(metadataDisabled.admin.invite('reader@example.test')).rejects.toMatchObject({
      code: 'disabled',
    });

    const noId = makeAdmin({
      fetchImpl: fetcher((url, init) => {
        if (url.startsWith(`${API}/auth/v1/admin/users?page=1`)) return response([]);
        if (url === `${API}/auth/v1/admin/users`) return response({});
        return standardRoutes()(url, init);
      }),
    });
    await expect(noId.admin.invite('new@example.test')).rejects.toMatchObject({
      code: 'upstream',
      message: 'admin create user returned no id',
    });

    await expect(banned.admin.invite('not-an-email')).rejects.toMatchObject({
      code: 'invalid_email',
    });
    expect(banned.audit).toHaveBeenCalledWith(
      expect.objectContaining({ op: 'invite', outcome: 'refused', code: 'invalid_email' }),
    );
  });

  it('ignores non-admin-users payload entries and non-matching emails', async () => {
    const { admin } = makeAdmin({
      fetchImpl: fetcher((url, init) => {
        if (url.startsWith(`${API}/auth/v1/admin/users?page=1`)) {
          return response([
            { id: 5 },
            { id: OTHER, email: 7 },
            adminUser({ email: 'other@x.test' }),
          ]);
        }
        return standardRoutes()(url, init);
      }),
    });
    await expect(admin.resend({ email: 'missing@x.test' })).rejects.toMatchObject({
      code: 'not_found',
    });
  });
});

describe('createInviteAdmin user operations', () => {
  it('resends codes and maps disabled/missing/email/rate-limit outcomes', async () => {
    const ok = makeAdmin({
      fetchImpl: fetcher((url, init) => {
        if (url.startsWith(`${API}/auth/v1/admin/users?page=1`)) {
          return response([adminUser({ email: ' Reader@Example.Test ' })]);
        }
        if (url === `${API}/auth/v1/otp`) return emptyResponse(200);
        return standardRoutes()(url, init);
      }),
    });
    expect(await ok.admin.resend({ email: 'reader@example.test' })).toEqual({
      userId: OTHER,
      codeRequest: 'sent',
    });

    const disabled = makeAdmin({
      fetchImpl: fetcher((url, init) => {
        if (url.includes('/admin/users/'))
          return response(adminUser({ banned_until: '2027-01-01T00:00:00Z' }));
        return standardRoutes()(url, init);
      }),
    });
    await expect(disabled.admin.resend({ userId: OTHER })).rejects.toMatchObject({
      code: 'disabled',
    });

    const noEmail = makeAdmin({
      fetchImpl: fetcher((url, init) => {
        if (url.includes('/admin/users/')) return response(adminUser({ email: null }));
        return standardRoutes()(url, init);
      }),
    });
    await expect(noEmail.admin.resend({ userId: OTHER })).rejects.toMatchObject({
      code: 'not_found',
    });

    const noAnon = makeAdmin({
      anonKey: undefined,
      fetchImpl: fetcher(standardRoutes()),
    });
    await expect(noAnon.admin.resend({ userId: OTHER })).rejects.toMatchObject({
      code: 'not_configured',
    });

    const rateLimited = makeAdmin({
      fetchImpl: fetcher((url, init) => {
        if (url === `${API}/auth/v1/otp`) return emptyResponse(429);
        return standardRoutes()(url, init);
      }),
    });
    await expect(rateLimited.admin.resend({ userId: OTHER })).rejects.toMatchObject({
      code: 'rate_limited',
      status: 429,
    });
  });

  it('resolves users by id, trims ids and handles 404 / invalid ids', async () => {
    const fetchImpl = fetcher((url, init) => {
      if (url === `${API}/auth/v1/admin/users/${OTHER}`) return response(adminUser());
      if (url === `${API}/auth/v1/admin/users/${OWNER}`) return emptyResponse(404);
      if (url.endsWith('/bad-id') || url.endsWith('/bad%20id')) return emptyResponse(404);
      return standardRoutes()(url, init);
    });
    const { admin } = makeAdmin({ fetchImpl });
    expect(await admin.resend({ userId: `  ${OTHER.toUpperCase()}  ` })).toEqual({
      userId: OTHER,
      codeRequest: 'sent',
    });
    await expect(admin.resend({ userId: OWNER })).rejects.toMatchObject({ code: 'not_found' });
    await expect(admin.resend({ userId: 'bad-id' })).rejects.toMatchObject({
      code: 'invalid_request',
    });
  });

  it('disable saves generation/at, lists gateway, bans, stores metadata and removes marker', async () => {
    const calls: { url: string; init?: RequestInit }[] = [];
    const fetchImpl = fetcher((url, init) => {
      if (url.startsWith(`${API}/rest/v1/accounts`) && init?.method === 'GET') {
        calls.push({ url, init });
        return response([{ user_id: OTHER, generation: 9 }]);
      }
      const result = standardRoutes({ calls })(url, init);
      return result;
    });
    const write = vi.fn<RevocationStore['write']>(async () => {});
    const { admin, audit } = makeAdmin({
      fetchImpl,
      revocations: { read: async () => [' something '], write },
    });
    const result = await admin.disable({ userId: OTHER }, ' Reader@Example.Test ');
    expect(result).toEqual({
      userId: OTHER,
      gateway: 'listed',
      marker: 'removed',
      data: 'kept',
      disabledAt: NOW.toISOString(),
    });
    expect(write).toHaveBeenCalledWith(['22222222-2222-4222-8222-222222222222', 'something']);
    const update = calls.find(
      (c) => c.url.endsWith(`/admin/users/${OTHER}`) && c.init?.method === 'PUT',
    );
    expect(JSON.parse(String(update?.init?.body))).toEqual({
      ban_duration: '876000h',
      app_metadata: {
        mangaverse_disabled: { at: NOW.toISOString(), generation: 9 },
      },
    });
    expect(audit).toHaveBeenCalledWith(
      expect.objectContaining({ op: 'disable', target: OTHER, outcome: 'ok' }),
    );
  });

  it('disable reuses existing metadata timestamp/generation and marker fallbacks', async () => {
    const testCase = async (user: Record<string, unknown>, markers: unknown[]) => {
      const calls: { url: string; init?: RequestInit }[] = [];
      const { admin } = makeAdmin({
        fetchImpl: fetcher((url, init) => {
          if (url.startsWith(`${API}/rest/v1/accounts`) && (init?.method ?? 'GET') === 'GET') {
            return response(markers);
          }
          if (url.includes('/admin/users/') && (init?.method ?? 'GET') === 'GET') {
            return response(adminUser(user));
          }
          return standardRoutes({ calls })(url, init);
        }),
        revocations: { read: async () => [], write: async () => {} },
      });
      const result = await admin.disable({ userId: OTHER }, 'reader@example.test');
      const update = calls.find((c) => c.init?.method === 'PUT');
      return {
        result,
        metadata: JSON.parse(String(update?.init?.body)).app_metadata.mangaverse_disabled,
      };
    };

    const fromExisting = await testCase(
      { app_metadata: { mangaverse_disabled: { at: '2026-01-01T00:00:00Z', generation: 3 } } },
      [],
    );
    expect(fromExisting.result.disabledAt).toBe('2026-01-01T00:00:00Z');
    expect(fromExisting.metadata).toEqual({
      at: '2026-01-01T00:00:00Z',
      generation: 3,
    });

    const fromExistingNoMarker = await testCase(
      { app_metadata: { mangaverse_disabled: { at: '2026-01-01T00:00:00Z', generation: 5 } } },
      [],
    );
    expect(fromExistingNoMarker.metadata.generation).toBe(5);

    const noSources = await testCase({}, []);
    expect(noSources.metadata.generation).toBe(0);
  });

  it('refuses self, confirmation mismatch and gateway failures with audited outcomes', async () => {
    const { admin, audit } = makeAdmin({ fetchImpl: fetcher(standardRoutes()) });
    await expect(admin.disable({ userId: OWNER }, 'owner@example.test')).rejects.toMatchObject({
      code: 'self',
    });
    expect(audit).toHaveBeenLastCalledWith(
      expect.objectContaining({ op: 'disable', outcome: 'refused', code: 'self' }),
    );
    await expect(admin.disable({ userId: OTHER }, 'wrong@example.test')).rejects.toMatchObject({
      code: 'confirmation_required',
    });

    const noEmail = makeAdmin({
      fetchImpl: fetcher((url, init) => {
        if (url.includes('/admin/users/') && (init?.method ?? 'GET') === 'GET') {
          return response(adminUser({ email: null }));
        }
        return standardRoutes()(url, init);
      }),
    });
    await expect(noEmail.admin.disable({ userId: OTHER }, '')).rejects.toMatchObject({
      code: 'confirmation_required',
    });

    const writeFails = makeAdmin({
      fetchImpl: fetcher(standardRoutes()),
      revocations: {
        read: async () => [],
        write: async () => {
          throw new Error('write fail');
        },
      },
    });
    await expect(
      writeFails.admin.disable({ userId: OTHER }, 'reader@example.test'),
    ).rejects.toMatchObject({
      code: 'upstream',
      message: 'gateway disabled-users write failed',
    });
    expect(writeFails.audit).toHaveBeenCalledWith(
      expect.objectContaining({ op: 'disable', outcome: 'failed', code: 'upstream' }),
    );
  });

  it('disable skips gateway writes when not configured or already listed', async () => {
    for (const revocations of [
      undefined,
      {
        read: async () => [OTHER],
        write: vi.fn<RevocationStore['write']>(async () => {}),
      } as RevocationStore,
    ]) {
      const { admin } = makeAdmin({
        fetchImpl: fetcher(standardRoutes()),
        revocations,
      });
      const result = await admin.disable({ email: 'reader@example.test' }, 'READER@EXAMPLE.TEST');
      expect(result.gateway).toBe(revocations === undefined ? 'not_configured' : 'listed');
    }
  });

  it('enable restores markers and lifts bans; refuses active accounts', async () => {
    const calls: { url: string; init?: RequestInit }[] = [];
    const fetchImpl = fetcher((url, init) => {
      if (url.includes('/admin/users/') && (init?.method ?? 'GET') === 'GET') {
        return response(
          adminUser({
            app_metadata: { mangaverse_disabled: { at: '2026-01-01T00:00:00Z', generation: 6 } },
          }),
        );
      }
      return standardRoutes({ calls })(url, init);
    });
    const write = vi.fn<RevocationStore['write']>(async () => {});
    const { admin } = makeAdmin({
      fetchImpl,
      revocations: { read: async () => [OTHER], write },
    });
    expect(await admin.enable({ userId: OTHER })).toEqual({
      userId: OTHER,
      gateway: 'unlisted',
      marker: 'restored',
    });
    const marker = calls.find(
      (c) => c.url === `${API}/rest/v1/accounts` && c.init?.method === 'POST',
    );
    expect(JSON.parse(String(marker?.init?.body))).toEqual([{ user_id: OTHER, generation: 6 }]);
    const update = calls.find((c) => c.init?.method === 'PUT');
    expect(JSON.parse(String(update?.init?.body))).toEqual({
      ban_duration: 'none',
      app_metadata: { mangaverse_disabled: null },
    });
    expect(write).toHaveBeenCalledWith([]);

    const bannedOnly = makeAdmin({
      fetchImpl: fetcher((url, init) => {
        if (url.includes('/admin/users/') && (init?.method ?? 'GET') === 'GET') {
          return response(adminUser({ banned_until: '2027-01-01T00:00:00Z' }));
        }
        return standardRoutes()(url, init);
      }),
    });
    expect((await bannedOnly.admin.enable({ userId: OTHER })).marker).toBe('restored');

    const already = makeAdmin({ fetchImpl: fetcher(standardRoutes()) });
    await expect(already.admin.enable({ userId: OTHER })).rejects.toMatchObject({
      code: 'not_disabled',
    });
  });

  it('enable skips gateway write when not listed or unconfigured', async () => {
    const disabledUser = (url: string, init?: RequestInit) => {
      if (url.includes('/admin/users/') && (init?.method ?? 'GET') === 'GET') {
        return response(adminUser({ banned_until: '2027-01-01T00:00:00Z' }));
      }
      return standardRoutes()(url, init);
    };
    const write = vi.fn<RevocationStore['write']>(async () => {});
    const unlisted = makeAdmin({
      fetchImpl: fetcher(disabledUser),
      revocations: { read: async () => ['', '  '], write },
    });
    expect(await unlisted.admin.enable({ userId: OTHER })).toEqual({
      userId: OTHER,
      gateway: 'unlisted',
      marker: 'restored',
    });
    expect(write).not.toHaveBeenCalled();

    const unconfigured = makeAdmin({
      fetchImpl: fetcher(disabledUser),
      revocations: undefined,
    });
    expect((await unconfigured.admin.enable({ userId: OTHER })).gateway).toBe('not_configured');
  });

  it('remove confirms, lists gateway, deletes and maps failures', async () => {
    const calls: { url: string; init?: RequestInit }[] = [];
    const fetchImpl = fetcher((url, init) => {
      calls.push({ url, init });
      return standardRoutes()(url, init);
    });
    const { admin } = makeAdmin({
      fetchImpl,
      revocations: { read: async () => [], write: async () => {} },
    });
    expect(await admin.remove({ userId: OTHER }, 'reader@example.test')).toEqual({
      userId: OTHER,
      gateway: 'listed',
      data: 'deleted',
    });
    const deleteCall = calls.find(
      (c) => c.init?.method === 'DELETE' && c.url.includes('/admin/users/'),
    );
    expect(deleteCall?.url).toBe(`${API}/auth/v1/admin/users/${OTHER}`);

    await expect(admin.remove({ userId: OWNER }, 'owner@example.test')).rejects.toMatchObject({
      code: 'self',
    });
    await expect(admin.remove({ userId: OTHER }, 'nope')).rejects.toMatchObject({
      code: 'confirmation_required',
    });

    const deleteFails = makeAdmin({
      fetchImpl: fetcher((url, init) => {
        if ((init?.method ?? 'GET') === 'DELETE' && url.includes('/admin/users/')) {
          return response({}, 500);
        }
        return standardRoutes()(url, init);
      }),
      revocations: undefined,
    });
    await expect(
      deleteFails.admin.remove({ userId: OTHER }, 'reader@example.test'),
    ).rejects.toMatchObject({ code: 'upstream', status: 500 });
  });

  it('normalizes unexpected failures and wraps unknown thrown errors', async () => {
    const unexpected = makeAdmin({
      fetchImpl: fetcher(standardRoutes()),
      revocations: {
        read: async () => [42] as unknown as string[],
        write: async () => {},
      },
    });
    await expect(unexpected.admin.list()).rejects.toMatchObject({
      code: 'upstream',
      message: 'list failed',
    });
    expect(unexpected.audit).toHaveBeenCalledWith(
      expect.objectContaining({ op: 'list', outcome: 'failed', code: 'upstream' }),
    );

    const failingList = makeAdmin({
      fetchImpl: fetcher((url) => {
        if (url.includes('/admin/users?')) return response({}, 500);
        return response([]);
      }),
    });
    await expect(failingList.admin.list()).rejects.toMatchObject({
      code: 'upstream',
      message: 'admin list users failed (500)',
      status: 500,
    });
  });

  it('uses default now and strips trailing slashes from apiUrl', async () => {
    const seen: string[] = [];
    const admin = createInviteAdmin({
      apiUrl: `${API}/`,
      serviceKey: 'k',
      fetchImpl: fetcher((url) => {
        seen.push(url);
        if (url.includes('/rest/v1/accounts')) return response([]);
        return response([]);
      }),
      actor: 'cli',
      audit: vi.fn<InviteAdminDeps['audit']>(),
      randomSecret: () => 'x',
    });
    await admin.list();
    expect(seen.every((url) => url.startsWith(`${API}/`))).toBe(true);
  });
});

describe('handleInviteAdminRequest', () => {
  const baseEnv: InviteAdminServerEnv = {
    SUPABASE_URL: `${API}/`,
    SUPABASE_ANON_KEY: ' anon ',
    SUPABASE_SERVICE_ROLE_KEY: ' service ',
    INVITE_ADMIN_OWNER_USER_ID: ` ${OWNER} `,
  };

  function handlerDeps(fetchImpl: typeof fetch, overrides: Record<string, unknown> = {}) {
    const log = vi.fn<InviteAdminHandlerDeps['log']>();
    return {
      log,
      deps: {
        fetchImpl,
        log,
        randomSecret: () => 'generated-secret',
        now: () => NOW,
        ...overrides,
      },
    };
  }

  function request(body?: unknown, init: RequestInit = {}) {
    const method = init.method ?? 'POST';
    const headers = new Headers(init.headers);
    if (body !== undefined && !headers.has('content-type')) {
      headers.set('content-type', 'application/json');
    }
    const payload =
      body === undefined ? init.body : typeof body === 'string' ? body : JSON.stringify(body);
    return new Request('https://app.test/api/invite-admin', {
      method,
      headers,
      ...(method === 'GET' || method === 'HEAD' || payload === undefined ? {} : { body: payload }),
    });
  }

  it('hides the endpoint unless configured, POST and bearer-authenticated as owner', async () => {
    const fetchImpl = fetcher(standardRoutes());
    const { deps } = handlerDeps(fetchImpl);
    for (const key of [
      'SUPABASE_URL',
      'SUPABASE_ANON_KEY',
      'SUPABASE_SERVICE_ROLE_KEY',
      'INVITE_ADMIN_OWNER_USER_ID',
    ] as const) {
      const res = await handleInviteAdminRequest(
        request({ action: 'list' }),
        { ...baseEnv, [key]: '   ' },
        deps,
      );
      expect(res.status).toBe(404);
      expect(await res.json()).toEqual({ error: 'not_found' });
    }
    expect(
      (
        await handleInviteAdminRequest(
          request({ action: 'list' }, { method: 'GET' }),
          baseEnv,
          deps,
        )
      ).status,
    ).toBe(404);
    expect(
      (await handleInviteAdminRequest(request({ action: 'list' }), baseEnv, deps)).status,
    ).toBe(404);
    expect(
      (
        await handleInviteAdminRequest(
          request({ action: 'list' }, { headers: { authorization: 'Basic abc' } }),
          baseEnv,
          deps,
        )
      ).status,
    ).toBe(404);
  });

  it('verifies the bearer token against GoTrue and rejects every failure mode', async () => {
    const make = (url: string, init?: RequestInit) => {
      if (url === `${API}/auth/v1/user`) {
        const auth = new Headers(init?.headers).get('authorization');
        if (auth === `Bearer ${OWNER}`) return response({ id: OWNER });
        if (auth === 'Bearer upper') return response({ id: OTHER });
        if (auth === 'Bearer no-id') return response({ id: 5 });
        if (auth === 'Bearer bad-json') return new Response('{', { status: 200 });
        if (auth === 'Bearer unauthorized') return response({}, 401);
        if (auth === 'Bearer throw') throw new Error('offline');
        return response({}, 403);
      }
      return standardRoutes()(url, init);
    };
    const fetchImpl = fetcher(make);
    const { deps } = handlerDeps(fetchImpl);

    expect(
      (
        await handleInviteAdminRequest(
          request({ action: 'list' }, { headers: { authorization: 'bearer   ' + OWNER } }),
          baseEnv,
          deps,
        )
      ).status,
    ).toBe(200);
    for (const token of ['upper', 'no-id', 'bad-json', 'unauthorized', 'throw']) {
      const res = await handleInviteAdminRequest(
        request({ action: 'list' }, { headers: { authorization: `Bearer ${token}` } }),
        baseEnv,
        deps,
      );
      expect(res.status).toBe(404);
    }
    const cancelReject = {
      ok: false,
      status: 401,
      body: { cancel: async () => Promise.reject(new Error('x')) },
    } as unknown as Response;
    const cancelDeps = handlerDeps(fetcher(() => cancelReject));
    expect(
      (
        await handleInviteAdminRequest(
          request({ action: 'list' }, { headers: { authorization: 'Bearer nope' } }),
          baseEnv,
          cancelDeps.deps,
        )
      ).status,
    ).toBe(404);
  });

  it('rejects missing, non-json, empty, oversized or malformed bodies', async () => {
    const fetchImpl = fetcher(standardRoutes());
    const { deps } = handlerDeps(fetchImpl);
    const auth = { authorization: `Bearer ${OWNER}` };
    const cases = [
      request(undefined, { headers: { ...auth, 'content-type': 'text/plain' } }),
      request('', { headers: auth }),
      request('x'.repeat(4097), { headers: auth }),
      request('{bad', { headers: auth }),
      request('[1,2]', { headers: auth }),
    ];
    for (const req of cases) {
      const res = await handleInviteAdminRequest(req, baseEnv, deps);
      expect(res.status).toBe(400);
      expect(await res.json()).toEqual({ error: 'invalid_request' });
    }
    const textReject = {
      method: 'POST',
      headers: new Headers({
        authorization: `Bearer ${OWNER}`,
        'content-type': 'application/json',
      }),
      text: async () => Promise.reject(new Error('stream')),
    } as unknown as Request;
    expect((await handleInviteAdminRequest(textReject, baseEnv, deps)).status).toBe(400);
  });

  it('dispatches every operation, defaults sendCode, and logs audit lines', async () => {
    const fetchImpl = fetcher((url, init) => {
      if (url.startsWith(`${API}/auth/v1/admin/users?page=1`)) return response([adminUser()]);
      return standardRoutes()(url, init);
    });
    const { deps, log } = handlerDeps(fetchImpl);
    const auth = { authorization: `Bearer ${OWNER}` };

    const list = await handleInviteAdminRequest(
      request({ action: 'list' }, { headers: auth }),
      baseEnv,
      deps,
    );
    expect(list.status).toBe(200);
    expect((await list.json()).invitees).toHaveLength(1);

    const invite = await handleInviteAdminRequest(
      request(
        { action: 'invite', email: 'reader@example.test', sendCode: false },
        { headers: auth },
      ),
      baseEnv,
      deps,
    );
    expect(invite.status).toBe(200);
    expect((await invite.json()).codeRequest).toBe('skipped');

    const inviteDefault = await handleInviteAdminRequest(
      request({ action: 'invite', email: 'reader2@example.test' }, { headers: auth }),
      baseEnv,
      deps,
    );
    expect((await inviteDefault.json()).codeRequest).toBe('sent');

    const resend = await handleInviteAdminRequest(
      request({ action: 'resend', userId: OTHER }, { headers: auth }),
      baseEnv,
      deps,
    );
    expect(resend.status).toBe(200);

    const disable = await handleInviteAdminRequest(
      request(
        { action: 'disable', userId: OTHER, confirm: 'reader@example.test' },
        { headers: auth },
      ),
      baseEnv,
      deps,
    );
    expect(disable.status).toBe(200);

    const disabledUser = { ...baseEnv, ...{} };
    const enableFetch = fetcher((url, init) => {
      if (url.includes('/admin/users/') && (init?.method ?? 'GET') === 'GET') {
        return response(adminUser({ banned_until: '2027-01-01T00:00:00Z' }));
      }
      if (url.startsWith(`${API}/auth/v1/admin/users?page=1`)) {
        return response([adminUser({ banned_until: '2027-01-01T00:00:00Z' })]);
      }
      return standardRoutes()(url, init);
    });
    const enable = await handleInviteAdminRequest(
      request({ action: 'enable', email: 'reader@example.test' }, { headers: auth }),
      disabledUser,
      handlerDeps(enableFetch).deps,
    );
    expect(enable.status).toBe(200);

    const remove = await handleInviteAdminRequest(
      request(
        { action: 'remove', userId: OTHER, confirm: 'reader@example.test' },
        { headers: auth },
      ),
      baseEnv,
      deps,
    );
    expect(remove.status).toBe(200);

    const invalid = await handleInviteAdminRequest(
      request({ action: 'nope' }, { headers: auth }),
      baseEnv,
      deps,
    );
    expect(invalid.status).toBe(400);
    expect(await invalid.json()).toEqual({ error: 'invalid_request' });

    const missingTarget = await handleInviteAdminRequest(
      request({ action: 'resend' }, { headers: auth }),
      baseEnv,
      deps,
    );
    expect(missingTarget.status).toBe(400);

    expect(log).toHaveBeenCalledWith(expect.stringContaining('"event":"invite_admin"'));
    const parsed = JSON.parse(log.mock.calls[0]![0]);
    expect(parsed).toMatchObject({ event: 'invite_admin', op: 'list', actor: `owner:${OWNER}` });
  });

  it('maps InviteAdminError codes and unexpected errors to stable responses', async () => {
    const fetchImpl = fetcher(standardRoutes());
    const { deps } = handlerDeps(fetchImpl);
    const auth = { authorization: `Bearer ${OWNER}` };

    const badEmail = await handleInviteAdminRequest(
      request({ action: 'invite', email: 'bad' }, { headers: auth }),
      baseEnv,
      deps,
    );
    expect(badEmail.status).toBe(400);
    expect(await badEmail.json()).toEqual({ error: 'invalid_email' });

    const notFound = await handleInviteAdminRequest(
      request({ action: 'resend', userId: 'not-a-uuid' }, { headers: auth }),
      baseEnv,
      deps,
    );
    expect(notFound.status).toBe(400);

    const missing = await handleInviteAdminRequest(
      request(
        { action: 'disable', email: 'missing@example.test', confirm: 'x' },
        { headers: auth },
      ),
      baseEnv,
      deps,
    );
    expect(missing.status).toBe(404);

    const rateLimitedFetch = fetcher((url, init) => {
      if (url === `${API}/auth/v1/otp`) return emptyResponse(429);
      if (url.startsWith(`${API}/auth/v1/admin/users?page=1`)) return response([adminUser()]);
      return standardRoutes()(url, init);
    });
    const rateLimited = await handleInviteAdminRequest(
      request({ action: 'resend', email: 'reader@example.test' }, { headers: auth }),
      baseEnv,
      handlerDeps(rateLimitedFetch).deps,
    );
    expect(rateLimited.status).toBe(429);
    expect(await rateLimited.json()).toEqual({ error: 'rate_limited' });

    const upstreamFetch = fetcher((url, init) => {
      if (url.startsWith(`${API}/auth/v1/admin/users?`)) return response({}, 500);
      return standardRoutes()(url, init);
    });
    const upstream = await handleInviteAdminRequest(
      request({ action: 'list' }, { headers: auth }),
      baseEnv,
      handlerDeps(upstreamFetch).deps,
    );
    expect(upstream.status).toBe(502);
    expect(await upstream.json()).toEqual({ error: 'upstream' });

    const unexpectedLog = vi.fn<InviteAdminHandlerDeps['log']>(() => {
      throw new Error('boom');
    });
    const unexpected = await handleInviteAdminRequest(
      request({ action: 'list' }, { headers: auth }),
      baseEnv,
      handlerDeps(fetchImpl, { log: unexpectedLog }).deps,
    );
    expect(unexpected.status).toBe(502);
    expect(await unexpected.json()).toEqual({ error: 'upstream' });

    const disabledFetch = fetcher((url, init) => {
      if (url.startsWith(`${API}/auth/v1/admin/users?page=1`)) {
        return response([adminUser({ banned_until: '2027-01-01T00:00:00Z' })]);
      }
      if (url.includes('/admin/users/') && (init?.method ?? 'GET') === 'GET') {
        return response(adminUser({ banned_until: '2027-01-01T00:00:00Z' }));
      }
      return standardRoutes()(url, init);
    });
    const disabled = await handleInviteAdminRequest(
      request({ action: 'invite', email: 'reader@example.test' }, { headers: auth }),
      baseEnv,
      handlerDeps(disabledFetch).deps,
    );
    expect(disabled.status).toBe(409);
  });

  it('wires the Cloudflare revocation store only when all three env values exist', async () => {
    const seen: string[] = [];
    const fetchImpl = fetcher((url, init) => {
      seen.push(url);
      if (url.includes('api.cloudflare.com')) {
        if (url.includes('/keys?')) {
          return response({ success: true, result: [], result_info: { cursor: '' } });
        }
        return new Response('', { status: 404 });
      }
      return standardRoutes()(url, init);
    });
    const { deps } = handlerDeps(fetchImpl);
    const auth = { authorization: `Bearer ${OWNER}` };
    const env = {
      ...baseEnv,
      CLOUDFLARE_ACCOUNT_ID: 'acc',
      CLOUDFLARE_API_TOKEN: 'token',
      GATEWAY_KV_NAMESPACE_ID: 'ns',
      INVITE_ADMIN_OWNER_USER_ID: ` ${OWNER} `,
    };
    const res = await handleInviteAdminRequest(
      request({ action: 'list' }, { headers: auth }),
      env,
      deps,
    );
    expect(res.status).toBe(200);
    expect(seen.some((url) => url.includes('api.cloudflare.com'))).toBe(true);

    const partial = await handleInviteAdminRequest(
      request({ action: 'list' }, { headers: auth }),
      { ...env, GATEWAY_KV_NAMESPACE_ID: undefined },
      deps,
    );
    expect(partial.status).toBe(200);
  });

  it('omits now from deps when the handler deps have none', async () => {
    const fetchImpl = fetcher(standardRoutes());
    const log = vi.fn<InviteAdminHandlerDeps['log']>();
    const res = await handleInviteAdminRequest(
      request({ action: 'list' }, { headers: { authorization: `Bearer ${OWNER}` } }),
      baseEnv,
      { fetchImpl, log, randomSecret: () => 'x' },
    );
    expect(res.status).toBe(200);
  });
});

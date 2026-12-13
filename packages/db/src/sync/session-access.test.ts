import { describe, expect, it } from 'vitest';
import {
  decodeSessionId,
  refreshAuthSession,
  verifySignInCode,
  type SupabaseAuthConfig,
  type SyncAuthSession,
} from './auth.js';
import {
  detectSyncPlatform,
  listSyncSessions,
  registerSyncSession,
  revokeSyncSession,
  sanitizeSessionLabel,
} from './session-access.js';

/** A JWT-shaped access token. Only the payload matters to the client decoder. */
function jwt(payload: Record<string, unknown>): string {
  const segment = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');
  return `${segment({ alg: 'ES256', typ: 'JWT' })}.${segment(payload)}.sig`;
}

const ACCESS_A = jwt({ sub: 'user-1', session_id: 'sess-a-0001', role: 'authenticated' });
const ACCESS_B = jwt({ sub: 'user-1', session_id: 'sess-b-0002', role: 'authenticated' });
const DEVICE_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const DEVICE_B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

interface RouteCall {
  readonly url: string;
  readonly body: unknown;
}

interface FakeRoute {
  readonly status?: number;
  readonly body: unknown;
}

function fakeConfig(routes: readonly (readonly [string, FakeRoute])[]) {
  const calls: RouteCall[] = [];
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    calls.push({ url, body: init?.body === undefined ? undefined : JSON.parse(String(init.body)) });
    const route = routes.find(([fragment]) => url.includes(fragment));
    if (route === undefined) throw new Error(`unexpected request ${url}`);
    return new Response(JSON.stringify(route[1].body), {
      status: route[1].status ?? 200,
      headers: { 'Content-Type': 'application/json' },
    });
  }) as typeof fetch;
  const config: SupabaseAuthConfig = {
    url: 'http://sync.test',
    anonKey: 'anon',
    fetchImpl,
    now: () => 1_000_000,
  };
  return { config, calls };
}

const SESSION: SyncAuthSession = {
  userId: 'user-1',
  email: 'reader@example.test',
  accessToken: ACCESS_A,
  refreshToken: 'refresh-1',
  sessionId: 'sess-a-0001',
  expiresAt: 1_000_000,
  uploadLocalData: true,
};

function refreshBody(accessToken: string) {
  return {
    access_token: accessToken,
    refresh_token: 'refresh-2',
    expires_in: 3600,
    user: { id: 'user-1', email: 'reader@example.test' },
  };
}

describe('decodeSessionId', () => {
  it('reads the session_id claim and the sid alias', () => {
    expect(decodeSessionId(ACCESS_A)).toBe('sess-a-0001');
    expect(decodeSessionId(jwt({ sid: 'sess-b-0002' }))).toBe('sess-b-0002');
  });

  it('answers undefined for claimless or malformed tokens', () => {
    expect(decodeSessionId(jwt({ sub: 'user-1' }))).toBeUndefined();
    expect(decodeSessionId('access-1')).toBeUndefined();
    expect(decodeSessionId('a.b.c')).toBeUndefined();
    expect(decodeSessionId(jwt({ session_id: 'has spaces!' }))).toBeUndefined();
  });
});

describe('refreshAuthSession session gate', () => {
  it('hands out a refreshed token whose session is active', async () => {
    const { config } = fakeConfig([
      ['/rpc/session_state', { body: { status: 'active', required: false } }],
      ['/auth/v1/token', { body: refreshBody(ACCESS_B) }],
    ]);

    const result = await refreshAuthSession(config, SESSION);

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.sessionId).toBe('sess-b-0002');
    expect(result.value.accessToken).toBe(ACCESS_B);
  });

  it('refuses a refreshed token for a revoked session as session-expired', async () => {
    const { config } = fakeConfig([
      ['/rpc/session_state', { body: { status: 'revoked', required: false } }],
      ['/auth/v1/token', { body: refreshBody(ACCESS_B) }],
    ]);

    const result = await refreshAuthSession(config, SESSION);

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.code).toBe('session-expired');
    expect(JSON.stringify(result)).not.toContain(ACCESS_B);
  });

  it('fails closed (retryable, never signed out) when the state cannot be read', async () => {
    const { config } = fakeConfig([
      ['/rpc/session_state', { status: 503, body: { message: 'down' } }],
      ['/auth/v1/token', { body: refreshBody(ACCESS_B) }],
    ]);

    const result = await refreshAuthSession(config, SESSION);

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.code).toBe('server-error');
  });

  it('skips the gate for a claimless token (registration-phase compatibility)', async () => {
    const { config, calls } = fakeConfig([['/auth/v1/token', { body: refreshBody('access-2') }]]);

    const claimless: SyncAuthSession = {
      userId: SESSION.userId,
      email: SESSION.email,
      refreshToken: SESSION.refreshToken,
      expiresAt: SESSION.expiresAt,
      uploadLocalData: SESSION.uploadLocalData,
      accessToken: 'access-1',
    };
    const result = await refreshAuthSession(config, claimless);

    expect(result.ok).toBe(true);
    expect(calls).toHaveLength(1);
  });
});

describe('verifySignInCode session gate', () => {
  const verifyRoutes = (state: { status?: number; body: unknown }) => [
    ['/rpc/session_state', state] as const,
    [
      '/auth/v1/verify',
      { body: { ...refreshBody(ACCESS_A), refresh_token: 'refresh-1' } },
    ] as const,
    ['/accounts', { body: [{ generation: 2 }] }] as const,
  ];

  it('signs in a fresh session the server does not know yet', async () => {
    const { config } = fakeConfig(
      verifyRoutes({ body: { status: 'unregistered_compat', required: false } }),
    );

    const result = await verifySignInCode(config, { email: SESSION.email, code: '123456' });

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.session.sessionId).toBe('sess-a-0001');
    expect(result.value.generation).toBe(2);
  });

  it('refuses sign-in when the new session id is already revoked', async () => {
    const { config } = fakeConfig(verifyRoutes({ body: { status: 'revoked', required: false } }));

    const result = await verifySignInCode(config, { email: SESSION.email, code: '123456' });

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.code).toBe('session-expired');
  });
});

describe('register/list/revoke RPC client', () => {
  it('registers with device/label/platform only — never a client-supplied uid or sid', async () => {
    const { config, calls } = fakeConfig([
      [
        '/rpc/register_session',
        {
          body: {
            status: 'active',
            session_ref: 'sess-a-0001',
            device_id: DEVICE_A,
            server_time: '2026-12-13T00:00:00.000Z',
          },
        },
      ],
    ]);

    const result = await registerSyncSession(config, ACCESS_A, {
      deviceId: DEVICE_A,
      label: 'Phone A',
      platform: 'ios',
    });

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value).toEqual({
      sessionRef: 'sess-a-0001',
      deviceId: DEVICE_A,
      serverTime: '2026-12-13T00:00:00.000Z',
    });
    expect(calls[0]?.body).toEqual({
      p_device_id: DEVICE_A,
      p_label: 'Phone A',
      p_platform: 'ios',
    });
  });

  it('refuses registration locally for a claimless token without any request', async () => {
    const { config, calls } = fakeConfig([]);

    const result = await registerSyncSession(config, 'access-1', {
      deviceId: DEVICE_A,
      label: null,
      platform: 'unknown',
    });

    expect(result.ok).toBe(false);
    expect(calls).toHaveLength(0);
  });

  it('maps a server revocation refusal to session-expired', async () => {
    const { config } = fakeConfig([
      ['/rpc/register_session', { status: 403, body: { message: 'session revoked' } }],
    ]);

    const result = await registerSyncSession(config, ACCESS_B, {
      deviceId: DEVICE_B,
      label: null,
      platform: 'macos',
    });

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.code).toBe('session-expired');
  });

  it('lists sessions with bounded display fields only', async () => {
    const { config } = fakeConfig([
      [
        '/rpc/list_sessions',
        {
          body: {
            sessions: [
              {
                session_ref: 'sess-a-0001',
                device_id: DEVICE_A,
                label: 'Phone A',
                platform: 'ios',
                registered_at: '2026-12-13T00:00:00.000Z',
                last_seen_at: '2026-12-13T01:00:00.000Z',
                status: 'active',
                revoked_at: null,
                current: true,
              },
              {
                session_ref: 'sess-b-0002',
                device_id: DEVICE_B,
                label: null,
                platform: 'macos',
                registered_at: '2026-12-13T00:00:00.000Z',
                last_seen_at: '2026-12-12T01:00:00.000Z',
                status: 'revoked',
                revoked_at: '2026-12-13T02:00:00.000Z',
                current: false,
              },
              { bogus: true },
            ],
          },
        },
      ],
    ]);

    const result = await listSyncSessions(config, ACCESS_A);

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value).toHaveLength(2);
    expect(result.value[0]).toMatchObject({
      sessionRef: 'sess-a-0001',
      current: true,
      status: 'active',
    });
    expect(result.value[1]).toMatchObject({
      sessionRef: 'sess-b-0002',
      status: 'revoked',
      label: null,
    });
  });

  it('revokes by opaque reference and validates the reference locally', async () => {
    const { config, calls } = fakeConfig([
      [
        '/rpc/revoke_session',
        {
          body: {
            session_ref: 'sess-b-0002',
            status: 'revoked',
            revoked_at: '2026-12-13T02:00:00.000Z',
          },
        },
      ],
    ]);

    const invalid = await revokeSyncSession(config, ACCESS_A, 'not a ref!');
    expect(invalid.ok).toBe(false);
    expect(calls).toHaveLength(0);

    const result = await revokeSyncSession(config, ACCESS_A, 'sess-b-0002');
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.sessionRef).toBe('sess-b-0002');
    expect(calls[0]?.body).toEqual({ p_session_id: 'sess-b-0002' });
  });
});

describe('label and platform helpers', () => {
  it('bounds labels to the server rule', () => {
    expect(sanitizeSessionLabel('  My   Phone ')).toBe('My Phone');
    expect(sanitizeSessionLabel('   ')).toBeUndefined();
    expect(sanitizeSessionLabel('x'.repeat(120))).toHaveLength(80);
  });

  it('detects a platform inside the server enum', () => {
    expect(['windows', 'macos', 'linux', 'ios', 'android', 'web', 'unknown']).toContain(
      detectSyncPlatform(),
    );
  });
});

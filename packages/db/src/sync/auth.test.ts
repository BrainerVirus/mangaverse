import { describe, expect, it } from 'vitest';
import {
  ensureFreshAuthSession,
  refreshAuthSession,
  signInWithInvite,
  type SupabaseAuthConfig,
  type SyncAuthSession,
} from './auth.js';

interface RouteCall {
  readonly url: string;
  readonly body: unknown;
}

interface FakeRoute {
  readonly status?: number;
  readonly body: unknown;
}

/** A fake Supabase: match by path fragment, record the calls made. */
function fakeConfig(routes: readonly (readonly [string, FakeRoute])[]): {
  config: SupabaseAuthConfig;
  calls: RouteCall[];
} {
  const calls: RouteCall[] = [];
  const now = () => 1_000_000;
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
  return { config: { url: 'http://sync.test', anonKey: 'anon', fetchImpl, now }, calls };
}

const TOKEN_BODY = {
  access_token: 'access-1',
  refresh_token: 'refresh-1',
  expires_in: 3600,
  user: { id: 'user-1', email: 'reader@example.test' },
};

describe('signInWithInvite', () => {
  it('signs in with the password grant and redeems the invite once', async () => {
    const { config, calls } = fakeConfig([
      ['/auth/v1/token?grant_type=password', { body: TOKEN_BODY }],
      ['/rpc/redeem_invite', { body: { invite_id: 'invite-1', generation: 0 } }],
    ]);

    const result = await signInWithInvite(config, {
      email: 'reader@example.test',
      code: 'code-1',
    });

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.generation).toBe(0);
    expect(result.value.returning).toBe(false);
    expect(result.value.session.userId).toBe('user-1');
    expect(result.value.session.expiresAt).toBe(1_000_000 + 3_600_000);
    expect(calls[0]?.url).toContain('/auth/v1/token?grant_type=password');
    expect(calls[0]?.body).toEqual({ email: 'reader@example.test', password: 'code-1' });
    expect(calls[1]?.url).toContain('/rpc/redeem_invite');
    // Public sign-up is never called: there is no /signup request at all.
    expect(calls.some((call) => call.url.includes('/signup'))).toBe(false);
  });

  it('refuses a wrong email or code without redeeming', async () => {
    const { config, calls } = fakeConfig([
      ['/auth/v1/token', { status: 400, body: { error: 'invalid_grant' } }],
    ]);

    const result = await signInWithInvite(config, {
      email: 'reader@example.test',
      code: 'wrong',
    });

    expect(result).toEqual({
      ok: false,
      code: 'invalid-credentials',
      message: 'That email and invite code did not match an account.',
    });
    expect(calls).toHaveLength(1);
  });

  it('reports an expired invite', async () => {
    const { config } = fakeConfig([
      ['/auth/v1/token', { body: TOKEN_BODY }],
      ['/rpc/redeem_invite', { status: 400, body: { message: 'invite expired' } }],
    ]);

    const result = await signInWithInvite(config, { email: 'a@b.test', code: 'c' });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.code).toBe('invite-expired');
  });

  it('refuses a used invite that belongs to someone else', async () => {
    const { config } = fakeConfig([
      ['/auth/v1/token', { body: TOKEN_BODY }],
      ['/rpc/redeem_invite', { status: 400, body: { message: 'invite already used' } }],
      ['/rest/v1/accounts?select=generation', { body: [] }],
    ]);

    const result = await signInWithInvite(config, { email: 'a@b.test', code: 'c' });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.code).toBe('invite-used');
  });

  it('accepts a used invite when this user already has an account (returning sign-in)', async () => {
    const { config } = fakeConfig([
      ['/auth/v1/token', { body: TOKEN_BODY }],
      ['/rpc/redeem_invite', { status: 400, body: { message: 'invite already used' } }],
      ['/rest/v1/accounts?select=generation', { body: [{ generation: 4 }] }],
    ]);

    const result = await signInWithInvite(config, { email: 'a@b.test', code: 'c' });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.returning).toBe(true);
    expect(result.value.generation).toBe(4);
  });

  it('reports an unreachable service', async () => {
    const fetchImpl = (() => Promise.reject(new Error('offline'))) as unknown as typeof fetch;
    const result = await signInWithInvite(
      { url: 'http://sync.test', anonKey: 'anon', fetchImpl },
      { email: 'a@b.test', code: 'c' },
    );
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.code).toBe('unreachable');
  });

  it('reports rate limiting', async () => {
    const { config } = fakeConfig([['/auth/v1/token', { status: 429, body: {} }]]);
    const result = await signInWithInvite(config, { email: 'a@b.test', code: 'c' });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.code).toBe('rate-limited');
  });
});

const SESSION: SyncAuthSession = {
  userId: 'user-1',
  email: 'reader@example.test',
  accessToken: 'access-1',
  refreshToken: 'refresh-1',
  expiresAt: 1_000_000 + 60_000,
  uploadLocalData: true,
};

describe('refreshAuthSession and expiry', () => {
  it('rotates the tokens', async () => {
    const { config, calls } = fakeConfig([
      [
        '/auth/v1/token?grant_type=refresh_token',
        {
          body: {
            ...TOKEN_BODY,
            access_token: 'access-2',
            refresh_token: 'refresh-2',
            expires_in: 3600,
          },
        },
      ],
    ]);

    const result = await refreshAuthSession(config, SESSION);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.accessToken).toBe('access-2');
    expect(result.value.refreshToken).toBe('refresh-2');
    expect(result.value.uploadLocalData).toBe(true);
    expect(calls[0]?.body).toEqual({ refresh_token: 'refresh-1' });
  });

  it('signs the session out when the refresh is rejected', async () => {
    const { config } = fakeConfig([['/auth/v1/token', { status: 400, body: {} }]]);
    const result = await refreshAuthSession(config, SESSION);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.code).toBe('session-expired');
  });

  it('refreshes only near expiry', async () => {
    const fresh = { ...SESSION, expiresAt: 1_000_000 + 3_600_000 };
    const untouched = await ensureFreshAuthSession(fakeConfig([]).config, fresh);
    expect(untouched.ok).toBe(true);
    if (!untouched.ok) return;
    expect(untouched.value.accessToken).toBe('access-1');

    const { config } = fakeConfig([
      ['/auth/v1/token', { body: { ...TOKEN_BODY, access_token: 'access-2' } }],
    ]);
    const refreshed = await ensureFreshAuthSession(config, SESSION);
    expect(refreshed.ok).toBe(true);
    if (!refreshed.ok) return;
    expect(refreshed.value.accessToken).toBe('access-2');
  });
});

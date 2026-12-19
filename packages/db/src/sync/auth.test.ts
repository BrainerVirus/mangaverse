import { describe, expect, it } from 'vitest';
import {
  ensureFreshAuthSession,
  refreshAuthSession,
  requestSignInCode,
  verifySignInCode,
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

const EMAIL = 'reader@example.test';
const CODE = '123456';

const TOKEN_BODY = {
  access_token: 'access-1',
  refresh_token: 'refresh-1',
  expires_in: 3600,
  user: { id: 'user-1', email: EMAIL },
};

describe('requestSignInCode', () => {
  it('asks for an email OTP without ever creating a user', async () => {
    const { config, calls } = fakeConfig([['/auth/v1/otp', { body: {} }]]);

    const result = await requestSignInCode(config, { email: EMAIL });

    expect(result).toEqual({ ok: true, value: { sent: true } });
    expect(calls[0]?.url).toContain('/auth/v1/otp');
    expect(calls[0]?.body).toEqual({ email: EMAIL, create_user: false });
    // Public sign-up is never called: there is no /signup request at all.
    expect(calls.some((call) => call.url.includes('/signup'))).toBe(false);
  });

  it('answers an unknown address exactly like a provisioned one', async () => {
    // GoTrue may answer 200 or a signups-disabled 422 for an unknown address.
    const unknown = fakeConfig([
      ['/auth/v1/otp', { status: 422, body: { error_code: 'signup_disabled' } }],
    ]);
    const known = fakeConfig([['/auth/v1/otp', { body: {} }]]);

    const unknownResult = await requestSignInCode(unknown.config, { email: 'nobody@example.test' });
    const knownResult = await requestSignInCode(known.config, { email: EMAIL });

    expect(unknownResult).toEqual({ ok: true, value: { sent: true } });
    expect(unknownResult).toEqual(knownResult);
  });

  it('rejects an empty email without a request', async () => {
    const { config, calls } = fakeConfig([]);
    const result = await requestSignInCode(config, { email: '  ' });
    expect(result.ok).toBe(false);
    expect(calls).toHaveLength(0);
  });

  it('tells users an email rate limit may take up to an hour to clear', async () => {
    const { config } = fakeConfig([['/auth/v1/otp', { status: 429, body: {} }]]);
    const result = await requestSignInCode(config, { email: EMAIL });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.code).toBe('rate-limited');
    expect(result.message).toContain('up to an hour');
  });

  it('keeps the 60-second per-address cooldown distinct from the hourly project limit', async () => {
    const { config } = fakeConfig([
      [
        '/auth/v1/otp',
        {
          status: 429,
          body: {
            code: 429,
            error_code: 'over_email_send_rate_limit',
            msg: 'For security purposes, you can only request this after 55 seconds.',
          },
        },
      ],
    ]);
    const result = await requestSignInCode(config, { email: EMAIL });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.code).toBe('rate-limited');
    expect(result.message).toBe('Too many attempts. Wait a moment and try again.');
  });

  it('reports an unreachable service', async () => {
    const fetchImpl = (() => Promise.reject(new Error('offline'))) as unknown as typeof fetch;
    const result = await requestSignInCode(
      { url: 'http://sync.test', anonKey: 'anon', fetchImpl },
      { email: EMAIL },
    );
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.code).toBe('unreachable');
  });
});

describe('verifySignInCode', () => {
  it('verifies the code and reads the pre-created account generation', async () => {
    const { config, calls } = fakeConfig([
      ['/auth/v1/verify', { body: TOKEN_BODY }],
      ['/rest/v1/accounts?select=generation', { body: [{ generation: 2 }] }],
    ]);

    const result = await verifySignInCode(config, { email: EMAIL, code: ` ${CODE} ` });

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.generation).toBe(2);
    expect(result.value.session.userId).toBe('user-1');
    expect(result.value.session.expiresAt).toBe(1_000_000 + 3_600_000);
    expect(calls[0]?.url).toContain('/auth/v1/verify');
    expect(calls[0]?.body).toEqual({ type: 'email', email: EMAIL, token: CODE });
    expect(calls[1]?.url).toContain('/rest/v1/accounts?select=generation');
    expect(calls.some((call) => call.url.includes('/signup'))).toBe(false);
  });

  it('reports a wrong or expired code as one generic failure', async () => {
    const { config, calls } = fakeConfig([
      ['/auth/v1/verify', { status: 403, body: { error_code: 'otp_expired' } }],
    ]);

    const result = await verifySignInCode(config, { email: EMAIL, code: '000000' });

    expect(result).toEqual({
      ok: false,
      code: 'invalid-code',
      message: 'That code is not valid or has expired. Request a new code.',
    });
    expect(calls).toHaveLength(1);
  });

  it('refuses a session whose account marker is missing', async () => {
    const { config } = fakeConfig([
      ['/auth/v1/verify', { body: TOKEN_BODY }],
      ['/rest/v1/accounts?select=generation', { body: [] }],
    ]);

    const result = await verifySignInCode(config, { email: EMAIL, code: CODE });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.code).toBe('not-provisioned');
    // The message names no address and carries no token.
    expect(result.message).not.toContain('@');
  });

  it('reports rate limiting', async () => {
    const { config } = fakeConfig([['/auth/v1/verify', { status: 429, body: {} }]]);
    const result = await verifySignInCode(config, { email: EMAIL, code: CODE });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.code).toBe('rate-limited');
  });

  it('reports an unreachable service', async () => {
    const fetchImpl = (() => Promise.reject(new Error('offline'))) as unknown as typeof fetch;
    const result = await verifySignInCode(
      { url: 'http://sync.test', anonKey: 'anon', fetchImpl },
      { email: EMAIL, code: CODE },
    );
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.code).toBe('unreachable');
  });
});

const SESSION: SyncAuthSession = {
  userId: 'user-1',
  email: EMAIL,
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

describe('requestSignInCode failure shapes', () => {
  it('reports a server outage as a server error, not as sent', async () => {
    const { config } = fakeConfig([['/auth/v1/otp', { status: 503, body: {} }]]);
    const result = await requestSignInCode(config, { email: EMAIL });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.code).toBe('server-error');
    expect(result.message).toBe('Could not send a code (HTTP 503).');
  });

  it('folds neutral account errors into sent whatever their status or field name', async () => {
    for (const route of [
      { status: 400, body: { error_code: 'user_not_found' } },
      { status: 418, body: { code: 'email_not_found' } },
    ]) {
      const { config } = fakeConfig([['/auth/v1/otp', route]]);
      expect(await requestSignInCode(config, { email: EMAIL })).toEqual({
        ok: true,
        value: { sent: true },
      });
    }
  });

  it('does not fold an unrecognised error code into sent', async () => {
    const { config } = fakeConfig([
      ['/auth/v1/otp', { status: 403, body: { error_code: 'some_other_error' } }],
    ]);
    const result = await requestSignInCode(config, { email: EMAIL });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.code).toBe('server-error');
  });

  it('survives a non-JSON error body', async () => {
    const fetchImpl = (async () =>
      new Response('not json', {
        status: 401,
        headers: { 'Content-Type': 'application/json' },
      })) as unknown as typeof fetch;
    const result = await requestSignInCode(
      { url: 'http://sync.test', anonKey: 'anon', fetchImpl },
      { email: EMAIL },
    );
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.code).toBe('server-error');
  });
});

describe('verifySignInCode failure shapes', () => {
  it('reports an unexpected verify status as a server error', async () => {
    const { config } = fakeConfig([['/auth/v1/verify', { status: 500, body: {} }]]);
    const result = await verifySignInCode(config, { email: EMAIL, code: CODE });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.code).toBe('server-error');
    expect(result.message).toBe('Sign-in failed (HTTP 500).');
  });

  it('rejects a token body that does not describe a session', async () => {
    const { config } = fakeConfig([['/auth/v1/verify', { body: { access_token: 'access-1' } }]]);
    const result = await verifySignInCode(config, { email: EMAIL, code: CODE });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.code).toBe('server-error');
    expect(result.message).toContain('unexpected sign-in response');
  });

  it('falls back to the entered email when the token body carries none', async () => {
    const { config } = fakeConfig([
      ['/auth/v1/verify', { body: { ...TOKEN_BODY, user: { id: 'user-9' } } }],
      ['/rest/v1/accounts?select=generation', { body: [{ generation: 3 }] }],
    ]);
    const result = await verifySignInCode(config, { email: EMAIL, code: CODE });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.session.email).toBe(EMAIL);
    expect(result.value.generation).toBe(3);
  });

  it.each([
    ['the marker endpoint errors', { status: 500, body: {} }],
    ['the marker is not a list', { body: { generation: 2 } }],
    ['the marker generation is not a number', { body: [{ generation: '2' }] }],
  ])('refuses the session when %s', async (_label, accountsRoute) => {
    const { config } = fakeConfig([
      ['/auth/v1/verify', { body: TOKEN_BODY }],
      ['/rest/v1/accounts?select=generation', accountsRoute],
    ]);
    const result = await verifySignInCode(config, { email: EMAIL, code: CODE });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.code).toBe('not-provisioned');
  });
});

describe('refreshAuthSession failure shapes', () => {
  it('reports a server error on refresh instead of expiring the session', async () => {
    const { config } = fakeConfig([['/auth/v1/token', { status: 500, body: {} }]]);
    const result = await refreshAuthSession(config, SESSION);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.code).toBe('server-error');
  });

  it('reports an unreachable refresh endpoint', async () => {
    const { config } = fakeConfig([]);
    const offline: SupabaseAuthConfig = {
      ...config,
      fetchImpl: (async () => {
        throw new Error('offline');
      }) as unknown as typeof fetch,
    };
    const result = await refreshAuthSession(offline, SESSION);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.code).toBe('unreachable');
  });

  it('rejects a malformed refresh body instead of storing half a session', async () => {
    const { config } = fakeConfig([
      ['/auth/v1/token', { body: { access_token: 'access-2', refresh_token: 'refresh-2' } }],
    ]);
    const result = await refreshAuthSession(config, SESSION);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.code).toBe('server-error');
    expect(result.message).toContain('unexpected token response');
  });

  it('keeps the keep-local choice across a refresh', async () => {
    const { config } = fakeConfig([
      ['/auth/v1/token', { body: { ...TOKEN_BODY, access_token: 'access-2' } }],
    ]);
    const result = await refreshAuthSession(config, { ...SESSION, uploadLocalData: false });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.uploadLocalData).toBe(false);
  });
});

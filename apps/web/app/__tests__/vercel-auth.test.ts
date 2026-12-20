// @vitest-environment node
import { z } from 'zod';
import { afterEach, describe, expect, it, vi } from 'vitest';
import authFunction from '../../../../api/auth/[action].js';
import notFoundFunction from '../../../../api/not-found.js';
import { handleVercelAuth, notFound } from '../../server/vercel-auth.js';

const origin = 'https://reader.test';
const slot = crypto.randomUUID();
const env = { SUPABASE_URL: 'https://project.test', SUPABASE_ANON_KEY: 'public-anon' };
const secretRefresh = 'refresh-secret-value';

function post(path: string, init: { headers?: Record<string, string>; body?: unknown } = {}) {
  return new Request(`${origin}${path}`, {
    method: 'POST',
    headers: {
      Origin: origin,
      'X-MangaVerse-CSRF': '1',
      'Content-Type': 'application/json',
      ...init.headers,
    },
    body: JSON.stringify(init.body ?? { slot }),
  });
}

function mockSupabase() {
  const calls: string[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      calls.push(url);
      if (url.includes('accounts')) return Response.json([{ generation: 3 }]);
      return Response.json({
        user: { id: 'user-1', email: 'a@test' },
        access_token: 'access-token-value',
        refresh_token: secretRefresh,
        expires_in: 3600,
      });
    }),
  );
  return calls;
}

afterEach(() => vi.unstubAllGlobals());

describe('Vercel auth function', () => {
  it('exposes web-standard fetch handlers at the api/ routes', () => {
    expect(typeof authFunction.fetch).toBe('function');
    expect(notFoundFunction.fetch).toBe(notFound);
  });

  it('answers 503 without touching the network when the public config is missing', async () => {
    const fetchSpy = vi.fn<typeof fetch>();
    vi.stubGlobal('fetch', fetchSpy);
    const configs = [{}, { SUPABASE_URL: env.SUPABASE_URL }, { ...env, SUPABASE_ANON_KEY: ' ' }];
    const responses = await Promise.all(
      configs.map((config) => handleVercelAuth(post('/api/auth/refresh'), config)),
    );
    for (const response of responses) {
      expect(response.status).toBe(503);
      expect(response.headers.get('Cache-Control')).toBe('private, no-store');
    }
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('rejects every request that is not a same-origin CSRF-marked JSON POST', async () => {
    const calls = mockSupabase();
    const attempts = [
      new Request(`${origin}/api/auth/verify`),
      post('/api/auth/verify', { headers: { Origin: 'https://evil.test' } }),
      post('/api/auth/verify', { headers: { 'X-MangaVerse-CSRF': '0' } }),
      post('/api/auth/verify', { headers: { 'Content-Type': 'text/plain' } }),
    ];
    const responses = await Promise.all(attempts.map((request) => handleVercelAuth(request, env)));
    for (const response of responses) {
      expect(response.status).toBe(403);
      expect(response.headers.get('Cache-Control')).toBe('private, no-store');
      expect(response.headers.get('X-Content-Type-Options')).toBe('nosniff');
      expect(response.headers.get('Set-Cookie')).toBeNull();
    }
    expect(calls).toEqual([]);
  });

  it('returns 400 for a malformed body and 404 for an unknown action', async () => {
    mockSupabase();
    expect(
      (await handleVercelAuth(post('/api/auth/verify', { body: { nope: 1 } }), env)).status,
    ).toBe(400);
    const unknown = await handleVercelAuth(post('/api/auth/does-not-exist'), env);
    expect(unknown.status).toBe(404);
    expect(unknown.headers.get('Set-Cookie')).toBeNull();
  });

  it('verifies a code: opaque HttpOnly cookie, access token in the body, no refresh token', async () => {
    mockSupabase();
    const response = await handleVercelAuth(
      post('/api/auth/verify', { body: { slot, email: 'a@test', code: '123456' } }),
      env,
    );
    expect(response.status).toBe(200);
    const cookie = response.headers.get('Set-Cookie') ?? '';
    expect(cookie).toContain(`__Host-mv-${slot}-1=`);
    for (const attribute of [
      'Path=/',
      'HttpOnly',
      'Secure',
      'SameSite=Strict',
      'Max-Age=2592000',
    ]) {
      expect(cookie).toContain(attribute);
    }
    expect(response.headers.get('Cache-Control')).toBe('private, no-store');
    const text = await response.text();
    expect(JSON.parse(text)).toMatchObject({ ok: true, value: { generation: 3 } });
    expect(text).toContain('access-token-value');
    expect(text).not.toContain(secretRefresh);
  });

  it('refreshes from the cookie only after confirmation and clears it on logout', async () => {
    mockSupabase();
    const verified = await handleVercelAuth(
      post('/api/auth/verify', { body: { slot, email: 'a@test', code: '123456' } }),
      env,
    );
    const { confirmation } = z.object({ confirmation: z.string() }).parse(await verified.json());
    const cookie = (verified.headers.get('Set-Cookie') ?? '').split(';')[0] ?? '';
    // An unconfirmed (preview) cookie cannot refresh.
    const denied = await handleVercelAuth(
      post('/api/auth/refresh', { headers: { Cookie: cookie } }),
      env,
    );
    expect(await denied.json()).toMatchObject({ ok: false, code: 'session-expired' });
    const confirmed = await handleVercelAuth(
      post('/api/auth/confirm', { headers: { Cookie: cookie }, body: { slot, confirmation } }),
      env,
    );
    expect(await confirmed.json()).toEqual({ ok: true });
    const next = (confirmed.headers.getSetCookie().at(-1) ?? '').split(';')[0] ?? '';
    const refreshed = await handleVercelAuth(
      post('/api/auth/refresh', { headers: { Cookie: next } }),
      env,
    );
    expect(refreshed.status).toBe(200);
    expect(await refreshed.text()).not.toContain(secretRefresh);
    const loggedOut = await handleVercelAuth(
      post('/api/auth/logout', { headers: { Cookie: next } }),
      env,
    );
    expect(await loggedOut.json()).toEqual({ ok: true });
    expect(loggedOut.headers.getSetCookie().some((c) => c.includes('Max-Age=0'))).toBe(true);
  });

  it('trusts the proxy-forwarded public origin when the function sees an internal URL', async () => {
    mockSupabase();
    const request = new Request('http://internal.invalid/api/auth/verify', {
      method: 'POST',
      headers: {
        Origin: origin,
        'X-MangaVerse-CSRF': '1',
        'Content-Type': 'application/json',
        'x-forwarded-proto': 'https',
        'x-forwarded-host': 'reader.test',
      },
      body: JSON.stringify({ slot, email: 'a@test', code: '123456' }),
    });
    const response = await handleVercelAuth(request, env);
    expect(response.status).toBe(200);
    expect(response.headers.get('Set-Cookie')).toContain('__Host-mv-');
  });

  it('reports an upstream outage as a failed result without leaking its error', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error(`boom ${secretRefresh}`)));
    const response = await handleVercelAuth(
      post('/api/auth/verify', { body: { slot, email: 'a@test', code: '123456' } }),
      env,
    );
    expect(response.headers.get('Set-Cookie')).toBeNull();
    const text = await response.text();
    expect(JSON.parse(text)).toMatchObject({ ok: false });
    expect(text).not.toContain(secretRefresh);
  });

  it('degrades to a bare 503 when the request cannot be processed', async () => {
    const request = new Request('http://internal.invalid/api/auth/verify', {
      method: 'POST',
      headers: { 'x-forwarded-proto': 'https', 'x-forwarded-host': 'reader.test' },
      body: '{}',
    });
    await request.text();
    const response = await handleVercelAuth(request, env);
    expect(response.status).toBe(503);
    expect(response.headers.get('Cache-Control')).toBe('private, no-store');
    expect(await response.text()).toBe('');
  });

  it('answers /_serverFn calls with a bare no-store 404, never the SPA shell', async () => {
    const response = notFound();
    expect(response.status).toBe(404);
    expect(response.headers.get('Cache-Control')).toBe('private, no-store');
    expect(await response.text()).toBe('');
  });
});

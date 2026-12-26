// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { broker, createInviteRateLimiter } from '../../server/auth-broker.js';
import { browserAuthStore } from '../lib/browser-data-host/auth-store.js';
import worker from '../../server/pages-worker.js';

const origin = 'https://reader.test';
const slot = crypto.randomUUID();
const subject = 'invite';
function previewHarness(active: string | null = slot) {
  type State = { active: string | null; pending: string[]; preview?: string };
  let state: State = { active, pending: [] };
  const persist = async (next?: State) => {
    state = next ?? state;
    return state;
  };
  const cookies = new Map<string, string>();
  const revoked = new Set<string>();
  const calls: string[] = [];
  let online = true;
  let logoutAvailable = true;
  let serial = 0;
  const send = async (
    path: string,
    id: string,
    input?: { email: string; code: string } | { confirmation: string },
  ) => {
    calls.push(path);
    if (!online) return null;
    const response = await broker(
      new Request(`${origin}/api/auth/${path}`, {
        method: 'POST',
        headers: {
          Origin: origin,
          'X-MangaVerse-CSRF': '1',
          'Content-Type': 'application/json',
          Cookie: [...cookies].map(([key, value]) => `${key}=${value}`).join('; '),
        },
        body: JSON.stringify({ slot: id, ...input }),
      }),
      {
        url: 'https://project.test',
        anonKey: 'public',
        fetchImpl: async (url, init) => {
          if (String(url).includes('accounts')) return Response.json([{ generation: 1 }]);
          if (String(url).includes('logout')) {
            if (!logoutAvailable) return Response.json({}, { status: 503 });
            revoked.add(new Headers(init?.headers).get('Authorization') ?? '');
            return Response.json({});
          }
          const token = String(url).includes('verify')
            ? `session-${++serial}`
            : JSON.parse(String(init?.body)).refresh_token;
          if (revoked.has(`Bearer ${token}`)) return Response.json({}, { status: 401 });
          return Response.json({
            user: { id: subject, email: 'a@test' },
            access_token: token,
            refresh_token: token,
            expires_in: 3600,
          });
        },
      },
    );
    for (const header of response.headers.getSetCookie()) {
      const [name, value] = header.split(';')[0]!.split('=');
      if (value) cookies.set(name!, value);
      else cookies.delete(name!);
    }
    return response.ok ? response.json() : null;
  };
  let tail = Promise.resolve();
  const open = () =>
    browserAuthStore(persist, send, (run) => {
      const value = tail.then(run);
      tail = value.then(() => undefined);
      return value;
    });
  const store = open();
  async function verify() {
    const result = await store.verify?.({ email: 'a@test', code: '123456' });
    if (!result?.ok || !result.value.session.slot) throw new Error('Expected preview');
    return result.value.session.slot;
  }
  return {
    store,
    verify,
    cookies,
    revoked,
    calls,
    send,
    open,
    settled: () => tail,
    persist,
    setLogoutAvailable: (value: boolean) => {
      logoutAvailable = value;
    },
    setOnline: (value: boolean) => {
      online = value;
    },
  };
}

it('startup alone revokes an abandoned preview without synthesizing an account', async () => {
  const h = previewHarness(null);
  const id = await h.verify();
  expect(h.cookies.size).toBe(1);
  const restarted = h.open();
  await h.settled();
  expect(h.calls).toEqual(['verify', 'logout']);
  expect(h.cookies.size).toBe(0);
  expect(h.revoked.has('Bearer session-1')).toBe(true);
  expect(await h.persist()).toEqual({ active: null, pending: [] });
  expect(await restarted.read(subject, id)).toBeNull();
  expect(await h.store.save(subject, id, '')).toBe(false);
  expect(await h.send('refresh', id)).toMatchObject({ code: 'session-expired' });
});

it('offline startup fences the preview and queues logout until connectivity returns', async () => {
  const h = previewHarness(null);
  const id = await h.verify();
  h.setOnline(false);
  const restarted = h.open();
  await h.settled();
  expect(await h.persist()).toEqual({ active: null, pending: [id] });
  expect(await restarted.save(subject, id, '')).toBe(false);
  expect(await restarted.read(subject, id)).toBeNull();
  h.setOnline(true);
  expect(await restarted.read(subject, id)).toBeNull();
  expect(h.cookies.size).toBe(0);
  expect(await h.persist()).toEqual({ active: null, pending: [] });
});

it('startup preserves a confirmed account and its refresh cookie', async () => {
  const h = previewHarness(null);
  const id = await h.verify();
  expect(await h.store.save(subject, id, '')).toBe(true);
  const restarted = h.open();
  await h.settled();
  expect(await restarted.read(subject, id)).toBe(id);
  expect(h.calls).not.toContain('logout');
  expect(await h.send('refresh', id)).toMatchObject({ ok: true });
});

it('a failed startup revoke rotates a logout-only cookie, never a refreshable one', async () => {
  const h = previewHarness(null);
  const id = await h.verify();
  h.setLogoutAvailable(false);
  const restarted = h.open();
  await h.settled();
  expect(await h.persist()).toEqual({ active: null, pending: [id] });
  expect(h.cookies.size).toBe(1);
  expect(await h.send('refresh', id)).toMatchObject({ code: 'session-expired' });
  h.setLogoutAvailable(true);
  await restarted.read(subject, id);
  expect(h.revoked.has('Bearer session-1')).toBe(true);
  expect(h.cookies.size).toBe(0);
});

it('an offline confirmation cannot activate a preview or leave it outside the queue', async () => {
  const h = previewHarness(null);
  const id = await h.verify();
  h.setOnline(false);
  expect(await h.store.save(subject, id, '')).toBe(false);
  expect(await h.persist()).toEqual({ active: null, pending: [id] });
  h.setOnline(true);
  expect(await h.send('refresh', id)).toMatchObject({ code: 'session-expired' });
  h.open();
  await h.settled();
  expect(h.cookies.size).toBe(0);
});

it('the broker refuses preview refresh or promotion by slot alone', async () => {
  const h = previewHarness(null);
  const id = await h.verify();
  expect(await h.send('refresh', id)).toMatchObject({ code: 'session-expired' });
  expect(await h.send('confirm', id)).toMatchObject({ code: 'session-expired' });
  expect(await h.send('confirm', id, { confirmation: crypto.randomUUID() })).toMatchObject({
    code: 'session-expired',
  });
  expect(await h.store.save(subject, id, '')).toBe(true);
  expect(await h.send('refresh', id)).toMatchObject({ ok: true });
});

it('cancel retires only the preview and makes an old cookie unusable even if replayed', async () => {
  const h = previewHarness();
  const id = await h.verify();
  const cookie = [...h.cookies][0]!;
  await h.store.cancelPreview?.(id);
  expect(h.cookies.size).toBe(0);
  expect(h.revoked.has('Bearer session-1')).toBe(true);
  expect((await h.persist()).active).toBe(slot);
  expect(await h.store.save(subject, id, '')).toBe(false);
  h.cookies.set(...cookie);
  expect(await h.send('refresh', id)).toMatchObject({ code: 'session-expired' });
});

it('offline cancel durably retires before any refresh on restart', async () => {
  const h = previewHarness();
  const id = await h.verify();
  h.setOnline(false);
  await h.store.cancelPreview?.(id);
  expect(await h.persist()).toMatchObject({ active: slot, pending: [id] });
  h.setOnline(true);
  const reopened = h.open();
  expect(await reopened.read(subject, id)).toBeNull();
  expect(h.calls).toEqual(['verify', 'logout', 'logout']);
  expect(h.cookies.size).toBe(0);
  expect((await h.persist()).pending).toEqual([]);
});

it('re-verification revokes the superseded preview, and a late cancel cannot retire its successor', async () => {
  const h = previewHarness();
  const old = await h.verify();
  const next = await h.verify();
  expect(h.calls).toEqual(['verify', 'logout', 'verify']);
  await h.store.cancelPreview?.(old);
  expect(await h.send('refresh', old)).toMatchObject({ code: 'session-expired' });
  expect(await h.store.save(subject, next, '')).toBe(true);
  expect(await h.send('refresh', next)).toMatchObject({ ok: true });
});

it('blocks offline re-verification and drains its superseded slot before retry', async () => {
  const h = previewHarness();
  const old = await h.verify();
  h.setOnline(false);
  expect(await h.store.verify?.({ email: 'a@test', code: '123456' })).toMatchObject({ ok: false });
  expect((await h.persist()).pending).toEqual([old]);
  expect(await h.store.save(subject, old, '')).toBe(false);
  h.setOnline(true);
  await h.verify();
  expect(h.calls).toEqual(['verify', 'logout', 'logout', 'verify']);
  expect(h.revoked.has('Bearer session-1')).toBe(true);
});

it('a different tab can supersede a preview without revoking the confirmed account', async () => {
  const h = previewHarness();
  const confirmed = await h.verify();
  expect(await h.store.save(subject, confirmed, '')).toBe(true);
  const old = await h.verify();
  const other = h.open();
  const next = await other.verify?.({ email: 'a@test', code: '123456' });
  if (!next?.ok || !next.value.session.slot) throw new Error('Expected replacement');
  expect(await h.store.save(subject, old, '')).toBe(false);
  await other.cancelPreview?.(next.value.session.slot);
  expect(await h.send('refresh', confirmed)).toMatchObject({ ok: true });
  expect(h.revoked).toEqual(new Set(['Bearer session-2', 'Bearer session-3']));
});

it('strips both credentials from every asset request', async () => {
  const response = await worker.fetch(
    new Request(`${origin}/index.html`, {
      headers: { Cookie: '__Host-mv-secret=secret', Authorization: 'Bearer private' },
    }),
    {
      ASSETS: {
        fetch: async (request) =>
          Response.json([request.headers.has('Cookie'), request.headers.has('Authorization')]),
      },
    },
  );
  expect(await response.json()).toEqual([false, false]);
});

it('answers a stray server-function call with 404 instead of the SPA fallback', async () => {
  const assets = vi.fn<(request: Request) => Promise<Response>>(
    async () => new Response('<!doctype html>', { status: 200 }),
  );
  const response = await worker.fetch(new Request(`${origin}/_serverFn/abc123?payload=x`), {
    ASSETS: { fetch: assets },
  });
  expect(response.status).toBe(404);
  expect(response.headers.get('Cache-Control')).toBe('no-store');
  expect(assets).not.toHaveBeenCalled();
});
function mutation(path: string, cookie = '', csrf = '1', from = origin) {
  return new Request(`${origin}/api/auth/${path}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-MangaVerse-CSRF': csrf,
      Origin: from,
      Cookie: cookie,
    },
    body: JSON.stringify(
      path === 'verify' ? { slot, email: 'reader@example.test', code: '123456' } : { slot },
    ),
  });
}

it('rejects foreign mutations, verifies the marker and releases only access, never cookies to upstream', async () => {
  const bodies: string[] = [];
  const config = {
    url: 'https://project.test',
    anonKey: 'public',
    fetchImpl: async (url: RequestInfo | URL, init?: RequestInit) => {
      expect(new Headers(init?.headers).has('cookie')).toBe(false);
      expect(init?.redirect).toBe('error');
      expect(init?.cache).toBe('no-store');
      bodies.push(String(init?.body));
      if (String(url).includes('accounts')) return Response.json([{ generation: 4 }]);
      return Response.json({
        user: { id: subject, email: 'reader@example.test' },
        access_token: 'short',
        refresh_token: 'rotating',
        expires_in: 3600,
      });
    },
  };
  expect((await broker(mutation('verify', '', '', 'https://other.test'), config)).status).toBe(403);
  expect((await broker(mutation('verify', '', ''), config)).status).toBe(403);
  expect((await broker(mutation('verify', '', '1', 'https://other.test'), config)).status).toBe(
    403,
  );
  expect(bodies).toEqual([]);
  const result = await broker(mutation('verify', 'unrelated=secret'), config);
  expect(result.headers.get('cache-control')).toContain('no-store');
  expect(result.headers.has('access-control-allow-origin')).toBe(false);
  expect(result.headers.get('set-cookie')).toMatch(
    new RegExp(
      `^__Host-mv-${slot}-1=preview:[a-f0-9]{64}:rotating; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=2592000$`,
    ),
  );
  const text = await result.text();
  expect(text).not.toContain('rotating');
  expect(text).toContain('short');
  expect(text).toContain('"generation":4');
  const prefix = `__Host-mv-${slot}-`;
  await broker(mutation('refresh', `${prefix}2=winner; ${prefix}1=late`), config);
  expect(bodies).toContain('{"refresh_token":"winner"}');
  expect(bodies.join('')).not.toContain('late');
  expect(await (await broker(mutation('refresh'), config)).json()).toMatchObject({
    code: 'session-expired',
  });
});

it('serializes two clients and fences a stale snapshot across offline logout and restart', async () => {
  let state: { active: string | null; pending: string[] } = { active: slot, pending: [] };
  const persist = async (next?: typeof state) => {
    state = next ?? state;
    return state;
  };
  let tail = Promise.resolve();
  const lock = <T>(run: () => Promise<T>) => {
    const value = tail.then(run);
    tail = value.then(() => undefined);
    return value;
  };
  let busy = false;
  let online = true;
  const calls: string[] = [];
  const send = async (path: string) => {
    expect(busy).toBe(false);
    busy = true;
    calls.push(path);
    await Promise.resolve();
    busy = false;
    if (!online) return null;
    if (path === 'logout') return { ok: true };
    return {
      ok: true,
      value: {
        generation: 4,
        session: { slot, userId: subject, email: 'a@test', accessToken: 'short', expiresAt: 1234 },
      },
    };
  };
  const session = {
    slot,
    userId: subject,
    email: 'a@test',
    refreshToken: '',
    accessToken: '',
    expiresAt: 0,
    uploadLocalData: false,
  };
  const a = browserAuthStore(persist, send, lock);
  const b = browserAuthStore(persist, send, lock);
  await Promise.all([a.refresh?.(session), b.refresh?.(session)]);
  expect(calls).toEqual(['refresh', 'refresh']);
  online = false;
  await a.clear(subject, slot);
  expect(state).toEqual({ active: null, pending: [slot] });
  online = true;
  const restarted = browserAuthStore(persist, send, lock);
  expect(await restarted.read(subject, slot)).toBeNull();
  expect(await b.refresh?.(session)).toMatchObject({ ok: false, code: 'session-expired' });
  expect(calls).toEqual(['refresh', 'refresh', 'logout', 'logout']);
  expect(state).toEqual({ active: null, pending: [] });
});

describe('session revocation (S5)', () => {
  function jwt(payload: Record<string, unknown>): string {
    const segment = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');
    return `${segment({ alg: 'ES256', typ: 'JWT' })}.${segment(payload)}.sig`;
  }

  async function brokerRefresh(state: { status: string; failState?: boolean }) {
    const access = jwt({ sub: 'user-1', session_id: 'sess-b-0002', role: 'authenticated' });
    const response = await broker(
      new Request(`${origin}/api/auth/refresh`, {
        method: 'POST',
        headers: {
          Origin: origin,
          'X-MangaVerse-CSRF': '1',
          'Content-Type': 'application/json',
          Cookie: `__Host-mv-${slot}-1=refresh-b`,
        },
        body: JSON.stringify({ slot }),
      }),
      {
        url: 'https://project.test',
        anonKey: 'public',
        fetchImpl: async (url) => {
          const target = String(url);
          if (target.includes('rpc/session_state')) {
            if (state.failState === true) throw new TypeError('fetch failed');
            return Response.json({ status: state.status, required: false });
          }
          if (target.includes('accounts')) return Response.json([{ generation: 1 }]);
          return Response.json({
            user: { id: 'user-1', email: 'a@test' },
            access_token: access,
            refresh_token: 'refresh-b-2',
            expires_in: 3600,
          });
        },
      },
    );
    return { response, body: (await response.json()) as { ok?: boolean; code?: string } };
  }

  it('refuses to issue a refreshed token for a revoked session and clears the cookie', async () => {
    const { response, body } = await brokerRefresh({ status: 'revoked' });
    expect(body).toMatchObject({ ok: false, code: 'session-expired' });
    const clearing = response.headers
      .getSetCookie()
      .filter((header) => header.includes('Max-Age=0'));
    expect(clearing.length).toBeGreaterThan(0);
    expect(JSON.stringify(body)).not.toContain('sess-b-0002');
  });

  it('fails closed without clearing the cookie when session state is unreadable', async () => {
    const { response, body } = await brokerRefresh({ status: 'active', failState: true });
    expect(body).toMatchObject({ ok: false, code: 'server-error' });
    const clearing = response.headers
      .getSetCookie()
      .filter((header) => header.includes('Max-Age=0'));
    expect(clearing).toHaveLength(0);
  });

  it('issues the refreshed token for an active session', async () => {
    const { body } = await brokerRefresh({ status: 'active' });
    expect(body.ok).toBe(true);
  });
});

describe('invite links', () => {
  const token = 'T'.repeat(43);
  function project(answers: Record<string, unknown>) {
    const calls: { path: string; body: unknown }[] = [];
    return {
      calls,
      url: 'https://project.test',
      anonKey: 'public',
      fetchImpl: async (url: RequestInfo | URL, init?: RequestInit) => {
        const path = new URL(String(url)).pathname;
        const body: unknown = init?.body === undefined ? null : JSON.parse(String(init.body));
        calls.push({ path, body });
        if (path === '/rest/v1/accounts') return Response.json([{ generation: 2 }]);
        if (path === '/auth/v1/verify')
          return Response.json({
            user: { id: subject, email: 'guest@example.test' },
            access_token: 'short',
            refresh_token: 'rotating',
            expires_in: 3600,
          });
        const answer = answers[(body as { action: string }).action];
        return answer === undefined ? Response.json({}, { status: 502 }) : Response.json(answer);
      },
    };
  }
  const post = (path: string, cookie = '', from = origin) =>
    new Request(`${origin}/api/auth/${path}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-MangaVerse-CSRF': '1',
        Origin: from,
        Cookie: cookie,
      },
      body: JSON.stringify({ slot, invite: token }),
    });

  it('looks at a link without using it or setting a cookie', async () => {
    const open = { status: 'open', email: 'guest@example.test', expiresAt: '2026-12-31T10:00:00Z' };
    const config = project({ peek: open });
    const response = await broker(post('invite'), config);
    expect(await response.json()).toEqual({
      ok: true,
      value: { email: open.email, expiresAt: open.expiresAt },
    });
    expect(response.headers.has('set-cookie')).toBe(false);
    expect(config.calls).toEqual([
      { path: '/functions/v1/accounts/invite', body: { action: 'peek', token } },
    ]);
  });

  it('signs in with a link and shows the browser neither the token hash nor the refresh token', async () => {
    const config = project({ redeem: { status: 'open', tokenHash: 'one-time-hash' } });
    const response = await broker(post('redeem'), config);
    expect(config.calls[1]).toEqual({
      path: '/auth/v1/verify',
      body: { type: 'email', token_hash: 'one-time-hash' },
    });
    expect(response.headers.get('set-cookie')).toMatch(/=preview:[a-f0-9]{64}:rotating;/);
    const text = await response.text();
    expect(text).not.toMatch(/one-time-hash|rotating/);
    expect(JSON.parse(text)).toMatchObject({
      ok: true,
      confirmation: expect.any(String),
      value: { generation: 2, session: { slot, email: 'guest@example.test' } },
    });
  });

  it('tells a dead link apart from a server that cannot answer', async () => {
    const dead = project({ peek: { status: 'gone' }, redeem: { status: 'gone' } });
    const down = project({});
    for (const path of ['invite', 'redeem']) {
      const gone = await broker(post(path), dead);
      expect(await gone.json()).toMatchObject({ ok: false, code: 'invite-gone' });
      expect(gone.headers.has('set-cookie')).toBe(false);
      expect((await broker(post(path), down)).status).toBe(503);
    }
  });

  it('uses no link for another site or for a slot that already holds a session', async () => {
    const config = project({ redeem: { status: 'open', tokenHash: 'one-time-hash' } });
    expect((await broker(post('redeem', '', 'https://other.test'), config)).status).toBe(403);
    expect((await broker(post('redeem', `__Host-mv-${slot}-1=held`), config)).status).toBe(404);
    expect(config.calls).toEqual([]);
  });

  it('the browser store redeems a link into a preview that still needs confirming', async () => {
    const h = previewHarness(null);
    const send = vi.fn<typeof h.send>(async (path, id) =>
      h.send(
        path === 'redeem' ? 'verify' : path,
        id,
        path === 'redeem' ? { email: 'a@test', code: '123456' } : undefined,
      ),
    );
    const store = browserAuthStore(h.persist, send, (run) => run());
    const result = await store.verify?.({ invite: token });
    expect(result).toMatchObject({ ok: true, value: { session: { refreshToken: '' } } });
    expect(send).toHaveBeenCalledWith('redeem', expect.any(String), { invite: token });
    expect((await h.persist()).active).toBeNull();
  });

  it('rate-limits rapid bursts on /api/auth/invite before invoking the Edge Function', async () => {
    const open = { status: 'open', email: 'guest@example.test', expiresAt: '2026-12-31T10:00:00Z' };
    const config = project({ peek: open });
    let clock = 1_700_000_000_000;
    const inviteRateLimiter = createInviteRateLimiter({ now: () => clock });
    const withIp = (ip: string) =>
      new Request(`${origin}/api/auth/invite`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-MangaVerse-CSRF': '1',
          Origin: origin,
          'x-vercel-forwarded-for': ip,
        },
        body: JSON.stringify({ slot, invite: token }),
      });

    const replies: { status: number; retryAfter: string | null; body: unknown }[] = [];
    for (let i = 0; i < 120; i += 1) {
      const response = await broker(withIp('203.0.113.99'), config, { inviteRateLimiter });
      replies.push({
        status: response.status,
        retryAfter: response.headers.get('retry-after'),
        body: await response.json(),
      });
    }
    const accepted = replies.filter((r) => r.status === 200);
    const limited = replies.filter((r) => r.status === 429);
    expect(accepted).toHaveLength(15);
    expect(limited).toHaveLength(105);
    expect(config.calls).toHaveLength(15);
    for (const item of limited) {
      const retryAfter = Number(item.retryAfter);
      expect(Number.isInteger(retryAfter) && retryAfter >= 1).toBe(true);
      expect(item.body).toMatchObject({ ok: false, code: 'rate-limited' });
      expect(JSON.stringify(item.body)).not.toContain('203.0.113.99');
    }

    const other = await broker(withIp('198.51.100.12'), config, { inviteRateLimiter });
    expect(other.status).toBe(200);

    clock += 5_000;
    const resumed = await broker(withIp('203.0.113.99'), config, { inviteRateLimiter });
    expect(resumed.status).toBe(200);
  });

  it('ignores spoofed CF-Connecting-IP on Vercel headers and rate-limits before reading the JSON body', async () => {
    const open = { status: 'open', email: 'guest@example.test', expiresAt: '2026-12-31T10:00:00Z' };
    const config = project({ peek: open });
    const inviteRateLimiter = createInviteRateLimiter({
      maxRequests: 2,
      globalMaxRequests: 20,
      trustedIpHeaders: ['x-vercel-forwarded-for', 'x-real-ip'],
    });
    const sendSpoofed = (spoofedCfIp: string, body: string) =>
      broker(
        new Request(`${origin}/api/auth/invite`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-MangaVerse-CSRF': '1',
            Origin: origin,
            'x-vercel-forwarded-for': '203.0.113.55',
            'cf-connecting-ip': spoofedCfIp,
          },
          body,
        }),
        config,
        { inviteRateLimiter },
      );

    expect(
      (await sendSpoofed('198.51.100.1', JSON.stringify({ slot, invite: token }))).status,
    ).toBe(200);
    expect(
      (await sendSpoofed('198.51.100.2', JSON.stringify({ slot, invite: token }))).status,
    ).toBe(200);
    // Third request from the same Vercel IP with a rotated CF-Connecting-IP and invalid JSON
    // must be rejected with 429 BEFORE request.json() parsing (not 400).
    const blocked = await sendSpoofed('198.51.100.3', '{not-json');
    expect(blocked.status).toBe(429);
    expect(config.calls).toHaveLength(2);
  });

  it('propagates 429 and Retry-After when the accounts Edge Function rate-limits a lookup', async () => {
    const inviteRateLimiter = createInviteRateLimiter();
    const response = await broker(
      post('invite'),
      {
        url: 'https://proj.supabase.co',
        anonKey: 'anon',
        fetchImpl: async () =>
          new Response(JSON.stringify({ error: 'rate_limited' }), {
            status: 429,
            headers: { 'Content-Type': 'application/json', 'Retry-After': '42' },
          }),
      },
      { inviteRateLimiter },
    );
    expect(response.status).toBe(429);
    expect(response.headers.get('retry-after')).toBe('42');
    expect(await response.json()).toMatchObject({ ok: false, code: 'rate-limited' });
  });
});

// @vitest-environment node
import { expect, it } from 'vitest';
import { broker } from '../../server/auth-broker.js';
import { browserAuthStore } from '../lib/browser-data-host/auth-store.js';
import worker from '../../server/pages-worker.js';

const origin = 'https://reader.test';
const slot = crypto.randomUUID();
const subject = 'invite';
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
  expect(result.headers.get('set-cookie')).toBe(
    `__Host-mv-${slot}-1=rotating; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=2592000`,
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

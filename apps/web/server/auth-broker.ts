import {
  readAccountGeneration,
  verifySignInCode,
  refreshAuthSession,
  type SupabaseAuthConfig,
  type SyncAuthSession,
} from '@app/db/auth';
import { z } from 'zod';

const mutation = z.strictObject({
  slot: z.uuid(),
  email: z.string().max(512).optional(),
  code: z.string().max(64).optional(),
});
const attributes = '; Path=/; HttpOnly; Secure; SameSite=Strict';
const denied = { ok: false, code: 'session-expired', message: 'Sign in again.' };

/** Only the configured project's auth endpoint ever sees refresh material.
 * A sequence in the cookie name makes late rotations harmless; a new OTP
 * has its own random namespace. Never mirror upstream headers or bodies. */
export async function broker(request: Request, config: SupabaseAuthConfig): Promise<Response> {
  const url = new URL(request.url);
  const headers = new Headers({
    'Cache-Control': 'private, no-store',
    'X-Content-Type-Options': 'nosniff',
  });
  const reply = (value: unknown, status = 200) => Response.json(value, { headers, status });
  if (
    request.method !== 'POST' ||
    request.headers.get('Origin') !== url.origin ||
    request.headers.get('X-MangaVerse-CSRF') !== '1' ||
    request.headers.get('Content-Type') !== 'application/json'
  )
    return reply(null, 403);
  const parsed = mutation.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return reply(null, 400);
  const { slot, email, code } = parsed.data;
  const prefix = `__Host-mv-${slot}-`;
  const cookies = (request.headers.get('cookie') ?? '')
    .split(/;\s*/)
    .filter((part) => part.startsWith(prefix))
    .map((part) => part.slice(prefix.length).split('='))
    .filter(([seq, value]) => seq && /^\d{1,10}$/.test(seq) && value)
    .sort(([a], [b]) => Number(b) - Number(a));
  const clear = () => {
    for (const [seq] of cookies)
      headers.append('Set-Cookie', `${prefix}${seq}=${attributes}; Max-Age=0`);
  };
  const rotate = (session: SyncAuthSession) => {
    clear();
    const seq = Number(cookies[0]?.[0] ?? 0) + 1;
    headers.append(
      'Set-Cookie',
      `${prefix}${seq}=${encodeURIComponent(session.refreshToken)}${attributes}; Max-Age=2592000`,
    );
  };
  const issue = (session: SyncAuthSession, generation: number) => {
    rotate(session);
    const { accessToken, userId, expiresAt } = session;
    return reply({
      ok: true,
      value: {
        session: { slot, accessToken, userId, email: session.email, expiresAt },
        generation,
      },
    });
  };
  if (url.pathname === '/api/auth/verify' && email && code && !cookies.length) {
    const signed = await verifySignInCode(config, { email, code });
    return signed.ok ? issue(signed.value.session, signed.value.generation) : reply(signed);
  }
  const logout = url.pathname === '/api/auth/logout';
  if (!logout && url.pathname !== '/api/auth/refresh') return reply(null, 404);
  const token = cookies[0]?.[1];
  if (!token) return reply(denied);
  const fresh = await refreshAuthSession(config, {
    userId: '',
    email: '',
    accessToken: '',
    expiresAt: 0,
    uploadLocalData: false,
    refreshToken: decodeURIComponent(token),
  });
  if (!fresh.ok) {
    if (fresh.code === 'session-expired') clear();
    return reply(fresh);
  }
  if (logout) {
    const response = await (config.fetchImpl ?? fetch)(`${config.url}/auth/v1/logout?scope=local`, {
      method: 'POST',
      credentials: 'omit',
      redirect: 'error',
      cache: 'no-store',
      headers: { apikey: config.anonKey, Authorization: `Bearer ${fresh.value.accessToken}` },
    }).catch(() => null);
    if (!response?.ok) {
      rotate(fresh.value);
      return reply(null, 503);
    }
    clear();
    return reply({ ok: true });
  }
  const generation = await readAccountGeneration(config, fresh.value.accessToken);
  if (generation === undefined) {
    rotate(fresh.value);
    return reply(null, 503);
  }
  return issue(fresh.value, generation);
}

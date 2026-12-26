import {
  readAccountGeneration,
  verifySignInCode,
  verifySignInToken,
  refreshAuthSession,
  type SupabaseAuthConfig,
  type SyncAuthSession,
} from '@app/db/auth';
import { z } from 'zod';

const mutation = z.strictObject({
  slot: z.uuid(),
  email: z.string().max(512).optional(),
  code: z.string().max(64).optional(),
  invite: z.string().max(64).optional(),
  confirmation: z.uuid().optional(),
});
const attributes = '; Path=/; HttpOnly; Secure; SameSite=Strict';
const gone = { ok: false, code: 'invite-gone', message: 'This invite link no longer works.' };
const denied = { ok: false, code: 'session-expired', message: 'Sign in again.' };
const rateLimited = {
  ok: false,
  code: 'rate-limited',
  message: 'Too many requests. Try again shortly.',
};

interface InviteRateLimitDecision {
  readonly allowed: boolean;
  readonly retryAfterSeconds: number;
}

interface InviteRateLimiter {
  take(request: Request): Promise<InviteRateLimitDecision>;
}

interface InviteRateLimitOptions {
  readonly maxRequests?: number;
  readonly globalMaxRequests?: number;
  readonly windowMs?: number;
  readonly maxEntries?: number;
  readonly trustedIpHeaders?: readonly string[];
  readonly now?: () => number;
}

interface BrokerOptions {
  readonly inviteRateLimiter?: InviteRateLimiter | undefined;
}

interface Bucket {
  tokens: number;
  updatedAt: number;
}

const DEFAULT_BROKER_INVITE_MAX_REQUESTS = 15;
const DEFAULT_BROKER_INVITE_GLOBAL_MAX_REQUESTS = 60;
const DEFAULT_BROKER_INVITE_WINDOW_MS = 60_000;
const DEFAULT_BROKER_INVITE_MAX_ENTRIES = 2_048;

const DEFAULT_BROKER_IP_HEADERS = ['x-vercel-forwarded-for', 'x-real-ip'] as const;

function clientAddress(request: Request, trustedIpHeaders: readonly string[]): string {
  for (const name of trustedIpHeaders) {
    const value = request.headers.get(name);
    if (value !== null) {
      const parts = value
        .split(',')
        .map((part) => part.trim().toLowerCase())
        .filter((part) => part.length > 0);
      const last = parts.at(-1);
      if (last !== undefined) return last;
    }
  }
  return 'unknown';
}

function previewBucket(
  existing: Bucket | undefined,
  capacity: number,
  windowMs: number,
  nowMs: number,
): { readonly ok: boolean; readonly retryAfterSeconds: number; readonly next: Bucket } {
  const refillPerMs = capacity / windowMs;
  const bucket = existing ?? { tokens: capacity, updatedAt: nowMs };
  const elapsed = Math.max(0, nowMs - bucket.updatedAt);
  const tokens = Math.min(capacity, bucket.tokens + elapsed * refillPerMs);
  if (tokens >= 1) {
    return { ok: true, retryAfterSeconds: 0, next: { tokens: tokens - 1, updatedAt: nowMs } };
  }
  const waitMs = Math.ceil((1 - tokens) / refillPerMs);
  return {
    ok: false,
    retryAfterSeconds: Math.max(1, Math.ceil(waitMs / 1000)),
    next: { tokens, updatedAt: nowMs },
  };
}

/**
 * Bounded per-client + global token bucket for `/api/auth/invite` and `/api/auth/redeem`.
 * Client addresses are hashed with an isolate-local random salt so raw IPs are never stored
 * in memory or logged, and rejected bursts never invoke the Supabase Edge Function.
 */
export function createInviteRateLimiter(options: InviteRateLimitOptions = {}): InviteRateLimiter {
  const maxRequests = Math.max(1, options.maxRequests ?? DEFAULT_BROKER_INVITE_MAX_REQUESTS);
  const globalMaxRequests = Math.max(
    maxRequests,
    options.globalMaxRequests ?? DEFAULT_BROKER_INVITE_GLOBAL_MAX_REQUESTS,
  );
  const windowMs = Math.max(1_000, options.windowMs ?? DEFAULT_BROKER_INVITE_WINDOW_MS);
  const maxEntries = Math.max(1, options.maxEntries ?? DEFAULT_BROKER_INVITE_MAX_ENTRIES);
  const trustedIpHeaders = options.trustedIpHeaders ?? DEFAULT_BROKER_IP_HEADERS;
  const now = options.now ?? (() => Date.now());
  const salt = Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) =>
    byte.toString(16).padStart(2, '0'),
  ).join('');
  const encoder = new TextEncoder();
  const clients = new Map<string, Bucket>();
  let globalBucket: Bucket | undefined;

  async function clientKey(request: Request): Promise<string> {
    const digest = await crypto.subtle.digest(
      'SHA-256',
      encoder.encode(`${salt}:${clientAddress(request, trustedIpHeaders)}`),
    );
    return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join(
      '',
    );
  }

  function prune(nowMs: number): void {
    if (clients.size < maxEntries) return;
    for (const [key, entry] of clients) {
      if (nowMs - entry.updatedAt >= windowMs) clients.delete(key);
    }
    while (clients.size >= maxEntries) {
      const oldest = clients.keys().next().value;
      if (oldest === undefined) break;
      clients.delete(oldest);
    }
  }

  return {
    async take(request) {
      const key = await clientKey(request);
      const nowMs = now();
      const clientDecision = previewBucket(clients.get(key), maxRequests, windowMs, nowMs);
      if (!clientDecision.ok) {
        clients.delete(key);
        clients.set(key, clientDecision.next);
        return { allowed: false, retryAfterSeconds: clientDecision.retryAfterSeconds };
      }
      const globalDecision = previewBucket(globalBucket, globalMaxRequests, windowMs, nowMs);
      if (!globalDecision.ok) {
        globalBucket = globalDecision.next;
        return { allowed: false, retryAfterSeconds: globalDecision.retryAfterSeconds };
      }
      if (!clients.has(key)) prune(nowMs);
      clients.delete(key);
      clients.set(key, clientDecision.next);
      globalBucket = globalDecision.next;
      return { allowed: true, retryAfterSeconds: 0 };
    },
  };
}

const defaultInviteRateLimiter = createInviteRateLimiter();

const inviteAnswer = z.union([
  z.object({ status: z.literal('gone') }),
  z.object({ status: z.literal('open'), email: z.string(), expiresAt: z.string() }),
  z.object({ status: z.literal('open'), tokenHash: z.string().min(1) }),
]);

type AskInviteResult =
  | z.infer<typeof inviteAnswer>
  | { readonly rateLimited: true; readonly retryAfterSeconds: number }
  | null;

function retryAfterFrom(header: string | null): number {
  const parsed = Number(header?.trim());
  if (Number.isFinite(parsed) && parsed >= 1) return Math.min(3_600, Math.ceil(parsed));
  return 60;
}

/** Asks the `accounts` function about an invite link; `null` when it cannot answer. */
async function askInvite(
  config: SupabaseAuthConfig,
  action: 'peek' | 'redeem',
  token: string,
): Promise<AskInviteResult> {
  const response = await (config.fetchImpl ?? fetch)(`${config.url}/functions/v1/accounts/invite`, {
    method: 'POST',
    credentials: 'omit',
    redirect: 'error',
    cache: 'no-store',
    headers: { apikey: config.anonKey, 'Content-Type': 'application/json' },
    body: JSON.stringify({ action, token }),
  }).catch(() => null);
  if (response?.status === 429) {
    await response.body?.cancel().catch(() => undefined);
    return {
      rateLimited: true,
      retryAfterSeconds: retryAfterFrom(response.headers.get('retry-after')),
    };
  }
  if (!response?.ok) return null;
  return inviteAnswer.safeParse(await response.json().catch(() => null)).data ?? null;
}

async function commitment(nonce: string) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(nonce));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

/** Only the configured project's auth endpoint ever sees refresh material.
 * A sequence in the cookie name makes late rotations harmless; a new OTP
 * has its own random namespace. Never mirror upstream headers or bodies. */
export async function broker(
  request: Request,
  config: SupabaseAuthConfig,
  options?: BrokerOptions,
): Promise<Response> {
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
  const replyRateLimited = (retryAfterSeconds: number) => {
    headers.set('Retry-After', String(retryAfterSeconds));
    return reply(rateLimited, 429);
  };
  const inviteLimiter = options?.inviteRateLimiter ?? defaultInviteRateLimiter;
  if (url.pathname === '/api/auth/invite' || url.pathname === '/api/auth/redeem') {
    const limit = await inviteLimiter.take(request);
    if (!limit.allowed) return replyRateLimited(limit.retryAfterSeconds);
  }
  const parsed = mutation.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return reply(null, 400);
  const { slot, email, code, invite } = parsed.data;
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
  // ':' is always escaped in the opaque token. Only unmarked (including
  // legacy confirmed) cookies can refresh. A failed revoke is logout-only.
  const value = cookies[0]?.[1] ?? '';
  const marker = /^(?:preview:[a-f0-9]{64}|retired):/.exec(value)?.[0] ?? '';
  const token = value.slice(marker.length);
  const rotate = (refreshToken: string, status = marker) => {
    clear();
    const seq = Number(cookies[0]?.[0] ?? 0) + 1;
    headers.append(
      'Set-Cookie',
      `${prefix}${seq}=${status}${encodeURIComponent(refreshToken)}${attributes}; Max-Age=2592000`,
    );
  };
  const issue = async (session: SyncAuthSession, generation: number, confirmation?: string) => {
    rotate(session.refreshToken, confirmation ? `preview:${await commitment(confirmation)}:` : '');
    const { accessToken, userId, expiresAt } = session;
    return reply({
      ok: true,
      confirmation,
      value: {
        session: { slot, accessToken, userId, email: session.email, expiresAt },
        generation,
      },
    });
  };
  if (url.pathname === '/api/auth/verify' && email && code && !cookies.length) {
    const signed = await verifySignInCode(config, { email, code });
    return signed.ok
      ? issue(signed.value.session, signed.value.generation, crypto.randomUUID())
      : reply(signed);
  }
  // Looking does not use the link: mail scanners open links, so only `redeem` does.
  if (url.pathname === '/api/auth/invite' && invite) {
    const answer = await askInvite(config, 'peek', invite);
    if (answer === null) return reply(null, 503);
    if ('rateLimited' in answer) return replyRateLimited(answer.retryAfterSeconds);
    if (!('email' in answer)) return reply(gone);
    return reply({ ok: true, value: { email: answer.email, expiresAt: answer.expiresAt } });
  }
  if (url.pathname === '/api/auth/redeem' && invite && !cookies.length) {
    const answer = await askInvite(config, 'redeem', invite);
    if (answer === null) return reply(null, 503);
    if ('rateLimited' in answer) return replyRateLimited(answer.retryAfterSeconds);
    if (!('tokenHash' in answer)) return reply(gone);
    const signed = await verifySignInToken(config, answer.tokenHash);
    return signed.ok
      ? issue(signed.value.session, signed.value.generation, crypto.randomUUID())
      : reply(signed);
  }
  if (url.pathname === '/api/auth/confirm') {
    const { confirmation } = parsed.data;
    if (!token || !confirmation || marker !== `preview:${await commitment(confirmation)}:`)
      return reply(denied);
    rotate(decodeURIComponent(token), '');
    return reply({ ok: true });
  }
  const logout = url.pathname === '/api/auth/logout';
  if (!logout && url.pathname !== '/api/auth/refresh') return reply(null, 404);
  if (!token || (marker && !logout)) return reply(denied);
  // S5: `refreshAuthSession` refuses a refreshed token whose session the
  // server reports revoked (`session-expired`, cleared below) and refuses
  // fail-closed as a retryable server error when the state cannot be read —
  // the broker never issues an unverified access token.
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
      rotate(fresh.value.refreshToken, 'retired:');
      return reply(null, 503);
    }
    clear();
    return reply({ ok: true });
  }
  const generation = await readAccountGeneration(config, fresh.value.accessToken);
  if (generation === undefined) {
    rotate(fresh.value.refreshToken);
    return reply(null, 503);
  }
  return issue(fresh.value, generation);
}

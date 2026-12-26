import {
  handleInviteAdminRequest,
  isRecord,
  json,
  notFound,
  parseJsonText,
  present,
  readJsonBody,
  type InviteAdminHandlerDeps,
  type InviteAdminServerEnv,
} from '../_shared/invite-admin.ts';
import { createInviteLinks, resendMailer } from '../_shared/invite-links.ts';

/** The function's environment: what Supabase injects, plus the secrets the owner sets. */
export interface AccountsEnv extends InviteAdminServerEnv {
  /** Injected JSON dictionaries of the project's API keys, by key name. */
  readonly SUPABASE_PUBLISHABLE_KEYS?: string | undefined;
  readonly SUPABASE_SECRET_KEYS?: string | undefined;
  /** The one web site whose pages may read this function's replies. */
  readonly SITE_URL?: string | undefined;
  /** Both are needed to email invite links; without them the owner sends the link by hand. */
  readonly RESEND_API_KEY?: string | undefined;
  readonly INVITE_EMAIL_FROM?: string | undefined;
}

type Links = ReturnType<typeof createInviteLinks>;

/** Invite links for this project, or `undefined` while the site or a key is missing. */
function inviteLinks(
  env: AccountsEnv,
  serviceKey: string | undefined,
  fetchImpl: typeof fetch,
): Links | undefined {
  if (!present(env.SUPABASE_URL) || !present(serviceKey) || !present(env.SITE_URL)) return;
  if (!URL.canParse(env.SITE_URL)) return;
  return createInviteLinks({
    apiUrl: env.SUPABASE_URL.trim(),
    serviceKey: serviceKey.trim(),
    siteUrl: env.SITE_URL.trim(),
    fetchImpl,
    mailer:
      present(env.RESEND_API_KEY) && present(env.INVITE_EMAIL_FROM)
        ? resendMailer({
            apiKey: env.RESEND_API_KEY.trim(),
            from: env.INVITE_EMAIL_FROM.trim(),
            fetchImpl,
          })
        : undefined,
  });
}

export interface AccountsHandlerDeps extends InviteAdminHandlerDeps {
  /** Overrides the isolate's default per-IP/global invite rate limiter (tests). */
  readonly inviteRateLimiter?: InviteRateLimiter | undefined;
}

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

interface Bucket {
  tokens: number;
  updatedAt: number;
}

const DEFAULT_INVITE_MAX_REQUESTS = 20;
const DEFAULT_INVITE_GLOBAL_MAX_REQUESTS = 100;
const DEFAULT_INVITE_WINDOW_MS = 60_000;
const DEFAULT_INVITE_MAX_ENTRIES = 2_048;

const DEFAULT_ACCOUNTS_IP_HEADERS = ['cf-connecting-ip', 'x-real-ip', 'x-forwarded-for'] as const;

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
 * Bounded per-client + global token bucket for `POST /accounts/invite`. Client addresses are
 * hashed with an isolate-local random salt so raw IPs are never stored in memory or logged.
 */
export function createInviteRateLimiter(options: InviteRateLimitOptions = {}): InviteRateLimiter {
  const maxRequests = Math.max(1, options.maxRequests ?? DEFAULT_INVITE_MAX_REQUESTS);
  const globalMaxRequests = Math.max(
    maxRequests,
    options.globalMaxRequests ?? DEFAULT_INVITE_GLOBAL_MAX_REQUESTS,
  );
  const windowMs = Math.max(1_000, options.windowMs ?? DEFAULT_INVITE_WINDOW_MS);
  const maxEntries = Math.max(1, options.maxEntries ?? DEFAULT_INVITE_MAX_ENTRIES);
  const trustedIpHeaders = options.trustedIpHeaders ?? DEFAULT_ACCOUNTS_IP_HEADERS;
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

/**
 * `POST /accounts/invite` with `{ action: 'peek' | 'redeem', token }`. The link's token is the
 * only credential. Every link that opens nothing gets the same `{ status: 'gone' }`.
 */
async function handleInviteLinkRequest(
  request: Request,
  links: Links | undefined,
  rateLimiter: InviteRateLimiter,
): Promise<Response> {
  if (request.method !== 'POST' || links === undefined) return notFound();
  const limit = await rateLimiter.take(request);
  if (!limit.allowed) {
    const response = json(429, { error: 'rate_limited' });
    response.headers.set('Retry-After', String(limit.retryAfterSeconds));
    return response;
  }
  const body = await readJsonBody(request);
  if (body === null || typeof body.token !== 'string')
    return json(400, { error: 'invalid_request' });
  const { action, token } = body;
  if (action !== 'peek' && action !== 'redeem') return json(400, { error: 'invalid_request' });
  const answer =
    action === 'peek'
      ? links.peek(token).then((invite) => invite && { status: 'open', ...invite })
      : links.redeem(token).then((tokenHash) => tokenHash && { status: 'open', tokenHash });
  return answer.then(
    (open) => json(200, open ?? { status: 'gone' }),
    () => json(502, { error: 'upstream' }),
  );
}

/** The project's `default` key, or the legacy key while a project still has one. */
async function projectKey(
  keys: string | undefined,
  legacy: string | undefined,
): Promise<string | undefined> {
  const parsed = keys === undefined ? null : await parseJsonText(keys);
  return isRecord(parsed) && typeof parsed.default === 'string' ? parsed.default : legacy;
}

/** The request's origin when it is the configured site, else `null`. */
function allowedOrigin(request: Request, siteUrl: string | undefined): string | null {
  const origin = request.headers.get('origin');
  if (origin === null || siteUrl === undefined || !URL.canParse(siteUrl)) return null;
  return new URL(siteUrl).origin === origin ? origin : null;
}

/**
 * The `accounts` function: the owner's invite administration for hosted sites, and the invite
 * links it makes. The owner check, the actions and the replies are `handleInviteAdminRequest`'s;
 * this adds the project's keys and the cross-origin headers a browser needs. CORS is not the
 * access check.
 */
export async function handleAccountsRequest(
  request: Request,
  env: AccountsEnv,
  deps: AccountsHandlerDeps,
): Promise<Response> {
  const origin = allowedOrigin(request, env.SITE_URL);
  if (request.method === 'OPTIONS' && origin !== null) {
    return new Response(null, {
      status: 204,
      headers: {
        'Access-Control-Allow-Origin': origin,
        'Access-Control-Allow-Methods': 'POST',
        'Access-Control-Allow-Headers': 'authorization, apikey, content-type',
        'Access-Control-Max-Age': '600',
        Vary: 'Origin',
      },
    });
  }

  const [anonKey, serviceKey] = await Promise.all([
    projectKey(env.SUPABASE_PUBLISHABLE_KEYS, env.SUPABASE_ANON_KEY),
    projectKey(env.SUPABASE_SECRET_KEYS, env.SUPABASE_SERVICE_ROLE_KEY),
  ]);
  const links = inviteLinks(env, serviceKey, deps.fetchImpl);
  if (new URL(request.url).pathname.endsWith('/accounts/invite'))
    return handleInviteLinkRequest(
      request,
      links,
      deps.inviteRateLimiter ?? defaultInviteRateLimiter,
    );
  const response = await handleInviteAdminRequest(
    request,
    { ...env, SUPABASE_ANON_KEY: anonKey, SUPABASE_SERVICE_ROLE_KEY: serviceKey },
    { ...deps, links },
  );
  response.headers.set('Vary', 'Origin');
  if (origin !== null) response.headers.set('Access-Control-Allow-Origin', origin);
  return response;
}

/**
 * MangaVerse web gateway Worker.
 *
 * `GET /fetch?url=<encoded>` fetches one allowlisted provider URL on behalf of a
 * signed-in, invited user. It mirrors the desktop main-process transport policy:
 * HTTPS only, an allowlist checked on every redirect hop, private/loopback hosts
 * refused before any outbound request, bounded redirects, a per-hop timeout, a
 * body-size cap, and a real User-Agent. It adds what a shared gateway needs:
 * Supabase JWT verification, per-user and per-host rate limits, an upstream
 * `Retry-After` park, a daily budget stop, and a KV kill switch.
 *
 * The Worker only fetches and returns bytes (spec W3): parsing stays on the
 * device. Bodies are streamed through and never stored.
 */
import { ALLOWED_HOSTS } from './allowlist.ts';
import { createAuthVerifier, type AuthEnv } from './auth.ts';
import { createKillSwitch, type KillSwitchEnv } from './kill-switch.ts';
import {
  createLimits,
  DEFAULT_LIMITS,
  endpointClass,
  parseRetryAfter,
  readPositiveInt,
  type Limits,
} from './limits.ts';
import { hostMatches, isBlockedNetworkHost, parseTargetUrl, type TargetUrl } from './policy.ts';

/** A real client identity: MangaDex rejects a generic one and forbids `Via`. */
const USER_AGENT = 'MangaVerse/0.0.1 (+https://github.com/BrainerVirus/mangaverse)';
/** Mirrors the desktop redirect bound. */
const MAX_REDIRECTS = 5;
const DEFAULT_TIMEOUT_MS = 10_000;
const DEFAULT_MAX_BYTES = 8 * 1024 * 1024;
/** An upstream 429 without `Retry-After` parks its host for this long. */
const DEFAULT_UPSTREAM_PARK_MS = 60_000;

export interface GatewayEnv extends AuthEnv, KillSwitchEnv {
  /** Overrides the CORS origin; defaults to `*` for a private, invite-only site. */
  readonly GATEWAY_ORIGIN?: string;
  readonly USER_RPM?: string;
  readonly HOST_RPM?: string;
  readonly USER_DAILY_BUDGET?: string;
  readonly DAILY_BUDGET?: string;
  readonly GATEWAY_TIMEOUT_MS?: string;
  readonly GATEWAY_MAX_BYTES?: string;
  /** Secret required on GET /health (`x-health-token` header). Unset fails closed (404). */
  readonly HEALTH_TOKEN?: string;
}

export interface GatewayDeps {
  /** Injected in tests; defaults to the Worker's global `fetch`. */
  readonly fetchImpl?: typeof fetch;
  readonly now?: () => number;
  /** Tests may narrow the committed allowlist; production always uses it. */
  readonly allowlist?: readonly string[];
  readonly log?: (event: Record<string, unknown>) => void;
}

interface RequestContext {
  readonly env: GatewayEnv;
  readonly now: () => number;
  readonly fetchImpl: typeof fetch;
  readonly log: ((event: Record<string, unknown>) => void) | undefined;
  readonly cors: Readonly<Record<string, string>>;
  readonly timeoutMs: number;
  readonly maxBytes: number;
  readonly allowlist: readonly string[];
  readonly limits: Limits;
  readonly killState: {
    readonly disabledHosts: readonly string[];
    readonly disabledUsers: readonly string[];
  };
  readonly killSwitch: ReturnType<typeof createKillSwitch>;
}

function corsHeaders(env: GatewayEnv): Record<string, string> {
  const origin = env.GATEWAY_ORIGIN?.trim();
  return {
    'access-control-allow-origin': origin !== undefined && origin.length > 0 ? origin : '*',
    'access-control-allow-methods': 'GET, OPTIONS',
    'access-control-allow-headers': 'authorization, x-health-token',
    'access-control-expose-headers': 'retry-after',
    // Browsers cap this (Chromium at 2 h); it saves a preflight only for a repeated URL.
    'access-control-max-age': '7200',
    vary: 'Origin',
  };
}

function json(
  body: Record<string, unknown>,
  status: number,
  headers: Readonly<Record<string, string>>,
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      ...headers,
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
    },
  });
}

function retryAfterSeconds(ms: number): string {
  return String(Math.max(1, Math.ceil(ms / 1000)));
}

/** Streams a body while refusing to pass more than the cap on to the client. */
function cappedBody(
  body: ReadableStream<Uint8Array> | null,
  maxBytes: number,
): ReadableStream<Uint8Array> | null {
  if (body === null) return null;
  let seen = 0;
  return body.pipeThrough(
    new TransformStream<Uint8Array, Uint8Array>({
      transform(chunk, controller) {
        seen += chunk.byteLength;
        if (seen > maxBytes) {
          controller.error(new Error('upstream body exceeded the gateway cap'));
          return;
        }
        controller.enqueue(chunk);
      },
    }),
  );
}

interface UpstreamResult {
  readonly kind: 'response';
  readonly response: Response;
  readonly host: string;
  readonly hops: number;
}

type FetchOutcome =
  | UpstreamResult
  | { readonly kind: 'refused'; readonly response: Response }
  | { readonly kind: 'error'; readonly response: Response };

async function fetchUpstream(ctx: RequestContext, start: TargetUrl): Promise<FetchOutcome> {
  const { killSwitch, killState } = ctx;
  let target = start;

  for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
    const endpoint = endpointClass(target.host, target.url.pathname);
    if (killSwitch.isHostDisabled(killState, target.host)) {
      return {
        kind: 'refused',
        response: json({ error: 'not_available' }, 404, ctx.cors),
      };
    }
    const parked = ctx.limits.endpointParkedFor(endpoint);
    if (parked > 0) {
      return {
        kind: 'refused',
        response: new Response(
          JSON.stringify({
            error: 'rate_limited',
            retryAfterMs: parked,
            host: target.host,
            endpoint,
          }),
          {
            status: 429,
            headers: {
              ...ctx.cors,
              'content-type': 'application/json; charset=utf-8',
              'retry-after': retryAfterSeconds(parked),
              'cache-control': 'no-store',
            },
          },
        ),
      };
    }
    const hostRate = ctx.limits.consumeHost(target.host);
    if (!hostRate.ok) {
      return {
        kind: 'refused',
        response: new Response(
          JSON.stringify({
            error: 'rate_limited',
            retryAfterMs: hostRate.retryAfterMs,
            host: target.host,
          }),
          {
            status: 429,
            headers: {
              ...ctx.cors,
              'content-type': 'application/json; charset=utf-8',
              'retry-after': retryAfterSeconds(hostRate.retryAfterMs),
              'cache-control': 'no-store',
            },
          },
        ),
      };
    }

    if (hop === 0 && ctx.limits.budgetSpent()) {
      return {
        kind: 'refused',
        response: new Response(
          JSON.stringify({
            error: 'budget_reached',
            message:
              'The gateway has reached its daily request budget. Try again after midnight UTC.',
            retryAfterSeconds: ctx.limits.secondsUntilBudgetReset(),
          }),
          {
            status: 503,
            headers: {
              ...ctx.cors,
              'content-type': 'application/json; charset=utf-8',
              'retry-after': String(ctx.limits.secondsUntilBudgetReset()),
              'cache-control': 'no-store',
            },
          },
        ),
      };
    }

    let response: Response;
    const startedAt = ctx.now();
    try {
      response = await ctx.fetchImpl(target.url, {
        method: 'GET',
        redirect: 'manual',
        headers: {
          'user-agent': USER_AGENT,
          accept: '*/*',
          'accept-encoding': 'identity',
        },
        signal: AbortSignal.timeout(ctx.timeoutMs),
      });
    } catch (error) {
      const timeout = error instanceof Error && error.name === 'TimeoutError';
      ctx.log?.({
        event: 'upstream_failed',
        host: target.host,
        hop,
        reason: timeout ? 'timeout' : 'transport',
      });
      return {
        kind: 'error',
        response: json(
          { error: timeout ? 'upstream_timeout' : 'upstream_error', host: target.host },
          502,
          ctx.cors,
        ),
      };
    }

    const elapsedMs = ctx.now() - startedAt;
    ctx.log?.({
      event: 'upstream',
      host: target.host,
      status: response.status,
      hop,
      elapsedMs,
    });

    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get('location');
      if (location === null) {
        return {
          kind: 'error',
          response: json({ error: 'upstream_error', host: target.host }, 502, ctx.cors),
        };
      }
      if (hop === MAX_REDIRECTS) {
        return {
          kind: 'refused',
          response: json({ error: 'too_many_redirects' }, 502, ctx.cors),
        };
      }
      let next: URL;
      try {
        next = new URL(location, target.url);
      } catch {
        return {
          kind: 'refused',
          response: json({ error: 'invalid_redirect' }, 502, ctx.cors),
        };
      }
      const parsed = parseTargetUrl(next.toString());
      if (!parsed.ok) {
        return {
          kind: 'refused',
          response: json(
            {
              error: parsed.reason === 'blocked_host' ? 'blocked_address' : 'redirect_not_allowed',
            },
            403,
            ctx.cors,
          ),
        };
      }
      if (!hostMatches(ctx.allowlist, parsed.value.host)) {
        return {
          kind: 'refused',
          response: json({ error: 'redirect_not_allowed', host: parsed.value.host }, 403, ctx.cors),
        };
      }
      // A redirect may not drop TLS (mirrors the desktop transport).
      if (target.url.protocol === 'https:' && parsed.value.url.protocol !== 'https:') {
        return {
          kind: 'refused',
          response: json({ error: 'redirect_not_allowed' }, 403, ctx.cors),
        };
      }
      // The redirect body is never read; release it before the next hop.
      await response.body?.cancel().catch(() => undefined);
      target = parsed.value;
      continue;
    }

    if (response.status === 429) {
      // `Retry-After`, else MangaDex's `x-ratelimit-retry-after` (epoch seconds),
      // else 60 s. Park only this endpoint class: an at-home 429 must not stop
      // /manga or /chapter on the same host.
      const parkMs = parseRetryAfter(
        response.headers.get('retry-after'),
        DEFAULT_UPSTREAM_PARK_MS,
        {
          epochValue: response.headers.get('x-ratelimit-retry-after'),
          nowMs: ctx.now(),
        },
      );
      ctx.limits.parkEndpoint(endpoint, parkMs);
      await response.body?.cancel().catch(() => undefined);
      return {
        kind: 'refused',
        response: new Response(
          JSON.stringify({
            error: 'rate_limited',
            retryAfterMs: parkMs,
            host: target.host,
            endpoint,
          }),
          {
            status: 429,
            headers: {
              ...ctx.cors,
              'content-type': 'application/json; charset=utf-8',
              'retry-after': retryAfterSeconds(parkMs),
              'cache-control': 'no-store',
            },
          },
        ),
      };
    }

    if (response.status >= 500) {
      await response.body?.cancel().catch(() => undefined);
      return {
        kind: 'error',
        response: json(
          { error: 'upstream_error', status: response.status, host: target.host },
          502,
          ctx.cors,
        ),
      };
    }

    const declared = Number(response.headers.get('content-length') ?? Number.NaN);
    if (Number.isFinite(declared) && declared > ctx.maxBytes) {
      await response.body?.cancel().catch(() => undefined);
      return {
        kind: 'error',
        response: json({ error: 'body_too_large', host: target.host }, 502, ctx.cors),
      };
    }

    return { kind: 'response', response, host: target.host, hops: hop + 1 };
  }

  return { kind: 'refused', response: json({ error: 'too_many_redirects' }, 502, ctx.cors) };
}

function passThrough(ctx: RequestContext, upstream: UpstreamResult): Response {
  const headers: Record<string, string> = { ...ctx.cors };
  for (const name of ['content-type', 'content-length', 'cache-control', 'etag', 'last-modified']) {
    const value = upstream.response.headers.get(name);
    if (value !== null) headers[name] = value;
  }
  if (headers['content-type'] === undefined) headers['content-type'] = 'application/octet-stream';
  // Upstream bytes are data for the app, never a page on the gateway origin: an
  // upstream text/html or image/svg+xml body must not run script here if opened directly.
  headers['x-content-type-options'] = 'nosniff';
  headers['content-security-policy'] = "default-src 'none'; sandbox";

  // FU8: streaming a large body through the counting transform costs CPU that can
  // exceed the free plan's 10 ms per request. When the upstream declares a length
  // within the cap, HTTP framing already bounds the body, so return it natively and
  // spend no per-chunk JS. A chunked/unknown-length body keeps the counted stream,
  // which also enforces the cap on a source that declares nothing. The declared
  // length was pre-checked in fetchUpstream; an oversize declaration never gets here.
  const declared = Number(upstream.response.headers.get('content-length') ?? Number.NaN);
  const body =
    Number.isFinite(declared) && declared <= ctx.maxBytes
      ? upstream.response.body
      : cappedBody(upstream.response.body, ctx.maxBytes);
  return new Response(body, {
    status: upstream.response.status,
    headers,
  });
}

/** Constant-time-ish equality for the health secret (length still leaks, as usual). */
function tokenMatches(presented: string, expected: string): boolean {
  if (presented.length !== expected.length) return false;
  let diff = 0;
  for (let i = 0; i < presented.length; i += 1) {
    diff |= presented.charCodeAt(i) ^ expected.charCodeAt(i);
  }
  return diff === 0;
}

export function createGateway(env: GatewayEnv, deps: GatewayDeps = {}) {
  const now = deps.now ?? (() => Date.now());
  // Bind the global: workerd's `fetch` rejects a call whose `this` is not the
  // global scope ("Illegal invocation"), and the handler passes it as a value.
  const fetchImpl =
    deps.fetchImpl ??
    ((input: RequestInfo | URL, init?: RequestInit) => globalThis.fetch(input, init));
  const allowlist = deps.allowlist ?? ALLOWED_HOSTS;
  const log = deps.log;
  const limits = createLimits(
    {
      userRpm: readPositiveInt(env.USER_RPM, DEFAULT_LIMITS.userRpm),
      hostRpm: readPositiveInt(env.HOST_RPM, DEFAULT_LIMITS.hostRpm),
      userDaily: readPositiveInt(env.USER_DAILY_BUDGET, DEFAULT_LIMITS.userDaily),
      dailyBudget: readPositiveInt(env.DAILY_BUDGET, DEFAULT_LIMITS.dailyBudget),
    },
    now,
  );
  const auth = createAuthVerifier({
    env,
    deps: { fetchImpl, now, ...(log !== undefined ? { log } : {}) },
  });
  const killSwitch = createKillSwitch(env, now);
  const cors = corsHeaders(env);
  const timeoutMs = readPositiveInt(env.GATEWAY_TIMEOUT_MS, DEFAULT_TIMEOUT_MS);
  const maxBytes = readPositiveInt(env.GATEWAY_MAX_BYTES, DEFAULT_MAX_BYTES);

  async function handleFetch(request: Request): Promise<Response> {
    if (request.method !== 'GET') {
      return json({ error: 'method_not_allowed' }, 405, cors);
    }

    const authOutcome = await auth.verify(request.headers.get('authorization'));
    if (!authOutcome.ok) {
      log?.({ event: 'auth_refused', status: authOutcome.status, reason: authOutcome.reason });
      return json({ error: authOutcome.error }, authOutcome.status, cors);
    }
    const userId = authOutcome.userId;

    const killState = await killSwitch.read();
    if (
      killSwitch.isUserDisabled(killState, userId) ||
      killSwitch.isSessionDisabled(killState, userId, authOutcome.sessionId)
    ) {
      return json({ error: 'not_available' }, 404, cors);
    }

    const ctx: RequestContext = {
      env,
      now,
      fetchImpl,
      log,
      cors,
      timeoutMs,
      maxBytes,
      allowlist,
      limits,
      killState,
      killSwitch,
    };

    const raw = new URL(request.url).searchParams.get('url');
    if (raw === null || raw.length === 0) {
      return json({ error: 'bad_url' }, 400, cors);
    }
    const parsed = parseTargetUrl(raw);
    if (!parsed.ok) {
      if (parsed.reason === 'blocked_host') {
        return json({ error: 'blocked_address' }, 403, cors);
      }
      return json({ error: 'bad_url' }, 400, cors);
    }
    const target = parsed.value;
    if (killSwitch.isHostDisabled(killState, target.host)) {
      return json({ error: 'not_available' }, 404, cors);
    }
    if (!hostMatches(ctx.allowlist, target.host)) {
      return json({ error: 'not_allowlisted', host: target.host }, 403, cors);
    }

    const userRate = limits.consumeUser(userId);
    if (!userRate.ok) {
      return new Response(
        JSON.stringify({ error: 'rate_limited', retryAfterMs: userRate.retryAfterMs }),
        {
          status: 429,
          headers: {
            ...cors,
            'content-type': 'application/json; charset=utf-8',
            'retry-after': retryAfterSeconds(userRate.retryAfterMs),
            'cache-control': 'no-store',
          },
        },
      );
    }
    // Each user's share of the shared daily budget, separate from the minute bucket.
    // Reset at UTC midnight like the global budget; the retry-after points there.
    const userDaily = limits.consumeUserDaily(userId);
    if (!userDaily.ok) {
      return new Response(
        JSON.stringify({
          error: 'rate_limited',
          scope: 'user_daily',
          message:
            "You have reached your share of the gateway's daily budget. Try again after midnight UTC.",
          retryAfterMs: userDaily.retryAfterMs,
        }),
        {
          status: 429,
          headers: {
            ...cors,
            'content-type': 'application/json; charset=utf-8',
            'retry-after': retryAfterSeconds(userDaily.retryAfterMs),
            'cache-control': 'no-store',
          },
        },
      );
    }
    const upstream = await fetchUpstream(ctx, target);
    if (upstream.kind !== 'response') return upstream.response;
    return passThrough(ctx, upstream);
  }

  async function handle(request: Request): Promise<Response> {
    const path = new URL(request.url).pathname;
    if (path === '/health') {
      // Monitoring-only: requires the HEALTH_TOKEN secret so anonymous pings
      // neither learn configuration nor spend the fetch budget. An unset
      // secret fails closed as not_found; health never counts as a fetch.
      const expected = env.HEALTH_TOKEN?.trim() ?? '';
      if (expected.length === 0) return json({ error: 'not_found' }, 404, cors);
      if (!tokenMatches(request.headers.get('x-health-token') ?? '', expected)) {
        return json({ error: 'unauthorized' }, 401, cors);
      }
      return json(
        {
          status: 'ok',
          authConfigured: (env.SUPABASE_URL ?? '').length > 0,
          allowlistedHosts: allowlist.length,
          budgetRemaining: limits.budgetRemaining(),
        },
        200,
        cors,
      );
    }
    // Every fetch invocation, preflights included, spends the Workers daily allowance.
    limits.countRequest();
    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: cors });
    }
    if (path === '/fetch') return handleFetch(request);
    return json({ error: 'not_found' }, 404, cors);
  }

  return { handle };
}

/** A tiny structural check so a misconfigured deploy fails loudly, not silently open. */
export function isConfigured(env: GatewayEnv): boolean {
  return (
    (env.SUPABASE_URL ?? '').trim().length > 0 && (env.SUPABASE_ANON_KEY ?? '').trim().length > 0
  );
}

export function blockedHostname(hostname: string): boolean {
  return isBlockedNetworkHost(hostname);
}

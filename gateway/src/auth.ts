/**
 * Supabase access-token verification for the gateway (spec W1).
 *
 * The token is verified locally: ES256 signature against the project's public
 * JWKS, then `exp`/`nbf`/`iss`/`aud`. Verifying locally keeps the hot path off
 * the auth server; the JWKS response and imported key are cached in the isolate.
 *
 * The provisioned-account gate is enforced server-side by the marker existing: a
 * verified token must also read its own `sync.accounts` row through PostgREST with
 * that same token. RLS returns only the caller's row, so an empty result means the
 * account was never provisioned or has been deleted. PostgREST checks only the
 * token's signature and expiry, but deleting an auth user fires the
 * `sync_purge_deleted_user` trigger (migration 20261209220000), which removes the
 * marker in the same transaction, so the deleted user's still-unexpired token gets
 * `403 not_invited` here. An isolate that admitted the user keeps its cached marker
 * read for up to `ACCOUNT_CACHE_MS` (30 s); list the user in KV `disabled-users`
 * before deleting it for an immediate cut (#500, FU11).
 *
 * Per-session revocation (S5): the positive cache is keyed by
 * `(issuer, sub, sid)` — never by user alone — so revoking one session denies
 * only that session within the same ≤30 s bound, and a denial is cached only
 * for `NEGATIVE_CACHE_MS` (5 s). On a cache miss the gateway asks
 * `sync.session_state()` with the caller's own token: a definitive `revoked`
 * (or a missing/unregistered claim once the server cutover requires
 * registration) is `403 session_revoked`; any verifier outage or malformed
 * answer is `503 auth_unavailable` — never fail-open. The KV
 * `disabled-sessions` list (`sub:sid` entries) is the emergency kill.
 *
 * Disabled users: a banned account keeps a validly signed token until it
 * expires (the JWT layer cannot see the ban), and the anon key cannot read the
 * admin API. The owner therefore revokes within ~90 s with the KV `disabled-users`
 * list this gateway checks per request; a token stops refreshing within the
 * project's `jwt_expiry` (one hour in `supabase/config.jsonc`). Be honest about
 * that latency in the README.
 */
export interface AuthEnv {
  /** Project base URL, e.g. `https://<ref>.supabase.co`; the JWKS and PostgREST live under it. */
  readonly SUPABASE_URL?: string;
  /** Public anon/publishable key; PostgREST requires it even with a user bearer. */
  readonly SUPABASE_ANON_KEY?: string;
}

export interface AuthDeps {
  readonly fetchImpl: typeof fetch;
  readonly now: () => number;
  /** Status-only diagnostics; never the URL, query or token. */
  readonly log?: (event: Record<string, unknown>) => void;
}

export type AuthOutcome =
  | { readonly ok: true; readonly userId: string; readonly sessionId?: string }
  | {
      readonly ok: false;
      readonly status: 401 | 403 | 502 | 503;
      readonly error:
        | 'unauthenticated'
        | 'not_invited'
        | 'session_revoked'
        | 'auth_unavailable'
        | 'not_configured';
      /** Internal stage for the log; never sent to the client. */
      readonly reason: string;
    };

interface JsonWebKeySet {
  readonly keys: readonly (JsonWebKey & { readonly kid?: string })[];
}

/** One JWKS response plus the `deps.now()` reading taken when it was fetched. */
interface JwksSnapshot {
  readonly at: number;
  readonly keys: JsonWebKeySet;
}

/** How long a verified token's account marker is trusted before PostgREST is asked again. */
const ACCOUNT_CACHE_MS = 30_000;
/** How long a denial (revoked / not invited / unregistered) is trusted before re-asking. */
const NEGATIVE_CACHE_MS = 5_000;
/** How long the project's JWKS is cached; Supabase rotates signing keys rarely. */
const JWKS_CACHE_MS = 5 * 60_000;
/** Tolerated clock difference on `nbf`; `exp` is enforced exactly. */
const CLOCK_SKEW_SECONDS = 60;

function decodeBase64Url(value: string): Uint8Array | null {
  const normalized = value.replace(/-/g, '+').replace(/_/g, '/');
  const padded = normalized + '='.repeat((4 - (normalized.length % 4)) % 4);
  try {
    const binary = atob(padded);
    const bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index += 1) {
      bytes[index] = binary.charCodeAt(index);
    }
    return bytes;
  } catch {
    return null;
  }
}

function decodeJsonSegment<T>(segment: string): T | null {
  const bytes = decodeBase64Url(segment);
  if (bytes === null) return null;
  try {
    return JSON.parse(new TextDecoder().decode(bytes)) as T;
  } catch {
    return null;
  }
}

interface TokenHeader {
  readonly alg?: unknown;
  readonly kid?: unknown;
  readonly typ?: unknown;
}

interface TokenPayload {
  readonly sub?: unknown;
  readonly session_id?: unknown;
  readonly sid?: unknown;
  readonly exp?: unknown;
  readonly nbf?: unknown;
  readonly iss?: unknown;
  readonly aud?: unknown;
  readonly role?: unknown;
}

function audienceIncludes(value: unknown, expected: string): boolean {
  if (typeof value === 'string') return value === expected;
  if (Array.isArray(value)) return value.some((entry) => entry === expected);
  return false;
}

export interface AuthVerifier {
  verify(authorization: string | null): Promise<AuthOutcome>;
  /** True when a bearer bearer was present and well-formed; used to pick the 401 body. */
}

export interface CreateAuthVerifierOptions {
  readonly env: AuthEnv;
  readonly deps: AuthDeps;
}

export function createAuthVerifier(options: CreateAuthVerifierOptions): AuthVerifier {
  const { env, deps } = options;
  const base = env.SUPABASE_URL?.trim().replace(/\/+$/, '') ?? '';
  const anonKey = env.SUPABASE_ANON_KEY?.trim() ?? '';
  const issuer = base.length > 0 ? `${base}/auth/v1` : '';

  let jwksCache: JwksSnapshot | null = null;
  let jwksInflight: Promise<JwksSnapshot | null> | null = null;
  // Each imported key is stamped with the `at` of the JWKS response it came from, so a
  // key's trust never outlives that document: once the fetch that produced it is older
  // than JWKS_CACHE_MS the key is dropped and re-imported from a fresh JWKS (rotation or
  // compromise revocation takes effect within one TTL instead of the isolate's lifetime).
  const keyCache = new Map<string, { readonly key: CryptoKey; readonly at: number }>();
  // Keyed by (issuer, sub, sid): one session's admission never admits another
  // session of the same user, and a revocation lands within ACCOUNT_CACHE_MS.
  const accountCache = new Map<
    string,
    { readonly at: number; readonly decision: 'allow' | 'revoked' | 'not_invited' }
  >();
  // Concurrent cache misses for one session share one Supabase verification pair, so a
  // cold burst (nav, prefetch, reader requests) does not multiply session_state/accounts
  // round trips. Entries are removed as soon as the shared promise settles, whether the
  // outcome is positive, negative or a transient failure, so the next caller re-evaluates.
  const sessionInflight = new Map<string, Promise<AuthOutcome>>();

  const unauthenticated = (reason: string): AuthOutcome => ({
    ok: false,
    status: 401,
    error: 'unauthenticated',
    reason,
  });

  async function loadJwks(): Promise<JwksSnapshot | null> {
    const now = deps.now();
    if (jwksCache !== null && now - jwksCache.at < JWKS_CACHE_MS) return jwksCache;
    if (jwksInflight !== null) return jwksInflight;
    jwksInflight = (async () => {
      try {
        const response = await deps.fetchImpl(`${base}/auth/v1/.well-known/jwks.json`, {
          headers: { accept: 'application/json' },
        });
        if (!response.ok) {
          deps.log?.({ event: 'jwks_failed', status: response.status });
          return null;
        }
        const body = (await response.json()) as JsonWebKeySet;
        if (!Array.isArray(body.keys)) {
          deps.log?.({ event: 'jwks_failed', status: 'shape' });
          return null;
        }
        const snapshot: JwksSnapshot = { at: now, keys: body };
        jwksCache = snapshot;
        // Any key imported from an older document is now unvouched for. It would be
        // rejected on its own next lookup; clearing keeps the map bounded across rotations.
        keyCache.clear();
        return snapshot;
      } catch (error) {
        deps.log?.({
          event: 'jwks_failed',
          status: 'fetch',
          name: error instanceof Error ? error.name : 'unknown',
        });
        return null;
      } finally {
        jwksInflight = null;
      }
    })();
    return jwksInflight;
  }

  async function keyFor(kid: string): Promise<CryptoKey | null> {
    const cached = keyCache.get(kid);
    if (cached !== undefined) {
      if (deps.now() - cached.at < JWKS_CACHE_MS) return cached.key;
      // The JWKS response that vouched for this key has expired; drop it so a key
      // removed from the project JWKS stops verifying after one TTL.
      keyCache.delete(kid);
    }
    const snapshot = await loadJwks();
    if (snapshot === null) {
      // A failed refresh must not pin a stale empty set; retry on the next request.
      jwksCache = null;
      return null;
    }
    const jwk = snapshot.keys.keys.find((candidate) => candidate.kid === kid);
    if (jwk === undefined || jwk.kty !== 'EC' || jwk.crv !== 'P-256') {
      deps.log?.({ event: 'jwks_failed', status: 'key_shape' });
      return null;
    }
    try {
      const key = await crypto.subtle.importKey(
        'jwk',
        jwk,
        { name: 'ECDSA', namedCurve: 'P-256' },
        false,
        ['verify'],
      );
      keyCache.set(kid, { key, at: snapshot.at });
      return key;
    } catch (error) {
      deps.log?.({
        event: 'jwks_failed',
        status: 'import',
        name: error instanceof Error ? error.name : 'unknown',
      });
      return null;
    }
  }

  function cacheDecision(
    key: string,
    now: number,
    decision: 'allow' | 'revoked' | 'not_invited',
  ): void {
    accountCache.set(key, { at: now, decision });
    if (accountCache.size > 10_000) {
      for (const entry of accountCache.keys()) {
        if (accountCache.size <= 5_000) break;
        accountCache.delete(entry);
      }
    }
  }

  async function authorizeSession(
    userId: string,
    sessionId: string | undefined,
    token: string,
  ): Promise<AuthOutcome> {
    const now = deps.now();
    const key = `${issuer}|${userId}|${sessionId ?? ''}`;
    const allowed: AuthOutcome =
      sessionId === undefined ? { ok: true, userId } : { ok: true, userId, sessionId };
    const cached = accountCache.get(key);
    if (cached !== undefined) {
      const ttl = cached.decision === 'allow' ? ACCOUNT_CACHE_MS : NEGATIVE_CACHE_MS;
      if (now - cached.at < ttl) {
        if (cached.decision === 'allow') return allowed;
        return cached.decision === 'revoked'
          ? { ok: false, status: 403, error: 'session_revoked', reason: 'session_revoked_cached' }
          : { ok: false, status: 403, error: 'not_invited', reason: 'account_missing_cached' };
      }
    }

    const inflight = sessionInflight.get(key);
    if (inflight !== undefined) return inflight;
    const pending = (async () => {
      try {
        return await verifySession(key, allowed, token, now);
      } finally {
        sessionInflight.delete(key);
      }
    })();
    sessionInflight.set(key, pending);
    return pending;
  }

  async function verifySession(
    key: string,
    allowed: AuthOutcome,
    token: string,
    now: number,
  ): Promise<AuthOutcome> {
    // Session state first: definitive revocation (and post-cutover
    // registration) is decided server-side from the verified claims this
    // token carries. Any failure to obtain that answer refuses closed.
    let stateResponse: Response;
    try {
      stateResponse = await deps.fetchImpl(`${base}/rest/v1/rpc/session_state`, {
        method: 'POST',
        headers: {
          apikey: anonKey,
          authorization: `Bearer ${token}`,
          'content-type': 'application/json',
          'accept-profile': 'sync',
          // PostgREST selects the schema for a POST RPC from Content-Profile;
          // without it the call lands in `public` and 404s (PGRST202).
          'content-profile': 'sync',
        },
        body: '{}',
      });
    } catch {
      return { ok: false, status: 503, error: 'auth_unavailable', reason: 'session_state_fetch' };
    }
    if (stateResponse.status === 401 || stateResponse.status === 403) {
      accountCache.delete(key);
      return unauthenticated('supabase_rejected');
    }
    if (!stateResponse.ok) {
      return { ok: false, status: 503, error: 'auth_unavailable', reason: 'session_state_status' };
    }
    let stateBody: unknown;
    try {
      stateBody = await stateResponse.json();
    } catch {
      return { ok: false, status: 503, error: 'auth_unavailable', reason: 'session_state_body' };
    }
    const status =
      stateBody !== null && typeof stateBody === 'object' && 'status' in stateBody
        ? (stateBody as { status?: unknown }).status
        : undefined;
    const required =
      stateBody !== null && typeof stateBody === 'object' && 'required' in stateBody
        ? (stateBody as { required?: unknown }).required === true
        : false;
    if (status === 'revoked') {
      cacheDecision(key, now, 'revoked');
      return { ok: false, status: 403, error: 'session_revoked', reason: 'session_revoked' };
    }
    if (status === 'no_account' || status === 'denied') {
      cacheDecision(key, now, 'not_invited');
      return { ok: false, status: 403, error: 'not_invited', reason: 'account_missing' };
    }
    const sessionKnown =
      status === 'active' ||
      status === 'unregistered_compat' ||
      status === 'unregistered' ||
      status === 'missing_claim';
    if (!sessionKnown) {
      return { ok: false, status: 503, error: 'auth_unavailable', reason: 'session_state_shape' };
    }
    if (required && status !== 'active') {
      cacheDecision(key, now, 'revoked');
      return {
        ok: false,
        status: 403,
        error: 'session_revoked',
        reason: 'session_not_registered',
      };
    }

    let response: Response;
    try {
      response = await deps.fetchImpl(`${base}/rest/v1/accounts?select=user_id&limit=1`, {
        headers: {
          apikey: anonKey,
          authorization: `Bearer ${token}`,
          'accept-profile': 'sync',
        },
      });
    } catch {
      return { ok: false, status: 503, error: 'auth_unavailable', reason: 'account_fetch' };
    }
    if (response.status === 401 || response.status === 403) {
      // PostgREST refused the token (bad signature or expired); it never checks the user.
      accountCache.delete(key);
      return unauthenticated('supabase_rejected');
    }
    if (!response.ok) {
      return { ok: false, status: 503, error: 'auth_unavailable', reason: 'account_status' };
    }
    let rows: unknown;
    try {
      rows = await response.json();
    } catch {
      return { ok: false, status: 503, error: 'auth_unavailable', reason: 'account_body' };
    }
    const invited = Array.isArray(rows) && rows.length > 0;
    cacheDecision(key, now, invited ? 'allow' : 'not_invited');
    return invited
      ? allowed
      : { ok: false, status: 403, error: 'not_invited', reason: 'account_missing' };
  }

  async function verify(authorization: string | null): Promise<AuthOutcome> {
    if (base.length === 0 || anonKey.length === 0) {
      return { ok: false, status: 503, error: 'not_configured', reason: 'env' };
    }
    if (authorization === null) return unauthenticated('no_header');
    const match = /^Bearer\s+(.+)$/i.exec(authorization.trim());
    if (match === null) return unauthenticated('scheme');
    const token = match[1] as string;
    const segments = token.split('.');
    if (segments.length !== 3) return unauthenticated('segments');
    const [encodedHeader, encodedPayload, encodedSignature] = segments as [string, string, string];

    const header = decodeJsonSegment<TokenHeader>(encodedHeader);
    const payload = decodeJsonSegment<TokenPayload>(encodedPayload);
    if (header === null || payload === null) return unauthenticated('decode');
    if (header.alg !== 'ES256' || typeof header.kid !== 'string') return unauthenticated('header');
    if (typeof payload.sub !== 'string' || payload.sub.length === 0) {
      return unauthenticated('sub');
    }
    if (typeof payload.exp !== 'number') return unauthenticated('exp_missing');
    const nowSeconds = deps.now() / 1000;
    if (payload.exp <= nowSeconds) return unauthenticated('expired');
    if (typeof payload.nbf === 'number' && payload.nbf > nowSeconds + CLOCK_SKEW_SECONDS) {
      return unauthenticated('nbf');
    }
    if (payload.iss !== issuer) return unauthenticated('issuer');
    if (!audienceIncludes(payload.aud, 'authenticated')) return unauthenticated('audience');

    const key = await keyFor(header.kid);
    if (key === null) return unauthenticated('jwk');
    const signature = decodeBase64Url(encodedSignature);
    if (signature === null) return unauthenticated('signature_encode');
    const signingInput = new TextEncoder().encode(`${encodedHeader}.${encodedPayload}`);
    let valid: boolean;
    try {
      valid = await crypto.subtle.verify(
        { name: 'ECDSA', hash: 'SHA-256' },
        key,
        signature,
        signingInput,
      );
    } catch {
      return unauthenticated('signature_error');
    }
    if (!valid) return unauthenticated('signature');

    const sessionId =
      typeof payload.session_id === 'string' && payload.session_id.length > 0
        ? payload.session_id
        : typeof payload.sid === 'string' && payload.sid.length > 0
          ? payload.sid
          : undefined;
    return authorizeSession(payload.sub, sessionId, token);
  }

  return { verify };
}

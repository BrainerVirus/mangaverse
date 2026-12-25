/**
 * Invite-only Supabase auth over plain `fetch` (#227/#481).
 *
 * The app deliberately does not depend on `@supabase/supabase-js`: the whole client
 * surface is four calls (request an email OTP, verify it, refresh, read the account
 * generation) and the sync engine already speaks PostgREST through a fetch transport.
 * Keeping the same shape here means no extra bundle or transitive dependency, and the
 * Node integration test drives exactly what the renderer runs.
 *
 * Flow chosen against the local stack (`enable_signup = false`):
 * 1. The owner provisions the auth user with the service role and inserts the
 *    `sync.accounts` marker directly. Provisioning is the only way an account appears;
 *    public sign-up is never called and stays disabled server-side.
 * 2. The app asks Supabase to email a one-time code for the address. The request is
 *    neutral: an unknown address produces the same answer as a provisioned one, so the
 *    flow never reveals whether an account exists.
 * 3. The app verifies the code and receives a session. It then reads the caller's own
 *    `sync.accounts` generation (RLS-scoped) instead of a redeem response.
 *
 * Email is the only identity. No profile, name or other personal field is read or stored.
 * Codes and tokens never appear in a log, diagnostic or error message.
 */

export interface SupabaseAuthConfig {
  /** Supabase project base URL, e.g. `http://127.0.0.1:54321`. */
  readonly url: string;
  /** The public anon (publishable) key. Never the service-role key. */
  readonly anonKey: string;
  /** Injectable for tests; defaults to the global `fetch`. */
  readonly fetchImpl?: typeof fetch;
  /** Injectable clock for tests; defaults to `Date.now`. */
  readonly now?: () => number;
}

const SESSION_ID_FORMAT = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;

/**
 * The verified `session_id` claim of an access token, decoded locally.
 *
 * This is a routing hint only: the signature is verified by Supabase/PostgREST
 * and by the gateway, and every authorization decision re-derives the claim
 * server-side from the verified JWT. It is never a credential and never a
 * substitute for one. Absent on tokens from issuers that do not carry the
 * claim (and on the fake tokens in unit tests): callers must then not claim
 * per-session behavior — the server's cutover flag decides the rest.
 */
export function decodeSessionId(accessToken: string): string | undefined {
  const segments = accessToken.split('.');
  if (segments.length !== 3) return undefined;
  const payload = segments[1];
  // The alphabet and length checks keep `atob` from ever rejecting its input
  // (the same discipline as `@app/shared`'s JWT redaction), so no try/catch is
  // needed; the claim is then extracted textually, never parsed unguarded.
  if (payload === undefined || !/^[A-Za-z0-9_-]+={0,2}$/.test(payload)) return undefined;
  const base64 = payload.replace(/=+$/, '').replace(/-/g, '+').replace(/_/g, '/');
  if (base64.length % 4 === 1) return undefined;
  const decoded = atob(base64 + '='.repeat((4 - (base64.length % 4)) % 4));
  if (!decoded.startsWith('{')) return undefined;
  const match = /"(?:session_id|sid)"\s*:\s*"([A-Za-z0-9][A-Za-z0-9._:-]{0,127})"/.exec(decoded);
  const candidate = match?.[1];
  return candidate !== undefined && SESSION_ID_FORMAT.test(candidate) ? candidate : undefined;
}

/** What this device keeps for one signed-in account. */
export interface SyncAuthSession {
  /** Non-secret handle. Never used as a bearer or refresh credential. */
  readonly slot?: string;
  /** Verified-claim session id decoded from the access token; see `decodeSessionId`. */
  readonly sessionId?: string;
  readonly userId: string;
  readonly email: string;
  readonly accessToken: string;
  readonly refreshToken: string;
  /** Epoch milliseconds after which the access token is refreshed first. */
  readonly expiresAt: number;
  /** False when the user chose to keep this device's library out of the account. */
  readonly uploadLocalData: boolean;
}

export type AuthFailureCode =
  | 'invalid-code'
  /** The invite link was used, replaced or expired, or its account is disabled. */
  | 'invite-gone'
  | 'not-provisioned'
  | 'rate-limited'
  | 'session-expired'
  | 'unreachable'
  | 'server-error';

export interface AuthFailure {
  readonly ok: false;
  readonly code: AuthFailureCode;
  readonly message: string;
}

/** What proves who is signing in: the emailed code, or an invite link's token. */
export type SignInProof =
  | { readonly email: string; readonly code: string }
  | { readonly invite: string };

export interface AuthSuccess<T> {
  readonly ok: true;
  readonly value: T;
}

export type AuthResult<T> = AuthSuccess<T> | AuthFailure;

export interface SignedInAuth {
  readonly session: SyncAuthSession;
  /** The account generation the caller's pre-created `sync.accounts` marker reports. */
  readonly generation: number;
}

/** Joins the project base URL and a path without doubling a trailing slash. */
function joinUrl(base: string, path: string): string {
  return `${base.replace(/\/+$/, '')}${path.startsWith('/') ? '' : '/'}${path}`;
}

function failure(code: AuthFailureCode, message: string): AuthFailure {
  return { ok: false, code, message };
}

function errorCodeOf(body: unknown): string | undefined {
  if (body === null || typeof body !== 'object') return undefined;
  const record = body as Record<string, unknown>;
  for (const key of ['error_code', 'code']) {
    const value = record[key];
    if (typeof value === 'string' && value.length > 0) return value;
  }
  return undefined;
}

function readJson(response: Response): Promise<unknown> {
  return response.json().catch(() => null);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function authRequest(
  config: SupabaseAuthConfig,
  path: string,
  payload: Record<string, unknown>,
): Promise<Response | undefined> {
  const fetchImpl = config.fetchImpl ?? fetch;
  return fetchImpl(joinUrl(config.url, path), {
    cache: 'no-store',
    credentials: 'omit',
    redirect: 'error',
    method: 'POST',
    headers: {
      apikey: config.anonKey,
      Authorization: `Bearer ${config.anonKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(payload),
  }).catch(() => undefined);
}

function tokenRequest(
  config: SupabaseAuthConfig,
  grant: 'refresh_token',
  payload: Record<string, string>,
): Promise<Response | undefined> {
  return authRequest(config, `/auth/v1/token?grant_type=${grant}`, payload);
}

function authHeaders(accessToken: string, anonKey: string): HeadersInit {
  return {
    apikey: anonKey,
    Authorization: `Bearer ${accessToken}`,
    'Content-Type': 'application/json',
    'Accept-Profile': 'sync',
    'Content-Profile': 'sync',
  };
}

function parseTokenBody(
  config: SupabaseAuthConfig,
  body: unknown,
  previous: SyncAuthSession | undefined,
  email: string,
): SyncAuthSession | undefined {
  if (!isRecord(body)) return undefined;
  const accessToken = body.access_token;
  const refreshToken = body.refresh_token;
  const expiresIn = body.expires_in;
  const user = body.user;
  if (typeof accessToken !== 'string' || accessToken.length === 0) return undefined;
  if (typeof refreshToken !== 'string' || refreshToken.length === 0) return undefined;
  if (typeof expiresIn !== 'number' || !Number.isFinite(expiresIn)) return undefined;
  if (!isRecord(user) || typeof user.id !== 'string') return undefined;
  const now = (config.now ?? Date.now)();
  const userEmail = typeof user.email === 'string' ? user.email : email;
  const sessionId = decodeSessionId(accessToken) ?? previous?.sessionId;
  return {
    userId: user.id,
    email: userEmail,
    accessToken,
    refreshToken,
    expiresAt: now + expiresIn * 1000,
    uploadLocalData: previous?.uploadLocalData ?? false,
    ...(sessionId === undefined ? {} : { sessionId }),
  };
}

/**
 * Error codes Supabase uses when an address has no account or sign-ups are disabled.
 * They are all folded into the neutral "code sent" answer (anti-enumeration); a bad
 * key or an outage stays a real error so a broken build is not silently reported as sent.
 */
const NEUTRAL_REQUEST_ERRORS = new Set([
  'otp_disabled',
  'signup_disabled',
  'signups_not_allowed',
  'user_not_found',
  'email_not_found',
  'email_address_invalid',
]);

/** Reads whether the caller already has a sync account, returning its generation. */
export async function readAccountGeneration(
  config: SupabaseAuthConfig,
  accessToken: string,
): Promise<number | undefined> {
  const fetchImpl = config.fetchImpl ?? fetch;
  const response = await fetchImpl(joinUrl(config.url, '/rest/v1/accounts?select=generation'), {
    cache: 'no-store',
    credentials: 'omit',
    redirect: 'error',
    method: 'GET',
    headers: authHeaders(accessToken, config.anonKey),
  }).catch(() => undefined);
  if (response === undefined || !response.ok) return undefined;
  const body = await readJson(response);
  if (!Array.isArray(body) || body.length === 0) return undefined;
  const first = body[0];
  if (!isRecord(first) || typeof first.generation !== 'number') return undefined;
  return first.generation;
}

export type SessionAccessRead =
  | { readonly kind: 'ok'; readonly status: string; readonly required: boolean }
  | { readonly kind: 'unavailable' };

/**
 * Reads the caller's own session-access state from `sync.session_state()`.
 *
 * A `revoked` answer is definitive and must refuse the token it was read with.
 * Everything else that goes wrong — transport failure, non-2xx, a malformed
 * body — is `unavailable`, and callers must fail closed on it (never issue or
 * use the token, never sign the user out for a transient outage).
 */
export async function readSessionAccessState(
  config: SupabaseAuthConfig,
  accessToken: string,
): Promise<SessionAccessRead> {
  const fetchImpl = config.fetchImpl ?? fetch;
  const response = await fetchImpl(joinUrl(config.url, '/rest/v1/rpc/session_state'), {
    cache: 'no-store',
    credentials: 'omit',
    redirect: 'error',
    method: 'POST',
    headers: authHeaders(accessToken, config.anonKey),
    body: '{}',
  }).catch(() => undefined);
  if (response === undefined || !response.ok) return { kind: 'unavailable' };
  const body = await readJson(response);
  if (!isRecord(body) || typeof body.status !== 'string' || body.status.length === 0) {
    return { kind: 'unavailable' };
  }
  return { kind: 'ok', status: body.status, required: body.required === true };
}

/**
 * The S5 gate applied to a freshly issued token: revoked refuses as an expired
 * session (sign in again — a fresh OTP gets a new session id), an unreadable
 * state refuses as a retryable server error. Tokens with no session claim are
 * the registration-phase compatibility case and pass here; the server refuses
 * them once its cutover flag requires registration.
 */
async function sessionGate(
  config: SupabaseAuthConfig,
  session: SyncAuthSession,
): Promise<AuthFailure | undefined> {
  if (session.sessionId === undefined) return undefined;
  const state = await readSessionAccessState(config, session.accessToken);
  if (state.kind === 'unavailable') {
    return failure(
      'server-error',
      'Could not verify this sync session. Check your connection and try again.',
    );
  }
  if (state.status === 'revoked') {
    return failure('session-expired', 'This sync session was revoked. Sign in again.');
  }
  return undefined;
}

/**
 * Asks Supabase to email a one-time code (`POST /auth/v1/otp`, `create_user: false`).
 *
 * A provisioned address and an unknown address both answer `{ sent: true }`: the caller
 * cannot tell them apart, and `create_user: false` means no account is ever created for
 * an unknown address. Rate limiting, an unreachable service and a server/build failure
 * stay typed, because those do not reveal whether an account exists.
 */
export async function requestSignInCode(
  config: SupabaseAuthConfig,
  input: { readonly email: string },
): Promise<AuthResult<{ readonly sent: true }>> {
  const email = input.email.trim();
  if (email.length === 0) {
    return failure('invalid-code', 'Enter your email address.');
  }

  const response = await authRequest(config, '/auth/v1/otp', { email, create_user: false });
  if (response === undefined) {
    return failure('unreachable', 'Could not reach the sync service. Check your connection.');
  }

  if (response.ok) return { ok: true, value: { sent: true } };
  if (response.status === 429) {
    const body = await readJson(response);
    const detail = isRecord(body) && typeof body.msg === 'string' ? body.msg : '';
    // GoTrue's per-address cooldown is 60 seconds ("... after 55 seconds"); the project-wide
    // hourly cap is the rarer limit. Keep their messages distinct.
    if (/after \d+ seconds?/i.test(detail)) {
      return failure('rate-limited', 'Too many attempts. Wait a moment and try again.');
    }
    return failure(
      'rate-limited',
      'Too many sign-in emails were requested. Wait up to an hour and try again.',
    );
  }
  if (response.status >= 500) {
    return failure('server-error', `Could not send a code (HTTP ${response.status}).`);
  }

  const body = await readJson(response);
  const errorCode = errorCodeOf(body);
  if (response.status === 400 || response.status === 422) {
    return { ok: true, value: { sent: true } };
  }
  if (errorCode !== undefined && NEUTRAL_REQUEST_ERRORS.has(errorCode)) {
    return { ok: true, value: { sent: true } };
  }
  return failure('server-error', `Could not send a code (HTTP ${response.status}).`);
}

function verifyFailure(status: number): AuthFailure {
  if (status === 429) {
    return failure('rate-limited', 'Too many attempts. Wait a moment and try again.');
  }
  if (status === 400 || status === 401 || status === 403 || status === 422) {
    return failure('invalid-code', 'That code is not valid or has expired. Request a new code.');
  }
  return failure('server-error', `Sign-in failed (HTTP ${status}).`);
}

/**
 * Verifies the emailed code (`POST /auth/v1/verify`, `type: 'email'`) and reads the
 * account's generation from the pre-created `sync.accounts` marker.
 *
 * The session is the same shape the refresh path already handles, so everything after
 * sign-in (preview, second-account choice, upload/keep, generation stop) is unchanged.
 */
export async function verifySignInCode(
  config: SupabaseAuthConfig,
  input: { readonly email: string; readonly code: string },
): Promise<AuthResult<SignedInAuth>> {
  const email = input.email.trim();
  const code = input.code.trim();
  if (email.length === 0 || code.length === 0) {
    return failure('invalid-code', 'Enter your email and the code you were sent.');
  }

  return verifySignIn(config, { type: 'email', email, token: code }, email);
}

/** Signs in with the one-time token hash an invite link was exchanged for, on the server only. */
export async function verifySignInToken(
  config: SupabaseAuthConfig,
  tokenHash: string,
): Promise<AuthResult<SignedInAuth>> {
  return verifySignIn(config, { type: 'email', token_hash: tokenHash }, '');
}

async function verifySignIn(
  config: SupabaseAuthConfig,
  payload: Record<string, string>,
  email: string,
): Promise<AuthResult<SignedInAuth>> {
  const response = await authRequest(config, '/auth/v1/verify', payload);
  if (response === undefined) {
    return failure('unreachable', 'Could not reach the sync service. Check your connection.');
  }
  const body = await readJson(response);
  if (!response.ok) return verifyFailure(response.status);
  const session = parseTokenBody(config, body, undefined, email);
  if (session === undefined) {
    return failure('server-error', 'The sync service returned an unexpected sign-in response.');
  }

  // The gate runs first: the marker read is itself session-gated, so a revoked
  // session would otherwise surface as the misleading not-provisioned answer.
  const refused = await sessionGate(config, session);
  if (refused !== undefined) return refused;
  const generation = await readAccountGeneration(config, session.accessToken);
  if (generation === undefined) {
    return failure(
      'not-provisioned',
      'This account is not set up for sync. Ask the project owner to provision it.',
    );
  }
  return { ok: true, value: { session, generation } };
}

/**
 * Refreshes before the access token expires. A rejected refresh means the session is
 * gone; the caller signs the sync state back to signed-out without touching local data.
 */
export async function refreshAuthSession(
  config: SupabaseAuthConfig,
  session: SyncAuthSession,
): Promise<AuthResult<SyncAuthSession>> {
  const response = await tokenRequest(config, 'refresh_token', {
    refresh_token: session.refreshToken,
  });
  if (response === undefined) {
    return failure('unreachable', 'Could not reach the sync service. Check your connection.');
  }
  const body = await readJson(response);
  if (!response.ok) {
    if (response.status === 400 || response.status === 401 || response.status === 403) {
      return failure('session-expired', 'Your sync session expired. Sign in again.');
    }
    return failure('server-error', `Could not refresh the session (HTTP ${response.status}).`);
  }
  const refreshed = parseTokenBody(config, body, session, session.email);
  if (refreshed === undefined || (session.userId !== '' && refreshed.userId !== session.userId)) {
    return failure('server-error', 'The sync service returned an unexpected token response.');
  }
  // The broker (web) and the desktop vault both refresh through here, so this
  // is the single seam that refuses a refreshed token for a revoked session:
  // `session-expired` signs the device out, anything unverifiable stays a
  // retryable server error and the fresh token is not handed out.
  const refused = await sessionGate(config, refreshed);
  if (refused !== undefined) return refused;
  return { ok: true, value: refreshed };
}

/** An access token this close to its expiry is refreshed before it is used. */
export const TOKEN_REFRESH_MARGIN_MS = 120_000;

/** Refreshes when the access token is within two minutes of expiry. */
export async function ensureFreshAuthSession(
  config: SupabaseAuthConfig,
  session: SyncAuthSession,
): Promise<AuthResult<SyncAuthSession>> {
  const now = (config.now ?? Date.now)();
  if (session.expiresAt - now > TOKEN_REFRESH_MARGIN_MS) return { ok: true, value: session };
  return refreshAuthSession(config, session);
}

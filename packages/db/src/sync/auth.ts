/**
 * Invite-only Supabase auth over plain `fetch` (#227).
 *
 * The app deliberately does not depend on `@supabase/supabase-js`: the whole client
 * surface is three calls (password grant, refresh, invite redeem) and the sync engine
 * already speaks PostgREST through a fetch transport. Keeping the same shape here means
 * no extra bundle or transitive dependency, and the Node integration test drives exactly
 * what the renderer runs.
 *
 * Flow chosen against the local stack (`enable_signup = false`):
 * 1. The owner provisions the user with the service role. The invite code is the
 *    account's initial password, so the invitee only has to remember the code they were
 *    sent. Public sign-up is never called and stays disabled server-side.
 * 2. The app signs in through the password grant, then redeems the invite once. Redeem
 *    marks the invite used and creates the caller's `sync.accounts` row.
 * 3. On a later sign-in the invite is already used. A used invite is only accepted when
 *    the caller's own `sync.accounts` row exists; otherwise the code belonged to someone
 *    else and sign-in is refused.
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

/** What this device keeps for one signed-in account. */
export interface SyncAuthSession {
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
  | 'invalid-credentials'
  | 'invite-invalid'
  | 'invite-used'
  | 'invite-expired'
  | 'rate-limited'
  | 'session-expired'
  | 'unreachable'
  | 'server-error';

export interface AuthFailure {
  readonly ok: false;
  readonly code: AuthFailureCode;
  readonly message: string;
}

export interface AuthSuccess<T> {
  readonly ok: true;
  readonly value: T;
}

export type AuthResult<T> = AuthSuccess<T> | AuthFailure;

export interface SignedInAuth {
  readonly session: SyncAuthSession;
  /** The account generation the redeem (or its already-active account) reports. */
  readonly generation: number;
  /** True when the invite was already used by this user, i.e. a returning sign-in. */
  readonly returning: boolean;
}

/** Joins the project base URL and a path without doubling a trailing slash. */
function joinUrl(base: string, path: string): string {
  return `${base.replace(/\/+$/, '')}${path.startsWith('/') ? '' : '/'}${path}`;
}

function failure(code: AuthFailureCode, message: string): AuthFailure {
  return { ok: false, code, message };
}

function bodyMessage(body: unknown): string | undefined {
  if (body === null || typeof body !== 'object') return undefined;
  const record = body as Record<string, unknown>;
  for (const key of ['message', 'msg', 'error_description', 'error']) {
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

function tokenRequest(
  config: SupabaseAuthConfig,
  grant: 'password' | 'refresh_token',
  payload: Record<string, string>,
): Promise<Response | undefined> {
  const fetchImpl = config.fetchImpl ?? fetch;
  return fetchImpl(joinUrl(config.url, `/auth/v1/token?grant_type=${grant}`), {
    method: 'POST',
    headers: {
      apikey: config.anonKey,
      Authorization: `Bearer ${config.anonKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(payload),
  }).catch(() => undefined);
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
  return {
    userId: user.id,
    email: userEmail,
    accessToken,
    refreshToken,
    expiresAt: now + expiresIn * 1000,
    uploadLocalData: previous?.uploadLocalData ?? true,
  };
}

function signInFailure(status: number): AuthFailure {
  if (status === 429) {
    return failure('rate-limited', 'Too many attempts. Wait a moment and try again.');
  }
  if (status === 400 || status === 401 || status === 422) {
    return failure('invalid-credentials', 'That email and invite code did not match an account.');
  }
  return failure('server-error', `Sign-in failed (HTTP ${status}).`);
}

/** Reads whether the caller already has a sync account, returning its generation. */
async function readAccountGeneration(
  config: SupabaseAuthConfig,
  accessToken: string,
): Promise<number | undefined> {
  const fetchImpl = config.fetchImpl ?? fetch;
  const response = await fetchImpl(joinUrl(config.url, '/rest/v1/accounts?select=generation'), {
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

/**
 * Signs in with email + invite code and redeems the invite on first use.
 *
 * Only the password grant is ever called: there is no sign-up request anywhere in the
 * client, and the local project keeps `enable_signup = false`.
 */
export async function signInWithInvite(
  config: SupabaseAuthConfig,
  input: { readonly email: string; readonly code: string },
): Promise<AuthResult<SignedInAuth>> {
  const email = input.email.trim();
  const code = input.code.trim();
  if (email.length === 0 || code.length === 0) {
    return failure('invalid-credentials', 'Enter your email and invite code.');
  }

  const tokenResponse = await tokenRequest(config, 'password', { email, password: code });
  if (tokenResponse === undefined) {
    return failure('unreachable', 'Could not reach the sync service. Check your connection.');
  }
  const tokenBody = await readJson(tokenResponse);
  if (!tokenResponse.ok) return signInFailure(tokenResponse.status);
  const session = parseTokenBody(config, tokenBody, undefined, email);
  if (session === undefined) {
    return failure('server-error', 'The sync service returned an unexpected sign-in response.');
  }

  const fetchImpl = config.fetchImpl ?? fetch;
  const redeemResponse = await fetchImpl(joinUrl(config.url, '/rest/v1/rpc/redeem_invite'), {
    method: 'POST',
    headers: authHeaders(session.accessToken, config.anonKey),
    body: JSON.stringify({ p_code: code }),
  }).catch(() => undefined);
  if (redeemResponse === undefined) {
    return failure('unreachable', 'Could not reach the sync service. Check your connection.');
  }

  const redeemBody = await readJson(redeemResponse);
  if (redeemResponse.ok && isRecord(redeemBody) && typeof redeemBody.generation === 'number') {
    return { ok: true, value: { session, generation: redeemBody.generation, returning: false } };
  }

  const message = bodyMessage(redeemBody) ?? '';
  if (redeemResponse.status === 401) {
    return failure('session-expired', 'The sign-in session expired. Try again.');
  }
  if (/already used/i.test(message)) {
    // The password grant proved this caller owns the credential. A used invite only
    // blocks the code when it was used by someone else: accept it if this user already
    // has a sync account, which is what a second sign-in or a second device looks like.
    const generation = await readAccountGeneration(config, session.accessToken);
    if (generation === undefined) {
      return failure('invite-used', 'That invite code has already been used.');
    }
    return { ok: true, value: { session, generation, returning: true } };
  }
  if (/expired/i.test(message)) {
    return failure('invite-expired', 'That invite code has expired. Ask the owner for a new one.');
  }
  if (/invalid invite code/i.test(message)) {
    return failure('invite-invalid', 'That invite code is not valid.');
  }
  return failure('server-error', `Could not redeem the invite (HTTP ${redeemResponse.status}).`);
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
  if (refreshed === undefined) {
    return failure('server-error', 'The sync service returned an unexpected token response.');
  }
  return { ok: true, value: refreshed };
}

/** Refreshes when the access token is within two minutes of expiry. */
export async function ensureFreshAuthSession(
  config: SupabaseAuthConfig,
  session: SyncAuthSession,
): Promise<AuthResult<SyncAuthSession>> {
  const now = (config.now ?? Date.now)();
  if (session.expiresAt - now > 120_000) return { ok: true, value: session };
  return refreshAuthSession(config, session);
}

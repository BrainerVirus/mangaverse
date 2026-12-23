/**
 * Per-session device access over the restricted sync RPCs (Astra S5).
 *
 * Registration/heartbeat, listing and revocation go through the
 * security-definer RPCs `sync.register_session` / `sync.list_sessions` /
 * `sync.revoke_session`, which derive `(user_id, session_id)` from verified
 * JWT claims server-side. There is deliberately no direct table DML here:
 * `sync.session_access` and `sync.session_revocations` grant the client
 * nothing, and the server stamps every timestamp.
 *
 * What revoke means, honestly: the revoked session is blocked from MangaVerse
 * services — its current token and any refreshed token with the same session
 * id are refused by PostgREST, the RPCs, the refresh broker seam and the
 * gateway. It does not erase downloads on that device, revoke the email
 * inbox, or delete the Supabase Auth session.
 */
import {
  decodeSessionId,
  type AuthFailure,
  type AuthResult,
  type SupabaseAuthConfig,
} from './auth.js';

export interface SyncSessionInfo {
  /** Opaque per-session reference, as issued in the verified JWT claim. */
  readonly sessionRef: string;
  readonly deviceId: string;
  /** User-editable bounded label; null until the user names the device. */
  readonly label: string | null;
  readonly platform: string;
  readonly registeredAt: string;
  readonly lastSeenAt: string;
  readonly status: 'active' | 'revoked';
  readonly revokedAt: string | null;
  /** True for the session making this request. */
  readonly current: boolean;
}

export interface RegisteredSyncSession {
  readonly sessionRef: string;
  readonly deviceId: string;
  readonly serverTime: string;
}

const SESSION_REF_FORMAT = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;

/** Trims and bounds a user-entered device label to the server's 80-char rule. */
export function sanitizeSessionLabel(input: string): string | undefined {
  const label = input.replace(/\s+/g, ' ').trim().slice(0, 80).trim();
  return label.length > 0 ? label : undefined;
}

/**
 * Best-effort platform tag for the bounded server enum. Runs in the browser
 * data owner and in the Electron data host alike; anything unrecognized is
 * `unknown`, never a fingerprint.
 */
export function detectSyncPlatform(): string {
  const nav = (globalThis as { navigator?: { userAgent?: string; platform?: string } }).navigator;
  const proc = (globalThis as { process?: { platform?: string } }).process;
  const source =
    `${nav?.platform ?? ''} ${nav?.userAgent ?? ''} ${proc?.platform ?? ''}`.toLowerCase();
  if (source.includes('iphone') || source.includes('ipad') || source.includes('ipod')) return 'ios';
  if (source.includes('android')) return 'android';
  if (source.includes('win')) return 'windows';
  if (source.includes('mac')) return 'macos';
  if (source.includes('linux')) return 'linux';
  return nav === undefined && proc === undefined ? 'unknown' : 'web';
}

function joinUrl(base: string, path: string): string {
  return `${base.replace(/\/+$/, '')}${path.startsWith('/') ? '' : '/'}${path}`;
}

function failure(code: AuthFailure['code'], message: string): AuthFailure {
  return { ok: false, code, message };
}

/** Calls one session-gated function of the `sync` schema. */
export async function callSyncRpc<T>(
  config: SupabaseAuthConfig,
  accessToken: string,
  fn: string,
  body: Record<string, unknown>,
  signal?: AbortSignal,
): Promise<AuthResult<T>> {
  if (decodeSessionId(accessToken) === undefined) {
    return failure(
      'server-error',
      'This sign-in has no stable session identifier, so per-session device access is unavailable. Sign in again.',
    );
  }
  const fetchImpl = config.fetchImpl ?? fetch;
  const response = await fetchImpl(joinUrl(config.url, `/rest/v1/rpc/${fn}`), {
    cache: 'no-store',
    credentials: 'omit',
    redirect: 'error',
    method: 'POST',
    headers: {
      apikey: config.anonKey,
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
      'Accept-Profile': 'sync',
      'Content-Profile': 'sync',
    },
    body: JSON.stringify(body),
    ...(signal === undefined ? {} : { signal }),
  }).catch(() => undefined);
  if (response === undefined) {
    return failure('unreachable', 'Could not reach the sync service. Check your connection.');
  }
  if (!response.ok) {
    const errorBody: unknown = await response.json().catch(() => null);
    const message =
      errorBody !== null &&
      typeof errorBody === 'object' &&
      'message' in errorBody &&
      typeof errorBody.message === 'string'
        ? errorBody.message
        : '';
    if (message.includes('session revoked')) {
      return failure('session-expired', 'This sync session was revoked. Sign in again.');
    }
    if (message.includes('session device mismatch')) {
      return failure(
        'server-error',
        'This sign-in is registered to a different device. Sign in again on the original device.',
      );
    }
    if (
      message.includes('session claim unavailable') ||
      message.includes('session not registered')
    ) {
      return failure(
        'server-error',
        'This sign-in could not be registered for device access. Sign in again.',
      );
    }
    return failure('server-error', `Sync session request failed (HTTP ${response.status}).`);
  }
  const parsed: unknown = await response.json().catch(() => null);
  return { ok: true, value: parsed as T };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function toSessionInfo(value: unknown): SyncSessionInfo | undefined {
  if (!isRecord(value)) return undefined;
  const {
    session_ref,
    device_id,
    label,
    platform,
    registered_at,
    last_seen_at,
    status,
    revoked_at,
    current,
  } = value;
  if (
    typeof session_ref !== 'string' ||
    typeof device_id !== 'string' ||
    typeof registered_at !== 'string' ||
    typeof last_seen_at !== 'string' ||
    (status !== 'active' && status !== 'revoked')
  ) {
    return undefined;
  }
  return {
    sessionRef: session_ref,
    deviceId: device_id,
    label: typeof label === 'string' ? label : null,
    platform: typeof platform === 'string' ? platform : 'unknown',
    registeredAt: registered_at,
    lastSeenAt: last_seen_at,
    status,
    revokedAt: typeof revoked_at === 'string' ? revoked_at : null,
    current: current === true,
  };
}

/**
 * Registers (or heartbeats) the caller's session bound to `deviceId`.
 * A null label keeps the previously registered label; `platform` must be one
 * of the server's bounded tags (see `detectSyncPlatform`).
 */
export async function registerSyncSession(
  config: SupabaseAuthConfig,
  accessToken: string,
  input: { readonly deviceId: string; readonly label?: string | null; readonly platform: string },
): Promise<AuthResult<RegisteredSyncSession>> {
  const result = await callSyncRpc<Record<string, unknown>>(
    config,
    accessToken,
    'register_session',
    {
      p_device_id: input.deviceId,
      p_label: input.label ?? null,
      p_platform: input.platform,
    },
  );
  if (!result.ok) return result;
  const body = result.value;
  if (
    typeof body?.session_ref !== 'string' ||
    typeof body?.device_id !== 'string' ||
    typeof body?.server_time !== 'string'
  ) {
    return failure('server-error', 'The sync service returned an unexpected session response.');
  }
  return {
    ok: true,
    value: { sessionRef: body.session_ref, deviceId: body.device_id, serverTime: body.server_time },
  };
}

/** Lists this account's sessions. Other accounts' rows are never returned. */
export async function listSyncSessions(
  config: SupabaseAuthConfig,
  accessToken: string,
): Promise<AuthResult<readonly SyncSessionInfo[]>> {
  const result = await callSyncRpc<Record<string, unknown>>(
    config,
    accessToken,
    'list_sessions',
    {},
  );
  if (!result.ok) return result;
  const rows = result.value?.sessions;
  if (!Array.isArray(rows)) {
    return failure('server-error', 'The sync service returned an unexpected session list.');
  }
  const sessions = rows
    .map(toSessionInfo)
    .filter((session): session is SyncSessionInfo => session !== undefined);
  return { ok: true, value: sessions };
}

/**
 * Revokes one of this account's sessions by opaque reference. Idempotent
 * server-side; revoking the caller's own session signs this device out (the
 * caller decides how to surface that).
 */
export async function revokeSyncSession(
  config: SupabaseAuthConfig,
  accessToken: string,
  sessionRef: string,
): Promise<AuthResult<{ readonly sessionRef: string; readonly revokedAt: string | null }>> {
  if (!SESSION_REF_FORMAT.test(sessionRef)) {
    return failure('server-error', 'That session reference is not valid.');
  }
  const result = await callSyncRpc<Record<string, unknown>>(config, accessToken, 'revoke_session', {
    p_session_id: sessionRef,
  });
  if (!result.ok) return result;
  const body = result.value;
  if (typeof body?.session_ref !== 'string') {
    return failure('server-error', 'The sync service returned an unexpected session response.');
  }
  return {
    ok: true,
    value: {
      sessionRef: body.session_ref,
      revokedAt: typeof body.revoked_at === 'string' ? body.revoked_at : null,
    },
  };
}

/**
 * The session seam the web gateway reads (#504), and the sync service config that
 * backs it. Kept beside `gateway-access.test.ts` so the token path, the
 * concurrent-rotation rule and the typed outcomes it reports live in one place.
 *
 * Two rules this module exists to enforce:
 * - A refresh that lost a race to another tab (or another sql.js operation) must
 *   answer with the rotated session of the *same* account, never `signed-out`.
 *   Reporting signed-out stranded Discover on the direct path while the device
 *   was still signed in (owner log, 2026-12-11).
 * - A refused refresh is a typed `session-expired` outcome, distinct from a
 *   device that was never signed in, so a UI can prompt without guessing from a
 *   message string. No token, code or email ever reaches the outcome text.
 */
import type { AppDrizzleDb } from '../adapter.js';
import { readAuthSession, persistSession, sessionStore } from './account.js';
import {
  ensureFreshAuthSession,
  refreshAuthSession,
  TOKEN_REFRESH_MARGIN_MS,
  type AuthResult,
  type SupabaseAuthConfig,
  type SyncAuthSession,
} from './auth.js';
import { getSyncSession } from './local-state.js';

/** Public Supabase values plus test seams. Never contains a token. */
export interface SyncServiceConfig {
  readonly url: string;
  readonly anonKey: string;
  /** Injectable for tests; defaults to the global `fetch` in whichever process runs. */
  readonly fetchImpl?: typeof fetch;
  /** Injectable clock for tests. */
  readonly now?: () => number;
}

export interface SyncServiceEnv {
  readonly SUPABASE_URL?: string | undefined;
  readonly SUPABASE_ANON_KEY?: string | undefined;
}

const HTTP_URL = /^https?:\/\/[^\s/]+(\/[^\s]*)?$/i;

/** Builds the service config from an env map, or `null` when it is not configured. */
export function resolveSyncServiceConfig(env: SyncServiceEnv): SyncServiceConfig | null {
  const url = env.SUPABASE_URL?.trim() ?? '';
  const anonKey = env.SUPABASE_ANON_KEY?.trim() ?? '';
  if (url.length === 0 || anonKey.length === 0) return null;
  if (!HTTP_URL.test(url)) return null;
  return { url: url.replace(/\/+$/, ''), anonKey };
}

/**
 * The host's own config, set once when the data host starts. A renderer call may pass
 * `null` instead of a config; the operation then uses this. The host owns the URL so the
 * renderer cannot point the host's network at an arbitrary target.
 */
let hostService: SyncServiceConfig | null = null;

export function configureSyncService(config: SyncServiceConfig | null): void {
  hostService = config;
}

export function getSyncServiceConfig(): SyncServiceConfig | null {
  return hostService;
}

export function effectiveConfig(config: SyncServiceConfig | null): SyncServiceConfig | null {
  // The host's own URL wins so a renderer cannot point the host's network at an arbitrary
  // target. Both browser owners pin the public build-time config at open.
  return hostService ?? config;
}

/** The auth-service view of a service config; never carries a token. */
export function authConfig(config: SyncServiceConfig): SupabaseAuthConfig {
  return {
    url: config.url,
    anonKey: config.anonKey,
    ...(config.fetchImpl === undefined ? {} : { fetchImpl: config.fetchImpl }),
    ...(config.now === undefined ? {} : { now: config.now }),
  };
}

/**
 * Refreshes in flight, scoped to the database that persists each rotated session.
 * A sync pass and gateway lookup spending the same token must share one refresh.
 */
const refreshes = new WeakMap<
  AppDrizzleDb,
  { readonly session: SyncAuthSession; readonly result: Promise<AuthResult<SyncAuthSession>> }
>();

/**
 * The stored session, refreshed first when it is near expiry. A rotated session is
 * persisted before any waiter resumes, so a later reader never sees the spent token.
 */
export function freshAuthSession(
  db: AppDrizzleDb,
  service: SyncServiceConfig,
  auth: SyncAuthSession,
  now: number,
  force = false,
): Promise<AuthResult<SyncAuthSession>> {
  const inFlight = refreshes.get(db);
  if (inFlight?.session === auth) return inFlight.result;
  const store = sessionStore(db);
  const attempt =
    store?.refresh &&
    (force || auth.expiresAt - (service.now ?? Date.now)() <= TOKEN_REFRESH_MARGIN_MS)
      ? store.refresh(auth)
      : force
        ? refreshAuthSession(authConfig(service), auth)
        : ensureFreshAuthSession(authConfig(service), auth);
  const refresh = attempt
    .then(async (fresh): Promise<AuthResult<SyncAuthSession>> => {
      const current = readAuthSession(db);
      // Local sql.js operations can interleave. Never reinstate a signed-out
      // session or overwrite another account's sign-in with this one's answer.
      if (current === undefined || current.userId !== auth.userId || (store && current !== auth)) {
        return { ok: false, code: 'unreachable', message: 'The sync session changed. Try again.' };
      }
      if (current.refreshToken !== auth.refreshToken) {
        // Same account, newer session: another tab, or a sync pass on the other
        // backend, spent this token first and already stored the rotated session.
        // Answer with it instead of reporting the session gone (#504 round 2).
        return { ok: true, value: current };
      }
      if (!fresh.ok) return fresh;
      if (fresh.value === auth) return { ok: true, value: current };
      const rotated = { ...fresh.value, uploadLocalData: current.uploadLocalData };
      if (rotated.userId !== auth.userId || !(await persistSession(db, rotated, now))) {
        return { ok: false, code: 'unreachable', message: 'The sync session changed. Try again.' };
      }
      const committed = readAuthSession(db);
      if (
        !committed ||
        committed.accessToken !== rotated.accessToken ||
        committed.userId !== auth.userId
      ) {
        return { ok: false, code: 'unreachable', message: 'The sync session changed. Try again.' };
      }
      return { ok: true, value: committed };
    })
    .finally(() => {
      if (refreshes.get(db)?.result === refresh) refreshes.delete(db);
    });
  refreshes.set(db, { session: auth, result: refresh });
  return refresh;
}

/**
 * What one gateway token lookup found, typed so a caller can tell the reasons
 * apart instead of reading a message:
 * - `token`: a usable access token (a rotation it lost returns the winner's).
 * - `signed-out`: no session on this device.
 * - `session-expired`: a session exists but its refresh was refused or the stored
 *   token is already past expiry — a UI should offer sign-in, not "try again".
 * - `unavailable`: unconfigured, or the refresh failed for a reason worth retrying
 *   (offline, rate limit, server error); the session itself is untouched.
 */
export type GatewayAccessOutcome =
  | { readonly kind: 'token'; readonly accessToken: string }
  | { readonly kind: 'signed-out' }
  | { readonly kind: 'session-expired'; readonly message: string }
  | { readonly kind: 'unavailable'; readonly message: string };

/**
 * The one token-bearing answer the gateway seam may receive (#504): the current
 * access token, refreshed first when near expiry, the rotated session persisted
 * here. A refused refresh never signs the user out here: the next sync pass owns
 * that decision; this reports it typed so the caller can tell it from signed-out.
 * The native host denies delivery at the procedure boundary.
 */
export async function readGatewaySession(
  db: AppDrizzleDb,
  config: SyncServiceConfig | null,
  now = Date.now(),
): Promise<GatewayAccessOutcome> {
  const service = effectiveConfig(config);
  if (service === null) {
    return { kind: 'unavailable', message: 'Sync is not configured in this build.' };
  }
  const auth = readAuthSession(db);
  if (auth === undefined || getSyncSession(db) === undefined) return { kind: 'signed-out' };
  const fresh = await freshAuthSession(db, service, auth, now);
  if (!fresh.ok) {
    return fresh.code === 'session-expired'
      ? { kind: 'session-expired', message: fresh.message }
      : { kind: 'unavailable', message: fresh.message };
  }
  if (fresh.value.expiresAt <= (service.now ?? Date.now)()) {
    return { kind: 'session-expired', message: 'Your sync session expired. Sign in again.' };
  }
  return { kind: 'token', accessToken: fresh.value.accessToken };
}

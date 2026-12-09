/**
 * Sync account lifecycle for either process (#459). These are the operations the web
 * feature used to own directly; moving them into `@app/db` lets the same code run on the
 * renderer's sql.js database and inside the Electron data host, where the repositories
 * already enqueue outbox rows. Tokens stay in `sync_state` (or, between a start and its
 * confirmation, in this module's memory) and never travel to a renderer on Electron.
 */
import type { AppDrizzleDb } from '../adapter.js';
import {
  clearAccountSyncData,
  clearAuthSession,
  countPendingOutbox,
  getOrCreateDeviceId,
  readAuthSession,
  readKnownAccount,
  writeAuthSession,
  writeKnownAccount,
} from './account.js';
import {
  ensureFreshAuthSession,
  refreshAuthSession,
  requestSignInCode,
  verifySignInCode,
  type AuthResult,
  type SyncAuthSession,
} from './auth.js';
import { createSyncEngine } from './engine.js';
import {
  clearSyncSession,
  getSyncSession,
  readSyncState,
  setSyncSession,
  writeSyncState,
} from './local-state.js';
import { enqueueLocalSnapshot, summarizeLocalSyncData, type SyncLocalCounts } from './snapshot.js';
import { createSupabaseSyncTransport, SyncRequestError } from './transport.js';
import type { SyncSession, SyncStopReason } from './types.js';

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

function effectiveConfig(config: SyncServiceConfig | null): SyncServiceConfig | null {
  // The host's own URL wins so a renderer cannot point the host's network at an arbitrary
  // target. On web (sql.js or the browser Worker host) no host config is set, so the
  // renderer's public build-time config is used.
  return hostService ?? config;
}

/** The signed-in state a Settings page renders. */
export interface SyncOverview {
  readonly configured: boolean;
  readonly available: boolean;
  readonly signedIn: boolean;
  readonly email: string | null;
  readonly lastSyncedAt: string | null;
  readonly pending: number;
  /** True when another device deleted the account's sync data (spec lifecycle). */
  readonly generationStopped: boolean;
  readonly uploadLocalData: boolean;
}

export const EMPTY_SYNC_OVERVIEW: SyncOverview = {
  configured: false,
  available: false,
  signedIn: false,
  email: null,
  lastSyncedAt: null,
  pending: 0,
  generationStopped: false,
  uploadLocalData: true,
};

export type SyncRunOutcome =
  | {
      readonly kind: 'synced';
      readonly pushed: number;
      readonly pulled: number;
      readonly pending: number;
    }
  | { readonly kind: 'stopped'; readonly reason: SyncStopReason; readonly pending: number }
  | { readonly kind: 'signed-out'; readonly message: string }
  | { readonly kind: 'failed'; readonly message: string };

export type SyncSignInMode = 'first' | 'second-account' | 'same-account';

/** A completed auth step waiting for the preview/second-account choice. Never persisted. */
export interface SyncPendingSignIn {
  readonly mode: SyncSignInMode;
  readonly email: string;
  readonly generation: number;
  readonly previousEmail: string | null;
  readonly previousAccountId: string | null;
  readonly counts: SyncLocalCounts;
}

export type SyncStartSignInResult =
  | { readonly kind: 'ready'; readonly pending: SyncPendingSignIn }
  | { readonly kind: 'error'; readonly message: string };

/**
 * The answer to "send me a code". `sent` covers both a provisioned and an unknown email:
 * the UI cannot tell them apart, which is the point (anti-enumeration).
 */
export type SyncRequestCodeResult =
  | { readonly kind: 'sent' }
  | { readonly kind: 'error'; readonly message: string };

export type SyncSignInChoice = 'upload' | 'keep' | 'remove-previous';

export type SyncSignInResult =
  | { readonly kind: 'signed-in'; readonly sync: SyncRunOutcome }
  | { readonly kind: 'error'; readonly message: string };

export type SyncDeleteOutcome =
  | { readonly kind: 'deleted'; readonly generation: number }
  | { readonly kind: 'error'; readonly message: string };

interface PendingSignInState {
  readonly auth: SyncAuthSession;
  readonly generation: number;
  readonly mode: SyncSignInMode;
  readonly previousEmail: string | null;
  readonly previousAccountId: string | null;
}

/**
 * The authenticated session between `beginSignIn` and `completeSignIn`. It lives only in
 * memory, as before: a host restart between the two steps loses it and the user signs in
 * again. On Electron this is host memory, so the token never reaches the renderer.
 */
let pendingSignIn: PendingSignInState | null = null;

function authConfig(config: SyncServiceConfig) {
  return {
    url: config.url,
    anonKey: config.anonKey,
    ...(config.fetchImpl === undefined ? {} : { fetchImpl: config.fetchImpl }),
    ...(config.now === undefined ? {} : { now: config.now }),
  };
}

function restCredentials(config: SyncServiceConfig, auth: SyncAuthSession, session: SyncSession) {
  return {
    restUrl: `${config.url.replace(/\/+$/, '')}/rest/v1`,
    anonKey: config.anonKey,
    accessToken: auth.accessToken,
    ...(config.fetchImpl === undefined ? {} : { fetchImpl: config.fetchImpl }),
    accountId: session.accountId,
    deviceId: session.deviceId,
    generation: session.expectedGeneration,
  };
}

/**
 * Refreshes in flight, scoped to the database that persists each rotated session.
 * A sync pass and gateway lookup spending the same token must share one refresh.
 */
const refreshes = new WeakMap<
  AppDrizzleDb,
  { readonly token: string; readonly result: Promise<AuthResult<SyncAuthSession>> }
>();

/**
 * The stored session, refreshed first when it is near expiry. A rotated session is
 * persisted before any waiter resumes, so a later reader never sees the spent token.
 */
function freshAuthSession(
  db: AppDrizzleDb,
  service: SyncServiceConfig,
  auth: SyncAuthSession,
  now: number,
  force = false,
): Promise<AuthResult<SyncAuthSession>> {
  const inFlight = refreshes.get(db);
  if (inFlight?.token === auth.refreshToken) return inFlight.result;
  const attempt = force
    ? refreshAuthSession(authConfig(service), auth)
    : ensureFreshAuthSession(authConfig(service), auth);
  const refresh = attempt
    .then((fresh): AuthResult<SyncAuthSession> => {
      const current = readAuthSession(db);
      // Local sql.js operations can interleave. Never reinstate a signed-out
      // session, overwrite another sign-in, or expire its credentials.
      if (current?.refreshToken !== auth.refreshToken || current.userId !== auth.userId) {
        return { ok: false, code: 'unreachable', message: 'The sync session changed. Try again.' };
      }
      if (!fresh.ok) return fresh;
      if (fresh.value === auth) return { ok: true, value: current };
      const rotated = { ...fresh.value, uploadLocalData: current.uploadLocalData };
      writeAuthSession(db, rotated, now);
      return { ok: true, value: rotated };
    })
    .finally(() => {
      if (refreshes.get(db)?.result === refresh) refreshes.delete(db);
    });
  refreshes.set(db, { token: auth.refreshToken, result: refresh });
  return refresh;
}

/**
 * The one token-bearing answer a caller may receive (#504): the current access token for
 * the web gateway, refreshed first when near expiry, the rotated session persisted here.
 * Signed out, unconfigured or a refused refresh answer `null`, and the caller stays on
 * the direct path. A refused refresh never signs the user out here: the next sync pass
 * owns that decision and the message the user sees. The native host denies delivery at
 * the procedure boundary.
 */
export async function readGatewayAccess(
  db: AppDrizzleDb,
  config: SyncServiceConfig | null,
  now = Date.now(),
): Promise<{ readonly accessToken: string } | null> {
  const service = effectiveConfig(config);
  if (service === null) return null;
  const auth = readAuthSession(db);
  if (auth === undefined || getSyncSession(db) === undefined) return null;
  const fresh = await freshAuthSession(db, service, auth, now);
  if (!fresh.ok || fresh.value.expiresAt <= (service.now ?? Date.now)()) return null;
  return { accessToken: fresh.value.accessToken };
}

function isUnauthorized(result: unknown): boolean {
  return result instanceof SyncRequestError && result.status === 401;
}

/**
 * Runs one authenticated step and, on a 401, refreshes once and retries it (#500).
 *
 * `ensureFreshAuthSession` refreshes only inside two minutes of expiry, so a long pass
 * can outlive its access token. A 401 then says the access token is stale, not that the
 * session is gone: signing out would force a new emailed code, and the hosted project
 * sends two auth emails an hour in total. The session ends only when the refresh is
 * refused or the server rejects the freshly issued token as well.
 */
async function withAuthRetry<T>(
  db: AppDrizzleDb,
  service: SyncServiceConfig,
  auth: SyncAuthSession,
  now: number,
  step: (auth: SyncAuthSession) => Promise<T>,
): Promise<
  | { readonly kind: 'done'; readonly value: T | Error }
  | { readonly kind: 'expired' }
  | { readonly kind: 'failed'; readonly message: string }
> {
  const first = await step(auth).catch((error: unknown) => toError(error));
  if (!isUnauthorized(first)) return { kind: 'done', value: first };
  const renewed = await freshAuthSession(db, service, auth, now, true);
  if (!renewed.ok) {
    return renewed.code === 'session-expired'
      ? { kind: 'expired' }
      : { kind: 'failed', message: renewed.message };
  }
  const second = await step(renewed.value).catch((error: unknown) => toError(error));
  if (isUnauthorized(second)) return { kind: 'expired' };
  return { kind: 'done', value: second };
}

function toError(error: unknown): Error {
  return error instanceof Error ? error : new Error(String(error));
}

function expireSession(db: AppDrizzleDb): SyncRunOutcome {
  clearAuthSession(db);
  clearSyncSession(db);
  return { kind: 'signed-out', message: 'Your sync session expired. Sign in again.' };
}

export function readSyncOverview(db: AppDrizzleDb, configured: boolean): SyncOverview {
  const auth = readAuthSession(db);
  const session = getSyncSession(db);
  if (auth === undefined || session === undefined) {
    return { ...EMPTY_SYNC_OVERVIEW, configured, available: true };
  }
  const state = readSyncState(db, session.accountId);
  return {
    configured,
    available: true,
    signedIn: true,
    email: auth.email,
    lastSyncedAt: state.lastSyncedAt,
    pending: countPendingOutbox(db, session.accountId),
    generationStopped: state.generation > session.expectedGeneration,
    uploadLocalData: auth.uploadLocalData,
  };
}

/**
 * Asks Supabase to email a one-time code. The caller may be an unknown address; the
 * operation still answers `sent` so the UI never reveals whether an account exists.
 * No account or session is created here (`create_user: false`).
 */
export async function requestSyncSignInCode(
  db: AppDrizzleDb,
  config: SyncServiceConfig | null,
  input: { readonly email: string },
): Promise<SyncRequestCodeResult> {
  // `db` is unused, but keeping it first makes this a host-routed procedure like its siblings.
  // oxlint-disable-next-line typescript/no-meaningless-void-operator -- the db first parameter is what routes this call into the Electron data host; the request itself needs no database state
  void db;
  const service = effectiveConfig(config);
  if (service === null) {
    return { kind: 'error', message: 'Sync is not configured in this build.' };
  }
  const requested = await requestSignInCode(authConfig(service), input);
  if (!requested.ok) return { kind: 'error', message: requested.message };
  return { kind: 'sent' };
}

/**
 * Verifies the emailed one-time code, then describes what signing in would do. Nothing is
 * persisted until the user confirms the preview; the token waits in this module's memory.
 */
export async function beginSyncSignIn(
  db: AppDrizzleDb,
  config: SyncServiceConfig | null,
  input: { readonly email: string; readonly code: string },
): Promise<SyncStartSignInResult> {
  const service = effectiveConfig(config);
  pendingSignIn = null;
  if (service === null) {
    return { kind: 'error', message: 'Sync is not configured in this build.' };
  }
  const signed = await verifySignInCode(authConfig(service), input);
  if (!signed.ok) return { kind: 'error', message: signed.message };

  const known = readKnownAccount(db);
  const mode: SyncSignInMode =
    known === undefined
      ? 'first'
      : known.accountId === signed.value.session.userId
        ? 'same-account'
        : 'second-account';

  pendingSignIn = {
    auth: signed.value.session,
    generation: signed.value.generation,
    mode,
    previousEmail: known?.email ?? null,
    previousAccountId: known?.accountId ?? null,
  };

  return {
    kind: 'ready',
    pending: {
      mode,
      email: signed.value.session.email,
      generation: signed.value.generation,
      previousEmail: known?.email ?? null,
      previousAccountId: known?.accountId ?? null,
      counts: summarizeLocalSyncData(db),
    },
  };
}

/**
 * Persists the chosen account. Upload seeds the local library into the outbox first, so
 * the user's preview is exactly what leaves the device; keep stores the session with the
 * flag off and never enqueues local rows.
 */
export async function completeSyncSignIn(
  db: AppDrizzleDb,
  config: SyncServiceConfig | null,
  choice: SyncSignInChoice,
  now = Date.now(),
): Promise<SyncSignInResult> {
  const pending = pendingSignIn;
  pendingSignIn = null;
  if (pending === null) {
    return { kind: 'error', message: 'That sign-in expired. Request a new code and try again.' };
  }

  if (choice === 'remove-previous' && pending.previousAccountId !== null) {
    clearAccountSyncData(db, pending.previousAccountId);
  }

  const upload = choice === 'upload';
  const deviceId = getOrCreateDeviceId(db);
  writeAuthSession(db, { ...pending.auth, uploadLocalData: upload }, now);
  const session = {
    accountId: pending.auth.userId,
    deviceId,
    expectedGeneration: pending.generation,
  };
  setSyncSession(db, session, now);
  writeKnownAccount(
    db,
    { accountId: pending.auth.userId, email: pending.auth.email, deviceId },
    now,
  );
  if (upload) enqueueLocalSnapshot(db, session, now);

  return { kind: 'signed-in', sync: await runSyncPass(db, config, now) };
}

/**
 * One sync pass for the signed-in account. Refreshes a near-expiry token first; a rejected
 * refresh or a 401 from the transport signs the session out without touching local data.
 */
export async function runSyncPass(
  db: AppDrizzleDb,
  config: SyncServiceConfig | null,
  now = Date.now(),
): Promise<SyncRunOutcome> {
  const service = effectiveConfig(config);
  if (service === null) return { kind: 'failed', message: 'Sync is not configured in this build.' };
  const auth = readAuthSession(db);
  const session = getSyncSession(db);
  if (auth === undefined || session === undefined) {
    return { kind: 'signed-out', message: 'Not signed in.' };
  }

  const fresh = await freshAuthSession(db, service, auth, now);
  if (!fresh.ok) {
    if (fresh.code === 'session-expired') return expireSession(db);
    return { kind: 'failed', message: fresh.message };
  }

  const attempt = await withAuthRetry(db, service, fresh.value, now, (current) =>
    createSyncEngine({
      db,
      transport: createSupabaseSyncTransport(restCredentials(service, current, session)),
      session: {
        accountId: session.accountId,
        deviceId: session.deviceId,
        expectedGeneration: session.expectedGeneration,
      },
    }).syncNow(),
  );
  if (attempt.kind === 'expired') return expireSession(db);
  if (attempt.kind === 'failed') return { kind: 'failed', message: attempt.message };
  const result = attempt.value;
  if (result instanceof Error) return { kind: 'failed', message: result.message };

  const outcome = result;
  const pending = countPendingOutbox(db, session.accountId);
  if (outcome.stopped !== undefined) return { kind: 'stopped', reason: outcome.stopped, pending };
  writeSyncState(db, session.accountId, { lastSyncedAt: new Date(now).toISOString() }, now);
  return { kind: 'synced', pushed: outcome.pushed, pulled: outcome.pulled, pending };
}

/** Deletes the server copy, clears this device's outbox and accepts the new generation. */
export async function deleteSyncData(
  db: AppDrizzleDb,
  config: SyncServiceConfig | null,
  now = Date.now(),
): Promise<SyncDeleteOutcome> {
  const service = effectiveConfig(config);
  if (service === null) return { kind: 'error', message: 'Sync is not configured in this build.' };
  const auth = readAuthSession(db);
  const session = getSyncSession(db);
  if (auth === undefined || session === undefined) {
    return { kind: 'error', message: 'Sign in first.' };
  }
  const fresh = await freshAuthSession(db, service, auth, now);
  if (!fresh.ok) {
    if (fresh.code === 'session-expired') expireSession(db);
    return { kind: 'error', message: fresh.message };
  }
  if (fresh.value.accessToken !== auth.accessToken) writeAuthSession(db, fresh.value, now);
  const attempt = await withAuthRetry(db, service, fresh.value, now, (current) =>
    createSyncEngine({
      db,
      transport: createSupabaseSyncTransport(restCredentials(service, current, session)),
      session: {
        accountId: session.accountId,
        deviceId: session.deviceId,
        expectedGeneration: session.expectedGeneration,
      },
    }).deleteMyData(),
  );
  if (attempt.kind === 'expired') {
    expireSession(db);
    return { kind: 'error', message: 'Your sync session expired. Sign in again.' };
  }
  if (attempt.kind === 'failed') return { kind: 'error', message: attempt.message };
  const result = attempt.value;
  if (result instanceof Error) return { kind: 'error', message: result.message };
  const generation = result;
  setSyncSession(db, { ...session, expectedGeneration: generation }, now);
  return { kind: 'deleted', generation };
}

/**
 * Signing out keeps the library and this account's outbox rows; it only drops the tokens
 * and the active session, so a later sign-in as the same account resumes where it stopped.
 */
export function signOutSync(db: AppDrizzleDb): void {
  pendingSignIn = null;
  clearAuthSession(db);
  clearSyncSession(db);
}

/**
 * The separate local-removal action: clears this device's pending changes and sync
 * history for the account, then forgets the session. Library rows stay because they are
 * device data, not account rows.
 */
export function removeLocalSyncData(db: AppDrizzleDb): void {
  pendingSignIn = null;
  const accountId = getSyncSession(db)?.accountId ?? readKnownAccount(db)?.accountId;
  if (accountId !== undefined) clearAccountSyncData(db, accountId);
  clearAuthSession(db);
  clearSyncSession(db);
}

/**
 * Explicit recovery after another device deleted the account's sync data (generation
 * mismatch). Uploading again is the user's choice, never automatic (spec S9/lifecycle).
 */
export async function restoreSyncAfterGenerationStop(
  db: AppDrizzleDb,
  config: SyncServiceConfig | null,
  now = Date.now(),
): Promise<SyncRunOutcome> {
  const service = effectiveConfig(config);
  if (service === null) return { kind: 'failed', message: 'Sync is not configured in this build.' };
  const auth = readAuthSession(db);
  const session = getSyncSession(db);
  if (auth === undefined || session === undefined) {
    return { kind: 'signed-out', message: 'Not signed in.' };
  }
  const state = readSyncState(db, session.accountId);
  const accepted = { ...session, expectedGeneration: state.generation };
  setSyncSession(db, accepted, now);
  // The button promises to send this device's library again, so it does regardless of
  // the earlier keep-local choice; this is the explicit restore the lifecycle requires.
  writeAuthSession(db, { ...auth, uploadLocalData: true }, now);
  enqueueLocalSnapshot(db, accepted, now);
  return runSyncPass(db, config, now);
}

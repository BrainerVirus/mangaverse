/**
 * Sync account lifecycle for either process (#459). These are the operations the web
 * feature used to own directly; moving them into `@app/db` lets the same code run on the
 * renderer's sql.js database and inside the Electron data host, where the repositories
 * already enqueue outbox rows. Tokens never travel to a renderer on Electron.
 */
import { compareHlc } from '@app/shared';
import type { AppDrizzleDb } from '../adapter.js';
import { stayInQueue, type OffQueue } from '../host/serial-queue.js';
import {
  clearAccountSyncData,
  forgetSession,
  countPendingOutbox,
  newestPendingEdit,
  getOrCreateDeviceId,
  readAuthSession,
  readKnownAccount,
  readSessionLabel,
  persistSession,
  sessionStore,
  writeKnownAccount,
  writeSessionLabel,
} from './account.js';
import {
  requestSignInCode,
  verifySignInCode,
  type AuthFailureCode,
  type AuthResult,
  type SignedInAuth,
  type SignInProof,
  type SyncAuthSession,
} from './auth.js';
import {
  detectSyncPlatform,
  listSyncSessions as listRemoteSyncSessions,
  registerSyncSession,
  revokeSyncSession as revokeRemoteSyncSession,
  sanitizeSessionLabel,
  type SyncSessionInfo as RemoteSyncSession,
} from './session-access.js';

import { createSyncEngine } from './engine.js';
import {
  authConfig,
  effectiveConfig,
  freshAuthSession,
  readGatewaySession,
  type SyncServiceConfig,
} from './gateway-access.js';
import { getSyncSession, readSyncState, setSyncSession, writeSyncState } from './local-state.js';
import { passNetwork, retryAfterMs, withDeadline } from './pass-network.js';
import { clearLocalOnboardingRow, ensureAccountOnboardingTransferred } from './onboarding.js';
import { enqueueLocalSnapshot, summarizeLocalSyncData, type SyncLocalCounts } from './snapshot.js';
import {
  cancelStartOverAccountKey,
  changeAccountKey,
  clearCachedKeyState,
  createTransferCode,
  isKeyRefusal,
  noteKeyRefused,
  openAccountKey,
  openAccountStore,
  openAccountWithTransferCode,
  readAccountKeyOverview,
  readCachedUnsupportedKeyOverview,
  revokeTransferCode,
  setUpAccountKey,
  startOverAccountKey,
  type CancelStartOverResult,
  type ChangeKeyResult,
  type CreateTransferCodeResult,
  type OpenKeyResult,
  type OpenTransferKeyResult,
  type RevokeTransferCodeResult,
  type SetUpKeyResult,
  type StartOverKeyResult,
  type SyncKeyOverview,
  type SyncWaitingCopy,
} from './sealed/encrypted-account.js';
import { forgetKey } from './sealed/key-store.js';
import { SyncRequestError, SyncStorageFullError, SyncUpdateNeededError } from './transport.js';
import type { DeviceName, SyncRunResult, SyncSession, SyncStopReason } from './types.js';

// The gateway/session seam and the service config live in `gateway-access.ts`; they are
// re-exported here because `@app/db`'s sync index publishes them from this module.
export {
  configureSyncService,
  getSyncServiceConfig,
  resolveSyncServiceConfig,
  type SyncServiceConfig,
  type SyncServiceEnv,
} from './gateway-access.js';

/** The signed-in state a Settings page renders. */
export interface SyncOverview {
  readonly configured: boolean;
  readonly available: boolean;
  readonly signedIn: boolean;
  /** Current account, used only to scope a local recovery hand-off. */
  readonly accountId: string | null;
  /**
   * The account this device last signed in with, kept across sign-out like
   * `known-account`; null on a profile that never signed in. Used only to scope a
   * local reading-route hand-off after an expiry (spec §S6).
   */
  readonly lastAccountId: string | null;
  readonly email: string | null;
  readonly lastSyncedAt: string | null;
  readonly pending: number;
  /** An edit is waiting that no push has covered yet; `pending` also counts refused ones. */
  readonly hasUnsentEdits: boolean;
  /** True when another device deleted the account's sync data (spec lifecycle). */
  readonly generationStopped: boolean;
  /** The account's data is encrypted and this device cannot open it yet; reading goes on. */
  readonly keyNeeded: boolean;
  /** Brand-new account on an encrypted-capable server awaiting its required first key setup. */
  readonly keySetupNeeded: boolean;
  /** Only the person's devices can read what syncs. */
  readonly encrypted: boolean;
  readonly uploadLocalData: boolean;
}

export const EMPTY_SYNC_OVERVIEW: SyncOverview = {
  configured: false,
  available: false,
  signedIn: false,
  accountId: null,
  lastAccountId: null,
  email: null,
  lastSyncedAt: null,
  pending: 0,
  hasUnsentEdits: false,
  generationStopped: false,
  keyNeeded: false,
  keySetupNeeded: false,
  encrypted: false,
  uploadLocalData: true,
};

/**
 * Why a session ended, so a UI can branch on the typed reason instead of the message
 * (`session-expired` should offer sign-in; `signed-out` was never signed in on this
 * device). Kept beside `kind: 'signed-out'` so existing `kind` switches stay valid.
 */
type SyncSessionEnd = 'signed-out' | 'session-expired';

export type SyncRunOutcome =
  | {
      readonly kind: 'synced';
      readonly pushed: number;
      readonly pulled: number;
      readonly pending: number;
    }
  | { readonly kind: 'stopped'; readonly reason: SyncStopReason; readonly pending: number }
  | {
      readonly kind: 'signed-out';
      readonly reason: SyncSessionEnd;
      readonly message: string;
    }
  | {
      readonly kind: 'failed';
      readonly code?: 'storage-full' | 'update-needed';
      readonly message: string;
      /** The server asked for this pause; no request is made before it is over. */
      readonly retryAfterMs?: number;
    };

export type SyncSignInMode = 'first' | 'second-account' | 'same-account';

/** A completed auth step waiting for the preview/second-account choice. Never persisted. */
export interface SyncPendingSignIn {
  readonly previewId: string;
  readonly mode: SyncSignInMode;
  readonly email: string;
  readonly generation: number;
  readonly previousEmail: string | null;
  readonly previousAccountId: string | null;
  readonly counts: SyncLocalCounts;
}

export type SyncStartSignInResult =
  | { readonly kind: 'ready'; readonly pending: SyncPendingSignIn }
  | { readonly kind: 'error'; readonly message: string; readonly code?: AuthFailureCode };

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
  readonly previewId: string;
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
const pendingSignIns = new WeakMap<AppDrizzleDb, PendingSignInState>();
const attempts = new WeakMap<AppDrizzleDb, symbol>();

const KEY_NEEDED = 'Open your data on this device first.';
const SESSION_CHANGED = { kind: 'failed', message: 'The sync session changed.' } as const;

async function retirePreview(db: AppDrizzleDb, auth: SyncAuthSession) {
  const store = sessionStore(db);
  if (auth.slot) await store?.cancelPreview?.(auth.slot);
  else await store?.revoke?.(auth);
}

function restCredentials(
  db: AppDrizzleDb,
  config: SyncServiceConfig,
  auth: SyncAuthSession,
  session: SyncSession,
) {
  // Other calls run while a pass waits for the network. After a sign-out, another sign-in or
  // a deletion of the server copy its answers belong to a past state and must not be used.
  const ensureCurrent = () => {
    const current = getSyncSession(db);
    if (
      readAuthSession(db) !== auth ||
      current?.accountId !== session.accountId ||
      current.expectedGeneration !== session.expectedGeneration
    ) {
      throw new Error(SESSION_CHANGED.message);
    }
  };
  const fetchImpl: typeof fetch = async (url, init) => {
    ensureCurrent();
    const response = await (config.fetchImpl ?? fetch)(url, init);
    ensureCurrent();
    return response;
  };
  return {
    restUrl: `${config.url.replace(/\/+$/, '')}/rest/v1`,
    anonKey: config.anonKey,
    accessToken: auth.accessToken,
    fetchImpl,
  };
}

/**
 * The one token-bearing answer a caller may receive (#504), in the legacy shape: the
 * current access token for the web gateway, refreshed first when near expiry, the
 * rotated session persisted here. Every reason it is absent — signed out, unconfigured,
 * a refused refresh — answers `null` and the caller stays on the direct path.
 * `readGatewaySession` is the typed form for a caller that must tell those apart.
 */
export async function readGatewayAccess(
  db: AppDrizzleDb,
  config: SyncServiceConfig | null,
  now = Date.now(),
): Promise<{ readonly accessToken: string } | null> {
  const outcome = await readGatewaySession(db, config, now);
  return outcome.kind === 'token' ? { accessToken: outcome.accessToken } : null;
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
  offQueue: OffQueue = stayInQueue,
): Promise<
  | { readonly kind: 'done'; readonly value: T | Error }
  | { readonly kind: 'expired' }
  | { readonly kind: 'failed'; readonly message: string }
> {
  const first = await step(auth).catch((error: unknown) => toError(error));
  if (readAuthSession(db) !== auth) return SESSION_CHANGED;
  if (!isUnauthorized(first)) return { kind: 'done', value: first };
  const renewed = await freshOffQueue(db, service, auth, now, true, offQueue);
  if (!renewed.ok) {
    return renewed.code === 'session-expired'
      ? { kind: 'expired' }
      : { kind: 'failed', message: renewed.message };
  }
  const second = await step(renewed.value).catch((error: unknown) => toError(error));
  if (readAuthSession(db) !== renewed.value) return SESSION_CHANGED;
  if (isUnauthorized(second)) return { kind: 'expired' };
  return { kind: 'done', value: second };
}

function toError(error: unknown): Error {
  return error instanceof Error ? error : new Error(String(error));
}

async function expireSession(db: AppDrizzleDb): Promise<SyncRunOutcome> {
  await forgetSession(db);
  return {
    kind: 'signed-out',
    reason: 'session-expired',
    message: 'Your sync session expired. Sign in again.',
  };
}

/** How long one registration vouches for its session: a pass sends the next one after this. */
const SESSION_HEARTBEAT_MS = 15 * 60_000;
const sessionHeartbeats = new WeakMap<
  AppDrizzleDb,
  { readonly sessionId: string | undefined; readonly at: number }
>();

type SessionRegistration =
  | { readonly kind: 'skipped' }
  | { readonly kind: 'registered' }
  | { readonly kind: 'revoked' }
  | { readonly kind: 'failed'; readonly message: string };

/**
 * Registers/heartbeats this install's session with the server (S5). Skipped
 * entirely when the token carries no session claim — the registration-phase
 * compatibility case; the server refuses such tokens once its cutover flag
 * requires registration, and no client id is ever substituted. A revoked
 * answer ends the local session; any other failure fails the pass closed
 * rather than syncing under an unverified session.
 */
async function ensureSessionRegistered(
  db: AppDrizzleDb,
  service: SyncServiceConfig,
  auth: SyncAuthSession,
  session: SyncSession,
  now: number,
): Promise<SessionRegistration> {
  if (auth.sessionId === undefined) return { kind: 'skipped' };
  const last = sessionHeartbeats.get(db);
  if (last?.sessionId === auth.sessionId && now - last.at < SESSION_HEARTBEAT_MS) {
    return { kind: 'skipped' };
  }
  const result = await registerSyncSession(authConfig(service), auth.accessToken, {
    deviceId: session.deviceId,
  });
  if (readAuthSession(db) !== auth) return SESSION_CHANGED;
  if (result.ok) {
    sessionHeartbeats.set(db, { sessionId: auth.sessionId, at: now });
    return { kind: 'registered' };
  }
  if (result.code === 'session-expired') return { kind: 'revoked' };
  return { kind: 'failed', message: result.message };
}

export function readSyncOverview(db: AppDrizzleDb, configured: boolean): SyncOverview {
  const auth = readAuthSession(db);
  const session = getSyncSession(db);
  if (auth === undefined || session === undefined) {
    return {
      ...EMPTY_SYNC_OVERVIEW,
      configured,
      available: true,
      lastAccountId: readKnownAccount(db)?.accountId ?? null,
    };
  }
  const state = readSyncState(db, session.accountId);
  const newestEdit = newestPendingEdit(db, session.accountId);
  return {
    configured,
    available: true,
    signedIn: true,
    accountId: session.accountId,
    lastAccountId: session.accountId,
    email: auth.email,
    lastSyncedAt: state.lastSyncedAt,
    pending: countPendingOutbox(db, session.accountId),
    hasUnsentEdits: newestEdit !== null && compareHlc(newestEdit, state.triedHlc ?? '') > 0,
    generationStopped: state.generation > session.expectedGeneration,
    keyNeeded: state.keyNeeded === true,
    keySetupNeeded: state.keySetupNeeded === true,
    encrypted: state.sealed === true,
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

function verifyProof(
  db: AppDrizzleDb,
  service: SyncServiceConfig,
  proof: SignInProof,
): Promise<AuthResult<SignedInAuth>> {
  const brokered = sessionStore(db)?.verify?.(proof);
  if (brokered !== undefined) return brokered;
  if ('code' in proof) return verifySignInCode(authConfig(service), proof);
  // Only the web broker can exchange a link.
  return Promise.resolve({
    ok: false,
    code: 'server-error',
    message: 'Invite links open in the web app.',
  });
}

/**
 * Verifies the code or invite link without activating sync. Access stays in memory; the browser
 * broker can already hold an unconfirmed refresh cookie at this point.
 */
export async function beginSyncSignIn(
  db: AppDrizzleDb,
  config: SyncServiceConfig | null,
  input: SignInProof,
): Promise<SyncStartSignInResult> {
  const service = effectiveConfig(config);
  const previous = pendingSignIns.get(db);
  pendingSignIns.delete(db);
  const attempt = Symbol();
  attempts.set(db, attempt);
  if (previous && !previous.auth.slot) await retirePreview(db, previous.auth);
  if (attempts.get(db) !== attempt) return { kind: 'error', message: 'The sync session changed.' };
  if (service === null) {
    return { kind: 'error', message: 'Sync is not configured in this build.' };
  }
  const signed = await verifyProof(db, service, input);
  if (attempts.get(db) !== attempt) {
    if (signed.ok) await retirePreview(db, signed.value.session);
    return { kind: 'error', message: 'The sync session changed.' };
  }
  if (!signed.ok) return { kind: 'error', message: signed.message, code: signed.code };

  const known = readKnownAccount(db);
  const mode: SyncSignInMode =
    known === undefined
      ? 'first'
      : known.accountId === signed.value.session.userId
        ? 'same-account'
        : 'second-account';

  const previewId = crypto.randomUUID();
  pendingSignIns.set(db, {
    previewId,
    auth: signed.value.session,
    generation: signed.value.generation,
    mode,
    previousEmail: known?.email ?? null,
    previousAccountId: known?.accountId ?? null,
  });

  return {
    kind: 'ready',
    pending: {
      previewId,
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
  previewId?: string,
): Promise<SyncSignInResult> {
  const pending = pendingSignIns.get(db);
  if (previewId !== undefined && pending?.previewId !== previewId)
    return { kind: 'error', message: 'The sync session changed.' };
  pendingSignIns.delete(db);
  if (pending === undefined) {
    return { kind: 'error', message: 'That sign-in expired. Request a new code and try again.' };
  }

  // Taking over from another account signs that one out here. Remove its key before switching
  // the active session; if clearing fails, keep the preview so the user can retry.
  if (pending.mode === 'second-account' && pending.previousAccountId !== null) {
    const attempt = attempts.get(db);
    const keyCleared = await forgetKey(db, pending.previousAccountId).then(
      () => true,
      () => false,
    );
    if (!keyCleared) {
      if (attempts.get(db) === attempt && !pendingSignIns.has(db)) {
        pendingSignIns.set(db, pending);
      } else {
        await retirePreview(db, pending.auth);
      }
      return {
        kind: 'error',
        message: 'Could not remove the previous account’s sync key from this device. Try again.',
      };
    }
    if (attempts.get(db) !== attempt) {
      await retirePreview(db, pending.auth);
      return { kind: 'error', message: 'The sync session changed.' };
    }
  }

  const upload = choice === 'upload';
  if (!(await persistSession(db, { ...pending.auth, uploadLocalData: upload }, now, true)))
    return { kind: 'error', message: 'The sync session changed.' };
  if (choice === 'remove-previous' && pending.previousAccountId !== null) {
    clearAccountSyncData(db, pending.previousAccountId);
  }

  const deviceId = getOrCreateDeviceId(db);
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
  // A different account starts from its own onboarding state: the device row belongs to
  // the previous profile/guest, while any completion this account already stored locally
  // under its own record key stays and still lets it skip.
  if (pending.mode === 'second-account') clearLocalOnboardingRow(db);
  if (upload) enqueueLocalSnapshot(db, session, now);
  clearCachedKeyState(db);

  return { kind: 'signed-in', sync: await runSyncPass(db, config, now) };
}

/**
 * `freshAuthSession` for a pass that may leave the queue meanwhile. A refresh that is too slow
 * goes on and saves its new session; only this answer gives up.
 */
async function freshOffQueue(
  db: AppDrizzleDb,
  service: SyncServiceConfig,
  auth: SyncAuthSession,
  now: number,
  force: boolean,
  offQueue: OffQueue,
): Promise<AuthResult<SyncAuthSession>> {
  const fresh = await offQueue(() =>
    withDeadline(() => freshAuthSession(db, service, auth, now, force)).catch(
      (error: unknown): AuthResult<SyncAuthSession> => ({
        ok: false,
        code: 'unreachable',
        message: toError(error).message,
      }),
    ),
  );
  // Another account may have signed in before this pass had its turn again: a refusal of the
  // old session must not end the new one.
  if (readAuthSession(db) !== (fresh.ok ? fresh.value : auth)) {
    return { ok: false, code: 'unreachable', message: SESSION_CHANGED.message };
  }
  return fresh;
}

/** The pass each database is running, with the session and generation it began with. */
const runningPasses = new WeakMap<
  AppDrizzleDb,
  {
    readonly auth: SyncAuthSession;
    readonly generation: number;
    readonly result: Promise<SyncRunOutcome>;
  }
>();

/**
 * One sync pass for the signed-in account. Refreshes a near-expiry token first; a rejected
 * refresh or a 401 from the transport signs the session out without touching local data.
 *
 * A host passes `offQueue`, so local calls run while the pass waits for the network. A second
 * call for the same session then shares the pass that is running.
 */
export async function runSyncPass(
  db: AppDrizzleDb,
  config: SyncServiceConfig | null,
  now = Date.now(),
  offQueue: OffQueue = stayInQueue,
): Promise<SyncRunOutcome> {
  const service = effectiveConfig(config);
  if (service === null) return { kind: 'failed', message: 'Sync is not configured in this build.' };
  const auth = readAuthSession(db);
  const session = getSyncSession(db);
  if (auth === undefined || session === undefined) {
    return { kind: 'signed-out', reason: 'signed-out', message: 'Not signed in.' };
  }
  const running = runningPasses.get(db);
  if (running?.auth === auth && running.generation === session.expectedGeneration) {
    return offQueue(() => running.result);
  }

  const pause = retryAfterMs(db);
  if (pause !== undefined) {
    return {
      kind: 'failed',
      message: 'The account service is busy. Sync tries again soon.',
      retryAfterMs: pause,
    };
  }
  const result = syncOnce(db, service, auth, session, now, offQueue).then((outcome) => {
    const asked = retryAfterMs(db);
    return outcome.kind === 'failed' && asked !== undefined
      ? { ...outcome, retryAfterMs: asked }
      : outcome;
  });
  const pass = { auth, generation: session.expectedGeneration, result };
  runningPasses.set(db, pass);
  return result.finally(() => {
    if (runningPasses.get(db) === pass) runningPasses.delete(db);
  });
}

async function syncOnce(
  db: AppDrizzleDb,
  service: SyncServiceConfig,
  auth: SyncAuthSession,
  session: SyncSession,
  now: number,
  offQueue: OffQueue,
): Promise<SyncRunOutcome> {
  // A guest or pre-existing device completion follows the signed-in account once, so the
  // engine's push below carries it even when the user chose to keep local data unsynced.
  ensureAccountOnboardingTransferred(db, now);

  const fresh = await freshOffQueue(db, service, auth, now, false, offQueue);
  if (!fresh.ok) {
    if (fresh.code === 'session-expired') return expireSession(db);
    return { kind: 'failed', message: fresh.message };
  }

  const network = passNetwork(db, service, offQueue);
  // Heartbeat on the first pass of a session, then every 15 minutes. A revoked session
  // signs out here; an unverifiable one fails the pass without touching data.
  const registration = await ensureSessionRegistered(db, network, fresh.value, session, now);
  if (registration.kind === 'revoked') return expireSession(db);
  if (registration.kind === 'failed') return { kind: 'failed', message: registration.message };

  const attempt = await withAuthRetry(
    db,
    service,
    fresh.value,
    now,
    (current) =>
      syncStore(db, restCredentials(db, network, current, session), session, now, service.now),
    offQueue,
  );
  if (attempt.kind === 'expired') return expireSession(db);
  if (attempt.kind === 'failed') return { kind: 'failed', message: attempt.message };
  const result = attempt.value;
  if (result instanceof SyncStorageFullError) {
    return {
      kind: 'failed',
      code: 'storage-full',
      message:
        'Your account cloud storage is full. Local reading and saving still work. Delete sync data or remove items to free space.',
    };
  }
  if (result instanceof SyncUpdateNeededError) {
    clearCachedKeyState(db, session.accountId);
    return {
      kind: 'failed',
      code: 'update-needed',
      message: 'This account uses end-to-end encryption. Update MangaVerse to continue syncing.',
    };
  }
  if (result instanceof Error) return { kind: 'failed', message: result.message };

  const pending = countPendingOutbox(db, session.accountId);
  if (result.stopped !== undefined) return { kind: 'stopped', reason: result.stopped, pending };
  writeSyncState(db, session.accountId, { lastSyncedAt: new Date(now).toISOString() }, now);
  return { kind: 'synced', pushed: result.pushed, pulled: result.pulled, pending };
}

function thisDeviceName(db: AppDrizzleDb): DeviceName {
  return { label: readSessionLabel(db) ?? null, platform: detectSyncPlatform() };
}

/** One engine run over the store that holds the account. */
async function syncStore(
  db: AppDrizzleDb,
  credentials: ReturnType<typeof restCredentials>,
  session: SyncSession,
  now: number,
  clock: () => number = Date.now,
): Promise<SyncRunResult> {
  const { accountId } = session;
  const keyNeeded = (): SyncRunResult => ({
    pushed: 0,
    pulled: 0,
    pendingHeld: 0,
    cursor: readSyncState(db, accountId).cursor,
    stopped: 'key-needed',
    rejected: [],
  });
  const store = await openAccountStore(db, credentials, accountId, now);
  if (store.kind === 'key-needed') return keyNeeded();
  if (store.kind === 'key-setup-needed') {
    return {
      pushed: 0,
      pulled: 0,
      pendingHeld: 0,
      cursor: readSyncState(db, accountId).cursor,
      stopped: 'key-setup-needed',
      rejected: [],
    };
  }
  const engine = createSyncEngine({ db, transport: store.transport, session, now: clock });
  const result = await engine.syncNow().catch((error: unknown) => {
    if (!isKeyRefusal(error)) throw error;
    noteKeyRefused(db, accountId, now);
    return keyNeeded();
  });
  if (result.stopped !== undefined) return result;
  const afterState = readSyncState(db, accountId);
  if (afterState.keyNeeded === true || afterState.keySetupNeeded === true) {
    writeSyncState(db, accountId, { keyNeeded: false, keySetupNeeded: false }, now);
  }
  // The data is in sync already; a transient error on the name is tried again on the next pass,
  // but a key refusal means this device does not hold the current key.
  const shared = await store.shareDeviceName?.(session, thisDeviceName(db)).then(
    () => 'ok' as const,
    (error: unknown) => (isKeyRefusal(error) ? ('key-needed' as const) : ('ignored' as const)),
  );
  if (shared === 'key-needed') {
    noteKeyRefused(db, accountId, now);
    return keyNeeded();
  }
  return result;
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
    if (fresh.code === 'session-expired') await expireSession(db);
    return { kind: 'error', message: fresh.message };
  }
  const attempt = await withAuthRetry(db, service, fresh.value, now, async (current) => {
    const credentials = restCredentials(db, service, current, session);
    const store = await openAccountStore(db, credentials, session.accountId, now, {
      forDelete: true,
    });
    if (store.kind === 'key-needed' || store.kind === 'key-setup-needed') {
      throw new Error(KEY_NEEDED);
    }
    const generation = await createSyncEngine({
      db,
      transport: store.transport,
      session,
    })
      .deleteMyData()
      .catch((error: unknown) => {
        if (!isKeyRefusal(error)) throw error;
        noteKeyRefused(db, session.accountId, now);
        throw new Error(KEY_NEEDED);
      });
    return { generation, keyed: store.keyed === true };
  });
  if (attempt.kind === 'expired') {
    await expireSession(db);
    return { kind: 'error', message: 'Your sync session expired. Sign in again.' };
  }
  if (attempt.kind === 'failed') return { kind: 'error', message: attempt.message };
  const result = attempt.value;
  if (result instanceof Error) return { kind: 'error', message: result.message };
  const { generation, keyed } = result;
  const sealed = keyed || readSyncState(db, session.accountId).sealed === true;
  // The key went with the encrypted copy it opened, whether or not sealing had finished.
  // Always finalize local state first so a failed key-store clear never leaves stale
  // generation, cursorOf, keyNeeded or deviceNames behind.
  if (sealed) {
    writeSyncState(
      db,
      session.accountId,
      { cursorOf: '', keyNeeded: true, keySetupNeeded: false, deviceNames: {} },
      now,
    );
  }
  clearCachedKeyState(db, session.accountId);
  setSyncSession(db, { ...session, expectedGeneration: generation }, now);
  if (sealed) {
    const keyCleared = await forgetKey(db, session.accountId).then(
      () => true,
      () => false,
    );
    if (!keyCleared) {
      return {
        kind: 'error',
        message: 'Your sync data was deleted, but this device could not remove its sync key.',
      };
    }
  }
  return { kind: 'deleted', generation };
}

/**
 * Signing out keeps the library and this account's outbox rows; it only drops the tokens
 * and the active session, so a later sign-in as the same account resumes where it stopped.
 */
export async function signOutSync(db: AppDrizzleDb, scope?: { previewId: string }): Promise<void> {
  const pending = pendingSignIns.get(db);
  if (scope && pending?.previewId !== scope.previewId) return;
  attempts.delete(db);
  pendingSignIns.delete(db);
  if (pending) await retirePreview(db, pending.auth);
  if (!scope) await signOutHere(db);
}

/** Signing out takes the key with it. A session that only ends keeps it (`expireSession`). */
async function signOutHere(db: AppDrizzleDb): Promise<void> {
  const accountId = getSyncSession(db)?.accountId ?? readKnownAccount(db)?.accountId;
  clearCachedKeyState(db);
  // Both start now: the session must not outlive the tap while the key is being deleted.
  const results = await Promise.allSettled([
    forgetSession(db),
    accountId === undefined ? Promise.resolve() : forgetKey(db, accountId),
  ]);
  const failed = results.find((result) => result.status === 'rejected');
  if (failed?.status === 'rejected') throw failed.reason;
}

/**
 * The separate local-removal action: clears this device's pending changes and sync
 * history for the account, then forgets the session. Library rows stay because they are
 * device data, not account rows.
 */
export async function removeLocalSyncData(db: AppDrizzleDb): Promise<void> {
  const accountId = getSyncSession(db)?.accountId ?? readKnownAccount(db)?.accountId;
  if (accountId !== undefined) clearAccountSyncData(db, accountId);
  await signOutSync(db);
}

/**
 * Explicit recovery after another device deleted the account's sync data (generation
 * mismatch). Uploading again is the user's choice, never automatic (spec S9/lifecycle).
 */
/** A session and, when this device knows it, the name of its device. */
export type SyncSessionInfo = RemoteSyncSession & DeviceName;

export type SyncSessionsResult =
  | { readonly kind: 'ready'; readonly sessions: readonly SyncSessionInfo[] }
  | { readonly kind: 'error'; readonly message: string };

export type SyncSessionActionResult =
  | { readonly kind: 'done' }
  | { readonly kind: 'error'; readonly message: string };

/** A fresh, session-gated token for the device/session operations below. */
async function freshForSessionOp(
  db: AppDrizzleDb,
  config: SyncServiceConfig | null,
  now: number,
): Promise<
  | { readonly ok: true; readonly service: SyncServiceConfig; readonly auth: SyncAuthSession }
  | { readonly ok: false; readonly message: string }
> {
  const service = effectiveConfig(config);
  if (service === null) return { ok: false, message: 'Sync is not configured in this build.' };
  const auth = readAuthSession(db);
  if (auth === undefined) return { ok: false, message: 'Sign in first.' };
  const fresh = await freshAuthSession(db, service, auth, now);
  if (!fresh.ok) {
    if (fresh.code === 'session-expired') await forgetSession(db);
    return { ok: false, message: fresh.message };
  }
  return { ok: true, service, auth: fresh.value };
}

/** This account's sessions. The server knows no names: they come from encrypted rows. */
export async function listSyncSessions(
  db: AppDrizzleDb,
  config: SyncServiceConfig | null,
  now = Date.now(),
): Promise<SyncSessionsResult> {
  const fresh = await freshForSessionOp(db, config, now);
  if (!fresh.ok) return { kind: 'error', message: fresh.message };
  const result = await listRemoteSyncSessions(authConfig(fresh.service), fresh.auth.accessToken);
  if (!result.ok) {
    if (result.code === 'session-expired') await forgetSession(db);
    return { kind: 'error', message: result.message };
  }
  const session = getSyncSession(db);
  const names = session && readSyncState(db, session.accountId).deviceNames;
  const nameOf = ({ current, deviceId }: RemoteSyncSession) =>
    current || deviceId === session?.deviceId ? thisDeviceName(db) : names?.[deviceId];
  return {
    kind: 'ready',
    sessions: result.value.map((row) => ({
      ...row,
      ...(nameOf(row) ?? { label: null, platform: 'unknown' }),
    })),
  };
}

/**
 * Revokes one session by opaque reference. Revoking this device's own session
 * also forgets it locally; the library and outbox stay, as on sign-out.
 */
export async function revokeSyncSessionByRef(
  db: AppDrizzleDb,
  config: SyncServiceConfig | null,
  sessionRef: string,
  now = Date.now(),
): Promise<SyncSessionActionResult> {
  const fresh = await freshForSessionOp(db, config, now);
  if (!fresh.ok) return { kind: 'error', message: fresh.message };
  const result = await revokeRemoteSyncSession(
    authConfig(fresh.service),
    fresh.auth.accessToken,
    sessionRef,
  );
  if (!result.ok) {
    if (result.code === 'session-expired') await forgetSession(db);
    return { kind: 'error', message: result.message };
  }
  if (fresh.auth.sessionId !== undefined && fresh.auth.sessionId === sessionRef) {
    await signOutHere(db);
  }
  return { kind: 'done' };
}

/** Names this device. Only an encrypted account shares the name, with the pass that follows. */
export async function renameSyncSession(
  db: AppDrizzleDb,
  config: SyncServiceConfig | null,
  label: string,
  now = Date.now(),
): Promise<SyncSessionActionResult> {
  const sanitized = sanitizeSessionLabel(label);
  if (sanitized === undefined) return { kind: 'error', message: 'Enter a name for this device.' };
  const session = getSyncSession(db);
  if (session === undefined) return { kind: 'error', message: 'Sign in first.' };
  writeSessionLabel(db, sanitized, now);
  if (readSyncState(db, session.accountId).sealed === true) await runSyncPass(db, config, now);
  return { kind: 'done' };
}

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
    return { kind: 'signed-out', reason: 'signed-out', message: 'Not signed in.' };
  }
  const state = readSyncState(db, session.accountId);
  const accepted = { ...session, expectedGeneration: state.generation };
  setSyncSession(db, accepted, now);
  // The button promises to send this device's library again, so it does regardless of
  // the earlier keep-local choice; this is the explicit restore the lifecycle requires.
  await persistSession(db, { ...auth, uploadLocalData: true }, now);
  enqueueLocalSnapshot(db, accepted, now);
  return runSyncPass(db, config, now);
}

type KeyFailure = { readonly kind: 'error'; readonly message: string };
type WithSyncError<T> = T & { readonly syncError?: string };

export type SyncKeyOverviewResult =
  | { readonly kind: 'ready'; readonly overview: SyncKeyOverview }
  | KeyFailure;

export type SyncSetUpKeyResult = WithSyncError<SetUpKeyResult> | KeyFailure;
export type SyncOpenKeyResult = WithSyncError<OpenKeyResult> | KeyFailure;
export type SyncCreateTransferCodeResult = CreateTransferCodeResult | KeyFailure;
export type SyncRevokeTransferCodeResult = RevokeTransferCodeResult | KeyFailure;
export type SyncOpenTransferKeyResult = WithSyncError<OpenTransferKeyResult> | KeyFailure;
export type SyncStartOverKeyResult = WithSyncError<StartOverKeyResult> | KeyFailure;
export type SyncCancelStartOverResult = WithSyncError<CancelStartOverResult> | KeyFailure;
export type SyncChangeKeyResult = WithSyncError<ChangeKeyResult> | KeyFailure;

export type { SyncKeyOverview, SyncWaitingCopy };

/** Runs one key step for the signed-in account, optionally syncing once the key is held. */
async function withAccountKeyStep<T extends { readonly kind: string }>(
  db: AppDrizzleDb,
  config: SyncServiceConfig | null,
  now: number,
  holdsKey: T['kind'] | null,
  step: (credentials: ReturnType<typeof restCredentials>, accountId: string) => Promise<T>,
): Promise<WithSyncError<T> | KeyFailure> {
  const fresh = await freshForSessionOp(db, config, now);
  if (!fresh.ok) return { kind: 'error', message: fresh.message };
  const session = getSyncSession(db);
  if (session === undefined) return { kind: 'error', message: 'Sign in first.' };
  const attempt = await withAuthRetry(db, fresh.service, fresh.auth, now, (current) =>
    step(restCredentials(db, fresh.service, current, session), session.accountId),
  );
  if (attempt.kind === 'expired') {
    await expireSession(db);
    return { kind: 'error', message: 'Your sync session expired. Sign in again.' };
  }
  if (attempt.kind === 'failed') return { kind: 'error', message: attempt.message };
  const { value } = attempt;
  if (value instanceof Error) return { kind: 'error', message: value.message };
  if (holdsKey !== null && value.kind === holdsKey) {
    const syncOutcome = await runSyncPass(db, config, now);
    if (syncOutcome.kind === 'failed' || syncOutcome.kind === 'signed-out') {
      return { ...value, syncError: syncOutcome.message };
    }
  }
  return value;
}

/** Reads the account's live encryption state and compares it to this device's held key. */
export async function readSyncKeyOverview(
  db: AppDrizzleDb,
  config: SyncServiceConfig | null,
  now = Date.now(),
): Promise<SyncKeyOverviewResult> {
  const service = effectiveConfig(config);
  const auth = readAuthSession(db);
  const session = getSyncSession(db);
  if (service !== null && auth !== undefined && session !== undefined) {
    const restUrl = `${service.url.replace(/\/+$/, '')}/rest/v1`;
    const cached = readCachedUnsupportedKeyOverview(db, restUrl, session.accountId, now);
    if (cached !== undefined) return { kind: 'ready', overview: cached };
  }
  return withAccountKeyStep(db, config, now, null, async (credentials, accountId) => ({
    kind: 'ready' as const,
    overview: await readAccountKeyOverview(db, credentials, accountId, now),
  }));
}

/**
 * Makes the account's key, or a new recovery code on a device that holds it (#764). The caller
 * has to show the code: it is not stored anywhere.
 */
export function setUpSyncKey(
  db: AppDrizzleDb,
  config: SyncServiceConfig | null,
  now = Date.now(),
): Promise<SyncSetUpKeyResult> {
  return withAccountKeyStep(db, config, now, 'ready', (credentials, accountId) =>
    setUpAccountKey(db, credentials, accountId, now),
  );
}

/** Opens the account's data on this device with its recovery code (#764). */
export function openSyncKey(
  db: AppDrizzleDb,
  config: SyncServiceConfig | null,
  recoveryCode: string,
  now = Date.now(),
): Promise<SyncOpenKeyResult> {
  return withAccountKeyStep(db, config, now, 'opened', (credentials, accountId) =>
    openAccountKey(db, credentials, accountId, recoveryCode, now),
  );
}

/** Creates a 5-minute one-time transfer code on an open device to help another device (#764). */
export function createSyncTransferCode(
  db: AppDrizzleDb,
  config: SyncServiceConfig | null,
  now = Date.now(),
): Promise<SyncCreateTransferCodeResult> {
  return withAccountKeyStep(db, config, now, null, (credentials, accountId) =>
    createTransferCode(db, credentials, accountId, now),
  );
}

/** Revokes an unused one-time transfer code from the helping device (#764). */
export function revokeSyncTransferCode(
  db: AppDrizzleDb,
  config: SyncServiceConfig | null,
  slotId: string,
  now = Date.now(),
): Promise<SyncRevokeTransferCodeResult> {
  return withAccountKeyStep(db, config, now, null, (credentials, accountId) =>
    revokeTransferCode(db, credentials, accountId, slotId, now),
  );
}

/** Opens the account's data on this device using a one-time transfer code (#764). */
export function openSyncKeyWithTransferCode(
  db: AppDrizzleDb,
  config: SyncServiceConfig | null,
  transferCode: string,
  now = Date.now(),
): Promise<SyncOpenTransferKeyResult> {
  return withAccountKeyStep(db, config, now, 'opened', (credentials, accountId) =>
    openAccountWithTransferCode(db, credentials, accountId, transferCode, now),
  );
}

/**
 * Starts an empty encrypted copy under a new key when every way to open the old key is lost.
 * The previous encrypted copy waits 7 days on the server so an open device can cancel (#764).
 */
export function startOverSyncKey(
  db: AppDrizzleDb,
  config: SyncServiceConfig | null,
  now = Date.now(),
): Promise<SyncStartOverKeyResult> {
  return withAccountKeyStep(db, config, now, 'ready', (credentials, accountId) =>
    startOverAccountKey(db, credentials, accountId, now),
  );
}

/** Restores a waiting encrypted copy within the 7-day window from a device that holds its key. */
export function cancelSyncStartOver(
  db: AppDrizzleDb,
  config: SyncServiceConfig | null,
  now = Date.now(),
): Promise<SyncCancelStartOverResult> {
  return withAccountKeyStep(db, config, now, 'restored', (credentials, accountId) =>
    cancelStartOverAccountKey(db, credentials, accountId, now),
  );
}

/**
 * Replaces the account key after a lost device (#764): pulls latest data first, deletes the old
 * server copy, installs a fresh key + recovery code, and re-uploads this device's library.
 */
export async function changeSyncKey(
  db: AppDrizzleDb,
  config: SyncServiceConfig | null,
  now = Date.now(),
): Promise<SyncChangeKeyResult> {
  const preSync = await runSyncPass(db, config, now);
  if (preSync.kind === 'signed-out' || preSync.kind === 'failed') {
    return { kind: 'error', message: preSync.message };
  }
  if (preSync.kind === 'stopped') {
    if (preSync.reason === 'key-needed') return { kind: 'key-needed' };
    return { kind: 'error', message: 'Sync must finish before changing your encryption key.' };
  }
  return withAccountKeyStep(db, config, now, 'ready', (credentials, accountId) =>
    changeAccountKey(db, credentials, accountId, now),
  );
}

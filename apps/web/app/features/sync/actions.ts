import {
  assertLocalDrizzle,
  clearAccountSyncData,
  clearAuthSession,
  clearSyncSession,
  countPendingOutbox,
  createSyncEngineForSession,
  currentSyncSession,
  ensureFreshAuthSession,
  enqueueLocalSnapshot,
  getOrCreateDeviceId,
  readAuthSession,
  readKnownAccount,
  readSyncState,
  setSyncSession,
  signInWithInvite,
  summarizeLocalSyncData,
  SyncRequestError,
  writeAuthSession,
  writeKnownAccount,
  writeSyncState,
  type SyncAuthSession,
  type SyncLocalCounts,
  type SyncRunResult,
  type SyncStopReason,
} from '@/data/sync-repository';
import { rememberGatewayAccessToken } from '@/lib/gateway-routing';
import type { SyncConfig } from './config.js';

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

type SignInMode = 'first' | 'second-account' | 'same-account';

/** A completed auth step waiting for the preview/second-account choice. Never persisted. */
export interface PendingSignIn {
  readonly auth: SyncAuthSession;
  readonly generation: number;
  readonly mode: SignInMode;
  readonly previousEmail: string | null;
  readonly previousAccountId: string | null;
  readonly counts: SyncLocalCounts;
}

export type StartSignInResult =
  | { readonly kind: 'ready'; readonly pending: PendingSignIn }
  | { readonly kind: 'error'; readonly message: string };

export type SignInChoice = 'upload' | 'keep' | 'remove-previous';

export interface SignInResult {
  readonly kind: 'signed-in';
  readonly sync: SyncRunOutcome;
}

function restCredentials(
  config: SyncConfig,
  auth: SyncAuthSession,
  session: {
    readonly accountId: string;
    readonly deviceId: string;
    readonly expectedGeneration: number;
  },
) {
  return {
    restUrl: `${config.url}/rest/v1`,
    anonKey: config.anonKey,
    accessToken: auth.accessToken,
    ...(config.fetchImpl === undefined ? {} : { fetchImpl: config.fetchImpl }),
    accountId: session.accountId,
    deviceId: session.deviceId,
    generation: session.expectedGeneration,
  };
}

/**
 * Authenticates and redeems the invite, then describes what signing in would do. Nothing
 * is persisted until the user confirms the preview or the second-account choice.
 */
export async function startSignIn(
  db: unknown,
  config: SyncConfig,
  input: { readonly email: string; readonly code: string },
): Promise<StartSignInResult> {
  const local = assertLocalDrizzle(db);
  const signed = await signInWithInvite(config, input);
  if (!signed.ok) return { kind: 'error', message: signed.message };

  const known = readKnownAccount(local);
  const mode: SignInMode =
    known === undefined
      ? 'first'
      : known.accountId === signed.value.session.userId
        ? 'same-account'
        : 'second-account';

  return {
    kind: 'ready',
    pending: {
      auth: signed.value.session,
      generation: signed.value.generation,
      mode,
      previousEmail: known?.email ?? null,
      previousAccountId: known?.accountId ?? null,
      counts: summarizeLocalSyncData(local),
    },
  };
}

/**
 * Persists the chosen account. Upload seeds the local library into the outbox first, so
 * the user's preview is exactly what leaves the device; keep stores the session with the
 * flag off and never enqueues local rows.
 */
export async function completeSignIn(
  db: unknown,
  config: SyncConfig,
  pending: PendingSignIn,
  choice: SignInChoice,
  now = Date.now(),
): Promise<SignInResult> {
  const local = assertLocalDrizzle(db);
  if (choice === 'remove-previous') {
    if (pending.previousAccountId !== null) {
      clearAccountSyncData(local, pending.previousAccountId);
    }
  }

  const upload = choice === 'upload';
  const deviceId = getOrCreateDeviceId(local);
  writeAuthSession(local, { ...pending.auth, uploadLocalData: upload }, now);
  rememberGatewayAccessToken(pending.auth.accessToken);
  const session = {
    accountId: pending.auth.userId,
    deviceId,
    expectedGeneration: pending.generation,
  };
  setSyncSession(local, session, now);
  writeKnownAccount(
    local,
    { accountId: pending.auth.userId, email: pending.auth.email, deviceId },
    now,
  );
  if (upload) enqueueLocalSnapshot(local, session, now);

  return { kind: 'signed-in', sync: await runSyncNow(local, config, now) };
}

/**
 * One sync pass for the signed-in account. Refreshes a near-expiry token first; a rejected
 * refresh or a 401 from the transport signs the session out without touching local data.
 */
export async function runSyncNow(
  db: unknown,
  config: SyncConfig,
  now = Date.now(),
): Promise<SyncRunOutcome> {
  const local = assertLocalDrizzle(db);
  const auth = readAuthSession(local);
  const session = currentSyncSession(local);
  if (auth === undefined || session === undefined) {
    return { kind: 'signed-out', message: 'Not signed in.' };
  }

  const fresh = await ensureFreshAuthSession(config, auth);
  if (!fresh.ok) {
    if (fresh.code === 'session-expired') {
      clearAuthSession(local);
      clearSyncSession(local);
      rememberGatewayAccessToken(undefined);
      return { kind: 'signed-out', message: 'Your sync session expired. Sign in again.' };
    }
    return { kind: 'failed', message: fresh.message };
  }
  if (fresh.value.accessToken !== auth.accessToken) writeAuthSession(local, fresh.value, now);
  rememberGatewayAccessToken(fresh.value.accessToken);

  const engine = createSyncEngineForSession(local, restCredentials(config, fresh.value, session));
  const result = await engine.syncNow().catch((error: unknown) => error);
  if (result instanceof Error) {
    if (result instanceof SyncRequestError && result.status === 401) {
      clearAuthSession(local);
      clearSyncSession(local);
      rememberGatewayAccessToken(undefined);
      return { kind: 'signed-out', message: 'Your sync session expired. Sign in again.' };
    }
    return { kind: 'failed', message: result.message };
  }

  const outcome = result as SyncRunResult;
  const pending = countPendingOutbox(local, session.accountId);
  if (outcome.stopped !== undefined) return { kind: 'stopped', reason: outcome.stopped, pending };
  writeSyncState(local, session.accountId, { lastSyncedAt: new Date(now).toISOString() }, now);
  return { kind: 'synced', pushed: outcome.pushed, pulled: outcome.pulled, pending };
}

/** Deletes the server copy, clears this device's outbox and accepts the new generation. */
export async function deleteMySyncData(
  db: unknown,
  config: SyncConfig,
  now = Date.now(),
): Promise<
  | { readonly kind: 'deleted'; readonly generation: number }
  | { readonly kind: 'error'; readonly message: string }
> {
  const local = assertLocalDrizzle(db);
  const auth = readAuthSession(local);
  const session = currentSyncSession(local);
  if (auth === undefined || session === undefined) {
    return { kind: 'error', message: 'Sign in first.' };
  }
  const fresh = await ensureFreshAuthSession(config, auth);
  if (!fresh.ok) {
    if (fresh.code === 'session-expired') {
      clearAuthSession(local);
      clearSyncSession(local);
      rememberGatewayAccessToken(undefined);
    }
    return { kind: 'error', message: fresh.message };
  }
  const engine = createSyncEngineForSession(local, restCredentials(config, fresh.value, session));
  const result = await engine.deleteMyData().catch((error: unknown) => error);
  if (result instanceof Error) {
    if (result instanceof SyncRequestError && result.status === 401) {
      clearAuthSession(local);
      clearSyncSession(local);
      rememberGatewayAccessToken(undefined);
    }
    return { kind: 'error', message: result.message };
  }
  const generation = result as number;
  setSyncSession(local, { ...session, expectedGeneration: generation }, now);
  return { kind: 'deleted', generation };
}

/**
 * Signing out keeps the library and this account's outbox rows; it only drops the tokens
 * and the active session, so a later sign-in as the same account resumes where it stopped.
 */
export function signOut(db: unknown): void {
  const local = assertLocalDrizzle(db);
  clearAuthSession(local);
  clearSyncSession(local);
  rememberGatewayAccessToken(undefined);
}

/**
 * The separate local-removal action: clears this device's pending changes and sync
 * history for the account, then forgets the session. Library rows stay because they are
 * device data, not account rows (see the ruling in the slice report).
 */
export function removeLocalSyncData(db: unknown): void {
  const local = assertLocalDrizzle(db);
  const accountId = currentSyncSession(local)?.accountId ?? readKnownAccount(local)?.accountId;
  if (accountId !== undefined) clearAccountSyncData(local, accountId);
  clearAuthSession(local);
  clearSyncSession(local);
  rememberGatewayAccessToken(undefined);
}

/**
 * Explicit recovery after another device deleted the account's sync data (generation
 * mismatch). Uploading again is the user's choice, never automatic (spec S9/lifecycle).
 */
export async function uploadAfterGenerationStop(
  db: unknown,
  config: SyncConfig,
  now = Date.now(),
): Promise<SyncRunOutcome> {
  const local = assertLocalDrizzle(db);
  const auth = readAuthSession(local);
  const session = currentSyncSession(local);
  if (auth === undefined || session === undefined) {
    return { kind: 'signed-out', message: 'Not signed in.' };
  }
  const state = readSyncState(local, session.accountId);
  const accepted = { ...session, expectedGeneration: state.generation };
  setSyncSession(local, accepted, now);
  // The button promises to send this device's library again, so it does regardless of
  // the earlier keep-local choice; this is the explicit restore the lifecycle requires.
  writeAuthSession(local, { ...auth, uploadLocalData: true }, now);
  enqueueLocalSnapshot(local, accepted, now);
  return runSyncNow(local, config, now);
}

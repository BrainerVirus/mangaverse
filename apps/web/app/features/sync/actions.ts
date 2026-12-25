import type { LocalDataHandle } from '@/data/local-data-handle';
import {
  beginSyncSignIn,
  completeSyncSignIn,
  deleteSyncData,
  fetchSourceCatalog as fetchSourceCatalogProcedure,
  isLocalSyncHandle,
  listSyncSessions,
  readSyncGatewayAccess,
  removeLocalSyncDataProcedure,
  renameSyncSession,
  requestSyncSignInCode,
  restoreSyncAfterGenerationStop,
  revokeSyncSessionByRef,
  runSyncPass,
  signOutSyncProcedure,
  type DbSyncRunOutcome,
  type SourceCatalogAnswer,
  type SignInProof,
  type SourceCatalogRequest,
  type SyncPendingSignIn,
  type SyncRequestCodeResult,
  type SyncServiceConfig,
  type SyncSessionActionResult,
  type SyncSessionInfo,
  type SyncSessionsResult,
  type SyncSignInChoice,
  type SyncSignInResult,
  type SyncStartSignInResult,
} from '@/data/sync-repository';
import { resetGatewayAccessToken } from '@/lib/gateway-routing';
import { notifySyncSessionChanged } from '@/lib/sync-session-signal';
import { reportSyncPassSettled } from '@/lib/sync-pass-status';
import type { SyncConfig } from './config.js';

/**
 * The sync feature's account actions (#227/#459). The work itself lives in `@app/db`: on
 * web it runs against the local sql.js database, and on Electron the same procedures run
 * inside the data host, where the Drizzle handle and the outbox are local. This module
 * adds only the web gateway token source and the feature's public result types.
 */

export type SyncRunOutcome = DbSyncRunOutcome;

/** A completed auth step waiting for the preview/second-account choice. Never persisted. */
export type PendingSignIn = SyncPendingSignIn;

export type StartSignInResult = SyncStartSignInResult;

/** Neutral answer to "send me a code": a provisioned and an unknown email look alike. */
export type RequestCodeResult = SyncRequestCodeResult;

export type { SignInProof };

export type SignInChoice = SyncSignInChoice;

export type SignInResult = SyncSignInResult;

export type SessionInfo = SyncSessionInfo;
export type SessionsResult = SyncSessionsResult;
export type SessionActionResult = SyncSessionActionResult;

/**
 * A host handle cannot carry a function across the port, so only the public values cross.
 * The Electron host still prefers its own build-time/runtime config; the web browser
 * Worker host, which has no host config, uses these public values.
 */
function operationConfig(db: unknown, config: SyncConfig): SyncServiceConfig {
  if (isLocalSyncHandle(db)) return config;
  return { url: config.url, anonKey: config.anonKey };
}

/**
 * The web gateway's token source (#504): the database that holds the sync session (the
 * OPFS Worker host or the local sql.js database) answers with a fresh access token, or
 * `null` when signed out. The desktop platform has no gateway, so it never asks, and its
 * data host would answer `null` anyway.
 */
export function readGatewayAccess(db: LocalDataHandle, config: SyncConfig) {
  return readSyncGatewayAccess(db, operationConfig(db, config));
}

/**
 * Asks Supabase to email a one-time code. The answer is neutral whether or not the
 * address has an account, so the UI cannot be used to enumerate users.
 */
export async function requestSignInCode(
  db: unknown,
  config: SyncConfig,
  email: string,
): Promise<RequestCodeResult> {
  return requestSyncSignInCode(
    db as Parameters<typeof requestSyncSignInCode>[0],
    operationConfig(db, config),
    { email },
  );
}

/** Verifies the emailed code or the invite link, then describes what signing in would do. */
export async function startSignIn(
  db: unknown,
  config: SyncConfig,
  input: SignInProof,
): Promise<StartSignInResult> {
  return beginSyncSignIn(
    db as Parameters<typeof beginSyncSignIn>[0],
    operationConfig(db, config),
    input,
  );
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
  const result = await completeSyncSignIn(
    db as Parameters<typeof completeSyncSignIn>[0],
    operationConfig(db, config),
    choice,
    now,
    pending.previewId,
  );
  // A lookup may still be waiting for the previous account's token.
  if (result.kind === 'signed-in') {
    resetGatewayAccessToken();
    // Resume the periodic scheduler for the new account (it may have paused on sign-out).
    // `completeSyncSignIn` already ran a pass, so do not make the scheduler repeat it and
    // spend a second token refresh right after sign-in. A failed pass still retries.
    notifySyncSessionChanged(result.sync.kind !== 'signed-out', result.sync.kind !== 'failed');
  }
  // The sign-in action's own pass is the remote completion check for this account.
  reportSyncPassSettled();
  return result;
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
  const outcome = await runSyncPass(
    db as Parameters<typeof runSyncPass>[0],
    operationConfig(db, config),
    now,
  );
  if (outcome.kind === 'signed-out') {
    resetGatewayAccessToken();
    // An expiry or revocation this pass found ends the session for the whole
    // device: announce it so every other tab closes its private routes now
    // instead of serving them until its own next pass (spec §S6, two tabs).
    // `signed-out` is also the never-signed-in answer; re-announcing it is
    // idempotent and spends no refresh.
    notifySyncSessionChanged(false);
  }
  reportSyncPassSettled();
  return outcome;
}

/** Asks this account's server for the signed source catalogue; the answer is unverified. */
export function fetchSourceCatalog(
  db: LocalDataHandle,
  config: SyncConfig,
  request: SourceCatalogRequest,
): Promise<SourceCatalogAnswer> {
  return fetchSourceCatalogProcedure(db, operationConfig(db, config), request);
}

/** This account's signed-in sessions, via the restricted server operations. */
export async function readSyncSessions(db: unknown, config: SyncConfig): Promise<SessionsResult> {
  return listSyncSessions(
    db as Parameters<typeof listSyncSessions>[0],
    operationConfig(db, config),
  );
}

/**
 * For a request that was refused because the session ended. A pass checks the session only now
 * and then, so this asks for the session list, which forgets a refused session; the pass after
 * it then announces the end to every tab. A session that is fine stays.
 */
export async function settleRefusedSession(db: unknown, config: SyncConfig): Promise<void> {
  await readSyncSessions(db, config);
  await runSyncNow(db, config);
}

/** Revokes one session by opaque reference; revoking this one also signs out here. */
export async function revokeSyncSession(
  db: unknown,
  config: SyncConfig,
  sessionRef: string,
): Promise<SessionActionResult> {
  const result = await revokeSyncSessionByRef(
    db as Parameters<typeof revokeSyncSessionByRef>[0],
    operationConfig(db, config),
    sessionRef,
  );
  if (result.kind === 'done') {
    resetGatewayAccessToken();
    notifySyncSessionChanged(false);
  }
  return result;
}

/** Renames this device's session label. */
export async function renameCurrentSyncSession(
  db: unknown,
  config: SyncConfig,
  label: string,
): Promise<SessionActionResult> {
  return renameSyncSession(
    db as Parameters<typeof renameSyncSession>[0],
    operationConfig(db, config),
    label,
  );
}

/** Deletes the server copy, clears this device's outbox and accepts the new generation. */
export async function deleteMySyncData(db: unknown, config: SyncConfig, now = Date.now()) {
  return deleteSyncData(
    db as Parameters<typeof deleteSyncData>[0],
    operationConfig(db, config),
    now,
  );
}

/**
 * Signing out keeps the library and this account's outbox rows; it only drops the tokens
 * and the active session, so a later sign-in as the same account resumes where it stopped.
 */
export function signOut(db: unknown): void {
  void signOutSyncProcedure(db as Parameters<typeof signOutSyncProcedure>[0]).catch(
    () => undefined,
  );
  resetGatewayAccessToken();
  // Stop the timer now; a periodic pass must not outlive the session it was scheduled for.
  notifySyncSessionChanged(false);
}

export function cancelSignIn(db: LocalDataHandle, pending: PendingSignIn) {
  return signOutSyncProcedure(db, { previewId: pending.previewId });
}

/**
 * The separate local-removal action: clears this device's pending changes and sync
 * history for the account, then forgets the session. Library rows stay because they are
 * device data, not account rows (see the ruling in the slice report).
 */
export function removeLocalSyncData(db: unknown): void {
  void removeLocalSyncDataProcedure(db as Parameters<typeof removeLocalSyncDataProcedure>[0]).catch(
    () => undefined,
  );
  resetGatewayAccessToken();
  notifySyncSessionChanged(false);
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
  const outcome = await restoreSyncAfterGenerationStop(
    db as Parameters<typeof restoreSyncAfterGenerationStop>[0],
    operationConfig(db, config),
    now,
  );
  if (outcome.kind === 'signed-out') {
    resetGatewayAccessToken();
    notifySyncSessionChanged(false);
  }
  return outcome;
}

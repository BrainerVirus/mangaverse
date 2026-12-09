import {
  beginSyncSignIn,
  completeSyncSignIn,
  deleteSyncData,
  isLocalSyncHandle,
  readAuthSession,
  removeLocalSyncDataProcedure,
  requestSyncSignInCode,
  restoreSyncAfterGenerationStop,
  runSyncPass,
  signOutSyncProcedure,
  type DbSyncRunOutcome,
  type SyncPendingSignIn,
  type SyncRequestCodeResult,
  type SyncServiceConfig,
  type SyncSignInChoice,
  type SyncSignInResult,
  type SyncStartSignInResult,
} from '@/data/sync-repository';
import { rememberGatewayAccessToken } from '@/lib/gateway-routing';
import type { SyncConfig } from './config.js';

/**
 * The sync feature's account actions (#227/#459). The work itself lives in `@app/db`: on
 * web it runs against the local sql.js database, and on Electron the same procedures run
 * inside the data host, where the Drizzle handle and the outbox are local. This module
 * adds only the web gateway token seed and the feature's public result types.
 */

export type SyncRunOutcome = DbSyncRunOutcome;

/** A completed auth step waiting for the preview/second-account choice. Never persisted. */
export type PendingSignIn = SyncPendingSignIn;

export type StartSignInResult = SyncStartSignInResult;

/** Neutral answer to "send me a code": a provisioned and an unknown email look alike. */
export type RequestCodeResult = SyncRequestCodeResult;

export type SignInChoice = SyncSignInChoice;

export type SignInResult = SyncSignInResult;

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
 * The web gateway reads the Supabase access token from this module. On Electron the token
 * never leaves the data host, and the desktop platform has no gateway, so nothing is read.
 */
function seedGatewayToken(db: unknown): void {
  if (!isLocalSyncHandle(db)) return;
  rememberGatewayAccessToken(readAuthSession(db)?.accessToken);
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

/** Verifies the emailed code, then describes what signing in would do. */
export async function startSignIn(
  db: unknown,
  config: SyncConfig,
  input: { readonly email: string; readonly code: string },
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
  _pending: PendingSignIn,
  choice: SignInChoice,
  now = Date.now(),
): Promise<SignInResult> {
  const result = await completeSyncSignIn(
    db as Parameters<typeof completeSyncSignIn>[0],
    operationConfig(db, config),
    choice,
    now,
  );
  if (result.kind === 'signed-in') seedGatewayToken(db);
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
  seedGatewayToken(db);
  return outcome;
}

/** Deletes the server copy, clears this device's outbox and accepts the new generation. */
export async function deleteMySyncData(db: unknown, config: SyncConfig, now = Date.now()) {
  const result = await deleteSyncData(
    db as Parameters<typeof deleteSyncData>[0],
    operationConfig(db, config),
    now,
  );
  if (result.kind === 'deleted') seedGatewayToken(db);
  return result;
}

/**
 * Signing out keeps the library and this account's outbox rows; it only drops the tokens
 * and the active session, so a later sign-in as the same account resumes where it stopped.
 */
export function signOut(db: unknown): void {
  void signOutSyncProcedure(db as Parameters<typeof signOutSyncProcedure>[0]).catch(
    () => undefined,
  );
  rememberGatewayAccessToken(undefined);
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
  const outcome = await restoreSyncAfterGenerationStop(
    db as Parameters<typeof restoreSyncAfterGenerationStop>[0],
    operationConfig(db, config),
    now,
  );
  seedGatewayToken(db);
  return outcome;
}

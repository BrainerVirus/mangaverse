/**
 * Data-host procedures for the sync account lifecycle (#459). Each is a plain `db`-first
 * function, so `routed.gen.ts` sends it to the Electron data host when the caller holds a
 * host handle and runs it locally on the web sql.js database otherwise. The engine, auth
 * and token storage therefore live beside the database that owns the outbox.
 */
import type { AppDrizzleDb } from '../adapter.js';
import * as operations from '../sync/operations.js';
import type { SyncServiceConfig } from '../sync/operations.js';

export async function getSyncOverview(db: AppDrizzleDb, configured: boolean) {
  return operations.readSyncOverview(db, configured);
}

export async function requestSyncSignInCode(
  db: AppDrizzleDb,
  config: SyncServiceConfig | null,
  input: { readonly email: string },
) {
  return operations.requestSyncSignInCode(db, config, input);
}

export async function beginSyncSignIn(
  db: AppDrizzleDb,
  config: SyncServiceConfig | null,
  input: { readonly email: string; readonly code: string },
) {
  return operations.beginSyncSignIn(db, config, input);
}

export async function completeSyncSignIn(
  db: AppDrizzleDb,
  config: SyncServiceConfig | null,
  choice: operations.SyncSignInChoice,
  now?: number,
) {
  return operations.completeSyncSignIn(db, config, choice, now);
}

export async function runSyncPass(
  db: AppDrizzleDb,
  config: SyncServiceConfig | null,
  now?: number,
) {
  return operations.runSyncPass(db, config, now);
}

export async function deleteSyncData(
  db: AppDrizzleDb,
  config: SyncServiceConfig | null,
  now?: number,
) {
  return operations.deleteSyncData(db, config, now);
}

export async function signOutSync(db: AppDrizzleDb) {
  operations.signOutSync(db);
}

export async function removeLocalSyncData(db: AppDrizzleDb) {
  operations.removeLocalSyncData(db);
}

export async function restoreSyncAfterGenerationStop(
  db: AppDrizzleDb,
  config: SyncServiceConfig | null,
  now?: number,
) {
  return operations.restoreSyncAfterGenerationStop(db, config, now);
}

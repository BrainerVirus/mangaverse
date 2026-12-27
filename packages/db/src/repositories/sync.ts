/**
 * Data-host procedures for the sync account lifecycle (#459). Each is a plain `db`-first
 * function, so `routed.gen.ts` sends it to the Electron data host when the caller holds a
 * host handle and runs it locally on the web sql.js database otherwise. The engine, auth
 * and token storage therefore live beside the database that owns the outbox.
 */
import type { AppDrizzleDb } from '../adapter.js';
import * as catalog from '../sync/catalog.js';
import * as operations from '../sync/operations.js';
import type { SignInProof } from '../sync/auth.js';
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
  input: SignInProof,
) {
  return operations.beginSyncSignIn(db, config, input);
}

export async function completeSyncSignIn(
  db: AppDrizzleDb,
  config: SyncServiceConfig | null,
  choice: operations.SyncSignInChoice,
  now?: number,
  previewId?: string,
) {
  return operations.completeSyncSignIn(db, config, choice, now, previewId);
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

/**
 * The web gateway's token source (#504). Its answer is the only procedure result that
 * carries a token, and only to web callers: the Electron data host answers `null`.
 */
export async function readSyncGatewayAccess(
  db: AppDrizzleDb,
  config: SyncServiceConfig | null,
  now?: number,
) {
  return operations.readGatewayAccess(db, config, now);
}

export async function signOutSync(db: AppDrizzleDb, scope?: { previewId: string }) {
  await operations.signOutSync(db, scope);
}

export async function removeLocalSyncData(db: AppDrizzleDb) {
  await operations.removeLocalSyncData(db);
}

/** The account's signed source catalogue, still unverified (`sync/catalog.ts`). */
export async function fetchSourceCatalog(
  db: AppDrizzleDb,
  config: SyncServiceConfig | null,
  request: catalog.SourceCatalogRequest,
  now?: number,
) {
  return catalog.fetchSourceCatalog(db, config, request, now);
}

export async function listSyncSessions(
  db: AppDrizzleDb,
  config: SyncServiceConfig | null,
  now?: number,
) {
  return operations.listSyncSessions(db, config, now);
}

export async function revokeSyncSessionByRef(
  db: AppDrizzleDb,
  config: SyncServiceConfig | null,
  sessionRef: string,
  now?: number,
) {
  return operations.revokeSyncSessionByRef(db, config, sessionRef, now);
}

export async function renameSyncSession(
  db: AppDrizzleDb,
  config: SyncServiceConfig | null,
  label: string,
  now?: number,
) {
  return operations.renameSyncSession(db, config, label, now);
}

export async function restoreSyncAfterGenerationStop(
  db: AppDrizzleDb,
  config: SyncServiceConfig | null,
  now?: number,
) {
  return operations.restoreSyncAfterGenerationStop(db, config, now);
}

export async function readSyncKeyOverview(
  db: AppDrizzleDb,
  config: SyncServiceConfig | null,
  now?: number,
) {
  return operations.readSyncKeyOverview(db, config, now);
}

export async function setUpSyncKey(
  db: AppDrizzleDb,
  config: SyncServiceConfig | null,
  now?: number,
) {
  return operations.setUpSyncKey(db, config, now);
}

export async function openSyncKey(
  db: AppDrizzleDb,
  config: SyncServiceConfig | null,
  recoveryCode: string,
  now?: number,
) {
  return operations.openSyncKey(db, config, recoveryCode, now);
}

export async function createSyncTransferCode(
  db: AppDrizzleDb,
  config: SyncServiceConfig | null,
  now?: number,
) {
  return operations.createSyncTransferCode(db, config, now);
}

export async function revokeSyncTransferCode(
  db: AppDrizzleDb,
  config: SyncServiceConfig | null,
  slotId: string,
  now?: number,
) {
  return operations.revokeSyncTransferCode(db, config, slotId, now);
}

export async function openSyncKeyWithTransferCode(
  db: AppDrizzleDb,
  config: SyncServiceConfig | null,
  transferCode: string,
  now?: number,
) {
  return operations.openSyncKeyWithTransferCode(db, config, transferCode, now);
}

export async function startOverSyncKey(
  db: AppDrizzleDb,
  config: SyncServiceConfig | null,
  now?: number,
) {
  return operations.startOverSyncKey(db, config, now);
}

export async function cancelSyncStartOver(
  db: AppDrizzleDb,
  config: SyncServiceConfig | null,
  now?: number,
) {
  return operations.cancelSyncStartOver(db, config, now);
}

export async function changeSyncKey(
  db: AppDrizzleDb,
  config: SyncServiceConfig | null,
  now?: number,
) {
  return operations.changeSyncKey(db, config, now);
}

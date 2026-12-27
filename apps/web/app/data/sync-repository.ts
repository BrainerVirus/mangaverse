import { getSyncSession, type SqliteDrizzleDb } from '@app/db/browser';

export {
  countPendingOutbox,
  enqueueRecordUpsert,
  readAuthSession,
  readKnownAccount,
  setSyncSession,
  summarizeLocalSyncData,
  writeAuthSession,
  writeKnownAccount,
  type SyncLocalCounts,
} from '@app/db/browser';
export {
  beginSyncSignIn,
  cancelSyncStartOver,
  changeSyncKey,
  completeSyncSignIn,
  createSyncTransferCode,
  deleteSyncData,
  fetchSourceCatalog,
  getSyncOverview,
  listSyncSessions,
  openSyncKey,
  openSyncKeyWithTransferCode,
  readSyncGatewayAccess,
  readSyncKeyOverview,
  removeLocalSyncData as removeLocalSyncDataProcedure,
  renameSyncSession,
  restoreSyncAfterGenerationStop,
  requestSyncSignInCode,
  revokeSyncSessionByRef,
  revokeSyncTransferCode,
  runSyncPass,
  setUpSyncKey,
  signOutSync as signOutSyncProcedure,
  startOverSyncKey,
  type SignInProof,
  type SourceCatalogAnswer,
  type SourceCatalogRequest,
  type SyncCancelStartOverResult,
  type SyncChangeKeyResult,
  type SyncCreateTransferCodeResult,
  type SyncKeyOverviewResult,
  type SyncOpenKeyResult,
  type SyncOpenTransferKeyResult,
  type SyncOverview,
  type SyncPendingSignIn,
  type SyncRequestCodeResult,
  type SyncRevokeTransferCodeResult,
  type SyncRunOutcome as DbSyncRunOutcome,
  type SyncServiceConfig,
  type SyncSessionActionResult,
  type SyncSessionInfo,
  type SyncSessionsResult,
  type SyncSetUpKeyResult,
  type SyncSignInChoice,
  type SyncSignInResult,
  type SyncStartOverKeyResult,
  type SyncStartSignInResult,
  type SyncWaitingCopy,
} from '@app/db/browser';

/**
 * Client sync port (#226/#459). Features reach the sync bookkeeping through this data
 * module, never `@app/db` directly (AGENTS.md: renderer features use app/data ports).
 *
 * On Electron the sync engine and its token live in the data host; the same procedures are
 * invoked over the host's procedure channel (`DataHostHandle.call`). On web the local
 * sql.js database runs them in this process, exactly as before.
 */

/** Reads the account/device this database last signed in with, if any. */
export function currentSyncSession(db: SqliteDrizzleDb) {
  return getSyncSession(db);
}

/** True when this window holds the SQLite database the engine can run on directly. */
export function isLocalSyncHandle(db: unknown): db is SqliteDrizzleDb {
  return db !== null && db !== undefined && !isDataHostHandle(db);
}

function isDataHostHandle(db: unknown): boolean {
  return (
    db !== null &&
    typeof db === 'object' &&
    'call' in db &&
    typeof (db as { call?: unknown }).call === 'function'
  );
}

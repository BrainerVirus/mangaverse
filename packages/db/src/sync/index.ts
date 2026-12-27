/**
 * The client sync engine (#226). Local SQLite remains the source of truth (spec S1);
 * this module records changes in an outbox, pushes them over the merged RPCs, pulls and
 * applies server rows in dependency order, and merges duplicate identities. It never
 * touches Supabase tables directly: `SyncTransport` is the only side door, and
 * `transport.ts` supplies the PostgREST implementation used by both the web renderer and
 * the Electron data host (#459).
 */
export { SyncEngine, createSyncEngine } from './engine.js';
export {
  clearSyncSession,
  enqueueAppSettingField,
  enqueueProviderSettingField,
  enqueueRecordDelete,
  enqueueRecordUpsert,
  getSyncSession,
  nextHlc,
  readSyncState,
  setSyncSession,
  writeSyncState,
} from './local-state.js';
export { applyPull, applyPulledRecord, applyPulledSettingField, drainPending } from './apply.js';
export {
  clearAuthSession,
  clearAccountSyncData,
  countPendingOutbox,
  getOrCreateDeviceId,
  readAuthSession,
  readKnownAccount,
  writeAuthSession,
  writeKnownAccount,
  type ClearedAccountData,
  type KnownAccount,
} from './account.js';
export {
  ensureFreshAuthSession,
  refreshAuthSession,
  requestSignInCode,
  verifySignInCode,
  type AuthFailure,
  type AuthFailureCode,
  type AuthResult,
  type AuthSuccess,
  type SignedInAuth,
  type SignInProof,
  type SupabaseAuthConfig,
  type SyncAuthSession,
} from './auth.js';
export type { SourceCatalogAnswer, SourceCatalogRequest } from './catalog.js';
export {
  configureSyncService,
  getSyncServiceConfig,
  readSyncOverview,
  resolveSyncServiceConfig,
  EMPTY_SYNC_OVERVIEW,
  type SyncCancelStartOverResult,
  type SyncChangeKeyResult,
  type SyncCreateTransferCodeResult,
  type SyncDeleteOutcome,
  type SyncKeyOverview,
  type SyncKeyOverviewResult,
  type SyncOpenKeyResult,
  type SyncOpenTransferKeyResult,
  type SyncOverview,
  type SyncPendingSignIn,
  type SyncRequestCodeResult,
  type SyncRevokeTransferCodeResult,
  type SyncRunOutcome,
  type SyncServiceConfig,
  type SyncServiceEnv,
  type SyncSessionActionResult,
  type SyncSessionInfo,
  type SyncSessionsResult,
  type SyncSetUpKeyResult,
  type SyncSignInChoice,
  type SyncSignInMode,
  type SyncSignInResult,
  type SyncStartOverKeyResult,
  type SyncStartSignInResult,
  type SyncWaitingCopy,
} from './operations.js';
export {
  createSupabaseSyncTransport,
  SyncRequestError,
  type SupabaseSyncConfig,
} from './transport.js';
export {
  enqueueLocalSnapshot,
  summarizeLocalSyncData,
  totalLocalCounts,
  type SyncLocalCounts,
} from './snapshot.js';
export type {
  OutboxEntry,
  SyncEngineOptions,
  SyncRunResult,
  SyncSession,
  SyncStateRow,
  SyncStopReason,
  SyncTransport,
} from './types.js';

// Browser-safe @app/db entry — no Node fs/url migration path.
// Callers name `AppDrizzleDb` for the `db` they pass around: a local database or a host handle.
export type { AppDb as AppDrizzleDb, DataHostHandle } from './data-host-handle.js';
export { DATA_HOST_HANDLE } from './data-host-handle.js';
export type { AppDrizzleDb as SqliteDrizzleDb } from './adapter.js';
export { createDrizzleFromSqlJs } from './client.js';
export {
  migrateDatabaseFromBundled,
  parseBundledMigrationFiles,
  type BundledMigrationFile,
  type BundledMigrationJournal,
  type BundledMigrationJournalEntry,
} from './bundled-migrations.js';
export { withTransaction } from './transactions.js';
export {
  SyncEngine,
  createSyncEngine,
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
  applyPull,
  applyPulledRecord,
  applyPulledSettingField,
  drainPending,
  clearAccountSyncData,
  clearAuthSession,
  countPendingOutbox,
  ensureFreshAuthSession,
  enqueueLocalSnapshot,
  getOrCreateDeviceId,
  readAuthSession,
  readKnownAccount,
  refreshAuthSession,
  requestSignInCode,
  verifySignInCode,
  summarizeLocalSyncData,
  totalLocalCounts,
  writeAuthSession,
  writeKnownAccount,
  type AuthFailure,
  type AuthFailureCode,
  type AuthResult,
  type AuthSuccess,
  type ClearedAccountData,
  type KnownAccount,
  type SignedInAuth,
  type SignInProof,
  type SupabaseAuthConfig,
  type SyncAuthSession,
  type SyncLocalCounts,
  type OutboxEntry,
  type SyncEngineOptions,
  type SyncRunResult,
  type SyncSession,
  type SyncSessionInfo,
  type SyncStateRow,
  type SyncStopReason,
  type SyncTransport,
} from './sync/index.js';
export {
  configureSyncService,
  getSyncServiceConfig,
  readSyncOverview,
  resolveSyncServiceConfig,
  EMPTY_SYNC_OVERVIEW,
  createSupabaseSyncTransport,
  SyncRequestError,
  type SupabaseSyncConfig,
  type SourceCatalogAnswer,
  type SourceCatalogRequest,
  type SyncDeleteOutcome,
  type SyncOverview,
  type SyncPendingSignIn,
  type SyncRequestCodeResult,
  type SyncRunOutcome,
  type SyncServiceConfig,
  type SyncServiceEnv,
  type SyncSessionActionResult,
  type SyncSessionsResult,
  type SyncSignInChoice,
  type SyncSignInMode,
  type SyncSignInResult,
  type SyncStartSignInResult,
} from './sync/index.js';
export {
  createDataHostClient,
  type DataHostClient,
  type DataHostClientPort,
} from './data-host-client.js';
export {
  DATA_HOST_ERROR,
  DataHostError,
  type CacheBlobKeyRewrite,
  type DataHostChangeEvent,
  type DataHostMessage,
  type DataHostOpenResult,
  type DataHostStatus,
  type RowChange,
  type SnapshotImportReport,
} from './data-host-protocol.js';
export {
  openPersistentDatabase,
  upgradeStoredDatabase,
  scrubLegacyAuth,
  cleanBrowserSnapshot,
  type FlushResult,
  type OpenPersistentDatabaseInput,
  type PersistentDatabase,
  type PersistentDatabaseMigrations,
} from './persistent-database.js';
export {
  createMemoryPersistedBytesStore,
  type PersistedBytesStore,
  type PersistedSnapshot,
} from './persisted-bytes-store.js';
// The browser data host worker serves the same repository procedures as the Electron host.
// This entry imports only their sources (no node:sqlite), so a Worker can bundle it.
export { createSerialQueue, stayInQueue, type OffQueue } from './host/serial-queue.js';
export {
  BACKGROUND_PROCEDURES,
  PROCEDURES,
  PROCEDURE_INPUTS,
  type ProcedureSpec,
} from './host/procedures.js';

export * from './routed.gen.js';
export type { AuthSessionStore } from './sync/account.js';
export type { AccountKeyStore } from './sync/sealed/key-store.js';

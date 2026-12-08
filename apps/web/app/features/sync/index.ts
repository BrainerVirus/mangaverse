/**
 * The sync feature (#227): invite-only sign-in, the first-sign-in preview, the
 * second-account choice, Settings status/controls, and the account lifecycle actions.
 * The engine and its Supabase transport live in the data port (`@/data/sync-repository`);
 * the #226 engine surface stays re-exported here for the feature's callers.
 */
export {
  assertLocalDrizzle,
  beginSyncSession,
  createSupabaseSyncTransport,
  createSyncEngineForSession,
  currentSyncSession,
  syncNow,
  type SupabaseSyncConfig,
  type SyncCredentials,
  type SyncEngine,
  type SyncRunResult,
  type SyncSession,
  type SyncTransport,
} from '@/data/sync-repository';
export {
  completeSignIn,
  deleteMySyncData,
  removeLocalSyncData,
  runSyncNow,
  signOut,
  startSignIn,
  uploadAfterGenerationStop,
  type PendingSignIn,
  type SignInChoice,
  type SignInResult,
  type StartSignInResult,
  type SyncRunOutcome,
} from './actions.js';
export {
  readSyncConfig,
  resolveSyncConfig,
  type SyncConfig,
  type SyncConfigEnv,
} from './config.js';
export {
  SyncSettingsSection,
  type SyncSettingsSectionProps,
} from './components/SyncSettingsSection.js';
export { formatLastSync, pendingLabel, uploadRows, type UploadRow } from './format.js';
export { syncQueryKeys } from './query-keys.js';
export { EMPTY_SYNC_OVERVIEW, loadSyncOverview, type SyncOverview } from './status.js';

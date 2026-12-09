/**
 * The sync feature (#227/#459): invite-only sign-in, the first-sign-in preview, the
 * second-account choice, Settings status/controls, and the account lifecycle actions.
 * The operations themselves live in `@app/db` and run beside the database: in the
 * Electron data host, or against the local sql.js database on web.
 */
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

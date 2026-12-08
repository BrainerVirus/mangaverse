import {
  assertLocalDrizzle,
  countPendingOutbox,
  currentSyncSession,
  isLocalSyncHandle,
  readAuthSession,
  readSyncState,
} from '@/data/sync-repository';

/**
 * The signed-in state a Settings page renders. Reads only the local bookkeeping rows;
 * `configured` comes from the build config, so a build without Supabase still explains
 * itself instead of hiding the section.
 */
export interface SyncOverview {
  readonly configured: boolean;
  /** False when the window holds the desktop data-host handle instead of SQLite. */
  readonly available: boolean;
  readonly signedIn: boolean;
  readonly email: string | null;
  readonly lastSyncedAt: string | null;
  readonly pending: number;
  /** True when another device deleted the account's sync data (spec lifecycle). */
  readonly generationStopped: boolean;
  readonly uploadLocalData: boolean;
}

export const EMPTY_SYNC_OVERVIEW: SyncOverview = {
  configured: false,
  available: false,
  signedIn: false,
  email: null,
  lastSyncedAt: null,
  pending: 0,
  generationStopped: false,
  uploadLocalData: true,
};

export function loadSyncOverview(db: unknown, configured: boolean): SyncOverview {
  if (db === null || db === undefined) return { ...EMPTY_SYNC_OVERVIEW, configured };
  if (!isLocalSyncHandle(db)) {
    return { ...EMPTY_SYNC_OVERVIEW, configured, available: false };
  }
  const local = assertLocalDrizzle(db);
  const auth = readAuthSession(local);
  const session = currentSyncSession(local);
  if (auth === undefined || session === undefined) {
    return { ...EMPTY_SYNC_OVERVIEW, configured, available: true };
  }
  const state = readSyncState(local, session.accountId);
  return {
    configured,
    available: true,
    signedIn: true,
    email: auth.email,
    lastSyncedAt: state.lastSyncedAt,
    pending: countPendingOutbox(local, session.accountId),
    generationStopped: state.generation > session.expectedGeneration,
    uploadLocalData: auth.uploadLocalData,
  };
}

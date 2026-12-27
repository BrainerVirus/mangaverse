import { getSyncOverview, type SyncOverview } from '@/data/sync-repository';

/**
 * The signed-in state a Settings page renders. Reads only the local bookkeeping rows;
 * `configured` comes from the build config, so a build without Supabase still explains
 * itself instead of hiding the section.
 *
 * On Electron the same call runs inside the data host, so the renderer never touches the
 * database and never sees a token.
 */
export type { SyncOverview };

export const EMPTY_SYNC_OVERVIEW: SyncOverview = {
  configured: false,
  available: false,
  signedIn: false,
  accountId: null,
  lastAccountId: null,
  email: null,
  lastSyncedAt: null,
  pending: 0,
  hasUnsentEdits: false,
  generationStopped: false,
  keyNeeded: false,
  keySetupNeeded: false,
  encrypted: false,
  uploadLocalData: true,
};

export function loadSyncOverview(db: unknown, configured: boolean): Promise<SyncOverview> {
  if (db === null || db === undefined) {
    return Promise.resolve({ ...EMPTY_SYNC_OVERVIEW, configured });
  }
  return getSyncOverview(
    db as Parameters<typeof getSyncOverview>[0],
    configured,
  ) as Promise<SyncOverview>;
}

/**
 * Reset comparison for a device returning after tombstone retention
 * (docs/overhaul/08-sync.md, lifecycle). Tombstones are kept 180 days; a device offline
 * longer compares its rows against the server:
 *
 * - a row that once reached the server and is now missing was deleted, and stays deleted;
 * - the same row edited locally since it last synced is a restore and uploads;
 * - a row that never reached the server is new and uploads.
 *
 * Pure so the table can be tested without a database.
 */

export type ResetDecision = 'keep-deleted' | 'restore' | 'upload-new' | 'in-sync';

export interface ResetComparisonInput {
  /** Whether the local device still holds the row. */
  readonly localExists: boolean;
  /** Whether the row was ever acknowledged by the server on this device. */
  readonly everReachedServer: boolean;
  /** Whether the local row changed after its last server acknowledgement. */
  readonly editedSinceLastSync: boolean;
  /** Whether the server currently holds a live (non-tombstone) row for this key. */
  readonly presentOnServer: boolean;
}

/**
 * Decides what to do with one record key after a reset comparison.
 *
 * `in-sync` covers both "server still has it" (nothing to do; the pull applies it) and a
 * local row that never existed and was never synced.
 */
export function resetDecision(input: ResetComparisonInput): ResetDecision {
  const { localExists, everReachedServer, editedSinceLastSync, presentOnServer } = input;

  if (presentOnServer) return 'in-sync';
  if (!localExists && !everReachedServer) return 'in-sync';

  if (!everReachedServer) {
    // Only a local row can reach here (guarded above): it is new and uploads.
    return localExists ? 'upload-new' : 'in-sync';
  }

  // The row once reached the server and is no longer there: it was deleted server-side.
  if (!localExists) return 'in-sync';
  return editedSinceLastSync ? 'restore' : 'keep-deleted';
}

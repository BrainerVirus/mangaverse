/**
 * The client sync engine (#226). Local SQLite remains the source of truth (spec S1);
 * this module records changes in an outbox, pushes them over the merged RPCs, pulls and
 * applies server rows in dependency order, and merges duplicate identities. It never
 * touches Supabase tables directly: `SyncTransport` is the only side door, and the web
 * feature supplies a PostgREST implementation with the user's JWT.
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
export type {
  OutboxEntry,
  SyncEngineOptions,
  SyncRunResult,
  SyncSession,
  SyncStateRow,
  SyncStopReason,
  SyncTransport,
} from './types.js';

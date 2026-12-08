/**
 * The sync feature's public API. The engine and its Supabase transport live in the data
 * port (`@/data/sync-repository`); this module is what the UI slice (#227) imports. There
 * is deliberately no UI here yet.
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

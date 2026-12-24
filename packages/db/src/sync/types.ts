import type {
  SyncDeleteResult,
  SyncHlc,
  SyncPerFieldCollection,
  SyncPullResult,
  SyncPushInput,
  SyncPushResult,
  SyncCollection,
} from '@app/shared';
import type { AppDrizzleDb } from '../adapter.js';

/** A generation rejection is batch-wide; no items were merged or acknowledged. */
type SyncPushOutcome =
  | { readonly kind: 'merged'; readonly result: SyncPushResult }
  | { readonly kind: 'generation-mismatch'; readonly generation: number };

/**
 * The Supabase surface the engine uses: three PostgREST RPCs and nothing else. The web
 * feature supplies a `fetch`-based implementation with the user's JWT; the Node
 * integration test supplies the same against the local stack. Keeping it an interface is
 * what makes the engine testable without a network.
 */
export interface SyncTransport {
  /** `sync.pull` — rows newer than the cursor, oldest first. */
  pull(input: { readonly cursor: number; readonly limit: number }): Promise<SyncPullResult>;
  /** `sync.push` — transactional merge by (hlc, device_id) at the pass's generation. */
  push(input: {
    readonly records: SyncPushInput;
    readonly generation: number;
  }): Promise<SyncPushOutcome>;
  /** `sync.delete_my_data` — deletes the caller's rows and bumps their generation. */
  deleteMyData(): Promise<SyncDeleteResult>;
  /** Reads the account generation through `sync.accounts` (RLS-scoped). */
  readGeneration(): Promise<number>;
}

/** A signed-in account and this device's identity. */
export interface SyncSession {
  readonly accountId: string;
  readonly deviceId: string;
  /** Generation the local device last observed; a newer server generation stops sync. */
  readonly expectedGeneration: number;
}

export interface SyncStateRow {
  /** Last `server_seq` pulled; the next pull starts after it. */
  readonly cursor: number;
  readonly generation: number;
  /** Device clock persisted between runs, so HLCs stay monotonic across restarts. */
  readonly clock: SyncHlc | null;
  /** Last server time seen, used to clamp a badly wrong local clock. */
  readonly serverTimeMs: number | null;
  /**
   * `server − local` at the last sync, when the server was ahead (a behind device), else
   * 0. `nextHlc` adds it so this device's later edits order near server time (FU6).
   */
  readonly serverOffsetMs: number | null;
  readonly lastSyncedAt: string | null;
  /**
   * The newest edit a finished push covered. One the server refused stays in the outbox, and
   * without this it would look unsent for ever.
   */
  readonly triedHlc?: SyncHlc | null;
}

/** One pending local change read from `sync_outbox`. */
export interface OutboxEntry {
  readonly id: string;
  readonly collection: SyncCollection | SyncPerFieldCollection;
  readonly recordKey: string;
  readonly field: string | null;
  readonly hlc: SyncHlc;
  readonly deviceId: string;
  readonly op: 'upsert' | 'delete';
  readonly payload: Readonly<Record<string, unknown>> | null;
}

export type SyncStopReason =
  | 'generation-mismatch'
  | 'not-configured'
  | 'server-unavailable'
  | 'rejected';

export interface SyncRunResult {
  readonly pushed: number;
  readonly pulled: number;
  readonly pendingHeld: number;
  readonly cursor: number;
  readonly stopped?: SyncStopReason;
  /** Items the server rejected with a reason other than `stale`. */
  readonly rejected: readonly { readonly collection?: string; readonly reason: string }[];
}

export interface SyncEngineOptions {
  readonly db: AppDrizzleDb;
  readonly transport: SyncTransport;
  readonly session: SyncSession;
  /** Injectable clock for tests; defaults to `Date.now`. */
  readonly now?: () => number;
  /** Pull page size; the server caps at 1000. */
  readonly pullLimit?: number;
  /** Push chunk size; the server caps at 1000. */
  readonly pushChunkSize?: number;
}

import type { SyncDeleteResult, SyncPullResult, SyncPushInput, SyncPushResult } from '@app/shared';
import {
  createSyncEngine,
  getSyncSession,
  setSyncSession,
  type SqliteDrizzleDb,
  type SyncEngine,
  type SyncRunResult,
  type SyncSession,
  type SyncTransport,
} from '@app/db/browser';

/**
 * Client sync port (#226). Features reach the engine through this data module, never
 * `@app/db` directly (AGENTS.md: renderer features use app/data ports). There is no UI
 * here: sign-in, the "what will upload" preview and account lifecycle are #227.
 *
 * The engine talks to Supabase only through the three merged PostgREST RPCs and the
 * RLS-scoped `sync.accounts` row. Local SQLite stays the source of truth (spec S1): a
 * paused or unreachable server only delays a sync; the app keeps reading and writing.
 */

export interface SupabaseSyncConfig {
  /** PostgREST base URL, e.g. `https://<ref>.supabase.co/rest/v1`. */
  readonly restUrl: string;
  readonly anonKey: string;
  readonly accessToken: string;
  /** Injectable for tests; defaults to the global `fetch`. */
  readonly fetchImpl?: typeof fetch;
}

export interface SyncCredentials extends SupabaseSyncConfig {
  readonly accountId: string;
  readonly deviceId: string;
  /** The generation this device has already accepted; a newer server one stops sync. */
  readonly generation: number;
}

export type { SyncEngine, SyncRunResult, SyncSession, SyncTransport };

function makeHeaders(config: SupabaseSyncConfig, profile: string): HeadersInit {
  return {
    apikey: config.anonKey,
    Authorization: `Bearer ${config.accessToken}`,
    'Content-Type': 'application/json',
    'Accept-Profile': profile,
    'Content-Profile': profile,
  };
}

async function request<T>(
  config: SupabaseSyncConfig,
  method: 'GET' | 'POST',
  path: string,
  body: unknown,
): Promise<T> {
  const fetchImpl = config.fetchImpl ?? fetch;
  const response = await fetchImpl(`${config.restUrl}${path}`, {
    method,
    headers: makeHeaders(config, 'sync'),
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const text = await response.text();
  if (!response.ok) {
    throw new Error(`sync request ${path} failed (${response.status}): ${text}`);
  }
  return (text.length === 0 ? null : JSON.parse(text)) as T;
}

/** Builds the `SyncTransport` the engine expects, over PostgREST RPCs only. */
export function createSupabaseSyncTransport(config: SupabaseSyncConfig): SyncTransport {
  return {
    pull: ({ cursor, limit }) =>
      request<SyncPullResult>(config, 'POST', '/rpc/pull', {
        p_cursor: cursor,
        p_limit: limit,
      }),
    push: (records: SyncPushInput) =>
      request<SyncPushResult>(config, 'POST', '/rpc/push', { p_records: records }),
    deleteMyData: () => request<SyncDeleteResult>(config, 'POST', '/rpc/delete_my_data', {}),
    async readGeneration() {
      const rows = await request<{ generation: number }[]>(
        config,
        'GET',
        '/accounts?select=generation',
        undefined,
      );
      return rows[0]?.generation ?? 0;
    },
  };
}

/**
 * Narrows the `db` a window holds to a local Drizzle handle. In the Electron data host
 * the handle routes repository calls; wiring the engine through that host is a
 * follow-up, so this refuses a host handle rather than running against the wrong object.
 */
export function assertLocalDrizzle(db: unknown): SqliteDrizzleDb {
  if (
    db !== null &&
    typeof db === 'object' &&
    'call' in db &&
    typeof (db as { call?: unknown }).call === 'function'
  ) {
    throw new Error(
      'The sync engine runs on a local Drizzle handle; the Electron data-host wiring is a follow-up (#227).',
    );
  }
  return db as SqliteDrizzleDb;
}

/** Reads the account/device this database last signed in with, if any. */
export function currentSyncSession(db: SqliteDrizzleDb): SyncSession | undefined {
  return getSyncSession(db);
}

/** Persists the account after sign-in (#227 calls this once the invite is redeemed). */
export function beginSyncSession(db: SqliteDrizzleDb, session: SyncSession): void {
  setSyncSession(db, session);
}

/** Builds an engine for one signed-in account and a local SQLite handle. */
export function createSyncEngineForSession(
  db: SqliteDrizzleDb,
  credentials: SyncCredentials,
): SyncEngine {
  return createSyncEngine({
    db,
    transport: createSupabaseSyncTransport(credentials),
    session: {
      accountId: credentials.accountId,
      deviceId: credentials.deviceId,
      expectedGeneration: credentials.generation,
    },
  });
}

/** One push/pull pass; the caller owns retry/backoff and must not block local use on it. */
export function syncNow(db: SqliteDrizzleDb, credentials: SyncCredentials): Promise<SyncRunResult> {
  return createSyncEngineForSession(db, credentials).syncNow();
}

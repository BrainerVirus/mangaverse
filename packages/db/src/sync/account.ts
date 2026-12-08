import { eq } from 'drizzle-orm';
import type { AppDrizzleDb } from '../adapter.js';
import { syncAcked, syncOutbox, syncPending, syncSettingState, syncState } from '../schema.js';
import type { SyncAuthSession } from './auth.js';
import { getSyncSession } from './local-state.js';

/**
 * Account bookkeeping (#227): the token session, the last account this device saw, a
 * stable device id, and the per-account rows a local-removal action clears.
 *
 * Everything lives in `sync_state`, the existing bookkeeping table that is itself never
 * synced and never exported in a backup. Tokens therefore stay on the device: spec S8
 * keeps them out of the sync flow, and signing out leaves the local library untouched.
 */

const AUTH_KEY = 'auth';
const KNOWN_ACCOUNT_KEY = 'known-account';
const DEVICE_KEY = 'device-id';

/** The last account that signed in on this device, kept across sign-out. */
export interface KnownAccount {
  readonly accountId: string;
  readonly email: string;
  readonly deviceId: string;
}

function readValue<T>(db: AppDrizzleDb, key: string): T | undefined {
  const row = db.select().from(syncState).where(eq(syncState.key, key)).get();
  return row === undefined ? undefined : (row.valueJson as T);
}

function writeValue(db: AppDrizzleDb, key: string, value: unknown, now: number): void {
  const updatedAt = new Date(now).toISOString();
  db.insert(syncState)
    .values({ key, valueJson: value, updatedAt })
    .onConflictDoUpdate({ target: syncState.key, set: { valueJson: value, updatedAt } })
    .run();
}

function deleteValue(db: AppDrizzleDb, key: string): void {
  db.delete(syncState).where(eq(syncState.key, key)).run();
}

export function readAuthSession(db: AppDrizzleDb): SyncAuthSession | undefined {
  return readValue<SyncAuthSession>(db, AUTH_KEY);
}

export function writeAuthSession(
  db: AppDrizzleDb,
  session: SyncAuthSession,
  now = Date.now(),
): void {
  writeValue(db, AUTH_KEY, session, now);
}

/** Drops the tokens only; the local library and the held outbox stay. */
export function clearAuthSession(db: AppDrizzleDb): void {
  deleteValue(db, AUTH_KEY);
}

export function readKnownAccount(db: AppDrizzleDb): KnownAccount | undefined {
  return readValue<KnownAccount>(db, KNOWN_ACCOUNT_KEY);
}

export function writeKnownAccount(db: AppDrizzleDb, account: KnownAccount, now = Date.now()): void {
  writeValue(db, KNOWN_ACCOUNT_KEY, account, now);
}

/**
 * A device id that survives sign-out and account switches, so the hybrid clock has one
 * tiebreak identity per device. Falls back to the active session and then a new UUID.
 */
export function getOrCreateDeviceId(db: AppDrizzleDb): string {
  const stored = readValue<string>(db, DEVICE_KEY);
  if (typeof stored === 'string' && stored.length > 0) return stored;
  const fromSession = getSyncSession(db)?.deviceId;
  const deviceId =
    fromSession !== undefined && fromSession.length > 0 ? fromSession : crypto.randomUUID();
  writeValue(db, DEVICE_KEY, deviceId, Date.now());
  return deviceId;
}

export function countPendingOutbox(db: AppDrizzleDb, accountId: string): number {
  return db
    .select({ id: syncOutbox.id })
    .from(syncOutbox)
    .where(eq(syncOutbox.accountId, accountId))
    .all().length;
}

export interface ClearedAccountData {
  readonly outbox: number;
  readonly acked: number;
  readonly pending: number;
  readonly settingState: number;
}

function countRows(rows: readonly unknown[]): number {
  return rows.length;
}

/**
 * Clears everything this device holds for one account: pending changes, applied/pending
 * pull bookkeeping, per-field state and the engine cursor. Library rows are device data,
 * not account rows, so they stay; another account's rows are never touched.
 */
export function clearAccountSyncData(db: AppDrizzleDb, accountId: string): ClearedAccountData {
  const outbox = countRows(
    db
      .select({ id: syncOutbox.id })
      .from(syncOutbox)
      .where(eq(syncOutbox.accountId, accountId))
      .all(),
  );
  const acked = countRows(
    db
      .select({ collection: syncAcked.collection })
      .from(syncAcked)
      .where(eq(syncAcked.accountId, accountId))
      .all(),
  );
  const pending = countRows(
    db
      .select({ collection: syncPending.collection })
      .from(syncPending)
      .where(eq(syncPending.accountId, accountId))
      .all(),
  );
  const settingState = countRows(
    db
      .select({ collection: syncSettingState.collection })
      .from(syncSettingState)
      .where(eq(syncSettingState.accountId, accountId))
      .all(),
  );

  db.delete(syncOutbox).where(eq(syncOutbox.accountId, accountId)).run();
  db.delete(syncAcked).where(eq(syncAcked.accountId, accountId)).run();
  db.delete(syncPending).where(eq(syncPending.accountId, accountId)).run();
  db.delete(syncSettingState).where(eq(syncSettingState.accountId, accountId)).run();
  deleteValue(db, `state:${accountId}`);

  return { outbox, acked, pending, settingState };
}

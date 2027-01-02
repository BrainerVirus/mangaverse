import { eq, max } from 'drizzle-orm';
import type { AppDrizzleDb } from '../adapter.js';
import { syncAcked, syncOutbox, syncPending, syncSettingState, syncState } from '../schema.js';
import { withTransaction } from '../transactions.js';
import type { AuthResult, SignedInAuth, SignInProof, SyncAuthSession } from './auth.js';
import { clearSyncSession, getSyncSession, resetSyncState } from './local-state.js';
import type { AccountKeyStore } from './sealed/key-store.js';

/**
 * Only metadata goes in sync_state. The live credential belongs to one host handle.
 */

const AUTH_KEY = 'auth';
const ACTIVE = 'active-auth-v2';
const MIGRATED = 'auth-migrated-v2';
type Metadata = Pick<SyncAuthSession, 'userId' | 'email' | 'uploadLocalData'> & { id: string };

export interface AuthSessionStore {
  cancelPreview?(slot: string): Promise<void>;
  valid?(slot: string): boolean;
  readonly kind: 'browser' | 'desktop';
  /** Where the keys that open encrypted accounts are kept (#764). */
  readonly keys?: AccountKeyStore;
  read(subject: string, id: string): Promise<string | null>;
  save(subject: string, id: string, refresh: string): Promise<boolean>;
  clear(subject: string, id: string): Promise<void>;
  revoke?(session: SyncAuthSession): Promise<void>;
  verify?(input: SignInProof): Promise<AuthResult<SignedInAuth>>;
  refresh?(session: SyncAuthSession): Promise<AuthResult<SyncAuthSession>>;
}

// The fallback's stable Proxy forwards `query` to the current Drizzle connection.
// Keying on the Proxy itself would lose the store and bypass the broker.
const stores = new WeakMap<object, AuthSessionStore>();
const live = new WeakMap<object, SyncAuthSession>();
export function sessionStore(db: AppDrizzleDb) {
  return stores.get(db.query);
}

function metadata(session: SyncAuthSession, id: string): Metadata {
  const { userId, email, uploadLocalData } = session;
  return { userId, email, uploadLocalData, id };
}

/** Open before serving any requests. A crash before commit repeats the seal;
 * after commit only the opaque slot name and the consent survive in SQLite. */
export async function initializeAuth(db: AppDrizzleDb, store: AuthSessionStore): Promise<void> {
  live.delete(db.query);
  stores.set(db.query, store);
  const legacy = readValue<SyncAuthSession>(db, AUTH_KEY);
  const subject = getSyncSession(db)?.accountId;
  if (legacy !== undefined) {
    const migrate =
      store.kind === 'desktop' &&
      !readValue(db, MIGRATED) &&
      legacy?.userId === subject &&
      typeof legacy?.refreshToken === 'string';
    const id = 'legacy';
    const sealed = migrate && (await store.save(legacy.userId, id, legacy.refreshToken));
    withTransaction(db, (tx) => {
      deleteValue(tx, AUTH_KEY);
      writeValue(tx, MIGRATED, true, Date.now());
      if (sealed) writeValue(tx, ACTIVE, metadata(legacy, id), Date.now());
      else {
        deleteValue(tx, ACTIVE);
        clearSyncSession(tx);
      }
    });
    if (sealed) live.set(db.query, { ...legacy, refreshToken: '', slot: id });
    return;
  }
  const active = readValue<Metadata>(db, ACTIVE);
  if (!active || active.userId !== subject) {
    if (subject !== undefined) clearSyncSession(db);
    return;
  }
  const refreshToken = await store.read(subject, active.id);
  if (refreshToken === null) {
    deleteValue(db, ACTIVE);
    clearSyncSession(db);
    return;
  }
  live.set(db.query, {
    ...active,
    slot: active.id,
    refreshToken: '',
    accessToken: '',
    expiresAt: 0,
  });
}

export async function persistSession(
  db: AppDrizzleDb,
  session: SyncAuthSession,
  now: number,
  replace = false,
) {
  const store = sessionStore(db);
  const previous = readValue<Metadata>(db, ACTIVE);
  const before = live.get(db.query);
  const connection = db.query;
  const id =
    store?.kind === 'browser'
      ? session.slot
      : !replace && previous
        ? previous.id
        : crypto.randomUUID();
  if (!id) return false;
  if (store) {
    if (!replace && previous && !session.refreshToken && store.kind === 'desktop') {
      writeValue(db, ACTIVE, metadata(session, id), now);
      live.set(db.query, session);
      return true;
    }
    const saved = await store.save(session.userId, id, session.refreshToken);
    if (
      (!saved && store.kind === 'browser') ||
      db.query !== connection ||
      live.get(connection) !== before
    )
      return false;
    if (!saved) deleteValue(db, ACTIVE);
    else if (
      previous?.id !== id ||
      previous.userId !== session.userId ||
      previous.uploadLocalData !== session.uploadLocalData ||
      previous.email !== session.email
    ) {
      writeValue(db, ACTIVE, metadata(session, id), now);
    }
    if (previous && (previous.id !== id || !saved)) await store.clear(previous.userId, previous.id);
    if (live.get(db.query) !== before) return false;
    if (saved) {
      live.set(db.query, { ...session, slot: id, refreshToken: '' });
      return true;
    }
  }
  live.set(db.query, session);
  return true;
}

export async function forgetSession(db: AppDrizzleDb) {
  const session = readAuthSession(db);
  const active = readValue<Metadata>(db, ACTIVE);
  clearAuthSession(db);
  clearSyncSession(db);
  if (active) await sessionStore(db)?.clear(active.userId, active.id);
  if (session?.accessToken) await sessionStore(db)?.revoke?.(session);
}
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
  const session = live.get(db.query);
  if (session?.slot && sessionStore(db)?.valid?.(session.slot) === false) return undefined;
  return session;
}

export function writeAuthSession(
  db: AppDrizzleDb,
  session: SyncAuthSession,
  _now = Date.now(),
): void {
  live.set(db.query, session);
}

/** Drops the tokens only; the local library and the held outbox stay. */
export function clearAuthSession(db: AppDrizzleDb): void {
  live.delete(db.query);
  deleteValue(db, ACTIVE);
  deleteValue(db, AUTH_KEY);
}

export function readKnownAccount(db: AppDrizzleDb): KnownAccount | undefined {
  return readValue<KnownAccount>(db, KNOWN_ACCOUNT_KEY);
}

export function writeKnownAccount(db: AppDrizzleDb, account: KnownAccount, now = Date.now()): void {
  writeValue(db, KNOWN_ACCOUNT_KEY, account, now);
}

const SESSION_LABEL_KEY = 'session-device-label';

/** The user-chosen name for this install's sessions (S5); display-only, never authority. */
export function readSessionLabel(db: AppDrizzleDb): string | undefined {
  const label = readValue<string>(db, SESSION_LABEL_KEY);
  return typeof label === 'string' && label.length > 0 ? label : undefined;
}

export function writeSessionLabel(db: AppDrizzleDb, label: string, now = Date.now()): void {
  writeValue(db, SESSION_LABEL_KEY, label, now);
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

/** Clock text sorts in clock order, so the greatest one is the latest edit. */
export function newestPendingEdit(db: AppDrizzleDb, accountId: string): string | null {
  const row = db
    .select({ hlc: max(syncOutbox.hlc) })
    .from(syncOutbox)
    .where(eq(syncOutbox.accountId, accountId))
    .get();
  return row?.hlc ?? null;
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
  resetSyncState(db, accountId);

  return { outbox, acked, pending, settingState };
}

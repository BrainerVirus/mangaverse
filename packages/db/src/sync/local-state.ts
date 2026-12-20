import { eq } from 'drizzle-orm';
import {
  advanceHlc,
  appSettingSyncPolicy,
  calibratedNowMs,
  providerSettingSyncPolicy,
  type SyncCollection,
  type SyncPerFieldCollection,
} from '@app/shared';
import type { AppDrizzleDb } from '../adapter.js';
import { syncOutbox, syncState } from '../schema.js';
import type { SyncSession, SyncStateRow } from './types.js';

/** The key that holds the signed-in account/device; absent when sync is not configured. */
const SESSION_KEY = 'account';

function stateKey(accountId: string): string {
  return `state:${accountId}`;
}

function nowIso(now: number): string {
  return new Date(now).toISOString();
}

function readValue<T>(db: AppDrizzleDb, key: string): T | undefined {
  const row = db.select().from(syncState).where(eq(syncState.key, key)).get();
  return row === undefined ? undefined : (row.valueJson as T);
}

function writeValue(db: AppDrizzleDb, key: string, value: unknown, now: number): void {
  const updatedAt = nowIso(now);
  db.insert(syncState)
    .values({ key, valueJson: value, updatedAt })
    .onConflictDoUpdate({ target: syncState.key, set: { valueJson: value, updatedAt } })
    .run();
}

/** The signed-in account/device for this database, or `undefined` when sync is off. */
export function getSyncSession(db: AppDrizzleDb): SyncSession | undefined {
  return readValue<SyncSession>(db, SESSION_KEY);
}

export function setSyncSession(db: AppDrizzleDb, session: SyncSession, now = Date.now()): void {
  writeValue(db, SESSION_KEY, session, now);
}

export function clearSyncSession(db: AppDrizzleDb): void {
  db.delete(syncState).where(eq(syncState.key, SESSION_KEY)).run();
}

const EMPTY_STATE: SyncStateRow = {
  cursor: 0,
  generation: 0,
  clock: null,
  serverTimeMs: null,
  serverOffsetMs: null,
  lastSyncedAt: null,
};

export function readSyncState(db: AppDrizzleDb, accountId: string): SyncStateRow {
  return readValue<SyncStateRow>(db, stateKey(accountId)) ?? EMPTY_STATE;
}

export function writeSyncState(
  db: AppDrizzleDb,
  accountId: string,
  patch: Partial<SyncStateRow>,
  now = Date.now(),
): SyncStateRow {
  const next: SyncStateRow = { ...readSyncState(db, accountId), ...patch };
  writeValue(db, stateKey(accountId), next, now);
  return next;
}

/**
 * Advances and persists the device HLC. Every enqueue calls this so events stay
 * monotonic across restarts and across multiple changes in one transaction. The
 * persisted value is the source of truth; the caller's `last` is only a hint.
 *
 * A device whose clock runs behind the server keeps editing at that wrong wall time even
 * after a sync, because `advanceHlc` only bumps the counter past the adopted clock. The
 * persisted server offset (server − local at the last sync) is applied here so a later
 * edit gets a wall time near the server's, not one frozen at the sync moment (FU6). The
 * offset is bounded by `calibratedNowMs`, and `advanceHlc` still keeps the result
 * monotonic, so this can only move an event forward.
 */
export function nextHlc(
  db: AppDrizzleDb,
  accountId: string,
  now = Date.now(),
): { readonly hlc: string; readonly state: SyncStateRow } {
  const state = readSyncState(db, accountId);
  const clock = advanceHlc(state.clock, calibratedNowMs(now, state.serverOffsetMs));
  const next: SyncStateRow = { ...state, clock: clock.hlc };
  writeValue(db, stateKey(accountId), next, now);
  return { hlc: clock.hlc, state: next };
}

function enqueue(
  db: AppDrizzleDb,
  input: {
    readonly accountId: string;
    readonly collection: SyncCollection | SyncPerFieldCollection;
    readonly recordKey: string;
    readonly field: string;
    readonly op: 'upsert' | 'delete';
    readonly payload: Readonly<Record<string, unknown>> | null;
  },
  now: number,
): void {
  const { hlc } = nextHlc(db, input.accountId, now);
  const deviceId = getSyncSession(db)?.deviceId ?? '';
  const createdAt = nowIso(now);
  db.insert(syncOutbox)
    .values({
      id: crypto.randomUUID(),
      accountId: input.accountId,
      collection: input.collection,
      recordKey: input.recordKey,
      field: input.field,
      hlc,
      deviceId,
      op: input.op,
      payloadJson: input.payload,
      createdAt,
    })
    .onConflictDoUpdate({
      target: [syncOutbox.accountId, syncOutbox.collection, syncOutbox.recordKey, syncOutbox.field],
      set: {
        hlc,
        deviceId,
        op: input.op,
        payloadJson: input.payload,
        createdAt,
      },
    })
    .run();
}

/**
 * Records a whole-record change in the same transaction as the local write. A no-op when
 * no account is signed in, so a local-only user keeps nothing to sync (S2). An empty
 * `field` marks a whole record; the unique index needs a value, and '' is that value.
 */
export function enqueueRecordUpsert(
  db: AppDrizzleDb,
  collection: SyncCollection | SyncPerFieldCollection,
  recordKey: string,
  payload: Readonly<Record<string, unknown>>,
  now = Date.now(),
): void {
  const session = getSyncSession(db);
  if (session === undefined) return;
  enqueue(
    db,
    {
      accountId: session.accountId,
      collection,
      recordKey,
      field: '',
      op: 'upsert',
      payload,
    },
    now,
  );
}

/** Records a tombstone in the same transaction as the local delete. */
export function enqueueRecordDelete(
  db: AppDrizzleDb,
  collection: SyncCollection | SyncPerFieldCollection,
  recordKey: string,
  now = Date.now(),
): void {
  const session = getSyncSession(db);
  if (session === undefined) return;
  enqueue(
    db,
    {
      accountId: session.accountId,
      collection,
      recordKey,
      field: '',
      op: 'delete',
      payload: null,
    },
    now,
  );
}

/**
 * Records one shareable app setting field. Unmarked and device-only keys are dropped here,
 * so nothing on the device that should not leave can be enqueued even by mistake.
 */
export function enqueueAppSettingField(
  db: AppDrizzleDb,
  key: string,
  value: unknown,
  now = Date.now(),
): void {
  enqueueAppSettingRecordField(db, 'global', key, value, now);
}

/**
 * Records one shareable app setting field on an explicit record key, so account-scoped
 * records (such as onboarding completion) merge independently without touching the
 * shared `global` settings blob. Unshareable fields are dropped here.
 */
export function enqueueAppSettingRecordField(
  db: AppDrizzleDb,
  recordKey: string,
  field: string,
  value: unknown,
  now = Date.now(),
): void {
  if (appSettingSyncPolicy(field) !== 'share') return;
  const session = getSyncSession(db);
  if (session === undefined) return;
  enqueue(
    db,
    {
      accountId: session.accountId,
      collection: 'app_settings',
      recordKey,
      field,
      op: 'upsert',
      payload: { value },
    },
    now,
  );
}

/** Records one shareable provider setting field (device-only keys are dropped). */
export function enqueueProviderSettingField(
  db: AppDrizzleDb,
  providerId: string,
  key: string,
  value: unknown,
  now = Date.now(),
): void {
  if (providerSettingSyncPolicy(providerId, key) !== 'share') return;
  const session = getSyncSession(db);
  if (session === undefined) return;
  enqueue(
    db,
    {
      accountId: session.accountId,
      collection: 'provider_settings',
      recordKey: providerId,
      field: key,
      op: 'upsert',
      payload: { value },
    },
    now,
  );
}

import { and, asc, eq, max } from 'drizzle-orm';
import {
  advanceHlc,
  appSettingSyncPolicy,
  calibratedNowMs,
  compareHlc,
  encodeHlc,
  HLC_MAX_AHEAD_MS,
  parseHlc,
  providerSettingSyncPolicy,
  type SyncCollection,
  type SyncPerFieldCollection,
} from '@app/shared';
import type { AppDrizzleDb } from '../adapter.js';
import { syncAcked, syncOutbox, syncSettingState, syncState } from '../schema.js';
import { withTransaction } from '../transactions.js';
import type { SyncSession, SyncStateRow } from './types.js';

/** The key that holds the signed-in account/device; absent when sync is not configured. */
const SESSION_KEY = 'account';

function stateKey(accountId: string): string {
  return `state:${accountId}`;
}

/**
 * Downgrade-protection watermarks (`sealed`, `lastKeyNo`) live in their own row so high-frequency
 * `nextHlc` writes to `state:<account>` on a stale tab cannot overwrite them in snapshot merges.
 */
function watermarkKey(accountId: string): string {
  return `seal:${accountId}`;
}

interface SealWatermark {
  readonly sealed?: boolean;
  readonly lastKeyNo?: number;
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

function mergeWatermark(
  base: SealWatermark | undefined,
  watermark: SealWatermark | undefined,
): SealWatermark {
  const sealed = base?.sealed === true || watermark?.sealed === true;
  const lastKeyNo = Math.max(base?.lastKeyNo ?? 0, watermark?.lastKeyNo ?? 0);
  return {
    ...(sealed ? { sealed: true } : {}),
    ...(lastKeyNo > 0 ? { lastKeyNo } : {}),
  };
}

function stripWatermark(state: SyncStateRow): SyncStateRow {
  const { sealed: _sealed, lastKeyNo: _lastKeyNo, ...rest } = state;
  return rest;
}

function watermarkEquals(left: SealWatermark | undefined, right: SealWatermark): boolean {
  return (left?.sealed === true) === (right.sealed === true) && left?.lastKeyNo === right.lastKeyNo;
}

function persistWatermark(
  db: AppDrizzleDb,
  accountId: string,
  watermark: SealWatermark,
  stored: SealWatermark | undefined,
  now: number,
): void {
  if (
    (watermark.sealed === true || watermark.lastKeyNo !== undefined) &&
    !watermarkEquals(stored, watermark)
  ) {
    writeValue(db, watermarkKey(accountId), watermark, now);
  }
}

export function readSyncState(db: AppDrizzleDb, accountId: string): SyncStateRow {
  const base = readValue<SyncStateRow>(db, stateKey(accountId)) ?? EMPTY_STATE;
  const watermark = mergeWatermark(base, readValue<SealWatermark>(db, watermarkKey(accountId)));
  if (watermark.sealed !== true && watermark.lastKeyNo === undefined) return base;
  return { ...base, ...watermark };
}

export function writeSyncState(
  db: AppDrizzleDb,
  accountId: string,
  patch: Partial<SyncStateRow>,
  now = Date.now(),
): SyncStateRow {
  const base = readValue<SyncStateRow>(db, stateKey(accountId)) ?? EMPTY_STATE;
  const stored = readValue<SealWatermark>(db, watermarkKey(accountId));
  const watermark = mergeWatermark(mergeWatermark(base, stored), patch);
  persistWatermark(db, accountId, watermark, stored, now);
  const { sealed: _ps, lastKeyNo: _pk, ...statePatch } = patch;
  const nextBase: SyncStateRow = { ...stripWatermark(base), ...statePatch };
  writeValue(db, stateKey(accountId), nextBase, now);
  return { ...nextBase, ...watermark };
}

/**
 * Clears one account's sync bookkeeping (cursor, clock, device names, last sync time) while
 * keeping the downgrade-protection watermarks (`sealed` and `lastKeyNo`), so removing local
 * data never lets a server downgrade an encrypted account back to the readable store.
 */
export function resetSyncState(db: AppDrizzleDb, accountId: string, now = Date.now()): void {
  const key = stateKey(accountId);
  const previous = readValue<SyncStateRow>(db, key);
  const stored = readValue<SealWatermark>(db, watermarkKey(accountId));
  const migrated = mergeWatermark(previous, stored);
  persistWatermark(db, accountId, migrated, stored, now);
  db.delete(syncState).where(eq(syncState.key, key)).run();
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
  const base = readValue<SyncStateRow>(db, stateKey(accountId)) ?? EMPTY_STATE;
  const stored = readValue<SealWatermark>(db, watermarkKey(accountId));
  const watermark = mergeWatermark(base, stored);
  persistWatermark(db, accountId, watermark, stored, now);
  const clock = advanceHlc(base.clock, calibratedNowMs(now, base.serverOffsetMs));
  const nextBase = { ...stripWatermark(base), clock: clock.hlc };
  writeValue(db, stateKey(accountId), nextBase, now);
  return { hlc: clock.hlc, state: { ...nextBase, ...watermark } };
}

/**
 * Corrects the edits of a device whose clock is too far ahead, by what it is ahead now. An edit
 * still orders after the version it changed, and the device clock comes back too, though never
 * below a clock this device has already seen accepted.
 */
export function restampAheadEdits(
  db: AppDrizzleDb,
  accountId: string,
  serverTimeMs: number,
  localNowMs: number,
): void {
  const aheadMs = Math.max(0, localNowMs - serverTimeMs);
  withTransaction(db, (tx) => {
    const seen = [syncAcked, syncSettingState].map(
      (table) =>
        tx
          .select({ hlc: max(table.hlc) })
          .from(table)
          .where(eq(table.accountId, accountId))
          .get()?.hlc ?? '',
    );
    let clock = [encodeHlc(serverTimeMs, 0), ...seen].reduce(later);
    const edits = tx
      .select()
      .from(syncOutbox)
      .where(eq(syncOutbox.accountId, accountId))
      .orderBy(asc(syncOutbox.hlc))
      .all();
    for (const edit of edits) {
      const { wallMs, counter } = parseHlc(edit.hlc) ?? { wallMs: 0, counter: 0 };
      let { hlc } = edit;
      if (wallMs > serverTimeMs + HLC_MAX_AHEAD_MS) {
        const corrected = Math.min(wallMs - aheadMs, serverTimeMs);
        const base = knownClock(tx, accountId, edit);
        hlc = encodeHlc(corrected, counter);
        if (compareHlc(hlc, base) <= 0) hlc = advanceHlc(base, corrected).hlc;
        tx.update(syncOutbox).set({ hlc }).where(eq(syncOutbox.id, edit.id)).run();
      }
      clock = later(clock, hlc);
    }
    writeSyncState(tx, accountId, { clock }, localNowMs);
  });
}

function later(left: string, right: string): string {
  return compareHlc(left, right) >= 0 ? left : right;
}

/** The clock of the version this device last sent or applied, or '' for a new record. */
function knownClock(
  db: AppDrizzleDb,
  accountId: string,
  edit: { readonly collection: string; readonly recordKey: string; readonly field: string | null },
): string {
  const table = (edit.field ?? '') === '' ? syncAcked : syncSettingState;
  return (
    db
      .select({ hlc: table.hlc })
      .from(table)
      .where(
        and(
          eq(table.accountId, accountId),
          eq(table.collection, edit.collection),
          eq(table.recordKey, edit.recordKey),
          eq(table.field, edit.field ?? ''),
        ),
      )
      .get()?.hlc ?? ''
  );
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

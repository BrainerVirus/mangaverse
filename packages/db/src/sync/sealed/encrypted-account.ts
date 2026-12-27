import { advanceHlc, type KeyState, type NewKeyArgs } from '@app/shared';
import type { AppDrizzleDb } from '../../adapter.js';
import { clearAccountSyncData } from '../account.js';
import { getSyncSession, readSyncState, writeSyncState } from '../local-state.js';
import { enqueueLocalSnapshot } from '../snapshot.js';
import {
  createSupabaseSyncTransport,
  createSyncCaller,
  SyncRequestError,
  type CallSync,
  type SupabaseSyncConfig,
} from '../transport.js';
import type { DeviceName, SyncSession, SyncTransport } from '../types.js';
import {
  createAccountKey,
  deriveAccountKeys,
  hashWriteProof,
  openKeySlot,
  sealKeySlot,
} from './account-key.js';
import { fromBase64, toBase64 } from './base64.js';
import { forgetKey, holdKey, readAccountKey, readHeldKey, type HeldKey } from './key-store.js';
import type { Bytes } from './primitives.js';
import { createRecoveryCode, readRecoveryCode } from './recovery-code.js';
import { createSealedSyncTransport } from './sealed-transport.js';
import { createTransferSecret, formatTransferCode, readTransferCode } from './transfer-code.js';

/**
 * Raise it when the app learns to read rows it left out before: a new row version, or a new
 * collection that is stored field by field. Every device then reads the account from the start.
 */
const SEALED_READER = 1;

/** How long a `supported: false` observation from `key_state` is reused to avoid redundant probes. */
const KEY_STATE_UNSUPPORTED_TTL_MS = 30_000;

const EMPTY_KEY_STATE: KeyState = {
  key_no: null,
  last_key_no: 0,
  sealed: false,
  slots: [],
  waiting: [],
};

const UNSUPPORTED_KEY_OVERVIEW: SyncKeyOverview = {
  supported: false,
  hasServerKey: false,
  serverKeyNo: null,
  hasKey: false,
  keyNeeded: false,
  sealed: false,
  hasReadableData: false,
  canSetUpKey: false,
  waitingCopies: [],
};

/** Per-database cache of observed pre-M6 (`supported: false`) endpoints, keyed by restUrl + account. */
const unsupportedKeyStateCache = new WeakMap<AppDrizzleDb, Map<string, number>>();

function keyStateCacheKey(restUrl: string, accountId: string): string {
  return `${restUrl.replace(/\/+$/, '')}\0${accountId}`;
}

/** Clears cached `key_state` support observations for one account or the whole database. */
export function clearCachedKeyState(db: AppDrizzleDb, accountId?: string): void {
  if (accountId === undefined) {
    unsupportedKeyStateCache.delete(db);
    return;
  }
  const entries = unsupportedKeyStateCache.get(db);
  if (entries === undefined) return;
  const suffix = `\0${accountId}`;
  for (const key of entries.keys()) {
    if (key.endsWith(suffix)) entries.delete(key);
  }
}

function recordUnsupportedKeyState(
  db: AppDrizzleDb,
  restUrl: string,
  accountId: string,
  now: number,
): void {
  let entries = unsupportedKeyStateCache.get(db);
  if (entries === undefined) {
    entries = new Map();
    unsupportedKeyStateCache.set(db, entries);
  }
  entries.set(keyStateCacheKey(restUrl, accountId), now);
}

/**
 * Returns a cached `supported: false` overview if `key_state` recently reported an unencrypted
 * pre-M6 endpoint for this `(db, restUrl, accountId)`. Refuses if the account is known sealed.
 */
export function readCachedUnsupportedKeyOverview(
  db: AppDrizzleDb,
  restUrl: string,
  accountId: string,
  now: number,
): SyncKeyOverview | undefined {
  const entries = unsupportedKeyStateCache.get(db);
  const key = keyStateCacheKey(restUrl, accountId);
  const recordedAt = entries?.get(key);
  if (recordedAt === undefined) return undefined;
  if (now < recordedAt || now - recordedAt >= KEY_STATE_UNSUPPORTED_TTL_MS) {
    entries?.delete(key);
    return undefined;
  }
  const known = readSyncState(db, accountId);
  if (known.sealed === true || (known.lastKeyNo ?? 0) > 0) {
    entries?.delete(key);
    return undefined;
  }
  return UNSUPPORTED_KEY_OVERVIEW;
}

function isKeyState(value: unknown): value is KeyState {
  if (typeof value !== 'object' || value === null) return false;
  const record = value as Record<string, unknown>;
  const keyNo = record.key_no;
  return (
    (keyNo === null || (typeof keyNo === 'number' && Number.isInteger(keyNo) && keyNo > 0)) &&
    typeof record.last_key_no === 'number' &&
    Number.isInteger(record.last_key_no) &&
    record.last_key_no >= 0 &&
    typeof record.sealed === 'boolean' &&
    Array.isArray(record.slots) &&
    Array.isArray(record.waiting)
  );
}

function isRefused(error: unknown, code: string): boolean {
  return error instanceof SyncRequestError && error.code === code;
}

/** Definitive non-execution HTTP 4xx (such as 401 before refresh retry or 400/403). */
function isDefinitiveNonExecution(error: unknown): boolean {
  return error instanceof SyncRequestError && error.status >= 400 && error.status < 500;
}

/** Either store for one pass, or the news that this device must open or create the key first. */
export type AccountStore =
  | {
      readonly kind: 'open';
      readonly transport: SyncTransport;
      /** True when this store uses the account key (and its write proof). */
      readonly keyed?: boolean;
      /** Tells the person's other devices this one's name, if it changed. After a pass. */
      readonly shareDeviceName?: (session: SyncSession, name: DeviceName) => Promise<void>;
    }
  | { readonly kind: 'key-needed' }
  | { readonly kind: 'key-setup-needed' };

/**
 * Picks the one store that holds the account. It must run before anything is sent: a device
 * that has just signed in to an encrypted account must not send readable rows to find out.
 */
export async function openAccountStore(
  db: AppDrizzleDb,
  config: SupabaseSyncConfig,
  accountId: string,
  now: number,
  options: { readonly forDelete?: boolean } = {},
): Promise<AccountStore> {
  const held = await readHeldKey(db, accountId);
  const known = readSyncState(db, accountId);
  if (
    options.forDelete !== true &&
    held !== undefined &&
    known.sealed === true &&
    known.cursorOf === cursorOf(held)
  ) {
    return sealedStore(db, config, accountId, held, now, { verified: true });
  }

  const call = createSyncCaller(config);
  const { supported, state } = await readKeyState(db, call, config.restUrl, accountId, now);
  if (!state.sealed && state.key_no === null && state.last_key_no === 0) {
    if (!supported || options.forDelete === true) {
      if (known.keySetupNeeded === true) {
        writeSyncState(db, accountId, { keySetupNeeded: false }, now);
      }
      return { kind: 'open', transport: createSupabaseSyncTransport(config) };
    }
    // On an encrypted-capable server, only pre-E5 accounts that already have readable rows
    // keep using the readable store; brand-new accounts wait for key setup so plaintext rows
    // never land in sync.records before create_key + finish_sealing.
    const hasReadable = await hasReadableServerData(call);
    if (hasReadable) {
      if (known.keySetupNeeded === true) {
        writeSyncState(db, accountId, { keySetupNeeded: false }, now);
      }
      return { kind: 'open', transport: createSupabaseSyncTransport(config) };
    }
    if (known.keySetupNeeded !== true || known.keyNeeded === true) {
      writeSyncState(db, accountId, { keySetupNeeded: true, keyNeeded: false }, now);
    }
    return { kind: 'key-setup-needed' };
  }
  if (state.key_no === null || held === undefined || held.keyNo !== state.key_no) {
    writeSyncState(db, accountId, { keyNeeded: true, keySetupNeeded: false }, now);
    return { kind: 'key-needed' };
  }
  if (known.keySetupNeeded === true) {
    writeSyncState(db, accountId, { keySetupNeeded: false }, now);
  }
  if (options.forDelete === true) {
    return sealedStore(db, config, accountId, held, now, { verified: true, keepCursor: true });
  }
  if (!state.sealed) {
    const moved = await finishEmptyMove(db, call, accountId, held, now);
    if (moved === 'key-needed') return { kind: 'key-needed' };
    return sealedStore(db, config, accountId, held, now, { verified: true });
  }
  const verified = readSyncState(db, accountId).cursorOf === cursorOf(held);
  return sealedStore(db, config, accountId, held, now, { verified });
}

function cursorOf({ keyNo }: HeldKey): string {
  return `key ${keyNo}, reader ${SEALED_READER}`;
}

function sealedStore(
  db: AppDrizzleDb,
  config: SupabaseSyncConfig,
  accountId: string,
  held: HeldKey,
  now: number,
  options: { readonly verified: boolean; readonly keepCursor?: boolean },
): AccountStore {
  const targetCursor = cursorOf(held);
  const markCursor = () => {
    if (readSyncState(db, accountId).cursorOf !== targetCursor) {
      writeSyncState(db, accountId, { cursorOf: targetCursor, cursor: 0 }, now);
    }
  };
  if (options.verified && options.keepCursor !== true) {
    markCursor();
  }
  const { keyNo, keys } = held;
  const transport = createSealedSyncTransport(
    config,
    { accountId, keyNo, keys },
    (names) => {
      const { deviceNames } = readSyncState(db, accountId);
      writeSyncState(db, accountId, { deviceNames: { ...deviceNames, ...names } }, now);
    },
    options.verified ? {} : { verifyBeforePull: true, onKeyVerified: markCursor },
  );
  return {
    kind: 'open',
    keyed: true,
    transport,
    async shareDeviceName({ deviceId, expectedGeneration }, name) {
      const { sharedDeviceName, serverTimeMs } = readSyncState(db, accountId);
      const text = JSON.stringify([keyNo, name.label, name.platform]);
      if (text === sharedDeviceName?.text) return;
      // The server's time, from the pass that just ended: only this device writes this row, and
      // its own clock may be too far ahead to be accepted.
      const { hlc } = advanceHlc(sharedDeviceName?.hlc, serverTimeMs ?? now);
      const stamp = { hlc, deviceId };
      await transport.shareDeviceName({ stamp, name, generation: expectedGeneration });
      writeSyncState(db, accountId, { sharedDeviceName: { text, hlc } }, now);
    },
  };
}

/** True when a request failed because the key this device holds is not the account's now. */
export function isKeyRefusal(error: unknown): boolean {
  return isRefused(error, 'SG004') || isRefused(error, 'SG005');
}

/** After a refusal: ask the server again next time. The key stays, on the server's word alone. */
export function noteKeyRefused(db: AppDrizzleDb, accountId: string, now: number): void {
  writeSyncState(db, accountId, { cursorOf: '', keyNeeded: true, keySetupNeeded: false }, now);
}

/** What the server says about the key, refused when it contradicts what it said before. */
async function readKeyState(
  db: AppDrizzleDb,
  call: CallSync,
  restUrl: string,
  accountId: string,
  now: number,
): Promise<{ readonly supported: boolean; readonly state: KeyState }> {
  const known = readSyncState(db, accountId);
  const fetched = await call('key_state', {}).then(
    (raw): { readonly supported: boolean; readonly state: KeyState } =>
      isKeyState(raw)
        ? { supported: true, state: raw }
        : { supported: false, state: EMPTY_KEY_STATE },
    (error: unknown) => {
      // A server without the encrypted store yet. The check below refuses it for an account
      // that already moved.
      if (!(error instanceof SyncRequestError && error.status === 404)) throw error;
      return { supported: false, state: EMPTY_KEY_STATE };
    },
  );
  const { state } = fetched;
  if ((known.sealed === true && !state.sealed) || state.last_key_no < (known.lastKeyNo ?? 0)) {
    throw new Error('The account service answered with an old state.');
  }
  if (fetched.supported) {
    clearCachedKeyState(db, accountId);
    writeSyncState(db, accountId, { sealed: state.sealed, lastKeyNo: state.last_key_no }, now);
  } else {
    recordUnsupportedKeyState(db, restUrl, accountId, now);
  }
  return fetched;
}

/** True when the legacy readable tables already hold at least one row for this account. */
async function hasReadableServerData(call: CallSync): Promise<boolean> {
  const probe = await call('pull', { p_cursor: 0, p_limit: 1 }).catch((error: unknown) => {
    // SG006 means the readable tables were just closed by another device.
    if (isRefused(error, 'SG006')) return null;
    throw error;
  });
  if (probe === null) return false;
  return probe.records.length > 0 || probe.setting_fields.length > 0 || probe.cursor > 0;
}

/**
 * Closes the readable store of an account that has a key and no readable rows, such as a new
 * one. A keyed account never falls back to the readable store: SG007 stops the pass until the
 * readable rows are moved, and a refused key stops with `key-needed`.
 */
async function finishEmptyMove(
  db: AppDrizzleDb,
  call: CallSync,
  accountId: string,
  held: HeldKey,
  now: number,
): Promise<'sealed' | 'key-needed'> {
  const args = { p_write_proof: toBase64(held.keys.writeProof), p_last_seq: 0 };
  const outcome = await call('finish_sealing', args).then(
    () => 'sealed' as const,
    (error: unknown) => {
      if (isKeyRefusal(error)) {
        noteKeyRefused(db, accountId, now);
        return 'key-needed' as const;
      }
      if (isRefused(error, 'SG007')) {
        throw new Error('This account has unencrypted data that must be moved before syncing.');
      }
      throw error;
    },
  );
  if (outcome === 'sealed') writeSyncState(db, accountId, { sealed: true }, now);
  return outcome;
}

export type SetUpKeyResult =
  /** Show the code now: nothing keeps it. */
  | { readonly kind: 'ready'; readonly recoveryCode: string }
  /** Another device made the key. Open it here instead. */
  | { readonly kind: 'key-exists' };

/**
 * Makes the account's key with a recovery code. On a device that already holds the key it only
 * makes a new code, which replaces the old one; so a try that was cut short can be repeated.
 */
export async function setUpAccountKey(
  db: AppDrizzleDb,
  config: SupabaseSyncConfig,
  accountId: string,
  now: number,
): Promise<SetUpKeyResult> {
  clearCachedKeyState(db, accountId);
  const call = createSyncCaller(config);
  const { state } = await readKeyState(db, call, config.restUrl, accountId, now);
  const { code, secret } = createRecoveryCode();
  if (state.key_no !== null) {
    const held = await readHeldKey(db, accountId);
    const accountKey = await readAccountKey(db, accountId);
    if (held === undefined || accountKey === undefined || held.keyNo !== state.key_no) {
      return { kind: 'key-exists' };
    }
    const slot = await recoverySlot(accountId, held.keyNo, secret, accountKey);
    const renewed = await call('put_key_slot', {
      p_write_proof: toBase64(held.keys.writeProof),
      p_slot_id: slot.p_recovery_slot_id,
      p_kind: 'recovery',
      p_wrapped: slot.p_recovery_wrapped,
    }).catch(ifKeyRefused);
    if (renewed === null) {
      noteKeyRefused(db, accountId, now);
      return { kind: 'key-exists' };
    }
    return { kind: 'ready', recoveryCode: code };
  }

  const keyNo = state.last_key_no + 1;
  const accountKey = createAccountKey();
  const { writeProof } = await deriveAccountKeys(accountKey);
  const args = {
    p_key_no: keyNo,
    p_write_hash: toBase64(await hashWriteProof(writeProof)),
    ...(await recoverySlot(accountId, keyNo, secret, accountKey)),
  };
  // Kept before it is sent: if the answer is lost, the account must not have a key nobody has.
  await holdKey(db, accountId, keyNo, accountKey);
  const created = await call('create_key', args).catch(async (error: unknown) => {
    if (isKeyRefusal(error)) return null;
    if (isDefinitiveNonExecution(error)) await forgetKey(db, accountId);
    throw error;
  });
  if (created === null) {
    // Another device was first. This key has the same number and would open nothing.
    await forgetKey(db, accountId);
    return { kind: 'key-exists' };
  }
  writeSyncState(db, accountId, { lastKeyNo: keyNo, keyNeeded: false, keySetupNeeded: false }, now);
  return { kind: 'ready', recoveryCode: code };
}

function ifKeyRefused(error: unknown): null {
  if (isKeyRefusal(error)) return null;
  throw error;
}

async function recoverySlot(
  accountId: string,
  keyNo: number,
  secret: Bytes,
  accountKey: Bytes,
): Promise<Pick<NewKeyArgs, 'p_recovery_slot_id' | 'p_recovery_wrapped'>> {
  const slotId = crypto.randomUUID();
  const wrapped = await sealKeySlot(
    { accountId, slotId, kind: 'recovery', keyNo },
    secret,
    accountKey,
  );
  return { p_recovery_slot_id: slotId, p_recovery_wrapped: toBase64(wrapped) };
}

export type OpenKeyResult =
  | { readonly kind: 'opened' }
  /** `code`: mistyped, or not this account's code. `no-key`: there is nothing to open yet. */
  | { readonly kind: 'refused'; readonly reason: 'code' | 'no-key' | 'update-needed' };

/** Opens the account's data on this device with the recovery code. */
export async function openAccountKey(
  db: AppDrizzleDb,
  config: SupabaseSyncConfig,
  accountId: string,
  recoveryCode: string,
  now: number,
): Promise<OpenKeyResult> {
  clearCachedKeyState(db, accountId);
  const typed = readRecoveryCode(recoveryCode);
  if (!typed.ok) return { kind: 'refused', reason: 'code' };
  const { state } = await readKeyState(
    db,
    createSyncCaller(config),
    config.restUrl,
    accountId,
    now,
  );
  const slot = state.slots.find(
    ({ kind, key_no }) => kind === 'recovery' && key_no === state.key_no,
  );
  if (slot === undefined) return { kind: 'refused', reason: 'no-key' };
  const opened = await openKeySlot(
    { accountId, slotId: slot.slot_id, kind: 'recovery', keyNo: slot.key_no },
    typed.secret,
    fromBase64(slot.wrapped),
  );
  if (!opened.ok) {
    const reason = opened.reason === 'unknown-version' ? 'update-needed' : 'code';
    return { kind: 'refused', reason };
  }
  await holdKey(db, accountId, slot.key_no, opened.accountKey);
  writeSyncState(db, accountId, { keyNeeded: false, keySetupNeeded: false }, now);
  return { kind: 'opened' };
}

/** One earlier encrypted copy set aside by `start_over`, recoverable for 7 days. */
export interface SyncWaitingCopy {
  readonly keyNo: number;
  readonly deleteAfter: string;
  /** True when this device holds the key for this waiting copy and can restore it. */
  readonly canCancel: boolean;
}

/** Live account encryption state from `key_state` compared with this device's held key. */
export interface SyncKeyOverview {
  /** False on pre-M6 servers that do not expose `sync.key_state` (HTTP 404). */
  readonly supported: boolean;
  readonly hasServerKey: boolean;
  readonly serverKeyNo: number | null;
  readonly hasKey: boolean;
  readonly keyNeeded: boolean;
  readonly sealed: boolean;
  /** True for pre-E5 accounts that already have readable server rows awaiting E5 migration. */
  readonly hasReadableData: boolean;
  /** True when the account can safely create its first (or post-delete) key without SG007. */
  readonly canSetUpKey: boolean;
  readonly waitingCopies: readonly SyncWaitingCopy[];
}

/** Inspects server key state and compares it against the key held on this device. */
export async function readAccountKeyOverview(
  db: AppDrizzleDb,
  config: SupabaseSyncConfig,
  accountId: string,
  now: number,
): Promise<SyncKeyOverview> {
  const call = createSyncCaller(config);
  const [{ supported, state }, held] = await Promise.all([
    readKeyState(db, call, config.restUrl, accountId, now),
    readHeldKey(db, accountId),
  ]);
  if (!supported) {
    if (readSyncState(db, accountId).keySetupNeeded === true) {
      writeSyncState(db, accountId, { keySetupNeeded: false }, now);
    }
    return UNSUPPORTED_KEY_OVERVIEW;
  }
  const hasServerKey = state.key_no !== null;
  const hasKey = state.key_no !== null && held !== undefined && held.keyNo === state.key_no;
  const keyNeeded =
    (state.key_no !== null && !hasKey) || (state.key_no === null && state.last_key_no > 0);
  const hasReadableData =
    !state.sealed && state.key_no === null && state.last_key_no === 0
      ? await hasReadableServerData(call)
      : false;
  const canSetUpKey = state.key_no === null && !hasReadableData;
  const keySetupNeeded =
    !state.sealed && state.key_no === null && state.last_key_no === 0 && !hasReadableData;
  const storedState = readSyncState(db, accountId);
  if (storedState.keyNeeded !== keyNeeded || storedState.keySetupNeeded !== keySetupNeeded) {
    writeSyncState(db, accountId, { keyNeeded, keySetupNeeded }, now);
  }
  const waitingCopies: SyncWaitingCopy[] = state.waiting.map(({ key_no, delete_after }) => ({
    keyNo: key_no,
    deleteAfter: delete_after,
    canCancel: held !== undefined && held.keyNo === key_no,
  }));
  return {
    supported: true,
    hasServerKey,
    serverKeyNo: state.key_no,
    hasKey,
    keyNeeded,
    sealed: state.sealed,
    hasReadableData,
    canSetUpKey,
    waitingCopies,
  };
}

export type CreateTransferCodeResult =
  | {
      readonly kind: 'ready';
      /** Copyable one-time code carrying slot id and secret; never persisted or logged. */
      readonly code: string;
      readonly slotId: string;
      readonly expiresAt: string;
    }
  | { readonly kind: 'key-needed' };

/** Wraps the account key into a 5-minute single-use transfer slot for another device. */
export async function createTransferCode(
  db: AppDrizzleDb,
  config: SupabaseSyncConfig,
  accountId: string,
  now: number,
): Promise<CreateTransferCodeResult> {
  clearCachedKeyState(db, accountId);
  const [held, accountKey] = await Promise.all([
    readHeldKey(db, accountId),
    readAccountKey(db, accountId),
  ]);
  if (held === undefined || accountKey === undefined) return { kind: 'key-needed' };
  const slotId = crypto.randomUUID();
  const secret = createTransferSecret();
  const wrapped = await sealKeySlot(
    { accountId, slotId, kind: 'transfer', keyNo: held.keyNo },
    secret,
    accountKey,
  );
  const call = createSyncCaller(config);
  const created = await call('put_key_slot', {
    p_write_proof: toBase64(held.keys.writeProof),
    p_slot_id: slotId,
    p_kind: 'transfer',
    p_wrapped: toBase64(wrapped),
  }).catch((error: unknown) => {
    if (isKeyRefusal(error)) return null;
    if (isRefused(error, 'SG008')) {
      throw new Error('Too many active device codes. Wait a few minutes and try again.');
    }
    throw error;
  });
  if (created === null) {
    noteKeyRefused(db, accountId, now);
    return { kind: 'key-needed' };
  }
  return {
    kind: 'ready',
    code: formatTransferCode(slotId, secret),
    slotId: created.slot_id,
    expiresAt: created.expires_at ?? new Date(now + 5 * 60_000).toISOString(),
  };
}

export type RevokeTransferCodeResult =
  | { readonly kind: 'revoked'; readonly deleted: boolean }
  | { readonly kind: 'key-needed' };

/** Cancels an unused one-time transfer slot from the helping device. */
export async function revokeTransferCode(
  db: AppDrizzleDb,
  config: SupabaseSyncConfig,
  accountId: string,
  slotId: string,
  now: number,
): Promise<RevokeTransferCodeResult> {
  clearCachedKeyState(db, accountId);
  const held = await readHeldKey(db, accountId);
  if (held === undefined) return { kind: 'key-needed' };
  const call = createSyncCaller(config);
  const result = await call('delete_key_slot', {
    p_write_proof: toBase64(held.keys.writeProof),
    p_slot_id: slotId,
  }).catch(ifKeyRefused);
  if (result === null) {
    noteKeyRefused(db, accountId, now);
    return { kind: 'key-needed' };
  }
  return { kind: 'revoked', deleted: result.deleted };
}

export type OpenTransferKeyResult =
  | { readonly kind: 'opened' }
  | { readonly kind: 'refused'; readonly reason: 'code' | 'expired' | 'update-needed' };

/** Opens the account key on a new device using a one-time transfer code, then deletes the slot. */
export async function openAccountWithTransferCode(
  db: AppDrizzleDb,
  config: SupabaseSyncConfig,
  accountId: string,
  transferCode: string,
  now: number,
): Promise<OpenTransferKeyResult> {
  clearCachedKeyState(db, accountId);
  const parsed = readTransferCode(transferCode);
  if (!parsed.ok) {
    return {
      kind: 'refused',
      reason: parsed.reason === 'version' ? 'update-needed' : 'code',
    };
  }
  const call = createSyncCaller(config);
  const { state } = await readKeyState(db, call, config.restUrl, accountId, now);
  const slot = state.slots.find(
    ({ kind, slot_id, key_no }) =>
      kind === 'transfer' && slot_id === parsed.slotId && key_no === state.key_no,
  );
  if (slot === undefined) return { kind: 'refused', reason: 'expired' };
  const opened = await openKeySlot(
    { accountId, slotId: slot.slot_id, kind: 'transfer', keyNo: slot.key_no },
    parsed.secret,
    fromBase64(slot.wrapped),
  );
  if (!opened.ok) {
    const reason = opened.reason === 'unknown-version' ? 'update-needed' : 'code';
    return { kind: 'refused', reason };
  }
  const held = await holdKey(db, accountId, slot.key_no, opened.accountKey);
  // Best-effort consumption: the slot also expires automatically on the server after 5 minutes.
  await call('delete_key_slot', {
    p_write_proof: toBase64(held.keys.writeProof),
    p_slot_id: slot.slot_id,
  }).catch(() => undefined);
  writeSyncState(db, accountId, { keyNeeded: false, keySetupNeeded: false }, now);
  return { kind: 'opened' };
}

export type StartOverKeyResult =
  /** Show the new recovery code now: nothing keeps it. */
  | { readonly kind: 'ready'; readonly recoveryCode: string; readonly keyNo: number }
  | { readonly kind: 'too-many-waiting' }
  | { readonly kind: 'no-key' };

async function restorePreviousKey(
  db: AppDrizzleDb,
  accountId: string,
  previousHeld: HeldKey | undefined,
  previousRaw: Bytes | undefined,
): Promise<void> {
  if (previousHeld !== undefined && previousRaw !== undefined) {
    await holdKey(db, accountId, previousHeld.keyNo, previousRaw);
  } else {
    await forgetKey(db, accountId);
  }
}

function resetAccountForNewKey(
  db: AppDrizzleDb,
  accountId: string,
  keyNo: number,
  now: number,
): void {
  clearAccountSyncData(db, accountId);
  writeSyncState(
    db,
    accountId,
    { lastKeyNo: keyNo, keyNeeded: false, keySetupNeeded: false, cursorOf: '', cursor: 0 },
    now,
  );
  const session = getSyncSession(db);
  if (session !== undefined && session.accountId === accountId) {
    enqueueLocalSnapshot(db, session, now);
  }
}

/**
 * Starts an empty encrypted copy under a fresh key when all ways of opening the old key
 * are lost. The old copy waits 7 days on the server so another open device can cancel.
 */
export async function startOverAccountKey(
  db: AppDrizzleDb,
  config: SupabaseSyncConfig,
  accountId: string,
  now: number,
): Promise<StartOverKeyResult> {
  clearCachedKeyState(db, accountId);
  const call = createSyncCaller(config);
  const [{ state }, previousHeld, previousRaw] = await Promise.all([
    readKeyState(db, call, config.restUrl, accountId, now),
    readHeldKey(db, accountId),
    readAccountKey(db, accountId),
  ]);
  if (state.key_no === null) return { kind: 'no-key' };

  const keyNo = state.last_key_no + 1;
  const accountKey = createAccountKey();
  const { code, secret } = createRecoveryCode();
  const { writeProof } = await deriveAccountKeys(accountKey);
  const args: NewKeyArgs = {
    p_key_no: keyNo,
    p_write_hash: toBase64(await hashWriteProof(writeProof)),
    ...(await recoverySlot(accountId, keyNo, secret, accountKey)),
  };
  // Held before sending so a lost network reply never strands the server with an unknown key.
  await holdKey(db, accountId, keyNo, accountKey);
  const outcome = await call('start_over', args).then(
    (created) => ({ kind: 'ok' as const, keyNo: created.key_no }),
    async (error: unknown) => {
      if (isRefused(error, 'SG008')) return { kind: 'too-many-waiting' as const };
      if (isRefused(error, 'SG004')) return { kind: 'no-key' as const };
      if (isDefinitiveNonExecution(error)) {
        await restorePreviousKey(db, accountId, previousHeld, previousRaw);
      }
      throw error;
    },
  );
  if (outcome.kind !== 'ok') {
    await restorePreviousKey(db, accountId, previousHeld, previousRaw);
    return outcome;
  }
  resetAccountForNewKey(db, accountId, outcome.keyNo, now);
  return { kind: 'ready', recoveryCode: code, keyNo: outcome.keyNo };
}

export type CancelStartOverResult =
  | { readonly kind: 'restored'; readonly keyNo: number }
  | { readonly kind: 'refused' };

/** Restores a waiting encrypted copy within the 7-day window using this device's held key. */
export async function cancelStartOverAccountKey(
  db: AppDrizzleDb,
  config: SupabaseSyncConfig,
  accountId: string,
  now: number,
): Promise<CancelStartOverResult> {
  clearCachedKeyState(db, accountId);
  const held = await readHeldKey(db, accountId);
  if (held === undefined) return { kind: 'refused' };
  const call = createSyncCaller(config);
  const restored = await call('cancel_start_over', {
    p_write_proof: toBase64(held.keys.writeProof),
  }).catch(ifKeyRefused);
  if (restored === null) return { kind: 'refused' };
  const knownLast = readSyncState(db, accountId).lastKeyNo ?? 0;
  writeSyncState(
    db,
    accountId,
    {
      keyNeeded: false,
      keySetupNeeded: false,
      cursorOf: '',
      cursor: 0,
      lastKeyNo: Math.max(knownLast, restored.key_no),
    },
    now,
  );
  return { kind: 'restored', keyNo: restored.key_no };
}

export type ChangeKeyResult =
  /** Show the new recovery code now: nothing keeps it. */
  | { readonly kind: 'ready'; readonly recoveryCode: string; readonly keyNo: number }
  | { readonly kind: 'key-needed' };

/**
 * Replaces the account key (e.g. after losing a device), deletes the old server copy,
 * and re-enqueues this device's local library to upload under the new key.
 */
export async function changeAccountKey(
  db: AppDrizzleDb,
  config: SupabaseSyncConfig,
  accountId: string,
  now: number,
): Promise<ChangeKeyResult> {
  clearCachedKeyState(db, accountId);
  const call = createSyncCaller(config);
  const [{ state }, previousHeld, previousRaw] = await Promise.all([
    readKeyState(db, call, config.restUrl, accountId, now),
    readHeldKey(db, accountId),
    readAccountKey(db, accountId),
  ]);
  if (state.key_no === null || previousHeld === undefined || previousHeld.keyNo !== state.key_no) {
    noteKeyRefused(db, accountId, now);
    return { kind: 'key-needed' };
  }
  const keyNo = state.last_key_no + 1;
  const accountKey = createAccountKey();
  const { code, secret } = createRecoveryCode();
  const { writeProof } = await deriveAccountKeys(accountKey);
  const args = {
    p_write_proof: toBase64(previousHeld.keys.writeProof),
    p_key_no: keyNo,
    p_write_hash: toBase64(await hashWriteProof(writeProof)),
    ...(await recoverySlot(accountId, keyNo, secret, accountKey)),
  };
  await holdKey(db, accountId, keyNo, accountKey);
  const changed = await call('change_key', args).catch(async (error: unknown) => {
    if (isKeyRefusal(error)) return null;
    if (isDefinitiveNonExecution(error)) {
      await restorePreviousKey(db, accountId, previousHeld, previousRaw);
    }
    throw error;
  });
  if (changed === null) {
    await restorePreviousKey(db, accountId, previousHeld, previousRaw);
    noteKeyRefused(db, accountId, now);
    return { kind: 'key-needed' };
  }
  resetAccountForNewKey(db, accountId, changed.key_no, now);
  return { kind: 'ready', recoveryCode: code, keyNo: changed.key_no };
}

import { advanceHlc, type KeyState, type NewKeyArgs } from '@app/shared';
import type { AppDrizzleDb } from '../../adapter.js';
import { readSyncState, writeSyncState } from '../local-state.js';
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

/**
 * Raise it when the app learns to read rows it left out before: a new row version, or a new
 * collection that is stored field by field. Every device then reads the account from the start.
 */
const SEALED_READER = 1;

function isRefused(error: unknown, code: string): boolean {
  return error instanceof SyncRequestError && error.code === code;
}

/** Either store for one pass, or the news that this device cannot open the account. */
export type AccountStore =
  | {
      readonly kind: 'open';
      readonly transport: SyncTransport;
      /** Tells the person's other devices this one's name, if it changed. After a pass. */
      readonly shareDeviceName?: (session: SyncSession, name: DeviceName) => Promise<void>;
    }
  | { readonly kind: 'key-needed' };

/**
 * Picks the one store that holds the account. It must run before anything is sent: a device
 * that has just signed in to an encrypted account must not send readable rows to find out.
 */
export async function openAccountStore(
  db: AppDrizzleDb,
  config: SupabaseSyncConfig,
  accountId: string,
  now: number,
): Promise<AccountStore> {
  const held = await readHeldKey(db, accountId);
  const known = readSyncState(db, accountId);
  if (held !== undefined && known.sealed === true && known.cursorOf === cursorOf(held)) {
    return sealedStore(db, config, accountId, held, now);
  }

  const call = createSyncCaller(config);
  const state = await readKeyState(db, call, accountId, now);
  if (!state.sealed && !(await finishEmptyMove(db, call, accountId, state, held, now))) {
    return { kind: 'open', transport: createSupabaseSyncTransport(config) };
  }
  if (held === undefined || held.keyNo !== state.key_no) {
    writeSyncState(db, accountId, { keyNeeded: true }, now);
    return { kind: 'key-needed' };
  }
  return sealedStore(db, config, accountId, held, now);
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
): AccountStore {
  if (readSyncState(db, accountId).cursorOf !== cursorOf(held)) {
    writeSyncState(db, accountId, { cursorOf: cursorOf(held), cursor: 0 }, now);
  }
  const { keyNo, keys } = held;
  const transport = createSealedSyncTransport(config, { accountId, keyNo, keys }, (names) => {
    const { deviceNames } = readSyncState(db, accountId);
    writeSyncState(db, accountId, { deviceNames: { ...deviceNames, ...names } }, now);
  });
  return {
    kind: 'open',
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
  writeSyncState(db, accountId, { cursorOf: '', keyNeeded: true }, now);
}

/** What the server says about the key, refused when it contradicts what it said before. */
async function readKeyState(
  db: AppDrizzleDb,
  call: CallSync,
  accountId: string,
  now: number,
): Promise<KeyState> {
  const known = readSyncState(db, accountId);
  const state = await call('key_state', {}).catch((error: unknown): KeyState => {
    // A server without the encrypted store yet. The check below refuses it for an account
    // that already moved.
    if (!(error instanceof SyncRequestError && error.status === 404)) throw error;
    return { key_no: null, last_key_no: 0, sealed: false, slots: [], waiting: [] };
  });
  if ((known.sealed === true && !state.sealed) || state.last_key_no < (known.lastKeyNo ?? 0)) {
    throw new Error('The account service answered with an old state.');
  }
  writeSyncState(db, accountId, { sealed: state.sealed, lastKeyNo: state.last_key_no }, now);
  return state;
}

/**
 * Closes the readable store of an account that has a key and no readable rows, such as a new
 * one. With rows the server refuses, and the account stays readable until they are moved.
 */
async function finishEmptyMove(
  db: AppDrizzleDb,
  call: CallSync,
  accountId: string,
  state: KeyState,
  held: HeldKey | undefined,
  now: number,
): Promise<boolean> {
  if (held === undefined || held.keyNo !== state.key_no) return false;
  const args = { p_write_proof: toBase64(held.keys.writeProof), p_last_seq: 0 };
  const finished = await call('finish_sealing', args).then(
    () => true,
    (error: unknown) => {
      if (isRefused(error, 'SG007') || isKeyRefusal(error)) return false;
      throw error;
    },
  );
  if (finished) writeSyncState(db, accountId, { sealed: true }, now);
  return finished;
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
  const call = createSyncCaller(config);
  const state = await readKeyState(db, call, accountId, now);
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
    return renewed === null ? { kind: 'key-exists' } : { kind: 'ready', recoveryCode: code };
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
  const created = await call('create_key', args).catch(ifKeyRefused);
  if (created === null) {
    // Another device was first. This key has the same number and would open nothing.
    await forgetKey(db, accountId);
    return { kind: 'key-exists' };
  }
  writeSyncState(db, accountId, { lastKeyNo: keyNo, keyNeeded: false }, now);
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
  const typed = readRecoveryCode(recoveryCode);
  if (!typed.ok) return { kind: 'refused', reason: 'code' };
  const state = await readKeyState(db, createSyncCaller(config), accountId, now);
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
  writeSyncState(db, accountId, { keyNeeded: false }, now);
  return { kind: 'opened' };
}

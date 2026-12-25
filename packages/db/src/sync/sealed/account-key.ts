import {
  aesKey,
  encodeFields,
  hkdf,
  hmacKey,
  isNewerVersion,
  randomBytes,
  seal,
  sha256,
  unseal,
  type Bytes,
} from './primitives.js';

const ACCOUNT_KEY_BYTES = 32;
/** A slot opened by less than this could be guessed by whoever holds the database. */
const MIN_SLOT_SECRET_BYTES = 16;

/** The keys a device works with, all derived from the account key. */
export interface AccountKeys {
  /** Encrypts every row. */
  readonly records: CryptoKey;
  /** Hides record keys and setting names. */
  readonly tags: CryptoKey;
  /** Sent with each change. The server keeps only its hash, and refuses a change without it. */
  readonly writeProof: Bytes;
}

/** Made once, on the first device. The server only ever stores it inside a key slot. */
export function createAccountKey(): Bytes {
  return randomBytes(ACCOUNT_KEY_BYTES);
}

export async function deriveAccountKeys(accountKey: Bytes): Promise<AccountKeys> {
  requireAccountKey(accountKey);
  const [records, tags, writeProof] = await Promise.all([
    aesKey(accountKey, 'mangaverse/v1/records'),
    hmacKey(accountKey, 'mangaverse/v1/tags'),
    hkdf(accountKey, 'mangaverse/v1/write'),
  ]);
  return { records, tags, writeProof };
}

export function hashWriteProof(writeProof: Bytes): Promise<Bytes> {
  return sha256(writeProof);
}

/** One way of opening the account key. There is no password slot: a password can be guessed. */
export interface KeySlotAddress {
  readonly accountId: string;
  readonly slotId: string;
  /** `recovery`: the recovery code. `transfer`: a one-time secret between two devices. */
  readonly kind: 'recovery' | 'transfer';
  readonly keyNo: number;
}

/** Wraps the account key with a random secret the server never sees. */
export async function sealKeySlot(
  slot: KeySlotAddress,
  secret: Bytes,
  accountKey: Bytes,
): Promise<Bytes> {
  requireAccountKey(accountKey);
  return seal(await slotKey(slot, secret), slotContext(slot), accountKey);
}

export type OpenKeySlotResult =
  | { readonly ok: true; readonly accountKey: Bytes }
  /**
   * `unknown-version`: the secret may be right, but this app is too old to tell. Ask for an
   * update; never call the code wrong. `not-authentic`: another secret, or a changed slot.
   */
  | { readonly ok: false; readonly reason: 'unknown-version' | 'not-authentic' };

export async function openKeySlot(
  slot: KeySlotAddress,
  secret: Bytes,
  wrapped: Bytes,
): Promise<OpenKeySlotResult> {
  if (isNewerVersion(wrapped)) return { ok: false, reason: 'unknown-version' };
  const accountKey = await unseal(await slotKey(slot, secret), slotContext(slot), wrapped);
  return accountKey === undefined
    ? { ok: false, reason: 'not-authentic' }
    : { ok: true, accountKey };
}

async function slotKey(slot: KeySlotAddress, secret: Bytes): Promise<CryptoKey> {
  if (secret.length < MIN_SLOT_SECRET_BYTES) {
    throw new RangeError(`A key slot needs at least ${MIN_SLOT_SECRET_BYTES} random bytes.`);
  }
  return aesKey(secret, `mangaverse/v1/slot/${slot.kind}`);
}

function slotContext(slot: KeySlotAddress): Bytes {
  return encodeFields(
    'mangaverse/v1/slot',
    slot.accountId,
    slot.slotId,
    slot.kind,
    String(slot.keyNo),
  );
}

function requireAccountKey(accountKey: Bytes): void {
  if (accountKey.length !== ACCOUNT_KEY_BYTES) {
    throw new RangeError(`An account key has ${ACCOUNT_KEY_BYTES} bytes.`);
  }
}

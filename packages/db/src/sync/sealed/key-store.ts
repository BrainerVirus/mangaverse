import type { AppDrizzleDb } from '../../adapter.js';
import { sessionStore, type AuthSessionStore } from '../account.js';
import { deriveAccountKeys, type AccountKeys } from './account-key.js';
import { fromBase64, toBase64 } from './base64.js';
import type { Bytes } from './primitives.js';

/** The key that opens an account's data on this device, and its number on the server. */
export interface HeldKey {
  readonly keyNo: number;
  readonly keys: AccountKeys;
}

/**
 * Where a device keeps account keys. Not in SQLite: that file is backed up, exported and, on
 * the web, copied between tabs. Signing out clears a key; a session that merely ends does not.
 */
export interface AccountKeyStore {
  read(accountId: string): Promise<HeldKey | undefined>;
  /** The account key itself, needed only to make a new way of opening it. */
  readAccountKey(accountId: string): Promise<Bytes | undefined>;
  /** `false` when this device has no safe place. The key then lasts until the app closes. */
  save(accountId: string, held: HeldKey, accountKey: Bytes): Promise<boolean>;
  clear(accountId: string): Promise<void>;
}

interface Unsaved {
  readonly accountId: string;
  readonly held: HeldKey;
  readonly accountKey: Bytes;
}
const unsaved = new WeakMap<AuthSessionStore, Unsaved>();

function unsavedKey(db: AppDrizzleDb, accountId: string): Unsaved | undefined {
  const store = sessionStore(db);
  const key = store === undefined ? undefined : unsaved.get(store);
  return key?.accountId === accountId ? key : undefined;
}

export async function readHeldKey(
  db: AppDrizzleDb,
  accountId: string,
): Promise<HeldKey | undefined> {
  return unsavedKey(db, accountId)?.held ?? (await sessionStore(db)?.keys?.read(accountId));
}

export async function readAccountKey(
  db: AppDrizzleDb,
  accountId: string,
): Promise<Bytes | undefined> {
  return (
    unsavedKey(db, accountId)?.accountKey ??
    (await sessionStore(db)?.keys?.readAccountKey(accountId))
  );
}

export async function holdKey(
  db: AppDrizzleDb,
  accountId: string,
  keyNo: number,
  accountKey: Bytes,
): Promise<HeldKey> {
  const held = { keyNo, keys: await deriveAccountKeys(accountKey) };
  const store = sessionStore(db);
  if (store === undefined) throw new Error('This device cannot hold an account key.');
  if ((await store.keys?.save(accountId, held, accountKey)) === true) unsaved.delete(store);
  else unsaved.set(store, { accountId, held, accountKey });
  return held;
}

export async function forgetKey(db: AppDrizzleDb, accountId: string): Promise<void> {
  const store = sessionStore(db);
  if (store === undefined) return;
  if (unsaved.get(store)?.accountId === accountId) unsaved.delete(store);
  await store.keys?.clear(accountId);
}

/** A place for secret text, such as the desktop's sealed vault. */
export interface SecretText {
  read(accountId: string): Promise<string | null>;
  save(accountId: string, text: string): Promise<boolean>;
  clear(accountId: string): Promise<void>;
}

/** Keeps the account key as text and derives the working keys from it each time. */
export function textKeyStore(secrets: SecretText): AccountKeyStore {
  const load = async (accountId: string) => {
    const [, keyNo, accountKey] =
      /^(\d+):([\w+/]{43}=)$/.exec((await secrets.read(accountId)) ?? '') ?? [];
    return keyNo === undefined || accountKey === undefined
      ? undefined
      : { keyNo: Number(keyNo), accountKey: fromBase64(accountKey) };
  };
  return {
    async read(accountId) {
      const stored = await load(accountId);
      return stored && { keyNo: stored.keyNo, keys: await deriveAccountKeys(stored.accountKey) };
    },
    readAccountKey: async (accountId) => (await load(accountId))?.accountKey,
    save: (accountId, { keyNo }, accountKey) =>
      secrets.save(accountId, `${keyNo}:${toBase64(accountKey)}`),
    clear: (accountId) => secrets.clear(accountId),
  };
}

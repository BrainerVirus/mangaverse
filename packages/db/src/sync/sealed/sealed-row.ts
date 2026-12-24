import type { SyncHlc } from '@app/shared';
import { z } from 'zod';
import type { AccountKeys } from './account-key.js';
import {
  encodeFields,
  hmac,
  isNewerVersion,
  seal,
  SEAL_OVERHEAD_BYTES,
  unseal,
  type Bytes,
} from './primitives.js';

/**
 * One synced record or setting field as the server stores it (#764): nothing in it can be
 * read without the account key, and nothing around it can be changed without being noticed.
 */

const MIN_BODY_BYTES = 256;
const MAX_BODY_BYTES = 2 ** 20;
const LENGTH_BYTES = 4;

/** Which record a row is about. Only its tag leaves the device. `field` is '' for a whole record. */
export interface RowAddress {
  readonly collection: string;
  readonly recordKey: string;
  readonly field: string;
}

/** Anything JSON can hold. Not `undefined`, which would come back as `null`. */
export type RowValue = object | string | number | boolean | null;

export type RowContent = RowAddress &
  (
    | { readonly deleted: false; readonly value: RowValue }
    /** Still names its record: a tag cannot be turned back into one. */
    | { readonly deleted: true }
  );

export interface RowStamp {
  readonly hlc: SyncHlc;
  readonly deviceId: string;
}

/** A row as it comes back from the server, not yet trusted. */
export interface StoredRow extends RowStamp {
  readonly tag: Bytes;
  readonly keyNo: number;
  readonly deleted: boolean;
  readonly body: Bytes;
}

/**
 * Only `sealRow` makes one. A private member keeps a hand-made row, or a copy with another
 * body, from passing for one.
 */
class SealedRowValue implements StoredRow {
  readonly #body: Bytes;
  readonly tag: Bytes;
  readonly hlc: SyncHlc;
  readonly deviceId: string;
  readonly keyNo: number;
  readonly deleted: boolean;

  constructor(row: StoredRow) {
    this.tag = row.tag;
    this.hlc = row.hlc;
    this.deviceId = row.deviceId;
    this.keyNo = row.keyNo;
    this.deleted = row.deleted;
    this.#body = row.body;
    Object.freeze(this);
  }

  get body(): Bytes {
    return this.#body;
  }
}

/** A row that `sealRow` made. What sends rows takes only this, so readable data cannot be sent. */
export type SealedRow = SealedRowValue;

export interface SealingAccount {
  readonly accountId: string;
  readonly keyNo: number;
  readonly keys: AccountKeys;
}

export type SealRowResult =
  | { readonly ok: true; readonly row: SealedRow }
  | { readonly ok: false; readonly reason: 'too-large' };

export type OpenRowResult =
  | { readonly ok: true; readonly content: RowContent }
  /**
   * `other-key` and `unknown-version` may open later, so the row is worth keeping.
   * `not-authentic` never will: it was changed, moved or made up, or holds no row at all.
   */
  | { readonly ok: false; readonly reason: 'other-key' | 'unknown-version' | 'not-authentic' };

/** The same record has the same tag on all of a person's devices, and an unrelated one elsewhere. */
export function rowTag(
  keys: AccountKeys,
  { collection, recordKey, field }: RowAddress,
): Promise<Bytes> {
  return hmac(keys.tags, encodeFields(collection, recordKey, field));
}

export async function sealRow(
  account: SealingAccount,
  { hlc, deviceId }: RowStamp,
  content: RowContent,
): Promise<SealRowResult> {
  const plaintext = encodeContent(content);
  if (plaintext === undefined) return { ok: false, reason: 'too-large' };
  const row = {
    tag: await rowTag(account.keys, content),
    hlc,
    deviceId,
    keyNo: account.keyNo,
    deleted: content.deleted,
  };
  const body = await seal(account.keys.records, rowContext(account.accountId, row), plaintext);
  return { ok: true, row: new SealedRowValue({ ...row, body }) };
}

export async function openRow(account: SealingAccount, row: StoredRow): Promise<OpenRowResult> {
  if (row.keyNo !== account.keyNo) return { ok: false, reason: 'other-key' };
  if (isNewerVersion(row.body)) return { ok: false, reason: 'unknown-version' };
  const context = rowContext(account.accountId, row);
  const plaintext = await unseal(account.keys.records, context, row.body);
  // The error is dropped, not passed on: one from JSON.parse quotes the readable text.
  const content =
    plaintext === undefined
      ? undefined
      : await decodeContent(plaintext, row.deleted).catch(() => undefined);
  return content === undefined ? { ok: false, reason: 'not-authentic' } : { ok: true, content };
}

/** Everything the server can see about a row, authenticated with its body. */
function rowContext(accountId: string, row: Omit<StoredRow, 'body'>): Bytes {
  return encodeFields(
    'mangaverse/v1/row',
    accountId,
    String(row.keyNo),
    Array.from(row.tag, (byte) => byte.toString(16).padStart(2, '0')).join(''),
    row.hlc,
    row.deviceId,
    row.deleted ? 'deleted' : 'live',
  );
}

const jsonValue = z.custom<RowValue>((value) => value !== undefined);
const contentSchema = z.union([
  z.tuple([z.string(), z.string(), z.string()]),
  z.tuple([z.string(), z.string(), z.string(), jsonValue]),
]);

/**
 * JSON with its length in front, then zeros up to the next size. The sizes count the whole
 * body (256 B, 512 B, 1 KiB, doubling to 1 MiB), so the server can check them.
 */
function encodeContent(content: RowContent): Bytes | undefined {
  const { collection, recordKey, field } = content;
  const address = [collection, recordKey, field];
  const encoded = encodeFields(
    JSON.stringify(content.deleted ? address : [...address, content.value]),
  );
  const needed = encoded.length + SEAL_OVERHEAD_BYTES;
  if (needed > MAX_BODY_BYTES) return undefined;
  let size = MIN_BODY_BYTES;
  while (size < needed) size *= 2;
  const padded = new Uint8Array(size - SEAL_OVERHEAD_BYTES);
  padded.set(encoded);
  return padded;
}

/** Only ever sees bytes this account sealed. Rejects when they are not even JSON. */
async function decodeContent(plaintext: Bytes, deleted: boolean): Promise<RowContent | undefined> {
  const length = new DataView(plaintext.buffer).getUint32(0);
  const json = new TextDecoder().decode(plaintext.subarray(LENGTH_BYTES, LENGTH_BYTES + length));
  const parsed = contentSchema.safeParse(JSON.parse(json));
  if (!parsed.success) return undefined;
  const [collection, recordKey, field, value] = parsed.data;
  const address = { collection, recordKey, field };
  if (deleted) return parsed.data.length === 3 ? { ...address, deleted } : undefined;
  return value === undefined ? undefined : { ...address, deleted, value };
}

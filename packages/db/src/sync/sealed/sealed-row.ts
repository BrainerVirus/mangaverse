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

export type RowContent = RowAddress &
  (
    | { readonly deleted: false; readonly value: unknown }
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

declare const SEALED: unique symbol;

/** A row that `sealRow` made. What sends rows takes only this, so readable data cannot be sent. */
export type SealedRow = StoredRow & { readonly [SEALED]: true };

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
   * `not-authentic` never will: it was changed, moved or made up.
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
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the one place a row earns the brand
  return { ok: true, row: { ...row, body } as SealedRow };
}

export async function openRow(account: SealingAccount, row: StoredRow): Promise<OpenRowResult> {
  if (row.keyNo !== account.keyNo) return { ok: false, reason: 'other-key' };
  if (isNewerVersion(row.body)) return { ok: false, reason: 'unknown-version' };
  const context = rowContext(account.accountId, row);
  const plaintext = await unseal(account.keys.records, context, row.body);
  const content = plaintext === undefined ? undefined : decodeContent(plaintext, row.deleted);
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

const contentSchema = z.union([
  z.tuple([z.string(), z.string(), z.string()]),
  z.tuple([z.string(), z.string(), z.string(), z.unknown()]),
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

/** Only ever sees bytes this account sealed, so a shape it does not know is refused whole. */
function decodeContent(plaintext: Bytes, deleted: boolean): RowContent | undefined {
  const length = new DataView(plaintext.buffer).getUint32(0);
  const json = new TextDecoder().decode(plaintext.subarray(LENGTH_BYTES, LENGTH_BYTES + length));
  const parsed = contentSchema.safeParse(JSON.parse(json));
  if (!parsed.success) return undefined;
  const [collection, recordKey, field, value] = parsed.data;
  const address = { collection, recordKey, field };
  if (deleted) return parsed.data.length === 3 ? { ...address, deleted } : undefined;
  return parsed.data.length === 4 ? { ...address, deleted, value } : undefined;
}

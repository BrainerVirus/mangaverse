import {
  compareHlcOrder,
  type SealedPullRow,
  type SealedRowWire,
  type SyncRecordRow,
  type SyncSettingFieldRow,
} from '@app/shared';
import type { AppDrizzleDb } from '../../adapter.js';
import { writeSyncState } from '../local-state.js';
import {
  readGeneration,
  SyncRequestError,
  SyncUpdateNeededError,
  type CallSync,
  type SupabaseSyncConfig,
} from '../transport.js';
import { fromBase64, toBase64 } from './base64.js';
import type { HeldKey } from './key-store.js';
import {
  openRow,
  sealRow,
  type RowContent,
  type RowStamp,
  type SealedRow,
  type SealingAccount,
  type StoredRow,
} from './sealed-row.js';

/** Conservative per-request limits well below `push_sealed`'s 1,000-row / 8 MiB caps. */
const PULL_PAGE_LIMIT = 500;
const MAX_PUSH_ROWS = 500;
const MAX_PUSH_WIRE_BYTES = 4 * 1024 * 1024;
/** Bounded retries when an older app keeps writing readable rows (`SG007`). */
const MAX_FINISH_ATTEMPTS = 5;
const MAX_PAGES = 10_000;

export type SyncMigrationErrorCode =
  | 'oversized-row'
  | 'rejected-row'
  | 'verification-failed'
  | 'concurrent-writes-exhausted'
  | 'generation-mismatch';

/**
 * Typed failure during readable-to-sealed migration (#764 E5). Never includes plaintext
 * payloads or record keys, and is always thrown before `finish_sealing` so readable server
 * rows remain untouched for a safe retry.
 */
export class SyncMigrationError extends Error {
  readonly code: SyncMigrationErrorCode;

  constructor(code: SyncMigrationErrorCode, message: string) {
    super(message);
    this.name = 'SyncMigrationError';
    this.code = code;
  }
}

interface ExpectedRow {
  readonly stamp: RowStamp;
  readonly content: RowContent;
}

type CopyRangeResult =
  | { readonly kind: 'copied'; readonly lastSeq: number }
  | { readonly kind: 'already-sealed' }
  | { readonly kind: 'key-needed' };

function isRefused(error: unknown, code: string): boolean {
  return error instanceof SyncRequestError && error.code === code;
}

function isKeyRefused(error: unknown): boolean {
  return isRefused(error, 'SG004') || isRefused(error, 'SG005');
}

function markKeyNeeded(db: AppDrizzleDb, accountId: string, now: number): void {
  writeSyncState(db, accountId, { cursorOf: '', keyNeeded: true, keySetupNeeded: false }, now);
}

/** Explicit wire mapping: `SealedRow.body` is a private-backed getter and must be read by name. */
function toWire(row: SealedRow): SealedRowWire {
  return {
    tag: toBase64(row.tag),
    hlc: row.hlc,
    device_id: row.deviceId,
    deleted: row.deleted,
    body: toBase64(row.body),
  };
}

function recordToExpected(row: SyncRecordRow): ExpectedRow {
  const stamp: RowStamp = { hlc: row.hlc, deviceId: row.device_id.toLowerCase() };
  const address = { collection: row.collection, recordKey: row.record_key, field: '' };
  const content: RowContent = row.deleted
    ? { ...address, deleted: true }
    : { ...address, deleted: false, value: row.payload ?? null };
  return { stamp, content };
}

function settingFieldToExpected(row: SyncSettingFieldRow): ExpectedRow {
  const stamp: RowStamp = { hlc: row.hlc, deviceId: row.device_id.toLowerCase() };
  const content: RowContent = {
    collection: row.collection,
    recordKey: row.record_key,
    field: row.field,
    deleted: false,
    value: (row.value ?? null) as object | string | number | boolean | null,
  };
  return { stamp, content };
}

function isNewerOrder(candidate: RowStamp, existing: RowStamp): boolean {
  return compareHlcOrder(candidate.hlc, candidate.deviceId, existing.hlc, existing.deviceId) > 0;
}

/** Deep canonical JSON equality ignoring object key ordering and `undefined` object entries. */
function jsonEqual(a: unknown, b: unknown): boolean {
  if (Object.is(a, b) || (a === 0 && b === 0)) return true;
  if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object') return false;
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
    return a.every((item, index) => jsonEqual(item, b[index]));
  }
  const left = a as Record<string, unknown>;
  const right = b as Record<string, unknown>;
  const leftKeys = Object.keys(left).filter((key) => left[key] !== undefined);
  const rightKeys = Object.keys(right).filter((key) => right[key] !== undefined);
  if (leftKeys.length !== rightKeys.length) return false;
  return leftKeys.every((key) => Object.hasOwn(right, key) && jsonEqual(left[key], right[key]));
}

function matchesExpected(expected: ExpectedRow, row: SealedPullRow, opened: RowContent): boolean {
  if (
    opened.collection !== expected.content.collection ||
    opened.recordKey !== expected.content.recordKey ||
    opened.field !== expected.content.field
  ) {
    return false;
  }
  const order = compareHlcOrder(
    row.hlc,
    row.device_id.toLowerCase(),
    expected.stamp.hlc,
    expected.stamp.deviceId,
  );
  if (order < 0) return false;
  // Another migrated device already wrote a strictly newer edit under the same sealed key.
  if (order > 0) return true;
  if (row.deleted !== expected.content.deleted || opened.deleted !== expected.content.deleted) {
    return false;
  }
  if (expected.content.deleted) return true;
  return !opened.deleted && jsonEqual(opened.value, expected.content.value);
}

async function openPullRow(
  account: SealingAccount,
  row: SealedPullRow,
): Promise<RowContent | undefined> {
  const stored = await Promise.resolve()
    .then((): StoredRow => ({
      tag: fromBase64(row.tag),
      hlc: row.hlc,
      deviceId: row.device_id,
      keyNo: row.key_no,
      deleted: row.deleted,
      body: fromBase64(row.body),
    }))
    .catch(() => undefined);
  if (stored === undefined) return undefined;
  const opened = await openRow(account, stored);
  return opened.ok ? opened.content : undefined;
}

async function flushBatch(input: {
  readonly db: AppDrizzleDb;
  readonly call: CallSync;
  readonly accountId: string;
  readonly keyNo: number;
  readonly writeProof: string;
  readonly generation: number;
  readonly rows: readonly SealedRowWire[];
  readonly now: number;
}): Promise<'ok' | 'key-needed'> {
  if (input.rows.length === 0) return 'ok';
  const result = await input
    .call('push_sealed', {
      p_rows: input.rows,
      p_generation: input.generation,
      p_key_no: input.keyNo,
      p_write_proof: input.writeProof,
    })
    .then(
      (pushed) => ({ kind: 'pushed' as const, pushed }),
      (error: unknown) => {
        if (isKeyRefused(error)) {
          markKeyNeeded(input.db, input.accountId, input.now);
          return { kind: 'key-needed' as const };
        }
        if (isRefused(error, 'SG001')) {
          throw new SyncMigrationError(
            'generation-mismatch',
            'Your sync data changed on another device while moving your account. Try syncing again.',
          );
        }
        throw error;
      },
    );
  if (result.kind === 'key-needed') return 'key-needed';
  for (const rejected of result.pushed.rejected) {
    if (rejected.reason === 'stale') continue;
    if (rejected.reason === 'too-large') {
      throw new SyncMigrationError(
        'oversized-row',
        'One or more synced items exceed the encrypted size limit. Your existing data was left untouched.',
      );
    }
    throw new SyncMigrationError(
      'rejected-row',
      'Some existing synced data could not be encrypted right now. Your existing data was left untouched.',
    );
  }
  return 'ok';
}

async function copyReadableRange(input: {
  readonly db: AppDrizzleDb;
  readonly config: SupabaseSyncConfig;
  readonly call: CallSync;
  readonly account: SealingAccount;
  readonly writeProof: string;
  readonly startCursor: number;
  readonly copiedByTag: Map<string, ExpectedRow>;
  readonly generationRef: { value: number | undefined };
  readonly now: number;
}): Promise<CopyRangeResult> {
  let cursor = input.startCursor;
  let lastSeq = input.startCursor;
  const batchByTag = new Map<string, SealedRowWire>();
  let batchBytes = 2;

  const ensureGeneration = async (): Promise<number> => {
    if (input.generationRef.value === undefined) {
      input.generationRef.value = await readGeneration(input.config);
    }
    return input.generationRef.value;
  };

  const flush = async (): Promise<'ok' | 'key-needed'> => {
    if (batchByTag.size === 0) return 'ok';
    const generation = await ensureGeneration();
    const rows = [...batchByTag.values()];
    batchByTag.clear();
    batchBytes = 2;
    return flushBatch({
      db: input.db,
      call: input.call,
      accountId: input.account.accountId,
      keyNo: input.account.keyNo,
      writeProof: input.writeProof,
      generation,
      rows,
      now: input.now,
    });
  };

  for (let pageIndex = 0; pageIndex < MAX_PAGES; pageIndex += 1) {
    // oxlint-disable-next-line react-doctor/async-await-in-loop -- pagination advances cursor per page
    const page = await input
      .call('pull', {
        p_cursor: cursor,
        p_limit: PULL_PAGE_LIMIT,
      })
      .catch((error: unknown) => {
        if (isRefused(error, 'SG006')) return null;
        throw error;
      });

    if (page === null) {
      // Another device may have finished sealing while we were reading. Confirm via key_state.
      // oxlint-disable-next-line react-doctor/async-await-in-loop -- terminal exit branch
      const state = await input.call('key_state', {});
      if (state.sealed && state.key_no === input.account.keyNo) {
        return { kind: 'already-sealed' };
      }
      if (state.key_no !== input.account.keyNo) {
        markKeyNeeded(input.db, input.account.accountId, input.now);
        return { kind: 'key-needed' };
      }
      throw new SyncUpdateNeededError(
        '/rpc/pull',
        400,
        'Update needed: this account is encrypted.',
      );
    }

    let pageMaxSeq = Math.max(lastSeq, page.cursor);
    for (const record of page.records) {
      if (record.server_seq > pageMaxSeq) pageMaxSeq = record.server_seq;
    }
    for (const field of page.setting_fields) {
      if (field.server_seq > pageMaxSeq) pageMaxSeq = field.server_seq;
    }

    const items: ExpectedRow[] = [
      ...page.records.map(recordToExpected),
      ...page.setting_fields.map(settingFieldToExpected),
    ];

    for (const expected of items) {
      // oxlint-disable-next-line react-doctor/async-await-in-loop -- seals and flushes deterministically by batch cap
      const sealed = await sealRow(input.account, expected.stamp, expected.content);
      if (!sealed.ok) {
        throw new SyncMigrationError(
          'oversized-row',
          'One or more synced items exceed the encrypted size limit. Your existing data was left untouched.',
        );
      }
      const wire = toWire(sealed.row);
      const existing = input.copiedByTag.get(wire.tag);
      if (existing === undefined || isNewerOrder(expected.stamp, existing.stamp)) {
        input.copiedByTag.set(wire.tag, expected);
      }
      const rowBytes = JSON.stringify(wire).length + 1;
      if (
        batchByTag.size > 0 &&
        (batchByTag.size >= MAX_PUSH_ROWS || batchBytes + rowBytes > MAX_PUSH_WIRE_BYTES)
      ) {
        // oxlint-disable-next-line react-doctor/async-await-in-loop -- flush bounded batch before adding next row
        const flushed = await flush();
        if (flushed === 'key-needed') return { kind: 'key-needed' };
      }
      const previousWire = batchByTag.get(wire.tag);
      if (previousWire !== undefined) {
        batchBytes -= JSON.stringify(previousWire).length + 1;
      }
      batchByTag.set(wire.tag, wire);
      batchBytes += rowBytes;
    }

    lastSeq = pageMaxSeq;
    if (!page.has_more) break;
    if (pageMaxSeq <= cursor) {
      throw new SyncMigrationError(
        'verification-failed',
        'Could not read all existing synced data. Your existing data was left untouched.',
      );
    }
    cursor = pageMaxSeq;
  }

  const flushed = await flush();
  if (flushed === 'key-needed') return { kind: 'key-needed' };
  return { kind: 'copied', lastSeq };
}

async function verifySealedCopy(input: {
  readonly db: AppDrizzleDb;
  readonly call: CallSync;
  readonly account: SealingAccount;
  readonly copiedByTag: ReadonlyMap<string, ExpectedRow>;
  readonly now: number;
}): Promise<'verified' | 'key-needed'> {
  if (input.copiedByTag.size === 0) return 'verified';

  const verifiedTags = new Set<string>();
  let cursor = 0;

  for (let pageIndex = 0; pageIndex < MAX_PAGES; pageIndex += 1) {
    // oxlint-disable-next-line react-doctor/async-await-in-loop -- pagination advances cursor per page
    const fetched = await input
      .call('pull_sealed', {
        p_key_no: input.account.keyNo,
        p_cursor: cursor,
        p_limit: PULL_PAGE_LIMIT,
      })
      .then(
        (page) => ({ kind: 'page' as const, page }),
        (error: unknown) => {
          if (isKeyRefused(error)) {
            markKeyNeeded(input.db, input.account.accountId, input.now);
            return { kind: 'key-needed' as const };
          }
          throw error;
        },
      );
    if (fetched.kind === 'key-needed') return 'key-needed';
    const { page } = fetched;

    const relevant = page.rows.filter((row) => input.copiedByTag.has(row.tag));
    // oxlint-disable-next-line react-doctor/async-await-in-loop -- decrypt page in parallel before next page
    const openedRows = await Promise.all(relevant.map((row) => openPullRow(input.account, row)));
    for (let index = 0; index < relevant.length; index += 1) {
      const row = relevant[index]!;
      const opened = openedRows[index];
      const expected = input.copiedByTag.get(row.tag)!;
      if (opened === undefined || !matchesExpected(expected, row, opened)) {
        throw new SyncMigrationError(
          'verification-failed',
          'Could not verify all encrypted data before sealing. Your existing data was left untouched.',
        );
      }
      verifiedTags.add(row.tag);
    }

    if (!page.has_more) break;
    if (page.cursor <= cursor) {
      throw new SyncMigrationError(
        'verification-failed',
        'Could not verify all encrypted data before sealing. Your existing data was left untouched.',
      );
    }
    cursor = page.cursor;
  }

  if (verifiedTags.size !== input.copiedByTag.size) {
    throw new SyncMigrationError(
      'verification-failed',
      'Some copied data was missing from encrypted verification. Your existing data was left untouched.',
    );
  }
  return 'verified';
}

/**
 * Resumable readable-to-sealed migration (#764 E5, `accounts-plan.md §9.8` steps 2–4):
 *
 * 2. Copy: paginate every readable `records` row (including held/unimplemented collections
 *    and `deleted: true` tombstones) and `setting_fields` row, seal with original
 *    `(hlc, device_id)`, and push in bounded batches. Never drop oversized or rejected rows.
 * 3. Verify: paginate `pull_sealed`, open every copied row, and prove exact match or a
 *    strictly newer `(hlc, device_id)` before allowing deletion.
 * 4. Delete & lock: call `finish_sealing(p_write_proof, p_last_seq)`. On `SG007` (an older
 *    app wrote newer readable rows), copy the delta from `lastSeq`, re-verify, and retry up
 *    to `MAX_FINISH_ATTEMPTS` times.
 */
export async function moveReadableToSealed(
  db: AppDrizzleDb,
  config: SupabaseSyncConfig,
  call: CallSync,
  accountId: string,
  held: HeldKey,
  now: number,
): Promise<'sealed' | 'key-needed'> {
  const account: SealingAccount = { accountId, keyNo: held.keyNo, keys: held.keys };
  const writeProof = toBase64(held.keys.writeProof);
  const copiedByTag = new Map<string, ExpectedRow>();
  const generationRef: { value: number | undefined } = { value: undefined };
  let pullCursor = 0;
  let lastSeq = 0;

  for (let attempt = 0; attempt < MAX_FINISH_ATTEMPTS; attempt += 1) {
    // oxlint-disable-next-line react-doctor/async-await-in-loop -- sequential copy -> verify -> finish_sealing with SG007 delta retries
    const copied = await copyReadableRange({
      db,
      config,
      call,
      account,
      writeProof,
      startCursor: pullCursor,
      copiedByTag,
      generationRef,
      now,
    });
    if (copied.kind === 'key-needed') return 'key-needed';
    if (copied.kind === 'already-sealed') {
      writeSyncState(db, accountId, { sealed: true, keySetupNeeded: false }, now);
      return 'sealed';
    }
    pullCursor = copied.lastSeq;
    lastSeq = Math.max(lastSeq, copied.lastSeq);

    // oxlint-disable-next-line react-doctor/async-await-in-loop -- verification must finish before finish_sealing
    const verified = await verifySealedCopy({ db, call, account, copiedByTag, now });
    if (verified === 'key-needed') return 'key-needed';

    // oxlint-disable-next-line react-doctor/async-await-in-loop -- atomic delete & lock step
    const outcome = await call('finish_sealing', {
      p_write_proof: writeProof,
      p_last_seq: lastSeq,
    }).then(
      () => 'sealed' as const,
      (error: unknown) => {
        if (isKeyRefused(error)) {
          markKeyNeeded(db, accountId, now);
          return 'key-needed' as const;
        }
        if (isRefused(error, 'SG007')) return 'retry' as const;
        throw error;
      },
    );
    if (outcome === 'key-needed') return 'key-needed';
    if (outcome === 'sealed') {
      writeSyncState(db, accountId, { sealed: true, keySetupNeeded: false }, now);
      return 'sealed';
    }
  }

  throw new SyncMigrationError(
    'concurrent-writes-exhausted',
    'Another older copy of MangaVerse kept writing while moving your account. Close older copies and try syncing again.',
  );
}

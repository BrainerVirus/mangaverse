import {
  SYNC_PER_FIELD_COLLECTIONS,
  type SealedPullRow,
  type SealedRowWire,
  type SyncCollection,
  type SyncPerFieldCollection,
  type SyncPullResult,
  type SyncPushAccepted,
  type SyncPushInput,
  type SyncPushRejected,
  type SyncRecordRow,
  type SyncSettingFieldRow,
} from '@app/shared';
import {
  createSyncCaller,
  pushOutcome,
  readGeneration,
  type SupabaseSyncConfig,
} from '../transport.js';
import type { DeviceName, SyncTransport } from '../types.js';
import { fromBase64, toBase64 } from './base64.js';
import {
  openRow,
  sealRow,
  type RowContent,
  type RowStamp,
  type SealedRow,
  type SealingAccount,
  type StoredRow,
} from './sealed-row.js';

/** Below the server's 8 MiB, which counts the rows as JSON text. */
const MAX_BATCH_CHARACTERS = 7 * 2 ** 20;
/** Everything in a row's JSON besides its body, rounded up. */
const ROW_CHARACTERS = 300;

/** Not a synced collection: the engine never sees these rows, whose record key is a device id. */
const DEVICES = 'devices';

export interface SealedSyncTransport extends SyncTransport {
  /** Shares this device's name. A newer row from the same device wins, as for any other. */
  shareDeviceName(input: {
    readonly stamp: RowStamp;
    readonly name: DeviceName;
    readonly generation: number;
  }): Promise<void>;
}

/**
 * The encrypted store, behind the interface the engine already uses: every row is sealed
 * before it leaves and opened after it arrives, so merging works as it does on readable rows.
 */
export function createSealedSyncTransport(
  config: SupabaseSyncConfig,
  account: SealingAccount,
  onDeviceNames: (names: Readonly<Record<string, DeviceName>>) => void,
  options: {
    readonly verifyBeforePull?: boolean;
    readonly onKeyVerified?: () => void;
  } = {},
): SealedSyncTransport {
  const call = createSyncCaller(config);
  const writeProof = toBase64(account.keys.writeProof);
  return {
    ...(options.verifyBeforePull === true ? { verifyBeforePull: true } : {}),
    async pull({ cursor, limit }) {
      const page = await call('pull_sealed', {
        p_key_no: account.keyNo,
        p_cursor: cursor,
        p_limit: limit,
      });
      const { cursor: next, has_more, server_time } = page;
      const { deviceNames, ...opened } = await openRows(account, page.rows);
      // Before the engine saves the cursor, so a name is never skipped.
      if (Object.keys(deviceNames).length > 0) onDeviceNames(deviceNames);
      return { cursor: next, has_more, server_time, ...opened };
    },
    async push({ records, generation }) {
      const { rows, sent, rejected } = await sealBatch(account, records);
      // With nothing to send this still asks, so a wrong generation or key stops the pass.
      const pushed = call('push_sealed', {
        p_rows: rows.map(toWire),
        p_generation: generation,
        p_key_no: account.keyNo,
        p_write_proof: writeProof,
      });
      return pushOutcome(
        pushed.then((result) => {
          options.onKeyVerified?.();
          const accepted: SyncPushAccepted[] = [];
          for (const { tag, server_seq } of result.accepted) {
            const row = sent.get(tag);
            if (row !== undefined) accepted.push({ ...row.key, hlc: row.hlc, server_seq });
          }
          for (const { tag, reason } of result.rejected) {
            rejected.push({ ...(tag === null ? undefined : sent.get(tag)?.key), reason });
          }
          return { accepted, rejected, server_time: result.server_time };
        }),
      );
    },
    async shareDeviceName({ stamp, name, generation }) {
      const content: RowContent = {
        collection: DEVICES,
        recordKey: stamp.deviceId,
        field: '',
        deleted: false,
        value: name,
      };
      const sealed = await sealRow(account, stamp, content);
      if (!sealed.ok) return;
      await call('push_sealed', {
        p_rows: [toWire(sealed.row)],
        p_generation: generation,
        p_key_no: account.keyNo,
        p_write_proof: writeProof,
      });
    },
    deleteMyData: () => call('delete_my_data', { p_write_proof: writeProof }),
    readGeneration: () => readGeneration(config),
  };
}

interface SentRow {
  readonly key: Pick<SyncPushAccepted, 'collection' | 'record_key' | 'field'>;
  readonly hlc: string;
}

/** Takes only rows that `sealRow` made. `body` is read by name: a copy of a row drops it. */
function toWire(row: SealedRow): SealedRowWire {
  return {
    tag: toBase64(row.tag),
    hlc: row.hlc,
    device_id: row.deviceId,
    deleted: row.deleted,
    body: toBase64(row.body),
  };
}

/** Seals as many rows as fit in one request. The engine sends the rest in its next one. */
async function sealBatch(account: SealingAccount, records: SyncPushInput) {
  const rows: SealedRow[] = [];
  const sent = new Map<string, SentRow>();
  const rejected: SyncPushRejected[] = [];
  let characters = 0;
  for (const { content, stamp } of toContents(records)) {
    const { collection, recordKey, field } = content;
    const key = { collection, record_key: recordKey, ...(field === '' ? {} : { field }) };
    // oxlint-disable-next-line react-doctor/async-await-in-loop -- stops at the size limit
    const sealed = await sealRow(account, stamp, content);
    if (!sealed.ok) {
      rejected.push({ ...key, reason: sealed.reason });
      continue;
    }
    characters += ROW_CHARACTERS + Math.ceil((sealed.row.body.length * 4) / 3);
    if (rows.length > 0 && characters > MAX_BATCH_CHARACTERS) break;
    rows.push(sealed.row);
    sent.set(toBase64(sealed.row.tag), { key, hlc: stamp.hlc });
  }
  return { rows, sent, rejected };
}

function* toContents(
  records: SyncPushInput,
): Generator<{ readonly content: RowContent; readonly stamp: RowStamp }> {
  for (const record of records) {
    const { collection, record_key: recordKey } = record;
    if (!('fields' in record)) {
      const address = { collection, recordKey, field: '' };
      yield {
        stamp: { hlc: record.hlc, deviceId: record.device_id },
        content:
          record.deleted === true
            ? { ...address, deleted: true }
            : { ...address, deleted: false, value: record.payload ?? null },
      };
      continue;
    }
    for (const [field, { hlc, device_id, value }] of Object.entries(record.fields)) {
      yield {
        stamp: { hlc, deviceId: device_id },
        content: {
          collection,
          recordKey,
          field,
          deleted: false,
          value: (value ?? null) as object | string | number | boolean | null,
        },
      };
    }
  }
}

/**
 * Rows that do not open are left out: the server made them up, moved them or changed them. One
 * from a later version of the app is read again when `SEALED_READER` goes up.
 */
async function openRows(
  account: SealingAccount,
  rows: readonly SealedPullRow[],
): Promise<
  Pick<SyncPullResult, 'records' | 'setting_fields'> & {
    readonly deviceNames: Readonly<Record<string, DeviceName>>;
  }
> {
  const deviceNames: Record<string, DeviceName> = {};
  const records: SyncRecordRow[] = [];
  const setting_fields: SyncSettingFieldRow[] = [];
  const opened = await Promise.all(rows.map((row) => openWire(account, row)));
  rows.forEach((row, at) => {
    const content = opened[at];
    if (content === undefined) return;
    const { collection, recordKey, field } = content;
    const value = content.deleted ? null : content.value;
    if (collection === DEVICES) {
      const name = readDeviceName(value);
      if (name !== undefined) deviceNames[recordKey] = name;
      return;
    }
    const shared = {
      record_key: recordKey,
      hlc: row.hlc,
      device_id: row.device_id,
      updated_at: '',
      server_seq: row.server_seq,
    };
    if (field !== '') {
      if (!isPerField(collection)) return;
      setting_fields.push({ ...shared, collection, field, value });
    } else if (!isPerField(collection) && isPayload(value)) {
      records.push({
        ...shared,
        // An unknown one is held by the apply step until the app knows it.
        collection: collection as SyncCollection,
        deleted: content.deleted,
        deleted_at: null,
        payload: value,
      });
    }
  });
  return { records, setting_fields, deviceNames };
}

function readDeviceName(value: unknown): DeviceName | undefined {
  if (!isPayload(value) || value === null || typeof value['platform'] !== 'string')
    return undefined;
  const { label, platform } = value;
  return { label: typeof label === 'string' ? label : null, platform };
}

async function openWire(
  account: SealingAccount,
  row: SealedPullRow,
): Promise<RowContent | undefined> {
  // Rejects on text that is not base64, which is one more kind of row that does not open.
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
  const opened = stored === undefined ? undefined : await openRow(account, stored);
  return opened?.ok === true ? opened.content : undefined;
}

function isPerField(collection: string): collection is SyncPerFieldCollection {
  return SYNC_PER_FIELD_COLLECTIONS.some((known) => known === collection);
}

function isPayload(value: unknown): value is Readonly<Record<string, unknown>> | null {
  return typeof value === 'object' && !Array.isArray(value);
}

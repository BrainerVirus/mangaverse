import { createHash } from 'node:crypto';
import type {
  SyncCollection,
  SyncPerFieldCollection,
  SyncPushInput,
  SyncRecordRow,
  SyncSettingFieldRow,
} from '@app/shared';

interface Row {
  readonly tag: string;
  readonly hlc: string;
  readonly device_id: string;
  readonly deleted: boolean;
  readonly body: string;
  readonly key_no: number;
  readonly server_seq: number;
}

interface StoredSlot {
  readonly slot_id: string;
  readonly kind: 'recovery' | 'transfer' | 'passkey';
  readonly key_no: number;
  readonly wrapped: string;
  readonly credential_id: string | null;
  readonly expires_at: number | null;
}

interface RetiredKey {
  readonly key_no: number;
  readonly write_hash: string;
  readonly delete_after: number;
}

const TRANSFER_TTL_MS = 5 * 60_000;
const RETIRED_TTL_MS = 7 * 86_400_000;
const MAX_PUSH_ROWS = 1000;
const MAX_PUSH_BYTES = 8_388_608;
const MIN_SEALED_BODY_BYTES = 256;
const MAX_SEALED_BODY_BYTES = 1_048_576;
const HLC_PATTERN = /^[0-9]{16}-[0-9]{6}$/;
const LOWER_UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const STANDARD_BASE64_PATTERN = /^[A-Za-z0-9+/]+={0,2}$/;

function decodeBase64Strict(value: unknown): Buffer | null {
  if (typeof value !== 'string' || value.length === 0 || value.length % 4 !== 0) return null;
  if (!STANDARD_BASE64_PATTERN.test(value)) return null;
  return Buffer.from(value, 'base64');
}

function isPowerOfTwo(value: number): boolean {
  return value > 0 && (value & (value - 1)) === 0;
}

/**
 * The encrypted store's rules for one account, in memory (`20261224230000_sealed_store.sql`
 * and `20261226160000_sealed_account_limit.sql`).
 * `requests` keeps every body it was sent, so a test can prove what the server can read.
 */
export class FakeSealedServer {
  nowMs = Date.now();
  generation = 0;
  sealed = false;
  /** False simulates a pre-M6 server that returns 404 on `key_state`. */
  supportSealed = true;
  /** Optional per-account byte limit for `push_sealed` (`SG009` when exceeded). */
  accountByteLimit: number | null = null;
  /** Optional test hook to reject specific sealed rows in `push_sealed` (e.g. `too-large`). */
  rejectSealedRow: ((row: Omit<Row, 'key_no' | 'server_seq'>) => string | undefined) | undefined;
  keyNo: number | null = null;
  lastKeyNo = 0;
  readonly readableRecords = new Map<string, SyncRecordRow>();
  readonly readableSettingFields = new Map<string, SyncSettingFieldRow>();
  readonly rows = new Map<string, Row>();
  readonly slots = new Map<string, StoredSlot>();
  readonly retired = new Map<number, RetiredKey>();
  private readonly retiredRows = new Map<number, Map<string, Row>>();
  readonly requests: {
    readonly name: string;
    readonly url: string;
    readonly headers: Readonly<Record<string, string>>;
    readonly text: string;
  }[] = [];
  private writeHash = '';
  private seq = 0;

  /** Total readable rows across `sync.records` and `sync.setting_fields`. */
  get readableRows(): number {
    return this.readableRecords.size + this.readableSettingFields.size;
  }

  /** Convenience setter used by E3/E4 tests to seed `count` legacy readable rows. */
  set readableRows(count: number) {
    this.readableRecords.clear();
    this.readableSettingFields.clear();
    for (let index = 0; index < count; index += 1) {
      const id = `legacy-category-${index + 1}`;
      this.seedReadableRecord({
        collection: 'categories',
        record_key: id,
        hlc: `${String(1767000000000 + index).padStart(16, '0')}-000000`,
        device_id: '00000000-0000-4000-8000-000000000000',
        deleted: false,
        payload: { id, name: `Legacy ${index + 1}`, sortOrder: index },
      });
    }
  }

  seedReadableRecord(
    row: Omit<SyncRecordRow, 'server_seq' | 'updated_at' | 'deleted_at'> & {
      readonly deleted_at?: string | null;
      readonly updated_at?: string;
    },
  ): SyncRecordRow {
    this.seq += 1;
    const stored: SyncRecordRow = {
      ...row,
      device_id: row.device_id.toLowerCase(),
      deleted_at: row.deleted ? (row.deleted_at ?? this.time()) : null,
      updated_at: row.updated_at ?? this.time(),
      server_seq: this.seq,
    };
    this.readableRecords.set(`${stored.collection}\0${stored.record_key}`, stored);
    return stored;
  }

  seedReadableSettingField(
    row: Omit<SyncSettingFieldRow, 'server_seq' | 'updated_at'> & {
      readonly updated_at?: string;
    },
  ): SyncSettingFieldRow {
    this.seq += 1;
    const stored: SyncSettingFieldRow = {
      ...row,
      device_id: row.device_id.toLowerCase(),
      updated_at: row.updated_at ?? this.time(),
      server_seq: this.seq,
    };
    this.readableSettingFields.set(
      `${stored.collection}\0${stored.record_key}\0${stored.field}`,
      stored,
    );
    return stored;
  }

  readonly fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const { pathname } = new URL(url);
    const text = typeof init?.body === 'string' ? init.body : '{}';
    const name = pathname.split('/').at(-1) ?? '';
    const headers: Record<string, string> = {};
    if (init?.headers !== undefined) {
      new Headers(init.headers).forEach((value, key) => {
        headers[key] = value;
      });
    }
    this.requests.push({ name, url, headers, text });
    if (name === 'accounts') return Response.json([{ generation: this.generation }]);
    return this.answer(name, JSON.parse(text) as Record<string, unknown>);
  }) as typeof fetch;

  sent(name: string): number {
    return this.requests.filter((request) => request.name === name).length;
  }

  private refuse(code: string, details?: string): Response {
    return Response.json({ code, message: 'refused', details }, { status: 400 });
  }

  private hashOf(proofBase64: unknown): string {
    const proof = Buffer.from(String(proofBase64), 'base64');
    return createHash('sha256').update(proof).digest('base64');
  }

  private assertProof(args: Record<string, unknown>): Response | null {
    if (this.keyNo === null) return this.refuse('SG004');
    if (this.hashOf(args['p_write_proof']) !== this.writeHash) return this.refuse('SG005');
    return null;
  }

  private activeRetired(): RetiredKey[] {
    return [...this.retired.values()]
      .filter((entry) => entry.delete_after > this.nowMs)
      .sort((a, b) => b.key_no - a.key_no);
  }

  private visibleSlots(): Omit<StoredSlot, 'expires_at'>[] {
    const activeRetiredKeys = new Set(this.activeRetired().map((entry) => entry.key_no));
    return [...this.slots.values()]
      .filter(
        (slot) =>
          (slot.expires_at === null || slot.expires_at > this.nowMs) &&
          (slot.key_no === this.keyNo || activeRetiredKeys.has(slot.key_no)),
      )
      .map(({ expires_at: _expires, ...rest }) => rest);
  }

  private installKey(args: Record<string, unknown>): Response | null {
    const requestedKeyNo = Number(args['p_key_no']);
    if (requestedKeyNo !== this.lastKeyNo + 1) return this.refuse('SG004');
    this.keyNo = this.lastKeyNo = requestedKeyNo;
    this.writeHash = String(args['p_write_hash']);
    this.putSlot({
      slot_id: String(args['p_recovery_slot_id']),
      kind: 'recovery',
      key_no: this.keyNo,
      wrapped: String(args['p_recovery_wrapped']),
      credential_id: null,
      expires_at: null,
    });
    return null;
  }

  private retireCurrentKey(): void {
    if (this.keyNo === null) return;
    this.retired.set(this.keyNo, {
      key_no: this.keyNo,
      write_hash: this.writeHash,
      delete_after: this.nowMs + RETIRED_TTL_MS,
    });
    this.retiredRows.set(this.keyNo, new Map(this.rows));
    this.rows.clear();
  }

  private deleteCopy(keyNo: number): void {
    if (this.keyNo === keyNo) this.rows.clear();
    this.retiredRows.delete(keyNo);
    for (const [id, slot] of this.slots) {
      if (slot.key_no === keyNo) this.slots.delete(id);
    }
  }

  private newestReadableSeq(): number | null {
    let newest: number | null = null;
    for (const row of this.readableRecords.values()) {
      if (newest === null || row.server_seq > newest) newest = row.server_seq;
    }
    for (const field of this.readableSettingFields.values()) {
      if (newest === null || field.server_seq > newest) newest = field.server_seq;
    }
    return newest;
  }

  private totalSealedBytes(): number {
    let total = 0;
    for (const row of this.rows.values()) {
      total += decodeBase64Strict(row.body)?.length ?? 0;
    }
    for (const copy of this.retiredRows.values()) {
      for (const row of copy.values()) {
        total += decodeBase64Strict(row.body)?.length ?? 0;
      }
    }
    return total;
  }

  private answer(name: string, args: Record<string, unknown>): Response {
    switch (name) {
      case 'key_state':
        if (!this.supportSealed) {
          return Response.json(
            { code: 'PGRST202', message: 'no function key_state' },
            { status: 404 },
          );
        }
        return Response.json({
          key_no: this.keyNo,
          last_key_no: this.lastKeyNo,
          sealed: this.sealed,
          slots: this.visibleSlots(),
          waiting: this.activeRetired().map((entry) => ({
            key_no: entry.key_no,
            delete_after: new Date(entry.delete_after).toISOString(),
          })),
        });
      case 'create_key': {
        if (this.keyNo !== null) return this.refuse('SG004');
        const failed = this.installKey(args);
        if (failed !== null) return failed;
        return Response.json({ key_no: this.keyNo });
      }
      case 'start_over': {
        if (this.keyNo === null) return this.refuse('SG004');
        if (this.activeRetired().length >= 5) return this.refuse('SG008');
        if (Number(args['p_key_no']) !== this.lastKeyNo + 1) return this.refuse('SG004');
        this.retireCurrentKey();
        const failed = this.installKey(args);
        if (failed !== null) return failed;
        return Response.json({ key_no: this.keyNo });
      }
      case 'cancel_start_over': {
        const proofHash = this.hashOf(args['p_write_proof']);
        const match = this.activeRetired().find((entry) => entry.write_hash === proofHash);
        if (match === undefined) return this.refuse('SG005');
        this.retired.delete(match.key_no);
        const restored = this.retiredRows.get(match.key_no) ?? new Map<string, Row>();
        this.retiredRows.delete(match.key_no);
        this.retireCurrentKey();
        this.keyNo = match.key_no;
        this.writeHash = match.write_hash;
        for (const [tag, row] of restored) this.rows.set(tag, row);
        return Response.json({ key_no: this.keyNo });
      }
      case 'change_key': {
        const denied = this.assertProof(args);
        if (denied !== null) return denied;
        if (Number(args['p_key_no']) !== this.lastKeyNo + 1) return this.refuse('SG004');
        const previousKeyNo = this.keyNo!;
        this.deleteCopy(previousKeyNo);
        const failed = this.installKey(args);
        if (failed !== null) return failed;
        return Response.json({ key_no: this.keyNo });
      }
      case 'put_key_slot': {
        const denied = this.assertProof(args);
        if (denied !== null) return denied;
        const kind = String(args['p_kind']) as StoredSlot['kind'];
        if (kind !== 'recovery' && kind !== 'transfer' && kind !== 'passkey') {
          return this.refuse('22023');
        }
        // Clean expired transfer slots and replace recovery slot for current key.
        for (const [id, slot] of this.slots) {
          if (
            (slot.expires_at !== null && slot.expires_at <= this.nowMs) ||
            (kind === 'recovery' && slot.kind === 'recovery' && slot.key_no === this.keyNo)
          ) {
            this.slots.delete(id);
          }
        }
        const currentSlots = [...this.slots.values()].filter((slot) => slot.key_no === this.keyNo);
        if (currentSlots.length >= 20) return this.refuse('SG008');
        const expiresAt = kind === 'transfer' ? this.nowMs + TRANSFER_TTL_MS : null;
        this.putSlot({
          slot_id: String(args['p_slot_id']),
          kind,
          key_no: this.keyNo!,
          wrapped: String(args['p_wrapped']),
          credential_id:
            typeof args['p_credential_id'] === 'string' ? args['p_credential_id'] : null,
          expires_at: expiresAt,
        });
        return Response.json({
          slot_id: String(args['p_slot_id']),
          expires_at: expiresAt === null ? null : new Date(expiresAt).toISOString(),
        });
      }
      case 'delete_key_slot': {
        const denied = this.assertProof(args);
        if (denied !== null) return denied;
        const slotId = String(args['p_slot_id']);
        const existing = this.slots.get(slotId);
        if (existing?.kind === 'recovery') return this.refuse('22023');
        const deleted = existing !== undefined && existing.key_no === this.keyNo;
        if (deleted) this.slots.delete(slotId);
        return Response.json({ deleted });
      }
      case 'finish_sealing': {
        const denied = this.assertProof(args);
        if (denied !== null) return denied;
        if (typeof args['p_last_seq'] !== 'number' || !Number.isFinite(args['p_last_seq'])) {
          return this.refuse('22023');
        }
        const lastSeq = args['p_last_seq'];
        const newest = this.newestReadableSeq();
        if (newest !== null && newest > lastSeq) {
          return this.refuse('SG007', String(newest));
        }
        this.readableRecords.clear();
        this.readableSettingFields.clear();
        this.sealed = true;
        return Response.json({ sealed: true });
      }
      case 'push_sealed':
        return this.pushSealed(args);
      case 'pull_sealed':
        return this.pullSealed(args);
      case 'pull':
        return this.pullReadable(args);
      case 'push':
        return this.pushReadable(args);
      case 'delete_my_data': {
        if (this.keyNo !== null) {
          const denied = this.assertProof(args);
          if (denied !== null) return denied;
        }
        this.rows.clear();
        this.slots.clear();
        this.retired.clear();
        this.retiredRows.clear();
        this.readableRecords.clear();
        this.readableSettingFields.clear();
        this.keyNo = null;
        this.generation += 1;
        return Response.json({ generation: this.generation });
      }
      case 'register_session':
        return Response.json({ session_ref: 's', device_id: 'd', server_time: this.time() });
      default:
        return Response.json({ code: 'PGRST202', message: `no function ${name}` }, { status: 404 });
    }
  }

  private putSlot(slot: StoredSlot): void {
    this.slots.set(slot.slot_id, slot);
  }

  private time(): string {
    return new Date(this.nowMs).toISOString();
  }

  private pullReadable(args: Record<string, unknown>): Response {
    if (this.sealed) return this.refuse('SG006');
    const cursor = typeof args['p_cursor'] === 'number' ? args['p_cursor'] : 0;
    const rawLimit = typeof args['p_limit'] === 'number' ? args['p_limit'] : 500;
    const limit = Math.max(1, Math.min(rawLimit, 1000));
    const combined: (
      | { readonly kind: 'record'; readonly seq: number; readonly row: SyncRecordRow }
      | { readonly kind: 'field'; readonly seq: number; readonly row: SyncSettingFieldRow }
    )[] = [];
    for (const row of this.readableRecords.values()) {
      if (row.server_seq > cursor) combined.push({ kind: 'record', seq: row.server_seq, row });
    }
    for (const row of this.readableSettingFields.values()) {
      if (row.server_seq > cursor) combined.push({ kind: 'field', seq: row.server_seq, row });
    }
    combined.sort((a, b) => a.seq - b.seq);
    const page = combined.slice(0, limit);
    const records: SyncRecordRow[] = [];
    const setting_fields: SyncSettingFieldRow[] = [];
    for (const item of page) {
      if (item.kind === 'record') records.push(item.row);
      else setting_fields.push(item.row);
    }
    const nextCursor = page.at(-1)?.seq ?? cursor;
    return Response.json({
      cursor: nextCursor,
      has_more: combined.length > page.length,
      records,
      setting_fields,
      server_time: this.time(),
    });
  }

  private pushReadable(args: Record<string, unknown>): Response {
    if (this.sealed) return this.refuse('SG006');
    if (args['p_generation'] !== this.generation) {
      return this.refuse('SG001', String(this.generation));
    }
    const input = (Array.isArray(args['p_records']) ? args['p_records'] : []) as SyncPushInput;
    const accepted: object[] = [];
    const rejected: object[] = [];
    for (const item of input) {
      if ('fields' in item) {
        for (const [field, entry] of Object.entries(item.fields)) {
          const deviceId = entry.device_id.toLowerCase();
          const key = `${item.collection}\0${item.record_key}\0${field}`;
          const existing = this.readableSettingFields.get(key);
          if (
            existing !== undefined &&
            `${entry.hlc}${deviceId}` <= `${existing.hlc}${existing.device_id}`
          ) {
            rejected.push({
              collection: item.collection,
              record_key: item.record_key,
              field,
              reason: 'stale',
            });
            continue;
          }
          const stored = this.seedReadableSettingField({
            collection: item.collection as SyncPerFieldCollection,
            record_key: item.record_key,
            field,
            hlc: entry.hlc,
            device_id: deviceId,
            value: entry.value ?? null,
          });
          accepted.push({
            collection: stored.collection,
            record_key: stored.record_key,
            field: stored.field,
            hlc: stored.hlc,
            server_seq: stored.server_seq,
          });
        }
        continue;
      }
      const deviceId = item.device_id.toLowerCase();
      const key = `${item.collection}\0${item.record_key}`;
      const existing = this.readableRecords.get(key);
      if (
        existing !== undefined &&
        `${item.hlc}${deviceId}` <= `${existing.hlc}${existing.device_id}`
      ) {
        rejected.push({
          collection: item.collection,
          record_key: item.record_key,
          reason: 'stale',
        });
        continue;
      }
      const stored = this.seedReadableRecord({
        collection: item.collection as SyncCollection,
        record_key: item.record_key,
        hlc: item.hlc,
        device_id: deviceId,
        deleted: item.deleted === true,
        payload: item.deleted === true ? null : (item.payload ?? null),
      });
      accepted.push({
        collection: stored.collection,
        record_key: stored.record_key,
        hlc: stored.hlc,
        server_seq: stored.server_seq,
      });
    }
    return Response.json({ accepted, rejected, server_time: this.time() });
  }

  private pushSealed(args: Record<string, unknown>): Response {
    const rawRows = args['p_rows'];
    if (!Array.isArray(rawRows)) return this.refuse('22023');
    if (rawRows.length > MAX_PUSH_ROWS) return this.refuse('22023');
    if (Buffer.byteLength(JSON.stringify(rawRows), 'utf8') > MAX_PUSH_BYTES) {
      return this.refuse('SG002');
    }
    if (args['p_generation'] !== this.generation) {
      return this.refuse('SG001', String(this.generation));
    }
    const { keyNo } = this;
    if (keyNo === null || args['p_key_no'] !== keyNo) return this.refuse('SG004');
    const denied = this.assertProof(args);
    if (denied !== null) return denied;

    const startBytes = this.totalSealedBytes();
    const snapshot = new Map(this.rows);
    const seqBefore = this.seq;
    const accepted: object[] = [];
    const rejected: object[] = [];

    for (const row of rawRows as Omit<Row, 'key_no' | 'server_seq'>[]) {
      const tagBytes = decodeBase64Strict(row.tag);
      if (tagBytes === null || tagBytes.length !== 32) {
        rejected.push({ tag: null, reason: 'invalid_tag' });
        continue;
      }
      const bodyBytes = decodeBase64Strict(row.body);
      const customRejection = this.rejectSealedRow?.(row);
      const reason =
        customRejection ??
        (!HLC_PATTERN.test(row.hlc)
          ? 'invalid_hlc'
          : !LOWER_UUID_PATTERN.test(row.device_id)
            ? 'invalid_device_id'
            : typeof row.deleted !== 'boolean'
              ? 'invalid_deleted'
              : bodyBytes === null ||
                  bodyBytes.length < MIN_SEALED_BODY_BYTES ||
                  bodyBytes.length > MAX_SEALED_BODY_BYTES ||
                  !isPowerOfTwo(bodyBytes.length) ||
                  bodyBytes[0] !== 1
                ? 'invalid_body'
                : Number(row.hlc.slice(0, 16)) > this.nowMs + 300_000
                  ? 'clock_ahead'
                  : undefined);
      if (reason !== undefined) {
        rejected.push({ tag: row.tag, reason });
        continue;
      }
      const known = this.rows.get(row.tag);
      if (known && `${row.hlc}${row.device_id}` <= `${known.hlc}${known.device_id}`) {
        rejected.push({ tag: row.tag, reason: 'stale' });
      } else {
        this.seq += 1;
        this.rows.set(row.tag, { ...row, key_no: keyNo, server_seq: this.seq });
        accepted.push({ tag: row.tag, server_seq: this.seq });
      }
    }

    if (this.accountByteLimit !== null) {
      const endBytes = this.totalSealedBytes();
      if (endBytes > this.accountByteLimit && endBytes > startBytes) {
        this.rows.clear();
        for (const [tag, saved] of snapshot) this.rows.set(tag, saved);
        this.seq = seqBefore;
        return this.refuse('SG009', String(this.accountByteLimit));
      }
    }

    return Response.json({ accepted, rejected, server_time: this.time() });
  }

  private pullSealed(args: Record<string, unknown>): Response {
    if (args['p_key_no'] !== this.keyNo) return this.refuse('SG004');
    const cursor = typeof args['p_cursor'] === 'number' ? args['p_cursor'] : 0;
    const rawLimit = typeof args['p_limit'] === 'number' ? args['p_limit'] : 500;
    const limit = Math.max(1, Math.min(rawLimit, 1000));
    const matching = [...this.rows.values()]
      .filter(({ key_no, server_seq }) => key_no === this.keyNo && server_seq > cursor)
      .sort((a, b) => a.server_seq - b.server_seq);
    const rows = matching.slice(0, limit);
    const last = rows.at(-1)?.server_seq ?? cursor;
    return Response.json({
      cursor: last,
      has_more: matching.length > rows.length,
      server_time: this.time(),
      rows,
    });
  }
}

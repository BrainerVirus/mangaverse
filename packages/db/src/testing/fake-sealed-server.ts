import { createHash } from 'node:crypto';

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

/**
 * The encrypted store's rules for one account, in memory (`20261224230000_sealed_store.sql`).
 * `requests` keeps every body it was sent, so a test can prove what the server can read.
 */
export class FakeSealedServer {
  nowMs = Date.now();
  generation = 0;
  sealed = false;
  /** False simulates a pre-M6 server that returns 404 on `key_state`. */
  supportSealed = true;
  /** Readable rows still waiting to be moved. */
  readableRows = 0;
  keyNo: number | null = null;
  lastKeyNo = 0;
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
        if (this.readableRows > 0) return this.refuse('SG007');
        this.sealed = true;
        return Response.json({ sealed: true });
      }
      case 'push_sealed':
        return this.push(args);
      case 'pull_sealed':
        return this.pull(args);
      case 'pull':
        if (this.sealed) return this.refuse('SG006');
        return Response.json({
          cursor: this.readableRows > 0 ? this.readableRows : this.seq,
          has_more: false,
          server_time: this.time(),
          records:
            this.readableRows > 0
              ? [
                  {
                    collection: 'categories',
                    record_key: 'legacy-category',
                    hlc: '0000017670000000-000000',
                    device_id: '00000000-0000-4000-8000-000000000000',
                    deleted: false,
                    deleted_at: null,
                    payload: { id: 'legacy-category', name: 'Legacy', sortOrder: 0 },
                    updated_at: this.time(),
                    server_seq: 1,
                  },
                ]
              : [],
          setting_fields: [],
        });
      case 'push':
        return this.sealed
          ? this.refuse('SG006')
          : Response.json({ accepted: [], rejected: [], server_time: this.time() });
      case 'delete_my_data': {
        if (this.keyNo !== null) {
          const denied = this.assertProof(args);
          if (denied !== null) return denied;
        }
        this.rows.clear();
        this.slots.clear();
        this.retired.clear();
        this.retiredRows.clear();
        this.readableRows = 0;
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

  private page() {
    return { cursor: this.seq, has_more: false, server_time: this.time() };
  }

  private push(args: Record<string, unknown>): Response {
    if (args['p_generation'] !== this.generation) {
      return this.refuse('SG001', String(this.generation));
    }
    const { keyNo } = this;
    if (keyNo === null || args['p_key_no'] !== keyNo) return this.refuse('SG004');
    const denied = this.assertProof(args);
    if (denied !== null) return denied;
    const accepted: object[] = [];
    const rejected: object[] = [];
    for (const row of args['p_rows'] as Omit<Row, 'key_no' | 'server_seq'>[]) {
      const { tag } = row;
      const known = this.rows.get(tag);
      if (Number(row.hlc.slice(0, 16)) > this.nowMs + 300_000) {
        rejected.push({ tag, reason: 'clock_ahead' });
      } else if (known && `${row.hlc}${row.device_id}` <= `${known.hlc}${known.device_id}`) {
        rejected.push({ tag, reason: 'stale' });
      } else {
        this.seq += 1;
        this.rows.set(tag, { ...row, key_no: keyNo, server_seq: this.seq });
        accepted.push({ tag, server_seq: this.seq });
      }
    }
    return Response.json({ accepted, rejected, server_time: this.time() });
  }

  private pull(args: Record<string, unknown>): Response {
    if (args['p_key_no'] !== this.keyNo) return this.refuse('SG004');
    const cursor = Number(args['p_cursor']);
    const rows = [...this.rows.values()]
      .filter(({ key_no, server_seq }) => key_no === this.keyNo && server_seq > cursor)
      .sort((a, b) => a.server_seq - b.server_seq)
      .slice(0, Number(args['p_limit']));
    const last = rows.at(-1)?.server_seq ?? cursor;
    return Response.json({ ...this.page(), cursor: last, has_more: last < this.seq, rows });
  }
}

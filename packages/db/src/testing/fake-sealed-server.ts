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

/**
 * The encrypted store's rules for one account, in memory (`20261224230000_sealed_store.sql`).
 * `requests` keeps every body it was sent, so a test can prove what the server can read.
 */
export class FakeSealedServer {
  nowMs = Date.now();
  generation = 0;
  sealed = false;
  /** Readable rows still waiting to be moved. */
  readableRows = 0;
  keyNo: number | null = null;
  lastKeyNo = 0;
  readonly rows = new Map<string, Row>();
  readonly requests: { readonly name: string; readonly text: string }[] = [];
  private writeHash = '';
  private slot: { slot_id: string; kind: string; key_no: number; wrapped: string } | undefined;
  private seq = 0;

  readonly fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const { pathname } = new URL(String(input));
    const text = typeof init?.body === 'string' ? init.body : '{}';
    const name = pathname.split('/').at(-1) ?? '';
    this.requests.push({ name, text });
    if (name === 'accounts') return Response.json([{ generation: this.generation }]);
    return this.answer(name, JSON.parse(text) as Record<string, unknown>);
  }) as typeof fetch;

  sent(name: string): number {
    return this.requests.filter((request) => request.name === name).length;
  }

  private refuse(code: string, details?: string): Response {
    return Response.json({ code, message: 'refused', details }, { status: 400 });
  }

  private proven(args: Record<string, unknown>): boolean {
    const proof = Buffer.from(String(args['p_write_proof']), 'base64');
    return createHash('sha256').update(proof).digest('base64') === this.writeHash;
  }

  private answer(name: string, args: Record<string, unknown>): Response {
    switch (name) {
      case 'key_state':
        return Response.json({
          key_no: this.keyNo,
          last_key_no: this.lastKeyNo,
          sealed: this.sealed,
          slots: this.slot === undefined ? [] : [this.slot],
          waiting: [],
        });
      case 'create_key':
        if (this.keyNo !== null) return this.refuse('SG004');
        this.keyNo = this.lastKeyNo = Number(args['p_key_no']);
        this.writeHash = String(args['p_write_hash']);
        this.setSlot(args['p_recovery_slot_id'], args['p_recovery_wrapped']);
        return Response.json({ key_no: this.keyNo });
      case 'put_key_slot':
        if (!this.proven(args)) return this.refuse('SG005');
        this.setSlot(args['p_slot_id'], args['p_wrapped']);
        return Response.json({ slot_id: args['p_slot_id'] });
      case 'finish_sealing':
        if (!this.proven(args)) return this.refuse('SG005');
        if (this.readableRows > 0) return this.refuse('SG007');
        this.sealed = true;
        return Response.json({ sealed: true });
      case 'push_sealed':
        return this.push(args);
      case 'pull_sealed':
        return this.pull(args);
      case 'pull':
        return this.sealed
          ? this.refuse('SG006')
          : Response.json({ ...this.page(), records: [], setting_fields: [] });
      case 'push':
        return this.sealed
          ? this.refuse('SG006')
          : Response.json({ accepted: [], rejected: [], server_time: this.time() });
      case 'delete_my_data':
        if (this.keyNo !== null && !this.proven(args)) return this.refuse('SG005');
        this.rows.clear();
        this.readableRows = 0;
        this.keyNo = null;
        this.slot = undefined;
        this.generation += 1;
        return Response.json({ generation: this.generation });
      case 'register_session':
        return Response.json({ session_ref: 's', device_id: 'd', server_time: this.time() });
      default:
        return Response.json({ code: 'PGRST202', message: `no function ${name}` }, { status: 404 });
    }
  }

  private setSlot(slotId: unknown, wrapped: unknown): void {
    this.slot = {
      slot_id: String(slotId),
      kind: 'recovery',
      key_no: this.keyNo ?? 0,
      wrapped: String(wrapped),
    };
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
    if (!this.proven(args)) return this.refuse('SG005');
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
      .filter(({ server_seq }) => server_seq > cursor)
      .sort((a, b) => a.server_seq - b.server_seq)
      .slice(0, Number(args['p_limit']));
    const last = rows.at(-1)?.server_seq ?? cursor;
    return Response.json({ ...this.page(), cursor: last, has_more: last < this.seq, rows });
  }
}

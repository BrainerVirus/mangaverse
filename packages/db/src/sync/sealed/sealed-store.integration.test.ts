/**
 * The real encryption code against the encrypted store on the LOCAL Supabase stack (#764).
 *
 * Skipped unless `SYNC_LOCAL_STACK=1` (run `pnpm test:sync-client`). The SQL suite proves the
 * server's rules with stand-in bytes; this proves that what `sealRow` and `sealKeySlot` make
 * is accepted over PostgREST and opens again after the round trip.
 */
import { execFileSync } from 'node:child_process';
import { createHmac } from 'node:crypto';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { encodeHlc, type SealedPullRow, type SealedRowWire, type SyncRpc } from '@app/shared';
import {
  createAccountKey,
  deriveAccountKeys,
  hashWriteProof,
  openKeySlot,
  sealKeySlot,
} from './account-key.js';
import { createSqlJsHarness } from '../../testing/sqljs-harness.js';
import { listLibraryCategories } from '../../repositories/library.js';
import { initializeAuth } from '../account.js';
import { createSyncEngine } from '../engine.js';
import { enqueueRecordUpsert, readSyncState, setSyncSession } from '../local-state.js';
import { openAccountKey, openAccountStore, setUpAccountKey } from './encrypted-account.js';
import { textKeyStore } from './key-store.js';
import type { Bytes } from './primitives.js';
import { createRecoveryCode, readRecoveryCode } from './recovery-code.js';
import {
  openRow,
  sealRow,
  type RowContent,
  type SealedRow,
  type SealingAccount,
  type StoredRow,
} from './sealed-row.js';

const enabled = process.env.SYNC_LOCAL_STACK === '1';

const toBase64 = (bytes: Bytes) => Buffer.from(bytes).toString('base64');
const fromBase64 = (text: string): Bytes => new Uint8Array(Buffer.from(text, 'base64'));

function readStack() {
  const output = execFileSync('supabase', ['status', '-o', 'env'], {
    cwd: resolve(process.cwd(), '../..'),
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const read = (name: string) => {
    const value = new RegExp(`^${name}="?([^"\\n]+)"?$`, 'm').exec(output)?.[1];
    if (value === undefined) throw new Error(`local Supabase ${name} missing`);
    return value;
  };
  return {
    restUrl: read('REST_URL'),
    anonKey: read('ANON_KEY'),
    serviceRoleKey: read('SERVICE_ROLE_KEY'),
    jwtSecret: read('JWT_SECRET'),
  };
}

/** A signed-in person with a provisioned account, calling the `sync` functions. */
async function signedIn() {
  const stack = readStack();
  const accountId = crypto.randomUUID();
  const post = (path: string, apikey: string, token: string, body: unknown) =>
    fetch(`${stack.restUrl}${path}`, {
      method: 'POST',
      headers: {
        apikey,
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
        'Content-Profile': 'sync',
      },
      body: JSON.stringify(body),
    });
  const provisioned = await post('/accounts', stack.serviceRoleKey, stack.serviceRoleKey, {
    user_id: accountId,
  });
  if (!provisioned.ok) throw new Error(`account fixture failed (${provisioned.status})`);

  const part = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');
  const exp = Math.floor(Date.now() / 1000) + 600;
  const unsigned = `${part({ alg: 'HS256', typ: 'JWT' })}.${part({ role: 'authenticated', sub: accountId, exp })}`;
  const signature = createHmac('sha256', stack.jwtSecret).update(unsigned).digest('base64url');

  async function rpc<Name extends keyof SyncRpc>(
    name: Name,
    args: SyncRpc[Name]['args'],
  ): Promise<SyncRpc[Name]['returns']> {
    const token = `${unsigned}.${signature}`;
    // CI lints before the packages are built, when `Name` has no known type.
    const rpcName: string = name;
    const response = await post(`/rpc/${rpcName}`, stack.anonKey, token, args);
    const body: unknown = await response.json();
    if (!response.ok) {
      throw new Error(`${rpcName}: ${response.status} ${(body as { code: string }).code}`);
    }
    return body as SyncRpc[Name]['returns'];
  }
  const { restUrl, anonKey } = stack;
  return { accountId, rpc, config: { restUrl, anonKey, accessToken: `${unsigned}.${signature}` } };
}

function toWire(row: SealedRow): SealedRowWire {
  return {
    tag: toBase64(row.tag),
    hlc: row.hlc,
    device_id: row.deviceId,
    deleted: row.deleted,
    body: toBase64(row.body),
  };
}

function fromWire(row: SealedPullRow): StoredRow {
  return {
    tag: fromBase64(row.tag),
    hlc: row.hlc,
    deviceId: row.device_id,
    keyNo: row.key_no,
    deleted: row.deleted,
    body: fromBase64(row.body),
  };
}

async function seal(account: SealingAccount, wallMs: number, content: RowContent) {
  const hlc = encodeHlc(wallMs, 0);
  const sealed = await sealRow(account, { hlc, deviceId: crypto.randomUUID() }, content);
  if (!sealed.ok) throw new Error(sealed.reason);
  return toWire(sealed.row);
}

/** What the first device does: a key, a recovery code and the slot that code opens. */
async function firstDevice({ accountId, rpc }: Awaited<ReturnType<typeof signedIn>>) {
  const accountKey = createAccountKey();
  const keys = await deriveAccountKeys(accountKey);
  const { code, secret } = createRecoveryCode();
  const slot = { accountId, slotId: crypto.randomUUID(), kind: 'recovery', keyNo: 1 } as const;
  await rpc('create_key', {
    p_key_no: 1,
    p_write_hash: toBase64(await hashWriteProof(keys.writeProof)),
    p_recovery_slot_id: slot.slotId,
    p_recovery_wrapped: toBase64(await sealKeySlot(slot, secret, accountKey)),
  });
  return { code, account: { accountId, keyNo: 1, keys }, proof: toBase64(keys.writeProof) };
}

describe.skipIf(!enabled)('the encrypted store on the local stack', () => {
  it('opens on a second device with only the recovery code', async () => {
    const person = await signedIn();
    const { accountId, rpc } = person;
    const { code, account, proof } = await firstDevice(person);

    // Rows of two sizes and a deletion.
    const contents: readonly RowContent[] = [
      {
        collection: 'categories',
        recordKey: 'a',
        field: '',
        deleted: false,
        value: { n: 'Ñandú' },
      },
      {
        collection: 'app_settings',
        recordKey: 'global',
        field: 'notes',
        deleted: false,
        value: 'x'.repeat(5000),
      },
      { collection: 'categories', recordKey: 'gone', field: '', deleted: true },
    ];
    const now = Date.now();
    const pushed = await rpc('push_sealed', {
      p_rows: await Promise.all(contents.map((content) => seal(account, now, content))),
      p_generation: 0,
      p_key_no: 1,
      p_write_proof: proof,
    });
    expect(pushed.rejected).toEqual([]);

    // Second device: the code as the person types it, and what the server hands out.
    const typed = readRecoveryCode(code.toLowerCase());
    if (!typed.ok) throw new Error(typed.reason);
    const state = await rpc('key_state', {});
    const stored = state.slots.find((candidate) => candidate.kind === 'recovery');
    if (stored === undefined) throw new Error('no recovery slot');
    const opened = await openKeySlot(
      { accountId, slotId: stored.slot_id, kind: 'recovery', keyNo: stored.key_no },
      typed.secret,
      fromBase64(stored.wrapped),
    );
    if (!opened.ok) throw new Error(opened.reason);
    const secondDevice = {
      accountId,
      keyNo: stored.key_no,
      keys: await deriveAccountKeys(opened.accountKey),
    };
    const page = await rpc('pull_sealed', { p_key_no: 1 });
    const rows = await Promise.all(page.rows.map((row) => openRow(secondDevice, fromWire(row))));
    expect(rows).toEqual(contents.map((content) => ({ ok: true, content })));
    expect(page.has_more).toBe(false);
  }, 30_000);

  it('refuses a clock that is ahead, and takes the row sealed again at the server time', async () => {
    const person = await signedIn();
    const { rpc } = person;
    const { account, proof } = await firstDevice(person);
    const content: RowContent = {
      collection: 'categories',
      recordKey: 'a',
      field: '',
      deleted: false,
      value: 1,
    };
    const push = async (wallMs: number) =>
      rpc('push_sealed', {
        p_rows: [await seal(account, wallMs, content)],
        p_generation: 0,
        p_key_no: 1,
        p_write_proof: proof,
      });

    const ahead = await push(Date.now() + 3_600_000);
    expect(ahead.rejected.map((row) => row.reason)).toEqual(['clock_ahead']);
    const retried = await push(Date.parse(ahead.server_time));
    expect(retried.accepted).toHaveLength(1);
    await expect(rpc('delete_my_data', {})).rejects.toThrow('400 SG005');
  }, 30_000);

  it('syncs two devices through the engine, names included', async () => {
    const { accountId, config } = await signedIn();
    const device = async () => {
      const { db } = await createSqlJsHarness();
      const keys = new Map<string, string>();
      const store = {
        read: async (id: string) => keys.get(id) ?? null,
        save: async (id: string, text: string) => Boolean(keys.set(id, text)),
        clear: async (id: string) => void keys.delete(id),
      };
      await initializeAuth(db, {
        kind: 'desktop',
        keys: textKeyStore(store),
        read: async () => null,
        save: async () => true,
        clear: async () => undefined,
      });
      const session = { accountId, deviceId: crypto.randomUUID(), expectedGeneration: 0 };
      setSyncSession(db, session);
      const sync = async (label: string, now = Date.now()) => {
        const opened = await openAccountStore(db, config, accountId, now);
        if (opened.kind !== 'open') return opened.kind;
        const { transport } = opened;
        const engine = createSyncEngine({ db, transport, session, now: () => now });
        const result = await engine.syncNow();
        await opened.shareDeviceName?.(session, { label, platform: 'macos' });
        return result;
      };
      return { db, session, sync };
    };

    const phone = await device();
    const made = await setUpAccountKey(phone.db, config, accountId, Date.now());
    if (made.kind !== 'ready') throw new Error(made.kind);
    // Two days ahead: the server refuses the first try.
    const ahead = Date.now() + 2 * 86_400_000;
    const shelf = { id: 'shelf', name: 'Shelf', sortOrder: 0 };
    enqueueRecordUpsert(phone.db, 'categories', 'shelf', shelf, ahead);
    expect(await phone.sync('Pocket', ahead)).toMatchObject({ pushed: 1 });

    const laptop = await device();
    expect(await laptop.sync('Desk')).toBe('key-needed');
    const opened = await openAccountKey(
      laptop.db,
      config,
      accountId,
      made.recoveryCode,
      Date.now(),
    );
    expect(opened).toEqual({ kind: 'opened' });
    expect(await laptop.sync('Desk')).toMatchObject({ rejected: [] });
    expect((await listLibraryCategories(laptop.db)).map(({ name }) => name)).toEqual(['Shelf']);
    expect(readSyncState(laptop.db, accountId).deviceNames).toMatchObject({
      [phone.session.deviceId]: { label: 'Pocket', platform: 'macos' },
    });
  });

  it('migrates readable rows to sealed on the real stack and still deletes a keyed, not-yet-moved account', async () => {
    const person = await signedIn();
    const { accountId, rpc, config } = person;
    // Seed one readable row before creating the key.
    await rpc('push', {
      p_records: [
        {
          collection: 'categories',
          record_key: 'legacy',
          hlc: encodeHlc(Date.now(), 0),
          device_id: crypto.randomUUID(),
          deleted: false,
          payload: { id: 'legacy', name: 'Legacy', sortOrder: 0 },
        },
      ],
      p_generation: 0,
    });

    const { db } = await createSqlJsHarness();
    const keys = new Map<string, string>();
    await initializeAuth(db, {
      kind: 'desktop',
      keys: textKeyStore({
        read: async (id) => keys.get(id) ?? null,
        save: async (id, text) => Boolean(keys.set(id, text)),
        clear: async (id) => void keys.delete(id),
      }),
      read: async () => null,
      save: async () => true,
      clear: async () => undefined,
    });
    const session = { accountId, deviceId: crypto.randomUUID(), expectedGeneration: 0 };
    setSyncSession(db, session);
    const made = await setUpAccountKey(db, config, accountId, Date.now());
    if (made.kind !== 'ready') throw new Error(made.kind);

    // E5 migrates the seeded readable row, verifies it, and calls finish_sealing.
    const opened = await openAccountStore(db, config, accountId, Date.now());
    if (opened.kind !== 'open') throw new Error(opened.kind);
    await createSyncEngine({ db, transport: opened.transport, session }).syncNow();
    expect((await listLibraryCategories(db)).map(({ name }) => name)).toEqual(['Legacy']);
    await expect(rpc('pull', { p_cursor: 0, p_limit: 10 })).rejects.toMatchObject({
      code: 'SG006',
    });

    const forDelete = await openAccountStore(db, config, accountId, Date.now(), {
      forDelete: true,
    });
    if (forDelete.kind !== 'open') throw new Error(forDelete.kind);
    const generation = await createSyncEngine({
      db,
      transport: forDelete.transport,
      session,
    }).deleteMyData();
    expect(generation).toBe(1);
    const state = await rpc('key_state', {});
    expect(state.key_no).toBeNull();
    expect(state.last_key_no).toBe(1);
  }, 30_000);
});

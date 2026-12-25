import { describe, expect, it } from 'vitest';
import { encodeHlc, parseHlc } from '@app/shared';
import { FakeSealedServer } from '../../testing/fake-sealed-server.js';
import { createSqlJsHarness } from '../../testing/sqljs-harness.js';
import { createLibraryCategory, listLibraryCategories } from '../../repositories/library.js';
import { syncOutbox } from '../../schema.js';
import { initializeAuth, readAuthSession, writeAuthSession } from '../account.js';
import {
  enqueueRecordUpsert,
  readSyncState,
  setSyncSession,
  writeSyncState,
} from '../local-state.js';
import {
  deleteSyncData,
  listSyncSessions,
  openSyncKey,
  readSyncOverview,
  renameSyncSession,
  runSyncPass,
  setUpSyncKey,
  signOutSync,
} from '../operations.js';
import { readHeldKey, textKeyStore } from './key-store.js';

const ACCOUNT = '11111111-1111-4111-8111-111111111111';
const PHONE = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const LAPTOP = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const DAY = 86_400_000;

/** A signed-in device. `secrets` is its key storage and outlives the open app. */
async function device(
  server: FakeSealedServer,
  deviceId: string,
  options: { clock?: number } = {},
) {
  const { db } = await createSqlJsHarness();
  const secrets = new Map<string, string>();
  await initializeAuth(db, {
    kind: 'desktop',
    keys: textKeyStore({
      read: async (id) => secrets.get(id) ?? null,
      save: async (id, text) => Boolean(secrets.set(id, text)),
      clear: async (id) => void secrets.delete(id),
    }),
    read: async () => 'refresh',
    save: async () => true,
    clear: async () => undefined,
  });
  const clock = () => server.nowMs + (options.clock ?? 0);
  const config = { url: 'http://sync.test', anonKey: 'anon', fetchImpl: server.fetch, now: clock };
  const signIn = () => {
    const session = {
      userId: ACCOUNT,
      email: 'reader@example.test',
      accessToken: `e30.${Buffer.from('{"session_id":"s"}').toString('base64url')}.x`,
      refreshToken: 'refresh',
      sessionId: 's',
      expiresAt: clock() + 10 * DAY,
      uploadLocalData: true,
    };
    writeAuthSession(db, session, clock());
    setSyncSession(
      db,
      { accountId: ACCOUNT, deviceId, expectedGeneration: server.generation },
      clock(),
    );
  };
  signIn();
  const sync = () => runSyncPass(db, config, clock());
  return { db, config, secrets, signIn, sync, clock };
}

type Device = Awaited<ReturnType<typeof device>>;

async function setUp(on: Device): Promise<string> {
  const made = await setUpSyncKey(on.db, on.config, on.clock());
  if (made.kind !== 'ready') throw new Error(made.kind);
  return made.recoveryCode;
}

const addCategory = ({ db, clock }: Device, id: string, name = id) =>
  enqueueRecordUpsert(db, 'categories', id, { id, name, sortOrder: 0 }, clock());

const categoryNames = async ({ db }: Device) =>
  (await listLibraryCategories(db)).map(({ name }) => name);

describe('an encrypted account', () => {
  it('opens on a second device, and the server never sees anything readable', async () => {
    const server = new FakeSealedServer();
    const phone = await device(server, PHONE);
    await renameSyncSession(phone.db, phone.config, 'Marker phone', phone.clock());
    const code = await setUp(phone);
    await createLibraryCategory(phone.db, { name: 'Marker shelf' });
    expect(await phone.sync()).toMatchObject({ kind: 'synced', pending: 0 });

    const laptop = await device(server, LAPTOP);
    addCategory(laptop, 'laptop', 'Marker laptop shelf');
    expect(await laptop.sync()).toEqual({ kind: 'stopped', reason: 'key-needed', pending: 1 });
    expect(readSyncOverview(laptop.db, true)).toMatchObject({ keyNeeded: true, encrypted: true });
    expect(await openSyncKey(laptop.db, laptop.config, code, laptop.clock())).toEqual({
      kind: 'opened',
    });
    expect(readSyncOverview(laptop.db, true)).toMatchObject({ keyNeeded: false, pending: 0 });
    expect(await categoryNames(laptop)).toContain('Marker shelf');

    const wire = JSON.stringify(server.requests);
    expect(wire).not.toMatch(/marker|categories|macos|linux/i);
    expect(wire).not.toContain(code);
    expect(server.sent('push')).toBe(0);
    const wireRow = JSON.parse(
      server.requests.find(({ name }) => name === 'push_sealed')?.text ?? '',
    ) as { p_rows: object[] };
    expect(Object.keys(wireRow.p_rows[0] ?? {}).sort()).toEqual([
      'body',
      'deleted',
      'device_id',
      'hlc',
      'tag',
    ]);
  });

  it('shows the names of the other devices, which the server does not know', async () => {
    const server = new FakeSealedServer();
    const phone = await device(server, PHONE);
    const code = await setUp(phone);
    await renameSyncSession(phone.db, phone.config, 'Pocket', phone.clock());
    const laptop = await device(server, LAPTOP);
    await openSyncKey(laptop.db, laptop.config, code, laptop.clock());

    const row = (deviceId: string) => ({
      session_ref: deviceId,
      device_id: deviceId,
      registered_at: '2026-12-01T00:00:00Z',
      last_seen_at: '2026-12-24',
      status: 'active',
      revoked_at: null,
      current: deviceId === LAPTOP,
    });
    const answer = { sessions: [row(PHONE), row(LAPTOP), row(ACCOUNT)] };
    const config = { ...laptop.config, fetchImpl: async () => Response.json(answer) };
    const listed = await listSyncSessions(laptop.db, config, laptop.clock());
    if (listed.kind !== 'ready') throw new Error(listed.message);
    expect(listed.sessions.map(({ label }) => label)).toEqual(['Pocket', null, null]);
    expect(listed.sessions[2]?.platform).toBe('unknown');

    const pushes = server.sent('push_sealed');
    await laptop.sync();
    expect(server.sent('push_sealed')).toBe(pushes);
  });

  it('gives edits of a clock that runs ahead a corrected time and sends them again', async () => {
    const server = new FakeSealedServer();
    const phone = await device(server, PHONE, { clock: 3 * DAY });
    await setUp(phone);
    addCategory(phone, 'a');
    phone.db
      .update(syncOutbox)
      .set({ hlc: encodeHlc(phone.clock() - 60_000, 0) })
      .run();
    addCategory(phone, 'b');
    expect(await phone.sync()).toMatchObject({ kind: 'synced', pushed: 2, pending: 0 });

    const walls = [...server.rows.values()].map(({ hlc }) => parseHlc(hlc)?.wallMs ?? 0);
    expect(Math.max(...walls)).toBeLessThanOrEqual(server.nowMs + 1000);
    // How long before the sync the first edit was made is kept.
    expect(Math.min(...walls)).toBeLessThanOrEqual(server.nowMs - 59_000);
    const { clock } = readSyncState(phone.db, ACCOUNT);
    expect(parseHlc(clock ?? '')?.wallMs).toBeLessThanOrEqual(server.nowMs + 1000);
  });

  it('keeps the key when the session ends and deletes it on sign-out', async () => {
    const server = new FakeSealedServer();
    const phone = await device(server, PHONE);
    await setUp(phone);
    const answer = async () => Response.json({ message: 'session revoked' }, { status: 403 });
    await listSyncSessions(phone.db, { ...phone.config, fetchImpl: answer }, phone.clock());
    expect(readAuthSession(phone.db)).toBeUndefined();
    expect(phone.secrets.size).toBe(1);

    phone.signIn();
    expect(await phone.sync()).toMatchObject({ kind: 'synced' });
    await signOutSync(phone.db);
    expect(phone.secrets.size).toBe(0);
  });

  it('holds the key for this run only when the device has no safe place for it', async () => {
    const server = new FakeSealedServer();
    const { db } = await createSqlJsHarness();
    const keys = textKeyStore({
      read: async () => null,
      save: async () => false,
      clear: async () => undefined,
    });
    await initializeAuth(db, {
      kind: 'desktop',
      keys,
      read: async () => null,
      save: async () => true,
      clear: async () => undefined,
    });
    const { config, clock } = await device(server, PHONE);
    writeAuthSession(
      db,
      {
        userId: ACCOUNT,
        email: '',
        accessToken: 'access',
        refreshToken: 'refresh',
        expiresAt: clock() + DAY,
        uploadLocalData: true,
      },
      clock(),
    );
    setSyncSession(db, { accountId: ACCOUNT, deviceId: PHONE, expectedGeneration: 0 }, clock());
    expect(await setUpSyncKey(db, config, clock())).toMatchObject({ kind: 'ready' });
    expect(await readHeldKey(db, ACCOUNT)).toMatchObject({ keyNo: 1 });
    expect(await runSyncPass(db, config, clock())).toMatchObject({ kind: 'synced' });
  });

  it('refuses a wrong code, and replaces the old code with a new one', async () => {
    const server = new FakeSealedServer();
    const phone = await device(server, PHONE);
    const first = await setUp(phone);
    const second = await setUp(phone);
    const laptop = await device(server, LAPTOP);
    const refused = { kind: 'refused', reason: 'code' };
    const open = (code: string) => openSyncKey(laptop.db, laptop.config, code, laptop.clock());
    expect(await open('not a code')).toEqual(refused);
    expect(await open(first)).toEqual(refused);
    expect(await open(second)).toEqual({ kind: 'opened' });
  });

  it('does not replace the key of an account another device protected', async () => {
    const server = new FakeSealedServer();
    await setUp(await device(server, PHONE));
    const laptop = await device(server, LAPTOP);
    expect(await setUpSyncKey(laptop.db, laptop.config, laptop.clock())).toEqual({
      kind: 'key-exists',
    });
    expect(laptop.secrets.size).toBe(0);
  });

  it('stays on the readable store while old rows are waiting to be moved', async () => {
    const server = new FakeSealedServer();
    server.readableRows = 3;
    const phone = await device(server, PHONE);
    await setUp(phone);
    expect(await phone.sync()).toMatchObject({ kind: 'synced' });
    expect(server.sent('pull_sealed')).toBe(0);
    expect(readSyncOverview(phone.db, true).encrypted).toBe(false);
  });

  it('deletes with the write proof, and forgets the key that opened the copy', async () => {
    const server = new FakeSealedServer();
    const phone = await device(server, PHONE);
    await setUp(phone);
    expect(await deleteSyncData(phone.db, phone.config, phone.clock())).toMatchObject({
      kind: 'deleted',
    });
    expect(server.rows.size).toBe(0);
    expect(phone.secrets.size).toBe(0);
  });
});

describe('a server that cannot be trusted', () => {
  it('is refused when it says an encrypted account is readable again', async () => {
    const server = new FakeSealedServer();
    const phone = await device(server, PHONE);
    await setUp(phone);
    writeSyncState(phone.db, ACCOUNT, { cursorOf: '' }, phone.clock());
    server.sealed = false;
    addCategory(phone, 'secret');
    expect(await phone.sync()).toMatchObject({ kind: 'failed' });
    expect(server.sent('push')).toBe(0);
  });

  it('is refused when it goes back to a lower key number', async () => {
    const server = new FakeSealedServer();
    const phone = await device(server, PHONE);
    await setUp(phone);
    writeSyncState(phone.db, ACCOUNT, { cursorOf: '', lastKeyNo: 2 }, phone.clock());
    expect(await phone.sync()).toMatchObject({ kind: 'failed' });
  });

  it('cannot change a row or add one without it being left out', async () => {
    const server = new FakeSealedServer();
    const phone = await device(server, PHONE);
    const code = await setUp(phone);
    addCategory(phone, 'a', 'Kept');
    addCategory(phone, 'b', 'Changed');
    await phone.sync();
    const [kept, changed] = [...server.rows.values()];
    if (kept === undefined || changed === undefined) throw new Error('rows missing');
    server.rows.set(changed.tag, { ...changed, body: kept.body });
    server.rows.set('made up', { ...kept, tag: 'not base64!', server_seq: 0.5 });

    const laptop = await device(server, LAPTOP);
    await openSyncKey(laptop.db, laptop.config, code, laptop.clock());
    expect(await laptop.sync()).toMatchObject({ kind: 'synced' });
    const names = await categoryNames(laptop);
    expect(names).toHaveLength(1);
  });

  it('keeps the key when the server says it is not the current one', async () => {
    const server = new FakeSealedServer();
    const phone = await device(server, PHONE);
    await setUp(phone);
    server.keyNo = server.lastKeyNo = 2;
    expect(await phone.sync()).toMatchObject({ kind: 'stopped', reason: 'key-needed' });
    expect(phone.secrets.size).toBe(1);
  });
});

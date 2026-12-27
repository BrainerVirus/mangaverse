import { describe, expect, it } from 'vitest';
import { encodeHlc, parseHlc } from '@app/shared';
import { FakeSealedServer } from '../../testing/fake-sealed-server.js';
import { createSqlJsHarness } from '../../testing/sqljs-harness.js';
import { createLibraryCategory, listLibraryCategories } from '../../repositories/library.js';
import { syncOutbox } from '../../schema.js';
import {
  countPendingOutbox,
  initializeAuth,
  readAuthSession,
  writeAuthSession,
  writeKnownAccount,
  writeSessionLabel,
} from '../account.js';
import { createSyncEngine } from '../engine.js';
import {
  enqueueRecordUpsert,
  getSyncSession,
  readSyncState,
  setSyncSession,
  writeSyncState,
} from '../local-state.js';
import {
  beginSyncSignIn,
  cancelSyncStartOver,
  changeSyncKey,
  completeSyncSignIn,
  createSyncTransferCode,
  deleteSyncData,
  listSyncSessions,
  openSyncKey,
  openSyncKeyWithTransferCode,
  readSyncKeyOverview,
  readSyncOverview,
  removeLocalSyncData,
  renameSyncSession,
  revokeSyncTransferCode,
  runSyncPass,
  setUpSyncKey,
  signOutSync,
  startOverSyncKey,
} from '../operations.js';
import { openAccountKey, openAccountStore, setUpAccountKey } from './encrypted-account.js';
import { readAccountKey, readHeldKey, textKeyStore } from './key-store.js';
import { createTransferSecret, formatTransferCode, readTransferCode } from './transfer-code.js';

const ACCOUNT = '11111111-1111-4111-8111-111111111111';
const PHONE = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const LAPTOP = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const DAY = 86_400_000;

/** A signed-in device. `secrets` is its key storage and outlives the open app. */
async function device(
  server: FakeSealedServer,
  deviceId: string,
  options: { clock?: number; failClear?: () => boolean } = {},
) {
  const { db } = await createSqlJsHarness();
  const secrets = new Map<string, string>();
  await initializeAuth(db, {
    kind: 'desktop',
    keys: textKeyStore({
      read: async (id) => secrets.get(id) ?? null,
      save: async (id, text) => Boolean(secrets.set(id, text)),
      clear: async (id) => {
        if (options.failClear?.()) throw new Error('vault locked');
        secrets.delete(id);
      },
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

  it('refuses to fall back to the readable store when SG007 retries are exhausted for a keyed account', async () => {
    const server = new FakeSealedServer();
    server.readableRows = 3;
    const phone = await device(server, PHONE);
    let late = 0;
    const relentlessFetch: typeof fetch = (input, init) => {
      if (new URL(String(input)).pathname.endsWith('/finish_sealing')) {
        late += 1;
        server.seedReadableRecord({
          collection: 'categories',
          record_key: `late-${late}`,
          hlc: encodeHlc(server.nowMs - 1000 + late, 0),
          device_id: PHONE,
          deleted: false,
          payload: { id: `late-${late}`, name: `Late ${late}`, sortOrder: late },
        });
      }
      return server.fetch(input, init);
    };
    await setUpAccountKey(
      phone.db,
      {
        restUrl: 'http://sync.test/rest/v1',
        anonKey: 'anon',
        accessToken: 'a',
        fetchImpl: server.fetch,
      },
      ACCOUNT,
      phone.clock(),
    );
    addCategory(phone, 'secret');
    expect(
      await runSyncPass(phone.db, { ...phone.config, fetchImpl: relentlessFetch }, phone.clock()),
    ).toMatchObject({ kind: 'failed' });
    expect(server.sent('push')).toBe(0);
    expect(readSyncOverview(phone.db, true).encrypted).toBe(false);
  });

  it('asks for the key instead of using the readable store on a keyed, not-yet-moved account', async () => {
    const server = new FakeSealedServer();
    server.readableRows = 3;
    const phone = await device(server, PHONE);
    await setUpAccountKey(
      phone.db,
      {
        restUrl: 'http://sync.test/rest/v1',
        anonKey: 'anon',
        accessToken: 'a',
        fetchImpl: server.fetch,
      },
      ACCOUNT,
      phone.clock(),
    );

    const laptop = await device(server, LAPTOP);
    addCategory(laptop, 'laptop-secret');
    expect(await laptop.sync()).toEqual({ kind: 'stopped', reason: 'key-needed', pending: 1 });
    expect(server.sent('push')).toBe(0);
    expect(server.sent('pull')).toBe(0);
  });

  it('deletes a keyed account whose readable rows have not been moved yet', async () => {
    const server = new FakeSealedServer();
    server.readableRows = 3;
    const phone = await device(server, PHONE);
    await setUpAccountKey(
      phone.db,
      {
        restUrl: 'http://sync.test/rest/v1',
        anonKey: 'anon',
        accessToken: 'a',
        fetchImpl: server.fetch,
      },
      ACCOUNT,
      phone.clock(),
    );
    expect(await deleteSyncData(phone.db, phone.config, phone.clock())).toMatchObject({
      kind: 'deleted',
      generation: 1,
    });
    expect(server.keyNo).toBeNull();
    expect(server.readableRows).toBe(0);
    expect(phone.secrets.size).toBe(0);
    // An account that has already had a key never falls back to the readable store.
    addCategory(phone, 'after-delete');
    expect(await phone.sync()).toEqual({ kind: 'stopped', reason: 'key-needed', pending: 1 });
    expect(server.sent('push')).toBe(0);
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

  it('reports a failed key deletion on sign-out while still dropping the session', async () => {
    const server = new FakeSealedServer();
    const { db } = await createSqlJsHarness();
    const secrets = new Map<string, string>();
    await initializeAuth(db, {
      kind: 'desktop',
      keys: textKeyStore({
        read: async (id) => secrets.get(id) ?? null,
        save: async (id, text) => Boolean(secrets.set(id, text)),
        clear: async () => {
          throw new Error('vault locked');
        },
      }),
      read: async () => 'refresh',
      save: async () => true,
      clear: async () => undefined,
    });
    const clock = () => server.nowMs;
    const config = {
      url: 'http://sync.test',
      anonKey: 'anon',
      fetchImpl: server.fetch,
      now: clock,
    };
    writeAuthSession(
      db,
      {
        userId: ACCOUNT,
        email: 'reader@example.test',
        accessToken: 'access',
        refreshToken: 'refresh',
        expiresAt: clock() + DAY,
        uploadLocalData: true,
      },
      clock(),
    );
    setSyncSession(db, { accountId: ACCOUNT, deviceId: PHONE, expectedGeneration: 0 }, clock());
    expect(await setUpSyncKey(db, config, clock())).toMatchObject({ kind: 'ready' });

    await expect(signOutSync(db)).rejects.toThrow('vault locked');
    expect(readAuthSession(db)).toBeUndefined();
    expect(getSyncSession(db)).toBeUndefined();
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

  it('refuses a downgrade after Remove local data cleared sync bookkeeping', async () => {
    const server = new FakeSealedServer();
    const phone = await device(server, PHONE);
    await setUp(phone);
    expect(await phone.sync()).toMatchObject({ kind: 'synced' });

    await removeLocalSyncData(phone.db);
    expect(phone.secrets.size).toBe(0);
    expect(readSyncState(phone.db, ACCOUNT)).toMatchObject({
      sealed: true,
      lastKeyNo: 1,
      cursor: 0,
      lastSyncedAt: null,
    });

    server.sealed = false;
    server.keyNo = null;
    server.lastKeyNo = 0;
    phone.signIn();
    addCategory(phone, 'secret');
    expect(await phone.sync()).toMatchObject({ kind: 'failed' });
    expect(server.sent('push')).toBe(0);
  });

  it('detects a wrong key with the same number instead of reporting synced and skipping every row', async () => {
    const server = new FakeSealedServer();
    const phone = await device(server, PHONE);
    const offlineCreate: typeof fetch = (input, init) => {
      if (new URL(String(input)).pathname.endsWith('/create_key')) {
        return Promise.reject(new TypeError('offline'));
      }
      return server.fetch(input, init);
    };
    const failedSetup = await setUpSyncKey(
      phone.db,
      { ...phone.config, fetchImpl: offlineCreate },
      phone.clock(),
    );
    expect(failedSetup).toMatchObject({ kind: 'error' });
    expect(phone.secrets.size).toBe(1);

    const laptop = await device(server, LAPTOP);
    const code = await setUp(laptop);
    addCategory(laptop, 'from-laptop', 'From laptop');
    expect(await laptop.sync()).toMatchObject({ kind: 'synced', pending: 0 });

    // Phone comes back online with an empty outbox and a wrong key #1.
    expect(await phone.sync()).toEqual({ kind: 'stopped', reason: 'key-needed', pending: 0 });
    expect(readSyncOverview(phone.db, true)).toMatchObject({
      keyNeeded: true,
      lastSyncedAt: null,
    });
    expect(readSyncState(phone.db, ACCOUNT).cursor).toBe(0);

    // Opening the real recovery code replaces the wrong key and pulls every row.
    expect(await openSyncKey(phone.db, phone.config, code, phone.clock())).toEqual({
      kind: 'opened',
    });
    expect(await categoryNames(phone)).toContain('From laptop');
  });

  it('stops with key-needed when sharing the device name is refused with SG005', async () => {
    const server = new FakeSealedServer();
    const phone = await device(server, PHONE);
    await setUp(phone);
    writeSessionLabel(phone.db, 'Pocket', phone.clock());
    let refused = 0;
    const refuseDevicePush: typeof fetch = (input, init) => {
      if (new URL(String(input)).pathname.endsWith('/push_sealed')) {
        refused += 1;
        return Promise.resolve(
          Response.json({ code: 'SG005', message: 'refused' }, { status: 400 }),
        );
      }
      return server.fetch(input, init);
    };
    const outcome = await runSyncPass(
      phone.db,
      { ...phone.config, fetchImpl: refuseDevicePush },
      phone.clock(),
    );
    expect(refused).toBe(1);
    expect(outcome).toEqual({ kind: 'stopped', reason: 'key-needed', pending: 0 });
    expect(readSyncOverview(phone.db, true).keyNeeded).toBe(true);
  });

  it('surfaces SG009 from push_sealed as storage-full without signing out or losing outbox rows', async () => {
    const server = new FakeSealedServer();
    const phone = await device(server, PHONE);
    await setUp(phone);
    addCategory(phone, 'over-limit', 'Over limit');
    const storageFullFetch: typeof fetch = (input, init) => {
      if (new URL(String(input)).pathname.endsWith('/push_sealed')) {
        return Promise.resolve(
          Response.json(
            {
              code: 'SG009',
              message: 'encrypted account storage limit exceeded',
              details: '33554432',
            },
            { status: 400 },
          ),
        );
      }
      return server.fetch(input, init);
    };
    const outcome = await runSyncPass(
      phone.db,
      { ...phone.config, fetchImpl: storageFullFetch },
      phone.clock(),
    );
    expect(outcome).toEqual({
      kind: 'failed',
      code: 'storage-full',
      message:
        'Your account cloud storage is full. Local reading and saving still work. Delete sync data or remove items to free space.',
    });
    expect(readAuthSession(phone.db)).toBeDefined();
    expect(readSyncOverview(phone.db, true).keyNeeded).toBe(false);
    expect(countPendingOutbox(phone.db, ACCOUNT)).toBe(1);
  });

  it('keeps pulling past a page where no row opens', async () => {
    const server = new FakeSealedServer();
    const phone = await device(server, PHONE);
    const code = await setUp(phone);
    addCategory(phone, 'bad', 'Tampered');
    addCategory(phone, 'good', 'Kept');
    await phone.sync();
    const [first] = [...server.rows.values()].sort((a, b) => a.server_seq - b.server_seq);
    if (first === undefined) throw new Error('missing row');
    server.rows.set(first.tag, { ...first, tag: 'not base64!' });

    const laptop = await device(server, LAPTOP);
    // Unlock without running the automatic sync: only the paged pull can deliver Kept.
    const config = {
      restUrl: 'http://sync.test/rest/v1',
      anonKey: 'anon',
      accessToken: 'a',
      fetchImpl: server.fetch,
    };
    expect(await openAccountKey(laptop.db, config, ACCOUNT, code, laptop.clock())).toEqual({
      kind: 'opened',
    });
    expect(await categoryNames(laptop)).not.toContain('Kept');
    const store = await openAccountStore(laptop.db, config, ACCOUNT, laptop.clock());
    if (store.kind !== 'open') throw new Error(store.kind);
    const synced = await createSyncEngine({
      db: laptop.db,
      transport: store.transport,
      session: { accountId: ACCOUNT, deviceId: LAPTOP, expectedGeneration: 0 },
      pullLimit: 1,
      now: laptop.clock,
    }).syncNow();
    expect(synced.pulled).toBeGreaterThanOrEqual(1);
    expect(await categoryNames(laptop)).toContain('Kept');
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

  it('finalizes local state and reports a cleanup error when forgetting the key fails on delete', async () => {
    const server = new FakeSealedServer();
    let failClear = false;
    const phone = await device(server, PHONE, { failClear: () => failClear });
    await setUp(phone);
    await renameSyncSession(phone.db, phone.config, 'Pocket', phone.clock());
    addCategory(phone, 'secret', 'Secret');
    expect(await phone.sync()).toMatchObject({ kind: 'synced', pending: 0 });
    expect(readSyncState(phone.db, ACCOUNT).cursorOf).not.toBe('');

    failClear = true;
    const outcome = await deleteSyncData(phone.db, phone.config, phone.clock());
    expect(outcome).toEqual({
      kind: 'error',
      message: expect.stringContaining('sync key'),
    });
    expect(server.keyNo).toBeNull();
    // Local bookkeeping must be finalized even when key deletion fails.
    expect(getSyncSession(phone.db)?.expectedGeneration).toBe(1);
    expect(readSyncState(phone.db, ACCOUNT)).toMatchObject({
      generation: 1,
      cursor: 0,
      cursorOf: '',
      keyNeeded: true,
      deviceNames: {},
    });
    addCategory(phone, 'after-delete', 'After');
    expect(await phone.sync()).toEqual({ kind: 'stopped', reason: 'key-needed', pending: 1 });
    expect(server.sent('push')).toBe(0);
  });

  it('surfaces an error and keeps the preview retryable when removing the previous account key fails on takeover', async () => {
    const OTHER_ACCOUNT = '22222222-2222-4222-8222-222222222222';
    const server = new FakeSealedServer();
    let failClear = false;
    const phone = await device(server, PHONE, { failClear: () => failClear });
    await setUp(phone);
    writeKnownAccount(
      phone.db,
      { accountId: ACCOUNT, email: 'reader@example.test', deviceId: PHONE },
      phone.clock(),
    );
    expect(phone.secrets.has(ACCOUNT)).toBe(true);

    const nextAccess = `e30.${Buffer.from('{"session_id":"s2"}').toString('base64url')}.x`;
    const authFetch: typeof fetch = (input, init) => {
      const url = new URL(String(input));
      if (url.pathname.endsWith('/auth/v1/verify')) {
        return Promise.resolve(
          Response.json({
            access_token: nextAccess,
            refresh_token: 'refresh-2',
            expires_in: 3600,
            user: { id: OTHER_ACCOUNT, email: 'other@example.test' },
          }),
        );
      }
      if (url.pathname.endsWith('/rest/v1/rpc/session_state')) {
        return Promise.resolve(Response.json({ status: 'active', required: false }));
      }
      if (url.pathname.endsWith('/rest/v1/accounts')) {
        return Promise.resolve(Response.json([{ generation: server.generation }]));
      }
      return server.fetch(input, init);
    };
    const takeoverConfig = { ...phone.config, fetchImpl: authFetch };
    const started = await beginSyncSignIn(phone.db, takeoverConfig, {
      email: 'other@example.test',
      code: '123456',
    });
    expect(started.kind).toBe('ready');
    if (started.kind !== 'ready') throw new Error(started.kind);
    expect(started.pending.mode).toBe('second-account');
    expect(started.pending.previousAccountId).toBe(ACCOUNT);

    failClear = true;
    const firstTry = await completeSyncSignIn(
      phone.db,
      takeoverConfig,
      'keep',
      phone.clock(),
      started.pending.previewId,
    );
    expect(firstTry).toEqual({
      kind: 'error',
      message: expect.stringContaining('sync key'),
    });
    // The active account has not switched while the previous key is still present.
    expect(getSyncSession(phone.db)?.accountId).toBe(ACCOUNT);
    expect(phone.secrets.has(ACCOUNT)).toBe(true);

    // Retrying with the same preview succeeds once key removal works.
    failClear = false;
    const retry = await completeSyncSignIn(
      phone.db,
      takeoverConfig,
      'keep',
      phone.clock(),
      started.pending.previewId,
    );
    expect(retry.kind).toBe('signed-in');
    expect(phone.secrets.has(ACCOUNT)).toBe(false);
    expect(getSyncSession(phone.db)?.accountId).toBe(OTHER_ACCOUNT);
  });
});

describe('E4 protect, transfer, start over, cancel start over and change key', () => {
  it('inspects account key state before setup, when open, and when another device needs the key', async () => {
    const server = new FakeSealedServer();
    const phone = await device(server, PHONE);

    expect(await readSyncKeyOverview(phone.db, phone.config, phone.clock())).toEqual({
      kind: 'ready',
      overview: {
        supported: true,
        hasServerKey: false,
        serverKeyNo: null,
        hasKey: false,
        keyNeeded: false,
        sealed: false,
        hasReadableData: false,
        canSetUpKey: true,
        waitingCopies: [],
      },
    });

    await setUp(phone);
    expect(await readSyncKeyOverview(phone.db, phone.config, phone.clock())).toEqual({
      kind: 'ready',
      overview: {
        supported: true,
        hasServerKey: true,
        serverKeyNo: 1,
        hasKey: true,
        keyNeeded: false,
        sealed: true,
        hasReadableData: false,
        canSetUpKey: false,
        waitingCopies: [],
      },
    });

    const laptop = await device(server, LAPTOP);
    expect(await readSyncKeyOverview(laptop.db, laptop.config, laptop.clock())).toEqual({
      kind: 'ready',
      overview: {
        supported: true,
        hasServerKey: true,
        serverKeyNo: 1,
        hasKey: false,
        keyNeeded: true,
        sealed: true,
        hasReadableData: false,
        canSetUpKey: false,
        waitingCopies: [],
      },
    });
    expect(readSyncOverview(laptop.db, true).keyNeeded).toBe(true);
  });

  it('opens a new device via a one-time transfer slot, deletes the slot, and syncs data', async () => {
    const server = new FakeSealedServer();
    const phone = await device(server, PHONE);
    await setUp(phone);
    await createLibraryCategory(phone.db, { name: 'Transfer Shelf' });
    expect(await phone.sync()).toMatchObject({ kind: 'synced', pending: 0 });

    const transfer = await createSyncTransferCode(phone.db, phone.config, phone.clock());
    expect(transfer.kind).toBe('ready');
    if (transfer.kind !== 'ready') throw new Error(transfer.kind);
    expect(server.slots.has(transfer.slotId)).toBe(true);

    const laptop = await device(server, LAPTOP);
    const opened = await openSyncKeyWithTransferCode(
      laptop.db,
      laptop.config,
      transfer.code,
      laptop.clock(),
    );
    expect(opened).toEqual({ kind: 'opened' });
    // Slot is consumed immediately on the server so it cannot be reused.
    expect(server.slots.has(transfer.slotId)).toBe(false);
    expect(await categoryNames(laptop)).toContain('Transfer Shelf');

    // A second device trying the same code gets expired.
    const tablet = await device(server, 'cccccccc-cccc-4ccc-8ccc-cccccccccccc');
    expect(
      await openSyncKeyWithTransferCode(tablet.db, tablet.config, transfer.code, tablet.clock()),
    ).toEqual({ kind: 'refused', reason: 'expired' });
  });

  it('refuses expired, revoked, wrong-secret, tampered, and future-version transfer codes', async () => {
    const server = new FakeSealedServer();
    const phone = await device(server, PHONE);
    await setUp(phone);
    const laptop = await device(server, LAPTOP);

    // 1. Revoked by helping device
    const revoked = await createSyncTransferCode(phone.db, phone.config, phone.clock());
    if (revoked.kind !== 'ready') throw new Error(revoked.kind);
    expect(
      await revokeSyncTransferCode(phone.db, phone.config, revoked.slotId, phone.clock()),
    ).toEqual({ kind: 'revoked', deleted: true });
    expect(
      await openSyncKeyWithTransferCode(laptop.db, laptop.config, revoked.code, laptop.clock()),
    ).toEqual({ kind: 'refused', reason: 'expired' });

    // 2. Wrong secret for an existing slotId -> code refused
    const active = await createSyncTransferCode(phone.db, phone.config, phone.clock());
    if (active.kind !== 'ready') throw new Error(active.kind);
    const wrongSecretCode = formatTransferCode(active.slotId, createTransferSecret());
    expect(
      await openSyncKeyWithTransferCode(laptop.db, laptop.config, wrongSecretCode, laptop.clock()),
    ).toEqual({ kind: 'refused', reason: 'code' });

    // 3. Tampered ciphertext on server -> code refused
    const stored = server.slots.get(active.slotId)!;
    const raw = Buffer.from(stored.wrapped, 'base64');
    const lastIndex = raw.length - 1;
    raw[lastIndex] = (raw[lastIndex] ?? 0) ^ 0xff;
    server.slots.set(active.slotId, { ...stored, wrapped: raw.toString('base64') });
    expect(
      await openSyncKeyWithTransferCode(laptop.db, laptop.config, active.code, laptop.clock()),
    ).toEqual({ kind: 'refused', reason: 'code' });

    // 4. Newer version on server or in code -> update-needed
    const newerVersion = Buffer.from(stored.wrapped, 'base64');
    newerVersion[0] = 2;
    server.slots.set(active.slotId, { ...stored, wrapped: newerVersion.toString('base64') });
    expect(
      await openSyncKeyWithTransferCode(laptop.db, laptop.config, active.code, laptop.clock()),
    ).toEqual({ kind: 'refused', reason: 'update-needed' });
    expect(
      await openSyncKeyWithTransferCode(
        laptop.db,
        laptop.config,
        active.code.replace('mv1-', 'mv9-'),
        laptop.clock(),
      ),
    ).toEqual({ kind: 'refused', reason: 'update-needed' });

    // 5. Expired after 5 minutes
    const expiring = await createSyncTransferCode(phone.db, phone.config, phone.clock());
    if (expiring.kind !== 'ready') throw new Error(expiring.kind);
    server.nowMs += 5 * 60_000 + 1;
    expect(
      await openSyncKeyWithTransferCode(laptop.db, laptop.config, expiring.code, laptop.clock()),
    ).toEqual({ kind: 'refused', reason: 'expired' });

    // 6. Helping device without a held key gets key-needed
    expect(await createSyncTransferCode(laptop.db, laptop.config, laptop.clock())).toEqual({
      kind: 'key-needed',
    });
  });

  it('starts over with a fresh key + recovery code, uploads local library, and lets an open device cancel within 7 days', async () => {
    const server = new FakeSealedServer();
    const phone = await device(server, PHONE);
    await setUp(phone);
    await createLibraryCategory(phone.db, { name: 'Original Shelf' });
    expect(await phone.sync()).toMatchObject({ kind: 'synced', pending: 0 });

    // Laptop has lost the key, has its own local category, and starts over.
    const laptop = await device(server, LAPTOP);
    await createLibraryCategory(laptop.db, { name: 'Fresh Local Shelf' });
    const startedOver = await startOverSyncKey(laptop.db, laptop.config, laptop.clock());
    expect(startedOver.kind).toBe('ready');
    if (startedOver.kind !== 'ready') throw new Error(startedOver.kind);
    expect(startedOver.keyNo).toBe(2);
    expect(startedOver.recoveryCode).toMatch(/^[0-9A-Z]{4}(?:-[0-9A-Z]{4}){6}$/);

    // Laptop's local library is uploaded under key #2.
    const thirdDevice = await device(server, 'cccccccc-cccc-4ccc-8ccc-cccccccccccc');
    expect(
      await openSyncKey(
        thirdDevice.db,
        thirdDevice.config,
        startedOver.recoveryCode,
        thirdDevice.clock(),
      ),
    ).toEqual({ kind: 'opened' });
    expect(await categoryNames(thirdDevice)).toContain('Fresh Local Shelf');
    expect(await categoryNames(thirdDevice)).not.toContain('Original Shelf');

    // Phone (which still holds key #1) sees waiting copy #1 with canCancel: true.
    const phoneOverview = await readSyncKeyOverview(phone.db, phone.config, phone.clock());
    expect(phoneOverview.kind).toBe('ready');
    if (phoneOverview.kind !== 'ready') throw new Error(phoneOverview.kind);
    expect(phoneOverview.overview.keyNeeded).toBe(true);
    expect(phoneOverview.overview.waitingCopies).toHaveLength(1);
    expect(phoneOverview.overview.waitingCopies[0]).toMatchObject({ keyNo: 1, canCancel: true });

    // Phone cancels start-over and restores key #1 with its original copy!
    const cancelled = await cancelSyncStartOver(phone.db, phone.config, phone.clock());
    expect(cancelled).toEqual({ kind: 'restored', keyNo: 1 });
    expect(server.keyNo).toBe(1);
    expect(readSyncOverview(phone.db, true).keyNeeded).toBe(false);

    // A device without any matching retired key cannot cancel.
    const stranger = await device(server, 'dddddddd-dddd-4ddd-8ddd-dddddddddddd');
    expect(await cancelSyncStartOver(stranger.db, stranger.config, stranger.clock())).toEqual({
      kind: 'refused',
    });
  });

  it('replaces the encryption key (lost device), deletes the old copy, and re-uploads under the new key', async () => {
    const server = new FakeSealedServer();
    const phone = await device(server, PHONE);
    const oldCode = await setUp(phone);
    await createLibraryCategory(phone.db, { name: 'Kept After Rotation' });
    expect(await phone.sync()).toMatchObject({ kind: 'synced', pending: 0 });

    const lostDevice = await device(server, LAPTOP);
    expect(
      await openSyncKey(lostDevice.db, lostDevice.config, oldCode, lostDevice.clock()),
    ).toEqual({
      kind: 'opened',
    });

    // Phone changes key.
    const changed = await changeSyncKey(phone.db, phone.config, phone.clock());
    expect(changed.kind).toBe('ready');
    if (changed.kind !== 'ready') throw new Error(changed.kind);
    expect(changed.keyNo).toBe(2);
    expect(changed.recoveryCode).not.toBe(oldCode);

    // Lost device is refused and cannot cancel/restore the old copy (it was deleted).
    expect(await lostDevice.sync()).toMatchObject({ kind: 'stopped', reason: 'key-needed' });
    expect(await cancelSyncStartOver(lostDevice.db, lostDevice.config, lostDevice.clock())).toEqual(
      {
        kind: 'refused',
      },
    );

    // A new device opening with the new recovery code gets the re-uploaded library.
    const replacement = await device(server, 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee');
    expect(
      await openSyncKey(
        replacement.db,
        replacement.config,
        changed.recoveryCode,
        replacement.clock(),
      ),
    ).toEqual({ kind: 'opened' });
    expect(await categoryNames(replacement)).toContain('Kept After Rotation');
  });

  it('never leaks account keys, recovery codes, transfer secrets, or plaintext markers over the wire', async () => {
    const server = new FakeSealedServer();
    const phone = await device(server, PHONE);
    const marker = 'ULTRA_SECRET_MANGA_MARKER_9472';
    const secretsToCheck: string[] = [marker];
    const collectVariants = (bytes: Uint8Array) => {
      const buf = Buffer.from(bytes);
      secretsToCheck.push(
        buf.toString('base64'),
        buf.toString('base64url'),
        buf.toString('hex'),
        encodeURIComponent(buf.toString('base64')),
      );
    };

    const code1 = await setUp(phone);
    secretsToCheck.push(code1, code1.replaceAll('-', ''), encodeURIComponent(code1));
    const ak1 = await readAccountKey(phone.db, ACCOUNT);
    if (ak1 !== undefined) collectVariants(ak1);

    await createLibraryCategory(phone.db, { name: marker });
    await phone.sync();

    // Renew recovery code
    const renewed = await setUpSyncKey(phone.db, phone.config, phone.clock());
    if (renewed.kind !== 'ready') throw new Error(renewed.kind);
    secretsToCheck.push(renewed.recoveryCode, renewed.recoveryCode.replaceAll('-', ''));

    // Transfer code create + open
    const transfer = await createSyncTransferCode(phone.db, phone.config, phone.clock());
    if (transfer.kind !== 'ready') throw new Error(transfer.kind);
    secretsToCheck.push(transfer.code, encodeURIComponent(transfer.code));
    const parsedTransfer = readTransferCode(transfer.code);
    if (parsedTransfer.ok) collectVariants(parsedTransfer.secret);

    const laptop = await device(server, LAPTOP);
    expect(
      await openSyncKeyWithTransferCode(laptop.db, laptop.config, transfer.code, laptop.clock()),
    ).toEqual({ kind: 'opened' });

    // Start over + cancel start over
    const started = await startOverSyncKey(laptop.db, laptop.config, laptop.clock());
    if (started.kind !== 'ready') throw new Error(started.kind);
    secretsToCheck.push(started.recoveryCode, started.recoveryCode.replaceAll('-', ''));
    const ak2 = await readAccountKey(laptop.db, ACCOUNT);
    if (ak2 !== undefined) collectVariants(ak2);
    expect(await cancelSyncStartOver(phone.db, phone.config, phone.clock())).toEqual({
      kind: 'restored',
      keyNo: 1,
    });

    // Change key
    const changed = await changeSyncKey(phone.db, phone.config, phone.clock());
    if (changed.kind !== 'ready') throw new Error(changed.kind);
    secretsToCheck.push(changed.recoveryCode, changed.recoveryCode.replaceAll('-', ''));
    const ak3 = await readAccountKey(phone.db, ACCOUNT);
    if (ak3 !== undefined) collectVariants(ak3);

    const wire = JSON.stringify(server.requests);
    for (const secret of secretsToCheck) {
      expect(wire).not.toContain(secret);
    }
  });

  it('restores the previous key when change_key or start_over receives HTTP 401 under withAuthRetry', async () => {
    const server = new FakeSealedServer();
    const phone = await device(server, PHONE);
    await setUp(phone);
    const originalAk = await readAccountKey(phone.db, ACCOUNT);
    if (originalAk === undefined) throw new Error('missing original key');

    // Case 1: change_key gets 401 once, refresh succeeds, retry succeeds using restored key #1!
    let change401Remaining = 1;
    const retryFetch: typeof fetch = (input, init) => {
      const url = new URL(String(input));
      if (url.pathname.endsWith('/auth/v1/token')) {
        return Promise.resolve(
          Response.json({
            access_token: `e30.${Buffer.from('{"session_id":"s"}').toString('base64url')}.refreshed`,
            refresh_token: 'refresh-rotated',
            expires_in: 3600,
            user: { id: ACCOUNT, email: 'reader@example.test' },
          }),
        );
      }
      if (url.pathname.endsWith('/rest/v1/rpc/session_state')) {
        return Promise.resolve(Response.json({ status: 'active', required: false }));
      }
      if (url.pathname.endsWith('/rpc/change_key') && change401Remaining > 0) {
        change401Remaining -= 1;
        return Promise.resolve(Response.json({ message: 'JWT expired' }, { status: 401 }));
      }
      return server.fetch(input, init);
    };
    const changed = await changeSyncKey(
      phone.db,
      { ...phone.config, fetchImpl: retryFetch },
      phone.clock(),
    );
    expect(changed.kind).toBe('ready');
    expect(server.keyNo).toBe(2);

    // Case 2: change_key gets 401 and refresh fails -> key #2 MUST remain intact on device!
    const key2Before = await readAccountKey(phone.db, ACCOUNT);
    if (key2Before === undefined) throw new Error('missing key #2');
    const failing401Fetch: typeof fetch = (input, init) => {
      const url = new URL(String(input));
      if (url.pathname.endsWith('/auth/v1/token')) {
        return Promise.resolve(Response.json({ message: 'refresh failed' }, { status: 500 }));
      }
      if (url.pathname.endsWith('/rpc/change_key')) {
        return Promise.resolve(Response.json({ message: 'JWT expired' }, { status: 401 }));
      }
      return server.fetch(input, init);
    };
    const failedChange = await changeSyncKey(
      phone.db,
      { ...phone.config, fetchImpl: failing401Fetch },
      phone.clock(),
    );
    expect(failedChange.kind).toBe('error');
    expect(await readHeldKey(phone.db, ACCOUNT)).toMatchObject({ keyNo: 2 });
    expect(Array.from((await readAccountKey(phone.db, ACCOUNT)) ?? [])).toEqual(
      Array.from(key2Before),
    );

    // Case 3: start_over gets 401 -> previous held key #2 MUST remain intact!
    const startOver401Fetch: typeof fetch = (input, init) => {
      const url = new URL(String(input));
      if (url.pathname.endsWith('/auth/v1/token')) {
        return Promise.resolve(Response.json({ message: 'refresh failed' }, { status: 500 }));
      }
      if (url.pathname.endsWith('/rpc/start_over')) {
        return Promise.resolve(Response.json({ message: 'JWT expired' }, { status: 401 }));
      }
      return server.fetch(input, init);
    };
    const failedStartOver = await startOverSyncKey(
      phone.db,
      { ...phone.config, fetchImpl: startOver401Fetch },
      phone.clock(),
    );
    expect(failedStartOver.kind).toBe('error');
    expect(await readHeldKey(phone.db, ACCOUNT)).toMatchObject({ keyNo: 2 });
    expect(Array.from((await readAccountKey(phone.db, ACCOUNT)) ?? [])).toEqual(
      Array.from(key2Before),
    );
  });

  it('reports supported: false when key_state returns 404 on a pre-M6 server', async () => {
    const server = new FakeSealedServer();
    server.supportSealed = false;
    const phone = await device(server, PHONE);

    expect(await readSyncKeyOverview(phone.db, phone.config, phone.clock())).toEqual({
      kind: 'ready',
      overview: {
        supported: false,
        hasServerKey: false,
        serverKeyNo: null,
        hasKey: false,
        keyNeeded: false,
        sealed: false,
        hasReadableData: false,
        canSetUpKey: false,
        waitingCopies: [],
      },
    });
    expect(await phone.sync()).toMatchObject({ kind: 'synced' });
  });

  it('allows protecting existing readable accounts with E5 migration and avoids plaintext push before key setup on brand-new accounts', async () => {
    // 1. Existing readable account on M6 server: canSetUpKey is true and setting up migrates cleanly.
    const legacyServer = new FakeSealedServer();
    legacyServer.readableRows = 3;
    const legacyDevice = await device(legacyServer, PHONE);
    const legacyOverview = await readSyncKeyOverview(
      legacyDevice.db,
      legacyDevice.config,
      legacyDevice.clock(),
    );
    expect(legacyOverview).toEqual({
      kind: 'ready',
      overview: {
        supported: true,
        hasServerKey: false,
        serverKeyNo: null,
        hasKey: false,
        keyNeeded: false,
        sealed: false,
        hasReadableData: true,
        canSetUpKey: true,
        waitingCopies: [],
      },
    });
    // Keeps syncing via readable store until the user creates their key, then migrates cleanly.
    expect(await legacyDevice.sync()).toMatchObject({ kind: 'synced' });
    const migrated = await setUpSyncKey(legacyDevice.db, legacyDevice.config, legacyDevice.clock());
    expect(migrated.kind).toBe('ready');
    if (migrated.kind !== 'ready') throw new Error(migrated.kind);
    expect(migrated.syncError).toBeUndefined();
    expect(legacyServer.sealed).toBe(true);
    expect(legacyServer.readableRows).toBe(0);

    // 2. Brand-new account with local library choosing Upload library at sign-in:
    const freshServer = new FakeSealedServer();
    const { db } = await createSqlJsHarness();
    const secrets = new Map<string, string>();
    await initializeAuth(db, {
      kind: 'desktop',
      keys: textKeyStore({
        read: async (id) => secrets.get(id) ?? null,
        save: async (id, text) => Boolean(secrets.set(id, text)),
        clear: async (id) => {
          secrets.delete(id);
        },
      }),
      read: async () => 'refresh',
      save: async () => true,
      clear: async () => undefined,
    });
    await createLibraryCategory(db, { name: 'Local Before Sign-in' });
    const nextAccess = `e30.${Buffer.from('{"session_id":"s-new"}').toString('base64url')}.x`;
    const authFetch: typeof fetch = (input, init) => {
      const url = new URL(String(input));
      if (url.pathname.endsWith('/auth/v1/verify')) {
        return Promise.resolve(
          Response.json({
            access_token: nextAccess,
            refresh_token: 'refresh-new',
            expires_in: 3600,
            user: { id: ACCOUNT, email: 'fresh@example.test' },
          }),
        );
      }
      if (url.pathname.endsWith('/rest/v1/rpc/session_state')) {
        return Promise.resolve(Response.json({ status: 'active', required: false }));
      }
      return freshServer.fetch(input, init);
    };
    const freshConfig = {
      url: 'http://sync.test',
      anonKey: 'anon',
      fetchImpl: authFetch,
      now: () => freshServer.nowMs,
    };
    const started = await beginSyncSignIn(db, freshConfig, {
      email: 'fresh@example.test',
      code: '123456',
    });
    if (started.kind !== 'ready') throw new Error(started.kind);
    const signedIn = await completeSyncSignIn(
      db,
      freshConfig,
      'upload',
      freshServer.nowMs,
      started.pending.previewId,
    );
    expect(signedIn).toEqual({
      kind: 'signed-in',
      sync: { kind: 'stopped', reason: 'key-setup-needed', pending: expect.any(Number) },
    });
    // Local sync_state immediately records keySetupNeeded so /onboarding gates on frame 1.
    expect(readSyncOverview(db, true)).toMatchObject({
      keySetupNeeded: true,
      keyNeeded: false,
    });
    // ZERO plaintext rows were sent to legacy `push`!
    expect(freshServer.sent('push')).toBe(0);

    // Protecting the account seals it cleanly (no SG007) and uploads via `push_sealed`.
    const setup = await setUpSyncKey(db, freshConfig, freshServer.nowMs);
    expect(setup.kind).toBe('ready');
    if (setup.kind !== 'ready') throw new Error(setup.kind);
    expect(setup.syncError).toBeUndefined();
    expect(readSyncOverview(db, true)).toMatchObject({
      keySetupNeeded: false,
      keyNeeded: false,
      encrypted: true,
    });
    expect(freshServer.sealed).toBe(true);
    expect(freshServer.sent('push')).toBe(0);
    expect(freshServer.sent('push_sealed')).toBeGreaterThan(0);
    expect(countPendingOutbox(db, ACCOUNT)).toBe(0);
  });

  it('surfaces follow-up sync errors alongside the recovery code in setUpSyncKey', async () => {
    const server = new FakeSealedServer();
    server.readableRows = 2;
    server.accountByteLimit = 256;
    const phone = await device(server, PHONE);
    const result = await setUpSyncKey(phone.db, phone.config, phone.clock());
    expect(result.kind).toBe('ready');
    if (result.kind !== 'ready') throw new Error(result.kind);
    expect(result.recoveryCode).toMatch(/^[0-9A-Z]{4}(?:-[0-9A-Z]{4}){6}$/);
    expect(result.syncError).toMatch(/cloud storage is full/i);
    expect(server.sealed).toBe(false);
    expect(server.readableRows).toBe(2);
  });

  it('treats malformed 200 {} key_state as unsupported on unsealed accounts and refuses downgrade on sealed accounts', async () => {
    // 1. Unsealed account receiving `200 {}` (e.g. catch-all proxy/mock): supported: false, normal sync succeeds.
    const unsealedServer = new FakeSealedServer();
    const empty200Fetch: typeof fetch = (input, init) => {
      if (new URL(String(input)).pathname.endsWith('/rpc/key_state')) {
        return Promise.resolve(Response.json({}));
      }
      return unsealedServer.fetch(input, init);
    };
    const unsealedPhone = await device(unsealedServer, PHONE);
    const emptyConfig = { ...unsealedPhone.config, fetchImpl: empty200Fetch };
    expect(await readSyncKeyOverview(unsealedPhone.db, emptyConfig, unsealedPhone.clock())).toEqual(
      {
        kind: 'ready',
        overview: {
          supported: false,
          hasServerKey: false,
          serverKeyNo: null,
          hasKey: false,
          keyNeeded: false,
          sealed: false,
          hasReadableData: false,
          canSetUpKey: false,
          waitingCopies: [],
        },
      },
    );
    expect(await runSyncPass(unsealedPhone.db, emptyConfig, unsealedPhone.clock())).toMatchObject({
      kind: 'synced',
    });

    // 2. Already-sealed account receiving `200 {}`: anti-downgrade check MUST refuse!
    const sealedServer = new FakeSealedServer();
    const sealedPhone = await device(sealedServer, PHONE);
    await setUp(sealedPhone);
    const downgradeFetch: typeof fetch = (input, init) => {
      if (new URL(String(input)).pathname.endsWith('/rpc/key_state')) {
        return Promise.resolve(Response.json({}));
      }
      return sealedServer.fetch(input, init);
    };
    const downgradeResult = await readSyncKeyOverview(
      sealedPhone.db,
      { ...sealedPhone.config, fetchImpl: downgradeFetch },
      sealedPhone.clock(),
    );
    expect(downgradeResult).toEqual({
      kind: 'error',
      message: 'The account service answered with an old state.',
    });
  });

  it('caches unsupported key_state per db so readSyncKeyOverview makes 0 extra probes or token refreshes', async () => {
    const server = new FakeSealedServer();
    server.supportSealed = false;
    let keyStateCalls = 0;
    let refreshCalls = 0;
    const trackingFetch: typeof fetch = (input, init) => {
      const url = new URL(String(input));
      if (url.pathname.endsWith('/rpc/key_state')) keyStateCalls += 1;
      if (url.pathname.endsWith('/auth/v1/token')) {
        refreshCalls += 1;
        return Promise.resolve(
          Response.json({
            access_token: 'access-refreshed',
            refresh_token: 'refresh-rotated',
            expires_in: 0,
            user: { id: ACCOUNT, email: 'reader@example.test' },
          }),
        );
      }
      return server.fetch(input, init);
    };

    const phone = await device(server, PHONE);
    const trackedConfig = { ...phone.config, fetchImpl: trackingFetch };
    const startNow = phone.clock();

    // First sync pass probes key_state -> 404 -> caches supported: false for this db.
    expect(await runSyncPass(phone.db, trackedConfig, startNow)).toMatchObject({ kind: 'synced' });
    expect(keyStateCalls).toBe(1);
    expect(refreshCalls).toBe(0);

    // Expire the access token locally (simulating expires_in: 0 on WebKit fallback host).
    writeAuthSession(phone.db, {
      accessToken: 'expired-access',
      refreshToken: 'refresh',
      expiresAt: startNow - 1000,
      userId: ACCOUNT,
      email: 'reader@example.test',
      uploadLocalData: true,
    });

    // Immediate readSyncKeyOverview hits the per-db cache BEFORE freshAuthSession/withAuthRetry:
    // 0 extra key_state probes and 0 token refreshes!
    const cachedOverview = await readSyncKeyOverview(phone.db, trackedConfig, startNow + 50);
    expect(cachedOverview).toEqual({
      kind: 'ready',
      overview: {
        supported: false,
        hasServerKey: false,
        serverKeyNo: null,
        hasKey: false,
        keyNeeded: false,
        sealed: false,
        hasReadableData: false,
        canSetUpKey: false,
        waitingCopies: [],
      },
    });
    expect(keyStateCalls).toBe(1);
    expect(refreshCalls).toBe(0);

    // A separate db instance sharing the same URL must NOT share this db's cache.
    const otherDevice = await device(server, LAPTOP);
    const otherOverview = await readSyncKeyOverview(
      otherDevice.db,
      { ...otherDevice.config, fetchImpl: trackingFetch },
      startNow + 50,
    );
    expect(otherOverview).toMatchObject({ kind: 'ready', overview: { supported: false } });
    expect(keyStateCalls).toBe(2);

    // After the 30s TTL expires, readSyncKeyOverview re-probes (refreshing the expired token).
    const afterTtl = await readSyncKeyOverview(phone.db, trackedConfig, startNow + 31_000);
    expect(afterTtl).toMatchObject({ kind: 'ready', overview: { supported: false } });
    expect(keyStateCalls).toBe(3);
    expect(refreshCalls).toBe(1);
  });

  it('keeps keySetupNeeded false and keyNeeded true after deleting a sealed account', async () => {
    const server = new FakeSealedServer();
    const phone = await device(server, PHONE);
    await setUp(phone);

    const deleted = await deleteSyncData(phone.db, phone.config, phone.clock());
    expect(deleted.kind).toBe('deleted');
    expect(readSyncOverview(phone.db, true)).toMatchObject({
      keyNeeded: true,
      keySetupNeeded: false,
    });

    // Server now reports `{ sealed: true, key_no: null, last_key_no: 1 }`:
    // readSyncKeyOverview must agree with openAccountStore and never flip keySetupNeeded to true.
    const overview = await readSyncKeyOverview(phone.db, phone.config, phone.clock());
    expect(overview).toEqual({
      kind: 'ready',
      overview: {
        supported: true,
        hasServerKey: false,
        serverKeyNo: null,
        hasKey: false,
        keyNeeded: true,
        sealed: true,
        hasReadableData: false,
        canSetUpKey: true,
        waitingCopies: [],
      },
    });
    expect(readSyncOverview(phone.db, true)).toMatchObject({
      keyNeeded: true,
      keySetupNeeded: false,
    });
  });
});

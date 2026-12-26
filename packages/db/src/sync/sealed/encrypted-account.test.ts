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
  completeSyncSignIn,
  deleteSyncData,
  listSyncSessions,
  openSyncKey,
  readSyncOverview,
  removeLocalSyncData,
  renameSyncSession,
  runSyncPass,
  setUpSyncKey,
  signOutSync,
} from '../operations.js';
import { openAccountKey, openAccountStore } from './encrypted-account.js';
import { readHeldKey, textKeyStore } from './key-store.js';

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

  it('refuses to fall back to the readable store when the server answers SG007 for a keyed account', async () => {
    const server = new FakeSealedServer();
    server.readableRows = 3;
    const phone = await device(server, PHONE);
    await setUp(phone);
    addCategory(phone, 'secret');
    expect(await phone.sync()).toMatchObject({ kind: 'failed' });
    expect(server.sent('push')).toBe(0);
    expect(server.sent('pull')).toBe(0);
    expect(readSyncOverview(phone.db, true).encrypted).toBe(false);
  });

  it('asks for the key instead of using the readable store on a keyed, not-yet-moved account', async () => {
    const server = new FakeSealedServer();
    server.readableRows = 3;
    const phone = await device(server, PHONE);
    await setUp(phone);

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
    await setUp(phone);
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

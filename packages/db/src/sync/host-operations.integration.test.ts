/**
 * The sync engine running inside the Electron data host (#459), against a stub Supabase.
 *
 * Two hosts are two devices on one account. The test signs device A in, uploads its
 * library, signs device B in as the same account (keep-local), and proves B converges by
 * pull alone. Device A then deletes the account's server data and B's next pass stops on
 * the generation mismatch instead of restoring anything. No socket is opened: the host
 * gets an injectable `fetch`, the same seam production fills with the global fetch.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { compareHlcOrder } from '@app/shared';
import type { SyncPushResult, SyncRpc } from '@app/shared';
import { createDataHostClient, type DataHostClient } from '../data-host-client.js';
import { openNativeDatabase } from '../host/open-native.js';
import { createDataHost, type DataHost } from '../host/serve.js';
import {
  addLibraryEntry,
  beginSyncSignIn,
  completeSyncSignIn,
  createMangaIdentityWithInitialMapping,
  deleteSyncData,
  getSyncOverview,
  listLibraryEntries,
  readSyncGatewayAccess,
  removeLocalSyncData,
  requestSyncSignInCode,
  restoreSyncAfterGenerationStop,
  runSyncPass,
  signOutSync,
} from '../routed.gen.js';
import { readAuthSession, writeAuthSession } from './account.js';

const CLEANUPS: (() => void)[] = [];

afterEach(() => {
  for (const cleanup of CLEANUPS.splice(0)) cleanup();
});

interface StoredRecord {
  readonly collection: string;
  readonly record_key: string;
  readonly hlc: string;
  readonly device_id: string;
  readonly deleted: boolean;
  readonly deleted_at: string | null;
  readonly payload: Readonly<Record<string, unknown>> | null;
  readonly updated_at: string;
  readonly server_seq: number;
}

interface FakeSupabase {
  readonly fetchImpl: typeof fetch;
  readonly requests: string[];
  beforePush?: () => Promise<void>;
  /** When set, every push answers HTTP 400 with this SQLSTATE. */
  pushErrorCode?: 'SG002';
  generation: number;
  /** Records deleted through delete_my_data, proving the server copy was cleared. */
  deletedAccounts: number;
  /** Refresh-token grants the auth endpoint answered. */
  readonly refreshes: number;
}

const ACCOUNT_A = '11111111-1111-4111-8111-111111111111';

/** What the stub auth endpoint hands out; the stored session must hold exactly these. */
const STUB_ACCESS_TOKEN = 'stub-access-token';
const STUB_REFRESH_TOKEN = 'stub-refresh-token';
/** What a refresh rotates the session to. */
const ROTATED_ACCESS_TOKEN = 'stub-access-token-rotated';
const ROTATED_REFRESH_TOKEN = 'stub-refresh-token-rotated';

/** A minimal PostgREST + auth stub with the merged merge semantics the engine needs. */
function fakeSupabase(): FakeSupabase {
  const requests: string[] = [];
  const records = new Map<string, StoredRecord>();
  let generation = 0;
  let seq = 0;
  let deletedAccounts = 0;
  let refreshes = 0;

  const json = (status: number, body: unknown) =>
    new Response(JSON.stringify(body), {
      status,
      headers: { 'Content-Type': 'application/json' },
    });

  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    const method = init?.method ?? 'GET';
    requests.push(`${method} ${url.pathname}`);
    const body = init?.body === undefined ? undefined : JSON.parse(String(init.body));

    if (url.pathname === '/auth/v1/otp') {
      // Neutral for every address, like GoTrue with create_user: false.
      return json(200, {});
    }
    if (url.pathname === '/auth/v1/verify') {
      return json(200, {
        access_token: STUB_ACCESS_TOKEN,
        refresh_token: STUB_REFRESH_TOKEN,
        expires_in: 3600,
        user: { id: ACCOUNT_A, email: String((body as { email?: unknown })?.email ?? 'a@test') },
      });
    }
    if (url.pathname === '/auth/v1/token') {
      refreshes += 1;
      return json(200, {
        access_token: ROTATED_ACCESS_TOKEN,
        refresh_token: ROTATED_REFRESH_TOKEN,
        expires_in: 3600,
        user: { id: ACCOUNT_A, email: 'a@test' },
      });
    }
    if (url.pathname === '/rest/v1/accounts') {
      return json(200, [{ generation }]);
    }
    if (url.pathname === '/rest/v1/rpc/push') {
      const args = body as SyncRpc['push']['args'];
      await stub.beforePush?.();
      if (stub.pushErrorCode !== undefined) {
        return json(400, {
          code: stub.pushErrorCode,
          message: 'push batch exceeds the 8 MiB limit',
        });
      }
      if (args.p_generation !== generation) {
        return json(400, {
          code: 'SG001',
          message: 'sync account generation mismatch',
          details: String(generation),
          hint: null,
        });
      }
      const accepted: SyncPushResult['accepted'][number][] = [];
      const rejected: SyncPushResult['rejected'][number][] = [];
      for (const item of args.p_records) {
        if ('fields' in item) {
          for (const [field, value] of Object.entries(item.fields)) {
            seq += 1;
            accepted.push({
              collection: String(item.collection),
              record_key: String(item.record_key),
              field,
              hlc: value.hlc,
              server_seq: seq,
            });
          }
          continue;
        }
        const key = `${String(item.collection)}\u0000${String(item.record_key)}`;
        const stored = records.get(key);
        const incomingHlc = String(item.hlc);
        const incomingDevice = String(item.device_id);
        if (
          stored !== undefined &&
          compareHlcOrder(incomingHlc, incomingDevice, stored.hlc, stored.device_id) <= 0
        ) {
          rejected.push({
            collection: String(item.collection),
            record_key: String(item.record_key),
            reason: 'stale',
          });
          continue;
        }
        seq += 1;
        const deleted = item.deleted === true;
        const updatedAt = new Date(1_000_000).toISOString();
        records.set(key, {
          collection: String(item.collection),
          record_key: String(item.record_key),
          hlc: incomingHlc,
          device_id: incomingDevice,
          deleted,
          deleted_at: deleted ? updatedAt : null,
          payload: item.payload ?? null,
          updated_at: updatedAt,
          server_seq: seq,
        });
        accepted.push({
          collection: String(item.collection),
          record_key: String(item.record_key),
          hlc: incomingHlc,
          server_seq: seq,
        });
      }
      return json(200, {
        accepted,
        rejected,
        server_time: new Date(1_000_000).toISOString(),
      });
    }
    if (url.pathname === '/rest/v1/rpc/pull') {
      const { p_cursor: cursor = 0, p_limit: limit = 500 } = body as {
        p_cursor?: number;
        p_limit?: number;
      };
      const after = [...records.values()]
        .filter((record) => record.server_seq > cursor)
        .sort((left, right) => left.server_seq - right.server_seq);
      const page = after.slice(0, limit);
      const next = page.at(-1)?.server_seq ?? cursor;
      return json(200, {
        cursor: next,
        has_more: after.length > page.length,
        records: page,
        setting_fields: [],
      });
    }
    if (url.pathname === '/rest/v1/rpc/delete_my_data') {
      records.clear();
      generation += 1;
      deletedAccounts += 1;
      return json(200, { generation });
    }
    return json(404, { message: `unexpected ${method} ${url.pathname}` });
  }) as typeof fetch;

  const stub: FakeSupabase = {
    fetchImpl,
    requests,
    get generation() {
      return generation;
    },
    set generation(value: number) {
      generation = value;
    },
    get deletedAccounts() {
      return deletedAccounts;
    },
    get refreshes() {
      return refreshes;
    },
  };
  return stub;
}

interface Device {
  readonly host: DataHost;
  readonly client: DataHostClient;
  readonly directory: string;
}

/**
 * `gatewayTokens` stands the host in for the web's OPFS Worker host, the one backend that
 * hands its token to the gateway (#504); the default is the Electron data host.
 */
function device(supabase: FakeSupabase, options: { gatewayTokens?: boolean } = {}): Device {
  const directory = mkdtempSync(join(tmpdir(), 'mangaverse-sync-host-'));
  const host = createDataHost({
    databasePath: join(directory, 'library.sqlite'),
    syncService: { url: 'http://sync.test', anonKey: 'anon-key', fetchImpl: supabase.fetchImpl },
    ...(options.gatewayTokens === undefined ? {} : { gatewayTokens: options.gatewayTokens }),
  });
  const { port1, port2 } = new MessageChannel();
  host.attach({
    postMessage: (reply) => port1.postMessage(reply),
    onMessage: (listener) => {
      port1.onmessage = (event) => listener(event.data);
    },
  });
  const client = createDataHostClient({
    postMessage: (request) => port2.postMessage(request),
    onMessage: (listener) => {
      port2.onmessage = (event) => listener(event.data);
    },
    close: () => port2.close(),
  });
  CLEANUPS.push(() => {
    host.close();
    port1.close();
    port2.close();
    rmSync(directory, { recursive: true, force: true });
  });
  return { host, client, directory };
}

async function opened(
  supabase: FakeSupabase,
  options: { gatewayTokens?: boolean } = {},
): Promise<Device> {
  const created = device(supabase, options);
  const result = await created.client.open(null);
  if (!result.ok) throw new Error(result.error.message);
  return created;
}

/**
 * Reads the token the host actually persisted, through a side connection to the same file,
 * so the leak check hunts for the real stored value rather than only the stub's literal.
 */
function storedAccessToken(target: Device): string {
  return storedSession(target).accessToken;
}

/** Reads the stored session through a side connection to the host's file. */
function storedSession(target: Device) {
  const side = openNativeDatabase(join(target.directory, 'library.sqlite'));
  try {
    const session = readAuthSession(side.db);
    if (session === undefined) throw new Error('no auth row stored in sync_state');
    return session;
  } finally {
    side.close();
  }
}

/** Ages the stored access token past expiry, as an hour without a sync pass would. */
function expireStoredSession(target: Device): void {
  const session = storedSession(target);
  const side = openNativeDatabase(join(target.directory, 'library.sqlite'));
  try {
    const now = Date.now();
    writeAuthSession(side.db, { ...session, expiresAt: now - 1 }, now);
  } finally {
    side.close();
  }
}

/** A key no renderer-visible sync result may carry, in camelCase or snake_case. */
function isTokenMaterialKey(key: string): boolean {
  const normalized = key.replace(/[^a-z0-9]/gi, '').toLowerCase();
  return (
    normalized === 'token' ||
    normalized.endsWith('token') ||
    normalized === 'authorization' ||
    normalized === 'jwt'
  );
}

/** A compact JWT: three dot-separated parts, the header beginning with base64url `{"`. */
const JWT_LIKE = /^eyJ[\w-]*\.[\w-]+\.[\w-]+$/;

/**
 * Walks every nested object and array in the named results and reports token-material keys,
 * JWT-looking values, and any occurrence of a known secret in a value or in the whole JSON.
 */
function findTokenMaterial(
  results: readonly (readonly [name: string, value: unknown])[],
  secrets: readonly string[],
): string[] {
  const problems: string[] = [];
  const walk = (value: unknown, path: string): void => {
    if (typeof value === 'string') {
      if (JWT_LIKE.test(value)) problems.push(`${path}: JWT-looking value`);
      for (const secret of secrets) {
        if (secret.length > 0 && value.includes(secret)) {
          problems.push(`${path}: value contains a stored token`);
        }
      }
      return;
    }
    if (Array.isArray(value)) {
      value.forEach((item, index) => walk(item, `${path}[${index}]`));
      return;
    }
    if (value !== null && typeof value === 'object') {
      for (const [key, child] of Object.entries(value)) {
        if (isTokenMaterialKey(key)) problems.push(`${path}.${key}: token-material key`);
        walk(child, `${path}.${key}`);
      }
    }
  };

  for (const [name, value] of results) {
    walk(value, name);
    const serialized = JSON.stringify(value);
    for (const secret of secrets) {
      if (secret.length > 0 && serialized.includes(secret)) {
        problems.push(`${name}: serialized result contains a stored token`);
      }
    }
  }
  return problems;
}

describe('sync operations in the data host', () => {
  it('stops the second device when push rejects the generation after its initial check', async () => {
    const supabase = fakeSupabase();
    const a = await opened(supabase);
    const b = await opened(supabase);

    // Requesting a code for any address is neutral and reaches the host's network.
    const requested = await requestSyncSignInCode(a.client.handle, null, {
      email: 'nobody@test',
    });
    expect(requested).toEqual({ kind: 'sent' });
    expect(supabase.requests).toContain('POST /auth/v1/otp');

    const created = await createMangaIdentityWithInitialMapping(a.client.handle, {
      canonicalTitle: 'Host Sync Title',
      status: 'ongoing',
      contentRating: 'safe',
      providerId: 'mangadex',
      providerMangaId: 'host-sync-remote',
    });
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    await addLibraryEntry(a.client.handle, {
      mangaId: created.value.mangaId,
      status: 'reading',
    });

    const startedA = await beginSyncSignIn(a.client.handle, null, {
      email: 'a@test',
      code: '123456',
    });
    expect(startedA.kind).toBe('ready');
    const signedA = await completeSyncSignIn(a.client.handle, null, 'upload');
    expect(signedA).toMatchObject({ kind: 'signed-in', sync: { kind: 'synced' } });
    expect(supabase.requests).toContain('POST /rest/v1/rpc/push');

    // Device B signs in to the same account and keeps its empty library.
    const startedB = await beginSyncSignIn(b.client.handle, null, {
      email: 'a@test',
      code: '123456',
    });
    expect(startedB.kind).toBe('ready');
    const signedB = await completeSyncSignIn(b.client.handle, null, 'keep');
    expect(signedB).toMatchObject({ kind: 'signed-in', sync: { kind: 'synced' } });

    const onB = await listLibraryEntries(b.client.handle);
    expect(onB.map((entry) => entry.mangaId)).toEqual([created.value.mangaId]);

    // B queues a change, then its first push reaches Supabase only after A's delete.
    const remote = await createMangaIdentityWithInitialMapping(b.client.handle, {
      canonicalTitle: 'Pending on B',
      status: 'ongoing',
      contentRating: 'safe',
      providerId: 'mangadex',
      providerMangaId: 'pending-on-b',
    });
    expect(remote.ok).toBe(true);
    const before = await getSyncOverview(b.client.handle, true);
    expect(before.pending).toBeGreaterThan(0);
    supabase.beforePush = async () => {
      expect(await deleteSyncData(a.client.handle, null)).toEqual({
        kind: 'deleted',
        generation: 1,
      });
    };

    const offset = supabase.requests.length;
    const stopped = await runSyncPass(b.client.handle, null);
    expect(stopped).toEqual({
      kind: 'stopped',
      reason: 'generation-mismatch',
      pending: before.pending,
    });
    expect(supabase.deletedAccounts).toBe(1);
    expect(await getSyncOverview(b.client.handle, true)).toMatchObject({
      generationStopped: true,
      lastSyncedAt: before.lastSyncedAt,
    });
    expect(await runSyncPass(b.client.handle, null)).toEqual(stopped);
    expect(supabase.requests.slice(offset)).toEqual([
      'GET /rest/v1/accounts',
      'POST /rest/v1/rpc/push',
      'POST /rest/v1/rpc/delete_my_data',
      'GET /rest/v1/accounts',
    ]);
  }, 60_000);

  it('surfaces an over-cap push as a failed pass without signing out, stopping or retrying', async () => {
    const supabase = fakeSupabase();
    const a = await opened(supabase);

    const created = await createMangaIdentityWithInitialMapping(a.client.handle, {
      canonicalTitle: 'Cap Base Title',
      status: 'ongoing',
      contentRating: 'safe',
      providerId: 'mangadex',
      providerMangaId: 'cap-base',
    });
    expect(created.ok).toBe(true);
    const started = await beginSyncSignIn(a.client.handle, null, {
      email: 'a@test',
      code: '123456',
    });
    expect(started.kind).toBe('ready');
    const signed = await completeSyncSignIn(a.client.handle, null, 'upload');
    expect(signed).toMatchObject({ kind: 'signed-in', sync: { kind: 'synced' } });

    const pending = await createMangaIdentityWithInitialMapping(a.client.handle, {
      canonicalTitle: 'Cap Pending Title',
      status: 'ongoing',
      contentRating: 'safe',
      providerId: 'mangadex',
      providerMangaId: 'cap-pending',
    });
    expect(pending.ok).toBe(true);
    const before = await getSyncOverview(a.client.handle, true);
    expect(before.pending).toBeGreaterThan(0);

    supabase.pushErrorCode = 'SG002';
    const offset = supabase.requests.length;
    const failed = await runSyncPass(a.client.handle, null);
    expect(failed).toEqual({ kind: 'failed', message: expect.stringContaining('8 MiB') });
    // One read of the generation and one push: SG002 is not retried.
    expect(supabase.requests.slice(offset)).toEqual([
      'GET /rest/v1/accounts',
      'POST /rest/v1/rpc/push',
    ]);
    // A failed pass neither signs out nor records a generation stop, and keeps the outbox.
    expect(await getSyncOverview(a.client.handle, true)).toMatchObject({
      signedIn: true,
      generationStopped: false,
      pending: before.pending,
      lastSyncedAt: before.lastSyncedAt,
    });
  }, 60_000);

  it('never exposes token material in any renderer-visible sync result', async () => {
    const supabase = fakeSupabase();
    const a = await opened(supabase);
    const b = await opened(supabase);
    const results: [name: string, value: unknown][] = [];

    results.push(['getSyncOverview (signed out)', await getSyncOverview(a.client.handle, true)]);
    results.push([
      'requestSyncSignInCode',
      await requestSyncSignInCode(a.client.handle, null, { email: 'nobody@test' }),
    ]);

    const startedA = await beginSyncSignIn(a.client.handle, null, {
      email: 'a@test',
      code: '123456',
    });
    results.push(['beginSyncSignIn (first account)', startedA]);
    if (startedA.kind !== 'ready') throw new Error('first sign-in did not become ready');
    // The upload preview the renderer shows before anything is persisted.
    results.push(['sign-in preview', startedA.pending]);

    const signedA = await completeSyncSignIn(a.client.handle, null, 'upload');
    results.push(['completeSyncSignIn (upload)', signedA]);

    // Hunt for the value the host actually persisted, not just what the stub sent.
    const stored = storedAccessToken(a);
    expect(stored).toBe(STUB_ACCESS_TOKEN);

    results.push(['getSyncOverview (signed in)', await getSyncOverview(a.client.handle, true)]);
    results.push(['runSyncPass (synced)', await runSyncPass(a.client.handle, null)]);
    // The Electron data host never hands its token over, even to the gateway procedure.
    const electronGateway = await readSyncGatewayAccess(a.client.handle, null);
    expect(electronGateway).toBeNull();
    results.push(['readSyncGatewayAccess (Electron data host)', electronGateway]);

    const startedB = await beginSyncSignIn(b.client.handle, null, {
      email: 'a@test',
      code: '123456',
    });
    results.push(['beginSyncSignIn (second device)', startedB]);
    const signedB = await completeSyncSignIn(b.client.handle, null, 'keep');
    results.push(['completeSyncSignIn (keep)', signedB]);

    // A's delete makes B's next pass stop, covering the other run outcome shape.
    results.push(['deleteSyncData', await deleteSyncData(a.client.handle, null)]);
    results.push(['runSyncPass (stopped)', await runSyncPass(b.client.handle, null)]);
    results.push([
      'restoreSyncAfterGenerationStop',
      await restoreSyncAfterGenerationStop(b.client.handle, null),
    ]);

    // The void procedures hand the renderer nothing at all.
    expect(await signOutSync(b.client.handle)).toBeUndefined();
    expect(await removeLocalSyncData(b.client.handle)).toBeUndefined();
    results.push(['getSyncOverview (signed out)', await getSyncOverview(b.client.handle, true)]);
    results.push([
      'completeSyncSignIn (no pending sign-in)',
      await completeSyncSignIn(b.client.handle, null, 'keep'),
    ]);

    expect(findTokenMaterial(results, [stored, STUB_REFRESH_TOKEN])).toEqual([]);
  }, 60_000);

  /**
   * The one documented exception to the walk above (#504, ruling in the slice report): on
   * the web, `readSyncGatewayAccess` hands the access token to the renderer's memory for the
   * gateway's `Authorization` header. It is excluded by name only; every other result,
   * including the status the same host reports, stays token-free, and the refresh token
   * never crosses the port.
   */
  it('hands the web gateway its access token over the port, refreshing an expired session host-side', async () => {
    const supabase = fakeSupabase();
    const web = await opened(supabase, { gatewayTokens: true });

    expect(await readSyncGatewayAccess(web.client.handle, null)).toBeNull();

    const started = await beginSyncSignIn(web.client.handle, null, {
      email: 'a@test',
      code: '123456',
    });
    expect(started.kind).toBe('ready');
    await completeSyncSignIn(web.client.handle, null, 'keep');

    expect(await readSyncGatewayAccess(web.client.handle, null)).toEqual({
      accessToken: STUB_ACCESS_TOKEN,
    });
    expect(supabase.refreshes).toBe(0);

    // An hour without a sync pass: the next gateway request refreshes first, once.
    expireStoredSession(web);
    const [first, second] = await Promise.all([
      readSyncGatewayAccess(web.client.handle, null),
      readSyncGatewayAccess(web.client.handle, null),
    ]);
    expect(first).toEqual({ accessToken: ROTATED_ACCESS_TOKEN });
    expect(second).toEqual({ accessToken: ROTATED_ACCESS_TOKEN });
    expect(supabase.refreshes).toBe(1);
    // The rotated session is persisted beside the database, never handed over.
    expect(storedSession(web)).toMatchObject({
      accessToken: ROTATED_ACCESS_TOKEN,
      refreshToken: ROTATED_REFRESH_TOKEN,
    });

    // The exception is narrow: only this procedure's answer carries the token.
    expect(
      findTokenMaterial([['readSyncGatewayAccess', first]], [ROTATED_ACCESS_TOKEN]),
    ).not.toEqual([]);
    const status: [name: string, value: unknown][] = [
      ['getSyncOverview (web host, signed in)', await getSyncOverview(web.client.handle, true)],
      ['runSyncPass (web host)', await runSyncPass(web.client.handle, null)],
    ];
    expect(
      findTokenMaterial(status, [
        STUB_ACCESS_TOKEN,
        STUB_REFRESH_TOKEN,
        ROTATED_ACCESS_TOKEN,
        ROTATED_REFRESH_TOKEN,
      ]),
    ).toEqual([]);

    await signOutSync(web.client.handle);
    expect(await readSyncGatewayAccess(web.client.handle, null)).toBeNull();
  }, 60_000);
});

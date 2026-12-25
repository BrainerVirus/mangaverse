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
import { afterEach, describe, expect, it, vi } from 'vitest';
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
  fetchSourceCatalog,
  getSyncOverview,
  listLibraryEntries,
  listSyncSessions,
  readSyncGatewayAccess,
  removeLocalSyncData,
  renameSyncSession,
  requestSyncSignInCode,
  restoreSyncAfterGenerationStop,
  revokeSyncSessionByRef,
  runSyncPass,
  signOutSync,
} from '../routed.gen.js';
import type { AuthSessionStore } from '../sync/account.js';
import type { SyncAuthSession } from '../sync/auth.js';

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
  /** Bodies sent to register_session (heartbeat, sign-in registration and rename). */
  readonly registrationCalls: Array<{ device_id?: unknown; label?: unknown; platform?: unknown }>;
  beforePush?: () => Promise<void>;
  /** Holds a request before it is answered, to stand for a slow network. */
  hold?: (path: string) => Promise<void> | undefined;
  /** When set, the account read answers 429 with this `Retry-After`. */
  retryAfter?: string | undefined;
  /** When set, every push answers HTTP 400 with this SQLSTATE. */
  pushErrorCode?: 'SG002';
  /** When set, verify hands out this session-aware token instead of the claimless stub. */
  sessionToken?: string;
  /** Number of upcoming /rest/v1 requests that answer 401 before succeeding. */
  unauthorizedRemaining?: number;
  /** HTTP status of the refresh-token grant; 200 rotates normally. */
  refreshStatus?: number;
  /** Failure mode of the per-session RPCs. */
  registerError?: 'revoked' | 'unavailable' | undefined;
  /** Answers `get_catalog`; may stay pending to stand for a slow network. */
  catalog?: () => Promise<unknown>;
  listError?: 'revoked' | 'unavailable';
  revokeError?: 'revoked' | 'unavailable';
  generation: number;
  /** Records deleted through delete_my_data, proving the server copy was cleared. */
  deletedAccounts: number;
  /** Refresh-token grants the auth endpoint answered. */
  readonly refreshes: number;
}

const ACCOUNT_A = '11111111-1111-4111-8111-111111111111';
const ACCOUNT_B = '22222222-2222-4222-8222-222222222222';

/** What the stub auth endpoint hands out; the stored session must hold exactly these. */
const STUB_ACCESS_TOKEN = 'stub-access-token';
const STUB_REFRESH_TOKEN = 'stub-refresh-token';
/** What a refresh rotates the session to. */
const ROTATED_ACCESS_TOKEN = 'stub-access-token-rotated';
const ROTATED_REFRESH_TOKEN = 'stub-refresh-token-rotated';

/** A compact JWT with a session_id claim so the server-side session RPCs are exercised. */
function jwt(payload: Record<string, unknown>): string {
  const segment = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');
  return `${segment({ alg: 'ES256', typ: 'JWT' })}.${segment(payload)}.sig`;
}
const SESSION_ACCESS_TOKEN = jwt({
  sub: ACCOUNT_A,
  session_id: 'sess-a-0001',
  role: 'authenticated',
});

/** A minimal PostgREST + auth stub with the merged merge semantics the engine needs. */
function fakeSupabase(): FakeSupabase {
  const requests: string[] = [];
  const records = new Map<string, StoredRecord>();
  let generation = 0;
  let seq = 0;
  let deletedAccounts = 0;
  let refreshes = 0;
  let sessionLabel = 'Desk';
  const registrationCalls: FakeSupabase['registrationCalls'] = [];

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

    await stub.hold?.(url.pathname);
    if (url.pathname === '/auth/v1/otp') {
      // Neutral for every address, like GoTrue with create_user: false.
      return json(200, {});
    }
    if (url.pathname === '/auth/v1/verify') {
      const email = String((body as { email?: unknown })?.email ?? 'a@test');
      return json(200, {
        access_token: stub.sessionToken ?? STUB_ACCESS_TOKEN,
        refresh_token: STUB_REFRESH_TOKEN,
        expires_in: 3600,
        user: { id: email === 'b@test' ? ACCOUNT_B : ACCOUNT_A, email },
      });
    }
    if (url.pathname === '/auth/v1/token') {
      refreshes += 1;
      if ((stub.refreshStatus ?? 200) !== 200) {
        return json(stub.refreshStatus ?? 500, { message: 'refresh refused' });
      }
      return json(200, {
        access_token: ROTATED_ACCESS_TOKEN,
        refresh_token: ROTATED_REFRESH_TOKEN,
        expires_in: 3600,
        user: { id: ACCOUNT_A, email: 'a@test' },
      });
    }
    if ((stub.unauthorizedRemaining ?? 0) > 0 && url.pathname.startsWith('/rest/v1/')) {
      stub.unauthorizedRemaining = (stub.unauthorizedRemaining ?? 1) - 1;
      return json(401, { message: 'JWT expired' });
    }
    if (url.pathname === '/rest/v1/rpc/session_state') {
      return json(200, { status: 'active', required: false });
    }
    if (url.pathname === '/rest/v1/rpc/register_session') {
      const args = (body ?? {}) as {
        p_device_id?: unknown;
        p_label?: unknown;
        p_platform?: unknown;
      };
      registrationCalls.push({
        device_id: args.p_device_id,
        label: args.p_label,
        platform: args.p_platform,
      });
      if (typeof args.p_label === 'string' && args.p_label.length > 0) {
        sessionLabel = args.p_label;
      }
      if (stub.registerError === 'revoked') return json(403, { message: 'session revoked' });
      if (stub.registerError === 'unavailable') return json(503, { message: 'sync unavailable' });
      return json(200, {
        status: 'active',
        session_ref: 'sess-a-0001',
        device_id: String(args.p_device_id ?? ''),
        server_time: new Date(1_000_000).toISOString(),
      });
    }
    if (url.pathname === '/rest/v1/rpc/get_catalog') {
      return json(200, await stub.catalog?.());
    }
    if (url.pathname === '/rest/v1/rpc/list_sessions') {
      if (stub.listError === 'revoked') return json(403, { message: 'session revoked' });
      if (stub.listError === 'unavailable') return json(503, { message: 'sync unavailable' });
      return json(200, {
        sessions: [
          {
            session_ref: 'sess-a-0001',
            device_id: 'device',
            label: sessionLabel,
            platform: 'macos',
            registered_at: '2026-01-01T00:00:00.000Z',
            last_seen_at: '2026-01-02T00:00:00.000Z',
            status: 'active',
            revoked_at: null,
            current: true,
          },
          {
            session_ref: 'sess-b-0002',
            device_id: 'other-device',
            label: null,
            platform: 'linux',
            registered_at: '2026-01-01T00:00:00.000Z',
            last_seen_at: '2026-01-01T00:00:00.000Z',
            status: 'active',
            revoked_at: null,
            current: false,
          },
        ],
      });
    }
    if (url.pathname === '/rest/v1/rpc/revoke_session') {
      const args = (body ?? {}) as { p_session_id?: unknown };
      if (stub.revokeError === 'revoked') return json(403, { message: 'session revoked' });
      if (stub.revokeError === 'unavailable') return json(503, { message: 'sync unavailable' });
      return json(200, {
        session_ref: String(args.p_session_id ?? ''),
        revoked_at: '2026-01-02T00:00:00.000Z',
      });
    }
    if (url.pathname === '/rest/v1/accounts') {
      if (stub.retryAfter !== undefined) {
        return new Response('{}', { status: 429, headers: { 'Retry-After': stub.retryAfter } });
      }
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
    registrationCalls,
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
function device(
  supabase: FakeSupabase,
  options: { gatewayTokens?: boolean; authStore?: AuthSessionStore } = {},
): Device {
  const directory = mkdtempSync(join(tmpdir(), 'mangaverse-sync-host-'));
  const host = createDataHost({
    databasePath: join(directory, 'library.sqlite'),
    syncService: { url: 'http://sync.test', anonKey: 'anon-key', fetchImpl: supabase.fetchImpl },
    ...(options.gatewayTokens === undefined ? {} : { gatewayTokens: options.gatewayTokens }),
    ...(options.authStore === undefined ? {} : { authStore: options.authStore }),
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
  options: { gatewayTokens?: boolean; authStore?: AuthSessionStore } = {},
): Promise<Device> {
  const created = device(supabase, options);
  const result = await created.client.open(null);
  if (!result.ok) throw new Error(result.error.message);
  return created;
}

function expectNoStoredTokens(target: Device) {
  const side = openNativeDatabase(join(target.directory, 'library.sqlite'));
  try {
    const rows = side.client.database.prepare('SELECT * FROM sync_state').all();
    expect(JSON.stringify(rows)).not.toMatch(/stub-access-token|stub-refresh-token/);
  } finally {
    side.close();
  }
}

/** Read-only SQL against the host's native file, for rows no procedure exposes. */
function nativeRows(target: Device, sql: string): unknown[] {
  const side = openNativeDatabase(join(target.directory, 'library.sqlite'));
  try {
    return side.client.database.prepare(sql).all();
  } finally {
    side.close();
  }
}

/**
 * A host-side auth session store with observable retirement calls. No mock functions are
 * needed: hosts own this object directly and call it during sign-in/sign-out operations.
 */
function hostAuthStore(options: { verify?: NonNullable<AuthSessionStore['verify']> } = {}) {
  const saved = new Map<string, string>();
  const revoked: SyncAuthSession[] = [];
  const cancelled: string[] = [];
  const store: AuthSessionStore = {
    kind: 'desktop',
    read: async (_subject, id) => saved.get(id) ?? null,
    save: async (_subject, id, refresh) => {
      saved.set(id, refresh);
      return true;
    },
    clear: async (_subject, id) => {
      saved.delete(id);
    },
    revoke: async (session) => {
      revoked.push(session);
    },
    cancelPreview: async (slot) => {
      cancelled.push(slot);
    },
    ...(options.verify === undefined ? {} : { verify: options.verify }),
  };
  return { store, saved, revoked, cancelled };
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

    expectNoStoredTokens(a);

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

    expect(findTokenMaterial(results, [STUB_ACCESS_TOKEN, STUB_REFRESH_TOKEN])).toEqual([]);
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
    vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 3600001);
    CLEANUPS.push(() => vi.restoreAllMocks());
    const [first, second] = await Promise.all([
      readSyncGatewayAccess(web.client.handle, null),
      readSyncGatewayAccess(web.client.handle, null),
    ]);
    expect(first).toEqual({ accessToken: ROTATED_ACCESS_TOKEN });
    expect(second).toEqual({ accessToken: ROTATED_ACCESS_TOKEN });
    expect(supabase.refreshes).toBe(1);
    expectNoStoredTokens(web);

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

  it('registers the session on sign-in, not again while that is fresh, and signs out once revoked', async () => {
    const NOW = 1_700_000_000_000;
    const supabase = fakeSupabase();
    supabase.sessionToken = SESSION_ACCESS_TOKEN;
    const a = await opened(supabase);

    const started = await beginSyncSignIn(a.client.handle, null, {
      email: 'a@test',
      code: '123456',
    });
    expect(started.kind).toBe('ready');
    const signed = await completeSyncSignIn(a.client.handle, null, 'keep', NOW);
    expect(signed).toEqual({
      kind: 'signed-in',
      sync: { kind: 'synced', pushed: 0, pulled: 0, pending: 0 },
    });
    expect(supabase.registrationCalls).toHaveLength(1);
    expect(supabase.registrationCalls[0]?.platform).toEqual(expect.any(String));

    // Inside the 15-minute window a pass is only the requests that sync.
    const beforePass = supabase.requests.length;
    expect(await runSyncPass(a.client.handle, null, NOW + 60_000)).toMatchObject({
      kind: 'synced',
    });
    expect(supabase.requests.slice(beforePass)).toEqual([
      'GET /rest/v1/accounts',
      'POST /rest/v1/rpc/pull',
    ]);

    // Once the cadence window elapses, the start registration runs and can revoke.
    supabase.registerError = 'revoked';
    const expired = await runSyncPass(a.client.handle, null, NOW + 17 * 60_000);
    expect(expired).toEqual({
      kind: 'signed-out',
      reason: 'session-expired',
      message: 'Your sync session expired. Sign in again.',
    });
    expect(supabase.registrationCalls).toHaveLength(2);
    expect(await getSyncOverview(a.client.handle, true)).toMatchObject({
      signedIn: false,
      lastAccountId: ACCOUNT_A,
    });
  }, 60_000);

  it('fails closed when session registration is unavailable and recovers on the next pass', async () => {
    const NOW = 1_700_000_000_000;
    const supabase = fakeSupabase();
    supabase.sessionToken = SESSION_ACCESS_TOKEN;
    const a = await opened(supabase);

    const started = await beginSyncSignIn(a.client.handle, null, {
      email: 'a@test',
      code: '123456',
    });
    expect(started.kind).toBe('ready');
    supabase.registerError = 'unavailable';
    const signed = await completeSyncSignIn(a.client.handle, null, 'keep', NOW);
    expect(signed).toEqual({
      kind: 'signed-in',
      sync: { kind: 'failed', message: 'Sync session request failed (HTTP 503).' },
    });
    expect(await getSyncOverview(a.client.handle, true)).toMatchObject({
      signedIn: true,
      lastSyncedAt: null,
    });

    supabase.registerError = undefined;
    const recovered = await runSyncPass(a.client.handle, null, NOW + 60_000);
    expect(recovered).toEqual({
      kind: 'synced',
      pushed: 0,
      pulled: 0,
      pending: 0,
    });
    expect(supabase.registrationCalls).toHaveLength(2);
    expect(await getSyncOverview(a.client.handle, true)).toMatchObject({
      signedIn: true,
      lastSyncedAt: new Date(NOW + 60_000).toISOString(),
    });
  }, 60_000);

  it('retries a 401 once and distinguishes an expired refresh from a retryable outage', async () => {
    const signedInDevice = async (supabase: FakeSupabase) => {
      const device = await opened(supabase);
      const started = await beginSyncSignIn(device.client.handle, null, {
        email: 'a@test',
        code: '123456',
      });
      expect(started.kind).toBe('ready');
      expect(await completeSyncSignIn(device.client.handle, null, 'keep')).toMatchObject({
        kind: 'signed-in',
        sync: { kind: 'synced' },
      });
      return device;
    };

    const retry = fakeSupabase();
    const a = await signedInDevice(retry);
    retry.unauthorizedRemaining = 1;
    const offset = retry.requests.length;
    const refreshesBefore = retry.refreshes;
    expect(await runSyncPass(a.client.handle, null)).toEqual({
      kind: 'synced',
      pushed: 0,
      pulled: 0,
      pending: 0,
    });
    expect(retry.refreshes).toBe(refreshesBefore + 1);
    expect(retry.requests.slice(offset)).toEqual([
      'GET /rest/v1/accounts',
      'POST /auth/v1/token',
      'GET /rest/v1/accounts',
      'POST /rest/v1/rpc/pull',
    ]);
    expect(await getSyncOverview(a.client.handle, true)).toMatchObject({ signedIn: true });

    const refused = fakeSupabase();
    const b = await signedInDevice(refused);
    refused.unauthorizedRemaining = 1;
    refused.refreshStatus = 401;
    expect(await runSyncPass(b.client.handle, null)).toEqual({
      kind: 'signed-out',
      reason: 'session-expired',
      message: 'Your sync session expired. Sign in again.',
    });
    expect(await getSyncOverview(b.client.handle, true)).toMatchObject({
      signedIn: false,
      lastAccountId: ACCOUNT_A,
    });

    const outage = fakeSupabase();
    const c = await signedInDevice(outage);
    outage.unauthorizedRemaining = 1;
    outage.refreshStatus = 503;
    expect(await runSyncPass(c.client.handle, null)).toEqual({
      kind: 'failed',
      message: 'Could not refresh the session (HTTP 503).',
    });
    expect(await getSyncOverview(c.client.handle, true)).toMatchObject({
      signedIn: true,
      lastAccountId: ACCOUNT_A,
    });
  }, 60_000);

  it('lists and renames sessions over the host and signs out only when revoking this session', async () => {
    const NOW = 1_700_000_000_000;
    const supabase = fakeSupabase();
    supabase.sessionToken = SESSION_ACCESS_TOKEN;
    const a = await opened(supabase);
    const started = await beginSyncSignIn(a.client.handle, null, {
      email: 'a@test',
      code: '123456',
    });
    expect(started.kind).toBe('ready');
    await completeSyncSignIn(a.client.handle, null, 'keep', NOW);

    const listed = await listSyncSessions(a.client.handle, null, NOW);
    expect(listed).toEqual({
      kind: 'ready',
      sessions: [
        expect.objectContaining({
          sessionRef: 'sess-a-0001',
          label: 'Desk',
          current: true,
          status: 'active',
        }),
        expect.objectContaining({ sessionRef: 'sess-b-0002', current: false }),
      ],
    });

    expect(await renameSyncSession(a.client.handle, null, '   ', NOW)).toEqual({
      kind: 'error',
      message: 'Enter a name for this device.',
    });
    expect(await renameSyncSession(a.client.handle, null, '  My   Desk  ', NOW)).toEqual({
      kind: 'done',
    });
    expect(supabase.registrationCalls.at(-1)).toMatchObject({ label: 'My Desk' });
    expect(await listSyncSessions(a.client.handle, null, NOW)).toMatchObject({
      kind: 'ready',
      sessions: [
        expect.objectContaining({ sessionRef: 'sess-a-0001', label: 'My Desk', current: true }),
        expect.objectContaining({ sessionRef: 'sess-b-0002', current: false }),
      ],
    });

    expect(await revokeSyncSessionByRef(a.client.handle, null, 'sess-b-0002', NOW)).toEqual({
      kind: 'done',
    });
    expect(await getSyncOverview(a.client.handle, true)).toMatchObject({ signedIn: true });

    expect(await revokeSyncSessionByRef(a.client.handle, null, 'sess-a-0001', NOW)).toEqual({
      kind: 'done',
    });
    expect(await getSyncOverview(a.client.handle, true)).toMatchObject({ signedIn: false });

    const revokedSupabase = fakeSupabase();
    revokedSupabase.sessionToken = SESSION_ACCESS_TOKEN;
    const b = await opened(revokedSupabase);
    const startedB = await beginSyncSignIn(b.client.handle, null, {
      email: 'a@test',
      code: '123456',
    });
    expect(startedB.kind).toBe('ready');
    await completeSyncSignIn(b.client.handle, null, 'keep', NOW);
    revokedSupabase.listError = 'revoked';
    expect(await listSyncSessions(b.client.handle, null, NOW)).toEqual({
      kind: 'error',
      message: 'This sync session was revoked. Sign in again.',
    });
    expect(await getSyncOverview(b.client.handle, true)).toMatchObject({ signedIn: false });
  }, 60_000);

  it('clears the previous account sync data when a second account signs in with remove-previous', async () => {
    const supabase = fakeSupabase();
    const a = await opened(supabase);
    const created = await createMangaIdentityWithInitialMapping(a.client.handle, {
      canonicalTitle: 'First Account Title',
      status: 'ongoing',
      contentRating: 'safe',
      providerId: 'mangadex',
      providerMangaId: 'first-account',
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
    expect(await completeSyncSignIn(a.client.handle, null, 'upload')).toMatchObject({
      kind: 'signed-in',
      sync: { kind: 'synced' },
    });

    const pending = await createMangaIdentityWithInitialMapping(a.client.handle, {
      canonicalTitle: 'Pending Before Switch',
      status: 'ongoing',
      contentRating: 'safe',
      providerId: 'mangadex',
      providerMangaId: 'before-switch',
    });
    expect(pending.ok).toBe(true);
    expect(
      nativeRows(a, `SELECT id FROM sync_outbox WHERE account_id = '${ACCOUNT_A}'`).length,
    ).toBeGreaterThan(0);

    const startedB = await beginSyncSignIn(a.client.handle, null, {
      email: 'b@test',
      code: '123456',
    });
    expect(startedB).toMatchObject({
      kind: 'ready',
      pending: {
        mode: 'second-account',
        previousAccountId: ACCOUNT_A,
        previousEmail: 'a@test',
      },
    });
    expect(await completeSyncSignIn(a.client.handle, null, 'remove-previous')).toMatchObject({
      kind: 'signed-in',
      sync: { kind: 'synced' },
    });
    expect(await getSyncOverview(a.client.handle, true)).toMatchObject({
      signedIn: true,
      accountId: ACCOUNT_B,
      lastAccountId: ACCOUNT_B,
      email: 'b@test',
    });
    expect(nativeRows(a, `SELECT id FROM sync_outbox WHERE account_id = '${ACCOUNT_A}'`)).toEqual(
      [],
    );
    expect(
      nativeRows(a, `SELECT collection FROM sync_acked WHERE account_id = '${ACCOUNT_A}'`),
    ).toEqual([]);
  }, 60_000);

  it('fetches the source catalogue with the host token while local calls keep running', async () => {
    const supabase = fakeSupabase();
    supabase.sessionToken = SESSION_ACCESS_TOKEN;
    let answerCatalog: (body: unknown) => void = () => undefined;
    const catalogAnswer = new Promise<unknown>((resolve) => {
      answerCatalog = resolve;
    });
    supabase.catalog = () => catalogAnswer;
    const a = await opened(supabase, { authStore: hostAuthStore().store });
    await beginSyncSignIn(a.client.handle, null, { email: 'a@test', code: '123456' });
    // Sent before the sign-in ends: the catalogue still waits for it.
    const signedIn = completeSyncSignIn(a.client.handle, null, 'keep');
    // A renderer's own config never reaches the network: the host's service is used.
    const answer = fetchSourceCatalog(
      a.client.handle,
      { url: 'http://elsewhere.test', anonKey: 'x' },
      { channel: 'nightly', knownRevision: 3 },
    );
    expect(await signedIn).toMatchObject({ kind: 'signed-in' });

    // The catalogue is still on its way, and local reads are not held up.
    expect(await listLibraryEntries(a.client.handle)).toEqual([]);

    let idle = false;
    const settled = a.host.idle().then(() => (idle = true));
    await expect.poll(() => supabase.requests).toContain('POST /rest/v1/rpc/get_catalog');
    expect(idle).toBe(false);
    answerCatalog({ status: 'current', revision: 4, envelope: '{}' });
    const reply = await answer;
    expect(reply).toEqual({ kind: 'current', revision: 4, envelope: '{}' });
    expect(JSON.stringify(reply)).not.toContain(SESSION_ACCESS_TOKEN);
    await settled;

    await expect(
      a.client.handle.call('fetchSourceCatalog', [null, { channel: 'beta' }]),
    ).rejects.toMatchObject({
      code: 'data-host.invalid_input',
    });
  }, 60_000);

  it('retires replaced and scoped pending sign-in previews through the host auth store', async () => {
    const supabase = fakeSupabase();
    const auth = hostAuthStore();
    const a = await opened(supabase, { authStore: auth.store });
    const first = await beginSyncSignIn(a.client.handle, null, {
      email: 'a@test',
      code: '123456',
    });
    expect(first.kind).toBe('ready');
    const second = await beginSyncSignIn(a.client.handle, null, {
      email: 'a@test',
      code: '123456',
    });
    expect(second.kind).toBe('ready');
    expect(auth.revoked).toHaveLength(1);
    expect(auth.revoked[0]).toMatchObject({ userId: ACCOUNT_A, email: 'a@test' });
    expect(auth.cancelled).toEqual([]);
    expect(await completeSyncSignIn(a.client.handle, null, 'keep')).toMatchObject({
      kind: 'signed-in',
    });

    const session: SyncAuthSession = {
      userId: ACCOUNT_A,
      email: 'a@test',
      accessToken: 'slot-access-token',
      refreshToken: 'slot-refresh-token',
      expiresAt: Date.now() + 3_600_000,
      uploadLocalData: false,
      slot: 'slot-host-1',
    };
    const slotAuth = hostAuthStore({
      verify: async () => ({ ok: true, value: { session, generation: 0 } }),
    });
    const b = await opened(fakeSupabase(), { authStore: slotAuth.store });
    const started = await beginSyncSignIn(b.client.handle, null, {
      email: 'a@test',
      code: '123456',
    });
    if (started.kind !== 'ready') throw new Error('expected ready preview');
    expect(slotAuth.revoked).toEqual([]);
    expect(slotAuth.cancelled).toEqual([]);
    await signOutSync(b.client.handle, { previewId: started.pending.previewId });
    expect(slotAuth.cancelled).toEqual(['slot-host-1']);
    expect(slotAuth.revoked).toEqual([]);
  }, 60_000);
});

describe('a pass that waits for the network', () => {
  const PULL = '/rest/v1/rpc/pull';
  const PUSH = '/rest/v1/rpc/push';

  async function signedInAs(supabase: FakeSupabase, email = 'a@test'): Promise<Device> {
    const target = await opened(supabase, { authStore: hostAuthStore().store });
    await beginSyncSignIn(target.client.handle, null, { email, code: '123456' });
    await completeSyncSignIn(target.client.handle, null, 'keep');
    return target;
  }

  /** Holds the next request to `path`; `reached` resolves once the pass waits for it. */
  function stall(supabase: FakeSupabase, path: string) {
    let release = () => {};
    let arrived = () => {};
    const reached = new Promise<void>((resolve) => {
      arrived = resolve;
    });
    supabase.hold = (requested) => {
      if (requested !== path) return undefined;
      delete supabase.hold;
      arrived();
      return new Promise<void>((resolve) => {
        release = resolve;
      });
    };
    return { reached, release: () => release() };
  }

  async function addTitle(target: Device, title: string) {
    const created = await createMangaIdentityWithInitialMapping(target.client.handle, {
      canonicalTitle: title,
      status: 'ongoing',
      contentRating: 'safe',
      providerId: 'mangadex',
      providerMangaId: title,
    });
    expect(created.ok).toBe(true);
  }

  it('lets local reads and writes through, then sends what was written meanwhile', async () => {
    const supabase = fakeSupabase();
    const a = await signedInAs(supabase);
    const slow = stall(supabase, PULL);
    let done = false;
    const pass = runSyncPass(a.client.handle, null).finally(() => {
      done = true;
    });
    await slow.reached;

    expect(await listLibraryEntries(a.client.handle)).toEqual([]);
    await addTitle(a, 'Written meanwhile');
    expect(done).toBe(false);
    expect(await getSyncOverview(a.client.handle, true)).toMatchObject({ hasUnsentEdits: true });

    slow.release();
    expect(await pass).toMatchObject({ kind: 'synced' });
    // The pass had already pushed, so the edit still counts as unsent.
    expect(await getSyncOverview(a.client.handle, true)).toMatchObject({ hasUnsentEdits: true });
    expect(await runSyncPass(a.client.handle, null)).toMatchObject({ kind: 'synced', pending: 0 });
    expect(await getSyncOverview(a.client.handle, true)).toMatchObject({ hasUnsentEdits: false });
  }, 60_000);

  it('shares one pass between callers instead of running two at once', async () => {
    const supabase = fakeSupabase();
    const a = await signedInAs(supabase);
    const slow = stall(supabase, PULL);
    const before = supabase.requests.length;
    const first = runSyncPass(a.client.handle, null);
    await slow.reached;
    const second = runSyncPass(a.client.handle, null);
    expect(await listLibraryEntries(a.client.handle)).toEqual([]);
    slow.release();
    expect(await second).toEqual(await first);
    expect(supabase.requests.slice(before)).toEqual(['GET /rest/v1/accounts', `POST ${PULL}`]);
  }, 60_000);

  it('drops its answer when the reader signed out meanwhile', async () => {
    const supabase = fakeSupabase();
    const a = await signedInAs(supabase);
    const slow = stall(supabase, PULL);
    const pass = runSyncPass(a.client.handle, null);
    await slow.reached;
    await signOutSync(a.client.handle);
    const before = nativeRows(a, 'SELECT * FROM sync_state ORDER BY key');
    slow.release();
    expect(await pass).toMatchObject({ kind: 'failed' });
    expect(nativeRows(a, 'SELECT * FROM sync_state ORDER BY key')).toEqual(before);
  }, 60_000);

  it('never touches an account that signed in meanwhile', async () => {
    const supabase = fakeSupabase();
    const a = await signedInAs(supabase);
    const slow = stall(supabase, PULL);
    const pass = runSyncPass(a.client.handle, null);
    await slow.reached;
    await beginSyncSignIn(a.client.handle, null, { email: 'b@test', code: '123456' });
    expect(await completeSyncSignIn(a.client.handle, null, 'keep')).toMatchObject({
      kind: 'signed-in',
      sync: { kind: 'synced' },
    });
    const before = nativeRows(a, 'SELECT * FROM sync_state ORDER BY key');
    slow.release();
    expect(await pass).toMatchObject({ kind: 'failed' });
    expect(nativeRows(a, 'SELECT * FROM sync_state ORDER BY key')).toEqual(before);
    expect(await getSyncOverview(a.client.handle, true)).toMatchObject({
      signedIn: true,
      accountId: ACCOUNT_B,
    });
  }, 60_000);

  it('does not sign out the new account when the old session is refused late', async () => {
    const supabase = fakeSupabase();
    const a = await signedInAs(supabase);
    supabase.unauthorizedRemaining = 1;
    supabase.refreshStatus = 401;
    const slow = stall(supabase, '/auth/v1/token');
    const pass = runSyncPass(a.client.handle, null);
    await slow.reached;
    await beginSyncSignIn(a.client.handle, null, { email: 'b@test', code: '123456' });
    await completeSyncSignIn(a.client.handle, null, 'keep');
    slow.release();
    expect(await pass).toMatchObject({ kind: 'failed' });
    expect(await getSyncOverview(a.client.handle, true)).toMatchObject({
      signedIn: true,
      accountId: ACCOUNT_B,
    });
  }, 60_000);

  it.each([
    ['push', PUSH],
    ['pull', PULL],
    ['generation read', '/rest/v1/accounts'],
  ])(
    'keeps the fresh start when the server copy is deleted during its %s',
    async (_what, path) => {
      const supabase = fakeSupabase();
      const a = await signedInAs(supabase);
      await addTitle(a, 'Before');
      const slow = stall(supabase, path);
      const pass = runSyncPass(a.client.handle, null);
      await slow.reached;
      expect(await deleteSyncData(a.client.handle, null)).toEqual({
        kind: 'deleted',
        generation: 1,
      });
      const before = nativeRows(a, 'SELECT * FROM sync_state ORDER BY key');
      slow.release();
      expect(await pass).toMatchObject({ kind: 'failed' });
      expect(nativeRows(a, 'SELECT * FROM sync_state ORDER BY key')).toEqual(before);
      expect(await getSyncOverview(a.client.handle, true)).toMatchObject({
        signedIn: true,
        generationStopped: false,
        pending: 0,
      });
      expect(await runSyncPass(a.client.handle, null)).toMatchObject({ kind: 'synced' });
    },
    60_000,
  );

  it('gives up on a request that never answers, well before a window gives up on the host', async () => {
    const supabase = fakeSupabase();
    const a = await signedInAs(supabase);
    const slow = stall(supabase, PULL);
    const timeout = vi.spyOn(AbortSignal, 'timeout');
    const pass = runSyncPass(a.client.handle, null);
    await slow.reached;
    expect(timeout.mock.calls.map(([ms]) => ms).every((ms) => ms > 0 && ms < 30_000)).toBe(true);
    expect(timeout).toHaveBeenCalled();
    timeout.mockRestore();
    slow.release();
    await pass;

    const abort = vi.spyOn(AbortSignal, 'timeout').mockReturnValue(AbortSignal.abort());
    expect(await runSyncPass(a.client.handle, null)).toMatchObject({
      kind: 'failed',
      message: 'The account service took too long.',
    });
    abort.mockRestore();
    expect(await getSyncOverview(a.client.handle, true)).toMatchObject({ signedIn: true });
  }, 60_000);

  it('asks nothing more until the time the server named, from any window', async () => {
    const supabase = fakeSupabase();
    const a = await signedInAs(supabase);
    supabase.retryAfter = '120';
    const refused = await runSyncPass(a.client.handle, null);
    if (refused.kind !== 'failed') throw new Error(refused.kind);
    expect(refused.retryAfterMs).toBeGreaterThan(110_000);
    expect(refused.retryAfterMs).toBeLessThanOrEqual(120_000);
    supabase.retryAfter = undefined;
    const before = supabase.requests.length;
    expect(await runSyncPass(a.client.handle, null)).toMatchObject({ kind: 'failed' });
    expect(supabase.requests).toHaveLength(before);
  }, 60_000);
});

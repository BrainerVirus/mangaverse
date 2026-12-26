import { describe, expect, it, vi } from 'vitest';
import { createSqlJsHarness } from '../testing/sqljs-harness.js';
import {
  countPendingOutbox,
  initializeAuth,
  readAuthSession,
  readKnownAccount,
  writeAuthSession,
  writeKnownAccount,
  type AuthSessionStore,
} from './account.js';
import type { SignedInAuth, SyncAuthSession } from './auth.js';
import {
  beginSyncSignIn,
  completeSyncSignIn,
  deleteSyncData,
  listSyncSessions,
  readSyncOverview,
  removeLocalSyncData,
  renameSyncSession,
  requestSyncSignInCode,
  restoreSyncAfterGenerationStop,
  revokeSyncSessionByRef,
  runSyncPass,
  signOutSync,
} from './operations.js';
import {
  clearSyncSession,
  enqueueRecordUpsert,
  getSyncSession,
  setSyncSession,
  writeSyncState,
} from './local-state.js';
import { createSyncEngine } from './engine.js';
import type { SyncTransport } from './types.js';

const ACCOUNT = '11111111-1111-4111-8111-111111111111';
const OTHER_ACCOUNT = '22222222-2222-4222-8222-222222222222';
const NOW = 1_700_000_000_000;

function jwt(payload: Record<string, unknown>): string {
  const segment = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');
  return `${segment({ alg: 'ES256', typ: 'JWT' })}.${segment(payload)}.sig`;
}

const SESSION_TOKEN = jwt({ sub: ACCOUNT, session_id: 'sess-a-0001' });
const OTHER_SESSION_TOKEN = jwt({ sub: ACCOUNT, session_id: 'sess-b' });

const SESSION: SyncAuthSession = {
  userId: ACCOUNT,
  email: 'a@example.test',
  accessToken: 'access-1',
  refreshToken: 'refresh-1',
  expiresAt: NOW + 3_600_000,
  uploadLocalData: true,
};

interface FakeRequest {
  readonly method: string;
  readonly path: string;
  readonly token: string | undefined;
  readonly body: unknown;
}

interface FakeService {
  readonly config: { url: string; anonKey: string; fetchImpl: typeof fetch; now: () => number };
  readonly requests: FakeRequest[];
  readonly state: {
    otpStatus: number;
    verifyStatus: number;
    verifyToken: string;
    refreshStatus: number;
    generation: number;
    deleteGeneration: number;
    rejectTokens: Set<string>;
    registerResponse: () => Response;
    listResponse: () => Response;
    revokeResponse: (body: { p_session_id?: unknown }) => Response;
    override:
      | ((request: FakeRequest) => Response | Promise<Response | undefined> | undefined)
      | undefined;
  };
}

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function fakeService(): FakeService {
  const requests: FakeRequest[] = [];
  let rotated = 0;
  const service: FakeService = {
    config: {
      url: 'http://sync.test/',
      anonKey: 'anon',
      now: () => NOW,
      fetchImpl: (async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = new URL(String(input));
        const headers = (init?.headers ?? {}) as Record<string, string>;
        const authHeader = headers['Authorization'] ?? headers['authorization'] ?? '';
        const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7) : undefined;
        const body =
          init?.body === undefined
            ? undefined
            : (JSON.parse(String(init.body)) as Record<string, unknown>);
        const request: FakeRequest = {
          method: init?.method ?? 'GET',
          path: url.pathname,
          token: token === 'anon' ? undefined : token,
          body,
        };
        requests.push(request);
        const overridden = await service.state.override?.(request);
        if (overridden !== undefined) return overridden;
        if (
          url.pathname.startsWith('/rest/v1/') &&
          token &&
          service.state.rejectTokens.has(token)
        ) {
          return json(401, { message: 'JWT expired' });
        }
        if (url.pathname === '/auth/v1/otp') {
          return json(
            service.state.otpStatus,
            service.state.otpStatus === 200 ? {} : { mensaje: 'x' },
          );
        }
        if (url.pathname === '/auth/v1/verify') {
          if (service.state.verifyStatus !== 200) {
            return json(service.state.verifyStatus, { message: 'bad code' });
          }
          const email =
            body !== undefined && typeof body['email'] === 'string' ? body['email'] : 'a@test';
          return json(200, {
            access_token: service.state.verifyToken,
            refresh_token: 'refresh-1',
            expires_in: 3600,
            user: { id: ACCOUNT, email },
          });
        }
        if (url.pathname === '/auth/v1/token') {
          if (service.state.refreshStatus !== 200) {
            return json(service.state.refreshStatus, {});
          }
          rotated += 1;
          return json(200, {
            access_token: `access-rotated-${rotated}`,
            refresh_token: `refresh-rotated-${rotated}`,
            expires_in: 3600,
            user: { id: ACCOUNT, email: 'a@example.test' },
          });
        }
        if (url.pathname === '/rest/v1/rpc/session_state') {
          return json(200, { status: 'active', required: false });
        }
        if (url.pathname === '/rest/v1/accounts') {
          return json(200, [{ generation: service.state.generation }]);
        }
        if (url.pathname === '/rest/v1/rpc/pull') {
          return json(200, {
            cursor: 0,
            has_more: false,
            records: [],
            setting_fields: [],
            server_time: new Date(NOW).toISOString(),
          });
        }
        if (url.pathname === '/rest/v1/rpc/push') {
          return json(200, {
            accepted: [],
            rejected: [],
            server_time: new Date(NOW).toISOString(),
          });
        }
        if (url.pathname === '/rest/v1/rpc/delete_my_data') {
          return json(200, { generation: service.state.deleteGeneration });
        }
        if (url.pathname === '/rest/v1/rpc/register_session') {
          return service.state.registerResponse();
        }
        if (url.pathname === '/rest/v1/rpc/list_sessions') {
          return service.state.listResponse();
        }
        if (url.pathname === '/rest/v1/rpc/revoke_session') {
          return service.state.revokeResponse((body ?? {}) as { p_session_id?: unknown });
        }
        return json(404, { message: `unexpected ${request.method} ${url.pathname}` });
      }) as typeof fetch,
    },
    requests,
    state: {
      otpStatus: 200,
      verifyStatus: 200,
      verifyToken: 'access-1',
      refreshStatus: 200,
      generation: 0,
      deleteGeneration: 1,
      rejectTokens: new Set<string>(),
      registerResponse: () =>
        json(200, {
          session_ref: 'sess-a-0001',
          device_id: 'device',
          server_time: '2026-12-15T00:00:00.000Z',
        }),
      listResponse: () => json(200, { sessions: [] }),
      revokeResponse: (body) =>
        json(200, {
          session_ref: typeof body.p_session_id === 'string' ? body.p_session_id : '',
          revoked_at: '2026-12-15T00:00:00.000Z',
        }),
      override: undefined,
    },
  };
  return service;
}

async function signedIn(
  session: SyncAuthSession = SESSION,
  options: { expectedGeneration?: number } = {},
) {
  const { db } = await createSqlJsHarness();
  writeAuthSession(db, session, NOW);
  setSyncSession(
    db,
    { accountId: ACCOUNT, deviceId: 'device', expectedGeneration: options.expectedGeneration ?? 0 },
    NOW,
  );
  return db;
}

function store(
  kind: 'browser' | 'desktop',
  overrides: Partial<AuthSessionStore> = {},
): { store: AuthSessionStore; saved: Map<string, string>; cleared: string[] } {
  const saved = new Map<string, string>();
  const cleared: string[] = [];
  const base: AuthSessionStore = {
    kind,
    read: async (_subject, id) => saved.get(id) ?? null,
    save: async (_subject, id, refresh) => {
      saved.set(id, refresh);
      return true;
    },
    clear: async (_subject, id) => {
      cleared.push(id);
    },
    ...overrides,
  };
  return { store: base, saved, cleared };
}

describe('requestSyncSignInCode', () => {
  it('refuses when sync is not configured', async () => {
    const { db } = await createSqlJsHarness();
    expect(await requestSyncSignInCode(db, null, { email: 'a@example.test' })).toEqual({
      kind: 'error',
      message: 'Sync is not configured in this build.',
    });
  });

  it('maps an auth-service failure to an error result', async () => {
    const service = fakeService();
    service.state.otpStatus = 500;
    const { db } = await createSqlJsHarness();
    expect(await requestSyncSignInCode(db, service.config, { email: 'a@example.test' })).toEqual({
      kind: 'error',
      message: expect.stringContaining('HTTP 500'),
    });
  });

  it('answers sent for a successful request', async () => {
    const service = fakeService();
    const { db } = await createSqlJsHarness();
    expect(await requestSyncSignInCode(db, service.config, { email: 'a@example.test' })).toEqual({
      kind: 'sent',
    });
    expect(service.requests.map((request) => request.path)).toContain('/auth/v1/otp');
  });

  it('falls back to the global fetch when the service config omits fetchImpl', async () => {
    const { db } = await createSqlJsHarness();
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(json(200, {}));
    try {
      expect(
        await requestSyncSignInCode(
          db,
          { url: 'http://sync.test', anonKey: 'anon' },
          { email: 'a@example.test' },
        ),
      ).toEqual({ kind: 'sent' });
      expect(fetchSpy).toHaveBeenCalledTimes(1);
    } finally {
      fetchSpy.mockRestore();
    }
  });
});

describe('readSyncOverview', () => {
  it('reports the last known account while signed out', async () => {
    const { db } = await createSqlJsHarness();
    writeKnownAccount(db, { accountId: ACCOUNT, email: 'a@example.test', deviceId: 'd' }, NOW);
    expect(readSyncOverview(db, true)).toMatchObject({
      configured: true,
      signedIn: false,
      lastAccountId: ACCOUNT,
      accountId: null,
    });
  });

  it('reports the signed-in account and a generation stop once observed', async () => {
    const db = await signedIn();
    writeSyncState(db, ACCOUNT, { generation: 3 }, NOW);
    expect(readSyncOverview(db, true)).toMatchObject({
      signedIn: true,
      accountId: ACCOUNT,
      lastAccountId: ACCOUNT,
      email: 'a@example.test',
      generationStopped: true,
      uploadLocalData: true,
    });
  });

  it('tells an edit no push has covered from one the server keeps refusing', async () => {
    const db = await signedIn();
    const unsent = () => readSyncOverview(db, true).hasUnsentEdits;
    const category = (id: string, at: number) =>
      enqueueRecordUpsert(db, 'categories', id, { id }, at);
    const push = vi.fn<SyncTransport['push']>(async ({ records }) => ({
      kind: 'merged',
      result: {
        accepted: [],
        rejected: records.map(({ collection, record_key }) => ({
          collection,
          record_key,
          reason: 'invalid-payload',
        })),
        server_time: new Date(NOW).toISOString(),
      },
    }));
    const engine = createSyncEngine({
      db,
      session: getSyncSession(db)!,
      now: () => NOW,
      transport: {
        push,
        readGeneration: async () => 0,
        deleteMyData: () => Promise.reject(new Error('not used')),
        pull: async ({ cursor }) => ({
          records: [],
          setting_fields: [],
          cursor,
          has_more: false,
          server_time: new Date(NOW).toISOString(),
        }),
      },
    });
    expect(unsent()).toBe(false);
    category('c1', NOW);
    expect(unsent()).toBe(true);

    await engine.syncNow();
    expect(push).toHaveBeenCalledTimes(1);
    expect(readSyncOverview(db, true)).toMatchObject({ pending: 1, hasUnsentEdits: false });

    // The same record again: the count stays at one, and it has to be sent.
    category('c1', NOW + 5);
    expect(readSyncOverview(db, true)).toMatchObject({ pending: 1, hasUnsentEdits: true });

    // One made while a push is on its way is not covered by it.
    push.mockImplementationOnce(async () => {
      category('c2', NOW + 9);
      return Promise.reject(new Error('offline'));
    });
    await expect(engine.syncNow()).rejects.toThrow('offline');
    expect(unsent()).toBe(true);
    await engine.syncNow();
    expect(unsent()).toBe(false);
  });

  it('does not report a generation stop when the observed generation matches', async () => {
    const db = await signedIn(SESSION, { expectedGeneration: 2 });
    writeSyncState(db, ACCOUNT, { generation: 2 }, NOW);
    expect(readSyncOverview(db, true).generationStopped).toBe(false);
  });
});

describe('beginSyncSignIn', () => {
  it('refuses when sync is not configured', async () => {
    const { db } = await createSqlJsHarness();
    expect(await beginSyncSignIn(db, null, { email: 'a@example.test', code: '1' })).toEqual({
      kind: 'error',
      message: 'Sync is not configured in this build.',
    });
  });

  it('reports first, same-account and second-account modes', async () => {
    const service = fakeService();
    const { db } = await createSqlJsHarness();

    const first = await beginSyncSignIn(db, service.config, {
      email: 'a@example.test',
      code: '123456',
    });
    expect(first).toMatchObject({ kind: 'ready', pending: { mode: 'first' } });

    writeKnownAccount(db, { accountId: ACCOUNT, email: 'a@example.test', deviceId: 'd' }, NOW);
    const same = await beginSyncSignIn(db, service.config, {
      email: 'a@example.test',
      code: '123456',
    });
    expect(same).toMatchObject({ kind: 'ready', pending: { mode: 'same-account' } });

    writeKnownAccount(
      db,
      { accountId: OTHER_ACCOUNT, email: 'b@example.test', deviceId: 'd' },
      NOW,
    );
    const second = await beginSyncSignIn(db, service.config, {
      email: 'a@example.test',
      code: '123456',
    });
    expect(second).toMatchObject({
      kind: 'ready',
      pending: {
        mode: 'second-account',
        previousEmail: 'b@example.test',
        previousAccountId: OTHER_ACCOUNT,
      },
    });
  });

  it('returns the verification failure without holding a pending preview', async () => {
    const service = fakeService();
    service.state.verifyStatus = 401;
    const { db } = await createSqlJsHarness();
    expect(
      await beginSyncSignIn(db, service.config, { email: 'a@example.test', code: 'bad' }),
    ).toEqual({
      kind: 'error',
      code: 'invalid-code',
      message: expect.stringContaining('not valid'),
    });
  });

  it('refuses an invite link where no broker can exchange it', async () => {
    const service = fakeService();
    const { db } = await createSqlJsHarness();
    expect(await beginSyncSignIn(db, service.config, { invite: 'token' })).toMatchObject({
      kind: 'error',
      code: 'server-error',
    });
  });

  it('retires a previous pending preview through revoke when it has no slot', async () => {
    const service = fakeService();
    const { db } = await createSqlJsHarness();
    const revoke = vi.fn<(session: SyncAuthSession) => Promise<void>>(async () => {});
    const { store: authStore } = store('desktop', { revoke });
    await initializeAuth(db, authStore);

    await beginSyncSignIn(db, service.config, { email: 'a@example.test', code: '123456' });
    await beginSyncSignIn(db, service.config, { email: 'a@example.test', code: '123456' });

    expect(revoke).toHaveBeenCalledTimes(1);
  });

  it('retires a slot-bound preview through cancelPreview', async () => {
    const service = fakeService();
    const { db } = await createSqlJsHarness();
    const cancelPreview = vi.fn<(slot: string) => Promise<void>>(async () => {});
    const revoke = vi.fn<(session: SyncAuthSession) => Promise<void>>(async () => {});
    const verify = vi.fn<
      (input: { email: string; code: string }) => Promise<{ ok: true; value: SignedInAuth }>
    >(async () => ({
      ok: true,
      value: { session: { ...SESSION, slot: 'slot-1' }, generation: 0 },
    }));
    const { store: authStore } = store('browser', { cancelPreview, revoke, verify });
    await initializeAuth(db, authStore);

    await beginSyncSignIn(db, service.config, { email: 'a@example.test', code: '123456' });
    expect(revoke).not.toHaveBeenCalled();
    await signOutSync(db);

    expect(cancelPreview).toHaveBeenCalledWith('slot-1');
    expect(revoke).not.toHaveBeenCalled();
  });

  it('reports a session change that happened while retiring the previous preview', async () => {
    const service = fakeService();
    const { db } = await createSqlJsHarness();
    const revoke = vi.fn<(session: SyncAuthSession) => Promise<void>>(async () => {
      await signOutSync(db);
    });
    const { store: authStore } = store('desktop', { revoke });
    await initializeAuth(db, authStore);

    await beginSyncSignIn(db, service.config, { email: 'a@example.test', code: '123456' });
    expect(
      await beginSyncSignIn(db, service.config, { email: 'a@example.test', code: '123456' }),
    ).toEqual({ kind: 'error', message: 'The sync session changed.' });
    expect(revoke).toHaveBeenCalledTimes(1);
  });

  it('retires a preview signed in while the attempt was superseded', async () => {
    const service = fakeService();
    const { db } = await createSqlJsHarness();
    const revoke = vi.fn<(session: SyncAuthSession) => Promise<void>>(async () => {});
    const { store: authStore } = store('desktop', { revoke });
    await initializeAuth(db, authStore);
    service.state.override = async (request) => {
      if (request.path === '/auth/v1/verify') {
        await signOutSync(db);
      }
      return undefined;
    };

    expect(
      await beginSyncSignIn(db, service.config, { email: 'a@example.test', code: '123456' }),
    ).toEqual({ kind: 'error', message: 'The sync session changed.' });
    expect(revoke).toHaveBeenCalledTimes(1);
  });

  it('does not retire anything when a failed verification was superseded', async () => {
    const service = fakeService();
    service.state.verifyStatus = 401;
    const { db } = await createSqlJsHarness();
    const revoke = vi.fn<(session: SyncAuthSession) => Promise<void>>(async () => {});
    const { store: authStore } = store('desktop', { revoke });
    await initializeAuth(db, authStore);
    service.state.override = async (request) => {
      if (request.path === '/auth/v1/verify') {
        await signOutSync(db);
      }
      return undefined;
    };

    expect(
      await beginSyncSignIn(db, service.config, { email: 'a@example.test', code: 'bad' }),
    ).toEqual({ kind: 'error', message: 'The sync session changed.' });
    expect(revoke).not.toHaveBeenCalled();
  });
});

describe('completeSyncSignIn', () => {
  it('rejects a stale preview id and an expired sign-in', async () => {
    const { db } = await createSqlJsHarness();
    expect(await completeSyncSignIn(db, null, 'keep', NOW, 'stale-id')).toEqual({
      kind: 'error',
      message: 'The sync session changed.',
    });
    expect(await completeSyncSignIn(db, null, 'keep')).toEqual({
      kind: 'error',
      message: 'That sign-in expired. Request a new code and try again.',
    });
  });

  it('rejects a mismatched preview id when a pending sign-in exists', async () => {
    const service = fakeService();
    const { db } = await createSqlJsHarness();
    await beginSyncSignIn(db, service.config, { email: 'a@example.test', code: '123456' });
    expect(await completeSyncSignIn(db, service.config, 'keep', NOW, 'other-id')).toEqual({
      kind: 'error',
      message: 'The sync session changed.',
    });
    // The pending sign-in is kept so the matching preview can still complete it.
    expect(await completeSyncSignIn(db, null, 'keep', NOW, undefined)).toMatchObject({
      kind: 'signed-in',
    });
  });

  it('reports a session persistence failure without signing in', async () => {
    const service = fakeService();
    const { db } = await createSqlJsHarness();
    const { store: authStore } = store('browser');
    await initializeAuth(db, authStore);
    await beginSyncSignIn(db, service.config, { email: 'a@example.test', code: '123456' });
    expect(await completeSyncSignIn(db, service.config, 'keep', NOW)).toEqual({
      kind: 'error',
      message: 'The sync session changed.',
    });
    expect(getSyncSession(db)).toBeUndefined();
  });

  it('keeps local data out of the outbox on keep, and enqueues it on upload', async () => {
    const service = fakeService();
    const keepDb = await createSqlJsHarness();
    await beginSyncSignIn(keepDb.db, service.config, { email: 'a@example.test', code: '123456' });
    const kept = await completeSyncSignIn(keepDb.db, null, 'keep', NOW);
    expect(kept).toMatchObject({ kind: 'signed-in', sync: { kind: 'failed' } });
    expect(countPendingOutbox(keepDb.db, ACCOUNT)).toBe(0);

    const uploadDb = await createSqlJsHarness();
    await beginSyncSignIn(uploadDb.db, service.config, { email: 'a@example.test', code: '123456' });
    const uploaded = await completeSyncSignIn(uploadDb.db, service.config, 'upload', NOW);
    expect(uploaded).toMatchObject({ kind: 'signed-in', sync: { kind: 'synced' } });
    expect(countPendingOutbox(uploadDb.db, ACCOUNT)).toBe(0);
    expect(readKnownAccount(uploadDb.db)).toMatchObject({
      accountId: ACCOUNT,
      deviceId: expect.any(String),
    });
  });

  it('clears the previous account sync data when asked to remove it', async () => {
    const service = fakeService();
    const { db } = await createSqlJsHarness();
    writeKnownAccount(
      db,
      { accountId: OTHER_ACCOUNT, email: 'b@example.test', deviceId: 'd' },
      NOW,
    );
    setSyncSession(db, { accountId: OTHER_ACCOUNT, deviceId: 'd', expectedGeneration: 0 }, NOW);
    await beginSyncSignIn(db, service.config, { email: 'a@example.test', code: '123456' });
    const completed = await completeSyncSignIn(db, null, 'remove-previous', NOW);
    expect(completed).toMatchObject({ kind: 'signed-in' });
    expect(countPendingOutbox(db, OTHER_ACCOUNT)).toBe(0);
  });

  it('does not touch data when remove-previous has no previous account', async () => {
    const service = fakeService();
    const { db } = await createSqlJsHarness();
    await beginSyncSignIn(db, service.config, { email: 'a@example.test', code: '123456' });
    expect(await completeSyncSignIn(db, null, 'remove-previous', NOW)).toMatchObject({
      kind: 'signed-in',
    });
  });
});

describe('runSyncPass', () => {
  it('fails when unconfigured and reports signed-out without a session', async () => {
    const db = await signedIn();
    expect(await runSyncPass(db, null, NOW)).toEqual({
      kind: 'failed',
      message: 'Sync is not configured in this build.',
    });
    const { db: signedOut } = await createSqlJsHarness();
    expect(await runSyncPass(signedOut, fakeService().config, NOW)).toMatchObject({
      kind: 'signed-out',
      reason: 'signed-out',
    });
  });

  it('signs out on a refused refresh and fails without signing out when unreachable', async () => {
    const expired = { ...SESSION, expiresAt: NOW - 1 };
    const refusedService = fakeService();
    refusedService.state.refreshStatus = 401;
    const refusedDb = await signedIn(expired);
    expect(await runSyncPass(refusedDb, refusedService.config, NOW)).toMatchObject({
      kind: 'signed-out',
      reason: 'session-expired',
    });
    expect(readAuthSession(refusedDb)).toBeUndefined();

    const outageService = fakeService();
    outageService.state.override = (request) =>
      request.path === '/auth/v1/token' ? Promise.resolve(json(503, {})) : undefined;
    const outageDb = await signedIn(expired);
    const outage = await runSyncPass(outageDb, outageService.config, NOW);
    expect(outage.kind).toBe('failed');
    expect(readAuthSession(outageDb)).toBeDefined();
  });

  it('skips session registration on a claimless token and syncs', async () => {
    const service = fakeService();
    const db = await signedIn();
    expect(await runSyncPass(db, service.config, NOW)).toEqual({
      kind: 'synced',
      pushed: 0,
      pulled: 0,
      pending: 0,
    });
    expect(service.requests.map((request) => request.path)).not.toContain(
      '/rest/v1/rpc/register_session',
    );
    expect(readSyncStateSnapshot(db)).toBe('stopped=false');
  });

  it('registers a session-aware token, then skips the heartbeat within the window', async () => {
    const service = fakeService();
    const db = await signedIn({ ...SESSION, accessToken: SESSION_TOKEN, sessionId: 'sess-a-0001' });
    expect(await runSyncPass(db, service.config, NOW)).toMatchObject({ kind: 'synced' });
    const registration = service.requests.filter(
      (request) => request.path === '/rest/v1/rpc/register_session',
    );
    expect(registration).toHaveLength(1);
    expect(registration[0]?.body).toMatchObject({
      p_device_id: 'device',
      p_label: null,
      p_platform: expect.any(String),
    });

    expect(await runSyncPass(db, service.config, NOW + 60_000)).toMatchObject({ kind: 'synced' });
    expect(
      service.requests.filter((request) => request.path === '/rest/v1/rpc/register_session'),
    ).toHaveLength(1);

    // Another session on this device is not covered by the first one's registration.
    writeAuthSession(
      db,
      { ...SESSION, accessToken: OTHER_SESSION_TOKEN, sessionId: 'sess-b' },
      NOW,
    );
    expect(await runSyncPass(db, service.config, NOW + 90_000)).toMatchObject({ kind: 'synced' });
    expect(
      service.requests.filter((request) => request.path === '/rest/v1/rpc/register_session'),
    ).toHaveLength(2);
  });

  it('sends a heartbeat from a pass after the cadence window and stores the session label', async () => {
    const service = fakeService();
    const db = await signedIn({ ...SESSION, accessToken: SESSION_TOKEN, sessionId: 'sess-a-0001' });
    await runSyncPass(db, service.config, NOW);
    await runSyncPass(db, service.config, NOW + 17 * 60_000);
    const registration = service.requests.filter(
      (request) => request.path === '/rest/v1/rpc/register_session',
    );
    expect(registration).toHaveLength(2);

    // Renaming registers the label and counts as a heartbeat; the next due one repeats it.
    await renameSyncSession(db, service.config, '  My   Desk  ', NOW + 18 * 60_000);
    await runSyncPass(db, service.config, NOW + 19 * 60_000);
    expect(
      service.requests.filter((request) => request.path === '/rest/v1/rpc/register_session'),
    ).toHaveLength(3);
    await runSyncPass(db, service.config, NOW + 34 * 60_000);
    expect(
      service.requests.filter((request) => request.path === '/rest/v1/rpc/register_session'),
    ).toHaveLength(4);
    expect(
      service.requests.filter((request) => request.path === '/rest/v1/rpc/register_session').at(-1)
        ?.body,
    ).toMatchObject({ p_label: 'My Desk' });
  });

  it('signs out when the registration is revoked', async () => {
    const service = fakeService();
    service.state.registerResponse = () => json(403, { message: 'session revoked' });
    const db = await signedIn({ ...SESSION, accessToken: SESSION_TOKEN, sessionId: 'sess-a-0001' });
    expect(await runSyncPass(db, service.config, NOW)).toMatchObject({
      kind: 'signed-out',
      reason: 'session-expired',
    });
    expect(readAuthSession(db)).toBeUndefined();
  });

  it('fails closed without signing out when registration is unavailable', async () => {
    const service = fakeService();
    service.state.registerResponse = () => json(503, { message: 'down' });
    const db = await signedIn({ ...SESSION, accessToken: SESSION_TOKEN, sessionId: 'sess-a-0001' });
    expect(await runSyncPass(db, service.config, NOW)).toEqual({
      kind: 'failed',
      message: expect.stringContaining('HTTP 503'),
    });
    expect(readAuthSession(db)).toBeDefined();
  });

  it('fails when the session changes while registration is in flight', async () => {
    const service = fakeService();
    service.state.override = async (request) => {
      if (request.path === '/rest/v1/rpc/register_session') {
        writeAuthSession(db, { ...SESSION, accessToken: 'other-token' }, NOW);
      }
      return undefined;
    };
    const db = await signedIn({ ...SESSION, accessToken: SESSION_TOKEN, sessionId: 'sess-a-0001' });
    expect(await runSyncPass(db, service.config, NOW)).toEqual({
      kind: 'failed',
      message: 'The sync session changed.',
    });
  });

  it('retries once after a 401 with a refreshed token', async () => {
    const service = fakeService();
    service.state.rejectTokens.add('access-1');
    const db = await signedIn({ ...SESSION, expiresAt: NOW - 1 });
    expect(await runSyncPass(db, service.config, NOW)).toMatchObject({ kind: 'synced' });
    expect(service.requests.filter((request) => request.path === '/auth/v1/token')).toHaveLength(1);
    expect(readAuthSession(db)).toMatchObject({
      accessToken: 'access-rotated-1',
      refreshToken: 'refresh-rotated-1',
    });
  });

  it('expires the session when the refresh after a 401 is refused', async () => {
    const service = fakeService();
    service.state.rejectTokens.add('access-1');
    service.state.refreshStatus = 401;
    const db = await signedIn({ ...SESSION, expiresAt: NOW - 1 });
    expect(await runSyncPass(db, service.config, NOW)).toMatchObject({
      kind: 'signed-out',
      reason: 'session-expired',
    });
    expect(readAuthSession(db)).toBeUndefined();
  });

  it('fails retryably when the refresh after a 401 is unavailable', async () => {
    const service = fakeService();
    service.state.rejectTokens.add('access-1');
    service.state.refreshStatus = 503;
    const db = await signedIn({ ...SESSION, expiresAt: NOW - 1 });
    expect(await runSyncPass(db, service.config, NOW)).toEqual({
      kind: 'failed',
      message: expect.stringContaining('HTTP 503'),
    });
    expect(readAuthSession(db)).toMatchObject({ refreshToken: 'refresh-1' });
  });

  it('expires the session when the refreshed token is rejected too', async () => {
    const service = fakeService();
    service.state.rejectTokens.add('access-1');
    service.state.override = (request) =>
      request.path === '/rest/v1/accounts' && request.token?.startsWith('access-rotated')
        ? Promise.resolve(json(401, { message: 'JWT expired' }))
        : undefined;
    const db = await signedIn({ ...SESSION, expiresAt: NOW - 1 });
    expect(await runSyncPass(db, service.config, NOW)).toMatchObject({
      kind: 'signed-out',
      reason: 'session-expired',
    });
    expect(readAuthSession(db)).toBeUndefined();
  });

  it('fails when the auth session changes during the sync step', async () => {
    const service = fakeService();
    service.state.override = async (request) => {
      if (request.path === '/rest/v1/accounts') {
        writeAuthSession(db, { ...SESSION, accessToken: 'replacement' }, NOW);
      }
      return undefined;
    };
    const db = await signedIn();
    expect(await runSyncPass(db, service.config, NOW)).toEqual({
      kind: 'failed',
      message: 'The sync session changed.',
    });
  });

  it('fails when the auth session changes during the retried step', async () => {
    const service = fakeService();
    service.state.rejectTokens.add('access-1');
    service.state.override = async (request) => {
      if (request.path === '/rest/v1/accounts' && request.token === 'access-rotated-1') {
        writeAuthSession(db, { ...SESSION, accessToken: 'replacement' }, NOW);
      }
      return undefined;
    };
    const db = await signedIn();
    expect(await runSyncPass(db, service.config, NOW)).toEqual({
      kind: 'failed',
      message: 'The sync session changed.',
    });
  });

  it('normalizes a non-Error rejection from the sync step', async () => {
    const service = fakeService();
    service.state.override = (request) => {
      if (request.path === '/rest/v1/accounts') return Promise.reject('boom');
      return undefined;
    };
    const db = await signedIn();
    expect(await runSyncPass(db, service.config, NOW)).toEqual({ kind: 'failed', message: 'boom' });
  });

  it('stops the pass on a generation mismatch and reports pending rows', async () => {
    const service = fakeService();
    service.state.generation = 4;
    const db = await signedIn();
    expect(await runSyncPass(db, service.config, NOW)).toEqual({
      kind: 'stopped',
      reason: 'generation-mismatch',
      pending: 0,
    });
  });
});

function readSyncStateSnapshot(db: Parameters<typeof readSyncOverview>[0]): string {
  return `stopped=${readSyncOverview(db, true).generationStopped}`;
}

describe('deleteSyncData', () => {
  it('validates configuration and sign-in', async () => {
    const db = await signedIn();
    expect(await deleteSyncData(db, null, NOW)).toEqual({
      kind: 'error',
      message: 'Sync is not configured in this build.',
    });
    const { db: signedOut } = await createSqlJsHarness();
    expect(await deleteSyncData(signedOut, fakeService().config, NOW)).toEqual({
      kind: 'error',
      message: 'Sign in first.',
    });
  });

  it.each([
    [401, 'Your sync session expired. Sign in again.', false],
    [503, 'Could not refresh the session (HTTP 503).', true],
  ] as const)(
    'fails a %i refresh with a typed error and session retention %s',
    async (status, message, sessionRetained) => {
      const service = fakeService();
      service.state.refreshStatus = status;
      const db = await signedIn({ ...SESSION, expiresAt: NOW - 1 });
      const outcome = await deleteSyncData(db, service.config, NOW);
      expect(outcome).toEqual({ kind: 'error', message });
      expect(readAuthSession(db) !== undefined).toBe(sessionRetained);
      expect(getSyncSession(db) !== undefined).toBe(sessionRetained);
    },
  );

  it('maps a remote failure to an error result', async () => {
    const service = fakeService();
    service.state.override = (request) =>
      request.path === '/rest/v1/rpc/delete_my_data' ? Promise.resolve(json(500, {})) : undefined;
    const db = await signedIn();
    expect(await deleteSyncData(db, service.config, NOW)).toEqual({
      kind: 'error',
      message: expect.stringContaining('delete_my_data'),
    });
  });

  it('expires a session when delete gets a 401 and the refresh is refused', async () => {
    const service = fakeService();
    service.state.rejectTokens.add('access-1');
    service.state.refreshStatus = 401;
    const db = await signedIn();
    expect(await deleteSyncData(db, service.config, NOW)).toEqual({
      kind: 'error',
      message: 'Your sync session expired. Sign in again.',
    });
    expect(readAuthSession(db)).toBeUndefined();
  });

  it('reports a retryable refresh failure when delete gets a 401 and refresh is unavailable', async () => {
    const service = fakeService();
    service.state.rejectTokens.add('access-1');
    service.state.refreshStatus = 503;
    const db = await signedIn();
    expect(await deleteSyncData(db, service.config, NOW)).toEqual({
      kind: 'error',
      message: expect.stringContaining('HTTP 503'),
    });
    expect(readAuthSession(db)).toBeDefined();
  });

  it('deletes the server data and accepts the new generation', async () => {
    const service = fakeService();
    service.state.deleteGeneration = 7;
    const db = await signedIn();
    expect(await deleteSyncData(db, service.config, NOW)).toEqual({
      kind: 'deleted',
      generation: 7,
    });
    expect(getSyncSession(db)?.expectedGeneration).toBe(7);
  });
});

describe('signOutSync and removeLocalSyncData', () => {
  it('signs out and forgets the session when unscoped', async () => {
    const db = await signedIn();
    await signOutSync(db);
    expect(readAuthSession(db)).toBeUndefined();
    expect(getSyncSession(db)).toBeUndefined();
  });

  it('leaves the session intact for an unmatched or unknown preview scope', async () => {
    const service = fakeService();
    const { db } = await createSqlJsHarness();
    await beginSyncSignIn(db, service.config, { email: 'a@example.test', code: '123456' });
    await signOutSync(db, { previewId: 'not-the-pending-id' });
    expect(readAuthSession(db)).toBeUndefined();
    const db2 = await signedIn();
    await signOutSync(db2, { previewId: 'no-pending' });
    expect(readAuthSession(db2)).toBeDefined();
    expect(getSyncSession(db2)).toBeDefined();
  });

  it('retires the pending preview on a scoped sign-out without forgetting the session', async () => {
    const service = fakeService();
    const { db } = await createSqlJsHarness();
    const revoke = vi.fn<(session: SyncAuthSession) => Promise<void>>(async () => {});
    const { store: authStore } = store('desktop', { revoke });
    await initializeAuth(db, authStore);
    const started = await beginSyncSignIn(db, service.config, {
      email: 'a@example.test',
      code: '123456',
    });
    if (started.kind !== 'ready') throw new Error('expected ready');
    await signOutSync(db, { previewId: started.pending.previewId });
    expect(revoke).toHaveBeenCalledTimes(1);
  });

  it('signs out without forgetting when a scoped sign-out matches no pending preview', async () => {
    const db = await signedIn();
    await signOutSync(db, { previewId: 'whatever' });
    expect(readAuthSession(db)).toBeDefined();
  });

  it('removes local sync data for the active or last-known account', async () => {
    const db = await signedIn();
    await removeLocalSyncData(db);
    expect(readAuthSession(db)).toBeUndefined();
    expect(getSyncSession(db)).toBeUndefined();

    const { db: knownOnly } = await createSqlJsHarness();
    writeKnownAccount(knownOnly, { accountId: ACCOUNT, email: 'a@example.test', deviceId: 'd' });
    await removeLocalSyncData(knownOnly);
    expect(readAuthSession(knownOnly)).toBeUndefined();

    const { db: anonymous } = await createSqlJsHarness();
    await removeLocalSyncData(anonymous);
    expect(getSyncSession(anonymous)).toBeUndefined();
  });
});

describe('session management operations', () => {
  it('lists sessions and surfaces auth/config errors', async () => {
    const { db: revokeSignedOut } = await createSqlJsHarness();
    expect(await revokeSyncSessionByRef(revokeSignedOut, null, 'sess-a-0001', NOW)).toEqual({
      kind: 'error',
      message: 'Sync is not configured in this build.',
    });
    expect(
      await revokeSyncSessionByRef(revokeSignedOut, fakeService().config, 'sess-a-0001', NOW),
    ).toEqual({
      kind: 'error',
      message: 'Sign in first.',
    });
    const expiringService = fakeService();
    expiringService.state.refreshStatus = 401;
    const expiringDb = await signedIn({ ...SESSION, expiresAt: NOW - 1 });
    expect(
      await revokeSyncSessionByRef(expiringDb, expiringService.config, 'sess-a-0001', NOW),
    ).toEqual({
      kind: 'error',
      message: 'Your sync session expired. Sign in again.',
    });
    expect(readAuthSession(expiringDb)).toBeUndefined();
    const service = fakeService();
    const { db: signedOut } = await createSqlJsHarness();
    expect(await listSyncSessions(signedOut, service.config, NOW)).toEqual({
      kind: 'error',
      message: 'Sign in first.',
    });
    expect(await listSyncSessions(signedOut, null, NOW)).toEqual({
      kind: 'error',
      message: 'Sync is not configured in this build.',
    });
    const expiredService = fakeService();
    expiredService.state.refreshStatus = 401;
    const expiredDb = await signedIn({ ...SESSION, expiresAt: NOW - 1 });
    expect(await listSyncSessions(expiredDb, expiredService.config, NOW)).toEqual({
      kind: 'error',
      message: 'Your sync session expired. Sign in again.',
    });
    expect(readAuthSession(expiredDb)).toBeUndefined();

    service.state.listResponse = () =>
      json(200, {
        sessions: [
          {
            session_ref: 'sess-a-0001',
            device_id: 'device',
            label: null,
            platform: 'macos',
            registered_at: '2026-12-01T00:00:00.000Z',
            last_seen_at: '2026-12-15T00:00:00.000Z',
            status: 'active',
            revoked_at: null,
            current: true,
          },
        ],
      });
    const db = await signedIn({ ...SESSION, accessToken: SESSION_TOKEN, sessionId: 'sess-a-0001' });
    expect(await listSyncSessions(db, service.config, NOW)).toEqual({
      kind: 'ready',
      sessions: [
        expect.objectContaining({ sessionRef: 'sess-a-0001', current: true, label: null }),
      ],
    });
  });

  it('forgets the session when a remote session list reports revocation', async () => {
    const service = fakeService();
    service.state.listResponse = () => json(403, { message: 'session revoked' });
    const db = await signedIn({ ...SESSION, accessToken: SESSION_TOKEN, sessionId: 'sess-a-0001' });
    expect(await listSyncSessions(db, service.config, NOW)).toEqual({
      kind: 'error',
      message: 'This sync session was revoked. Sign in again.',
    });
    expect(readAuthSession(db)).toBeUndefined();
  });

  it('returns a non-revocation remote error from list without forgetting the session', async () => {
    const service = fakeService();
    service.state.listResponse = () => json(500, { message: 'boom' });
    const db = await signedIn({ ...SESSION, accessToken: SESSION_TOKEN, sessionId: 'sess-a-0001' });
    expect(await listSyncSessions(db, service.config, NOW)).toEqual({
      kind: 'error',
      message: expect.stringContaining('HTTP 500'),
    });
    expect(readAuthSession(db)).toBeDefined();
  });

  it('revokes another session without signing out and forgets its own session', async () => {
    const service = fakeService();
    const db = await signedIn({ ...SESSION, accessToken: SESSION_TOKEN, sessionId: 'sess-a-0001' });
    expect(await revokeSyncSessionByRef(db, service.config, 'sess-b-0002', NOW)).toEqual({
      kind: 'done',
    });
    expect(readAuthSession(db)).toBeDefined();

    expect(await revokeSyncSessionByRef(db, service.config, 'sess-a-0001', NOW)).toEqual({
      kind: 'done',
    });
    expect(readAuthSession(db)).toBeUndefined();
  });

  it('surfaces invalid-reference and revoked errors from revoke', async () => {
    const service = fakeService();
    const db = await signedIn({ ...SESSION, accessToken: SESSION_TOKEN, sessionId: 'sess-a-0001' });
    expect(await revokeSyncSessionByRef(db, service.config, 'bad ref', NOW)).toEqual({
      kind: 'error',
      message: 'That session reference is not valid.',
    });
    service.state.revokeResponse = () => json(403, { message: 'session revoked' });
    expect(await revokeSyncSessionByRef(db, service.config, 'sess-a-0001', NOW)).toEqual({
      kind: 'error',
      message: 'This sync session was revoked. Sign in again.',
    });
    expect(readAuthSession(db)).toBeUndefined();
  });

  it('surfaces a non-revocation revoke error without forgetting the session', async () => {
    const service = fakeService();
    service.state.revokeResponse = () => json(500, { message: 'boom' });
    const db = await signedIn({ ...SESSION, accessToken: SESSION_TOKEN, sessionId: 'sess-a-0001' });
    expect(await revokeSyncSessionByRef(db, service.config, 'sess-a-0001', NOW)).toEqual({
      kind: 'error',
      message: expect.stringContaining('HTTP 500'),
    });
    expect(readAuthSession(db)).toBeDefined();
  });

  it('renames a session, rejects a blank label and reports missing state', async () => {
    const service = fakeService();
    const db = await signedIn({ ...SESSION, accessToken: SESSION_TOKEN, sessionId: 'sess-a-0001' });
    expect(await renameSyncSession(db, service.config, '   ', NOW)).toEqual({
      kind: 'error',
      message: 'Enter a name for this device.',
    });

    const { db: signedOut } = await createSqlJsHarness();
    expect(await renameSyncSession(signedOut, service.config, 'Desk', NOW)).toEqual({
      kind: 'error',
      message: 'Sign in first.',
    });

    // Auth survives the refresh, but the active sync session is gone.
    const serviceNoSync = fakeService();
    const { db: dbNoSync } = await createSqlJsHarness();
    writeAuthSession(
      dbNoSync,
      { ...SESSION, accessToken: SESSION_TOKEN, sessionId: 'sess-a-0001', expiresAt: NOW - 1 },
      NOW,
    );
    setSyncSession(dbNoSync, { accountId: ACCOUNT, deviceId: 'device', expectedGeneration: 0 });
    serviceNoSync.state.override = async (request) => {
      if (request.path === '/auth/v1/token') clearSyncSession(dbNoSync);
      return undefined;
    };
    expect(await renameSyncSession(dbNoSync, serviceNoSync.config, 'Desk', NOW)).toEqual({
      kind: 'error',
      message: 'Sign in first.',
    });

    expect(await renameSyncSession(db, service.config, '  My   Desk  ', NOW)).toEqual({
      kind: 'done',
    });
    const registration = service.requests
      .filter((request) => request.path === '/rest/v1/rpc/register_session')
      .at(-1);
    expect(registration?.body).toMatchObject({ p_label: 'My Desk' });
  });

  it('surfaces rename registration errors and forgets on revocation', async () => {
    const service = fakeService();
    service.state.registerResponse = () => json(500, { message: 'boom' });
    const db = await signedIn({ ...SESSION, accessToken: SESSION_TOKEN, sessionId: 'sess-a-0001' });
    expect(await renameSyncSession(db, service.config, 'Desk', NOW)).toEqual({
      kind: 'error',
      message: expect.stringContaining('HTTP 500'),
    });
    expect(readAuthSession(db)).toBeDefined();

    service.state.registerResponse = () => json(403, { message: 'session revoked' });
    expect(await renameSyncSession(db, service.config, 'Desk', NOW)).toEqual({
      kind: 'error',
      message: 'This sync session was revoked. Sign in again.',
    });
    expect(readAuthSession(db)).toBeUndefined();
  });

  it('restores after generation stop by accepting server generation and re-uploading', async () => {
    const service = fakeService();
    service.state.generation = 5;
    expect(await restoreSyncAfterGenerationStop(await signedIn(), null, NOW)).toEqual({
      kind: 'failed',
      message: 'Sync is not configured in this build.',
    });
    const { db: signedOut } = await createSqlJsHarness();
    expect(await restoreSyncAfterGenerationStop(signedOut, service.config, NOW)).toMatchObject({
      kind: 'signed-out',
      reason: 'signed-out',
    });

    const db = await signedIn();
    writeSyncState(db, ACCOUNT, { generation: 5 }, NOW);
    const restored = await restoreSyncAfterGenerationStop(db, service.config, NOW);
    expect(restored).toMatchObject({ kind: 'synced' });
    // The accepted generation moved with the server's, and upload was forced on.
    expect(getSyncSession(db)?.expectedGeneration).toBe(5);
    expect(readAuthSession(db)?.uploadLocalData).toBe(true);
  });

  it('normalizes SG009 storage-full failures without signing out or losing local outbox data', async () => {
    const service = fakeService();
    const db = await signedIn();
    // Queue one local edit so the pass actually invokes /rest/v1/rpc/push.
    enqueueRecordUpsert(db, 'categories', 'cat-1', { name: 'Shonen' }, NOW);
    service.state.override = async (request) => {
      if (request.path === '/rest/v1/rpc/push') {
        return json(400, {
          code: 'SG009',
          message: 'encrypted account storage limit exceeded',
          details: '33554432',
        });
      }
      return undefined;
    };

    const outcome = await runSyncPass(db, service.config, NOW);
    expect(outcome).toEqual({
      kind: 'failed',
      code: 'storage-full',
      message:
        'Your account cloud storage is full. Local reading and saving still work. Delete sync data or remove items to free space.',
    });
    // Session stays active and the local outbox row is preserved for later sync or deletion.
    expect(readAuthSession(db)).toBeDefined();
    expect(countPendingOutbox(db, ACCOUNT)).toBe(1);
  });
});

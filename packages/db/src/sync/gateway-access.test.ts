/**
 * The web gateway's token source (#504), run beside the database like every sync operation.
 * The stub stands in for Supabase's refresh endpoint and counts what reaches it.
 */
import { describe, expect, it } from 'vitest';
import { createSqlJsHarness } from '../testing/sqljs-harness.js';
import {
  initializeAuth,
  readAuthSession,
  writeAuthSession,
  type AuthSessionStore,
} from './account.js';
import type { SyncAuthSession } from './auth.js';
import {
  authConfig,
  freshAuthSession,
  readGatewaySession,
  resolveSyncServiceConfig,
  type GatewayAccessOutcome,
} from './gateway-access.js';
import { setSyncSession } from './local-state.js';
import { readGatewayAccess, runSyncPass, signOutSync } from './operations.js';

const ACCOUNT = '11111111-1111-4111-8111-111111111111';
const OTHER_ACCOUNT = '22222222-2222-4222-8222-222222222222';
const NOW = 1_700_000_000_000;

const SESSION: SyncAuthSession = {
  userId: ACCOUNT,
  email: 'a@example.test',
  accessToken: 'access-1',
  refreshToken: 'refresh-1',
  expiresAt: NOW + 3_600_000,
  uploadLocalData: true,
};

interface StubAuth {
  readonly fetchImpl: typeof fetch;
  readonly refreshBodies: unknown[];
}

function stubAuth(status = 200, onRefresh?: () => void): StubAuth {
  const refreshBodies: unknown[] = [];
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    if (url.pathname !== '/auth/v1/token') {
      return new Response(JSON.stringify({ message: 'unexpected' }), { status: 404 });
    }
    refreshBodies.push(JSON.parse(String(init?.body)));
    // Stands in for another tab (or a sync pass) writing between our request and reply.
    onRefresh?.();
    // Let concurrent callers pile up behind one in-flight refresh.
    await new Promise((resolve) => setTimeout(resolve, 10));
    if (status !== 200) return new Response('{}', { status });
    return new Response(
      JSON.stringify({
        access_token: `access-${refreshBodies.length + 1}`,
        refresh_token: `refresh-${refreshBodies.length + 1}`,
        expires_in: 3600,
        user: { id: ACCOUNT, email: 'a@example.test' },
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    );
  }) as typeof fetch;
  return { fetchImpl, refreshBodies };
}

function unreachableAuth(): StubAuth {
  const fetchImpl = (async () => {
    throw new TypeError('Failed to fetch');
  }) as typeof fetch;
  return { fetchImpl, refreshBodies: [] };
}

async function signedIn(session: SyncAuthSession = SESSION) {
  const { db } = await createSqlJsHarness();
  writeAuthSession(db, session, NOW);
  setSyncSession(db, { accountId: ACCOUNT, deviceId: 'device', expectedGeneration: 0 }, NOW);
  return db;
}

function service(auth: StubAuth) {
  return { url: 'http://sync.test', anonKey: 'anon', fetchImpl: auth.fetchImpl, now: () => NOW };
}

describe('readGatewayAccess', () => {
  it('serves a fresh token without calling the auth service', async () => {
    const auth = stubAuth();
    const db = await signedIn();

    const access = await readGatewayAccess(db, service(auth), NOW);

    expect(access).toEqual({ accessToken: 'access-1' });
    expect(auth.refreshBodies).toEqual([]);
  });

  it('refreshes an expiring token first and persists the rotated session beside the database', async () => {
    const auth = stubAuth();
    const db = await signedIn({ ...SESSION, expiresAt: NOW + 60_000 });

    const access = await readGatewayAccess(db, service(auth), NOW);

    expect(access).toEqual({ accessToken: 'access-2' });
    expect(auth.refreshBodies).toEqual([{ refresh_token: 'refresh-1' }]);
    expect(readAuthSession(db)).toMatchObject({
      accessToken: 'access-2',
      refreshToken: 'refresh-2',
      expiresAt: NOW + 3_600_000,
    });
  });

  it('shares one refresh between concurrent callers, so the refresh token is spent once', async () => {
    const auth = stubAuth();
    const db = await signedIn({ ...SESSION, expiresAt: NOW - 1 });

    const answers = await Promise.all([
      readGatewayAccess(db, service(auth), NOW),
      readGatewayAccess(db, service(auth), NOW),
      readGatewayAccess(db, service(auth), NOW),
    ]);

    expect(auth.refreshBodies).toHaveLength(1);
    expect(answers.map((answer) => answer?.accessToken)).toEqual([
      'access-2',
      'access-2',
      'access-2',
    ]);
    expect(readAuthSession(db)?.refreshToken).toBe('refresh-2');
  });

  it('answers null when signed out, without calling the auth service', async () => {
    const auth = stubAuth();
    const { db } = await createSqlJsHarness();

    expect(await readGatewayAccess(db, service(auth), NOW)).toBeNull();
    expect(auth.refreshBodies).toEqual([]);
  });

  it.each([401, 500])(
    'answers null when the refresh fails (%i) and keeps the user signed in',
    async (status) => {
      const auth = stubAuth(status);
      const db = await signedIn({ ...SESSION, expiresAt: NOW - 1 });

      expect(await readGatewayAccess(db, service(auth), NOW)).toBeNull();
      expect(auth.refreshBodies).toHaveLength(1);
      // The gateway path never signs out: the next sync pass owns that decision.
      expect(readAuthSession(db)).toMatchObject({ refreshToken: 'refresh-1' });
    },
  );

  it('does not restore a session signed out while a gateway refresh was in flight', async () => {
    const auth = stubAuth();
    const db = await signedIn({ ...SESSION, expiresAt: NOW - 1 });
    const pending = readGatewayAccess(db, service(auth), NOW);
    expect(auth.refreshBodies).toHaveLength(1);
    await signOutSync(db);

    expect(await pending).toBeNull();
    expect(readAuthSession(db)).toBeUndefined();
  });

  it('answers null when sync is unconfigured', async () => {
    const auth = stubAuth();
    const db = await signedIn();

    expect(await readGatewayAccess(db, null, NOW)).toBeNull();
    expect(auth.refreshBodies).toEqual([]);
  });
});

/** The session another tab persists while this tab's refresh is still in flight. */
function rotated(overrides: Partial<SyncAuthSession> = {}): SyncAuthSession {
  return {
    ...SESSION,
    accessToken: 'access-2',
    refreshToken: 'refresh-2',
    expiresAt: NOW + 3_600_000,
    ...overrides,
  };
}

describe('readGatewaySession (typed outcomes)', () => {
  it('returns the rotated session of the same account when another tab won the refresh', async () => {
    let rotate: (() => void) | undefined;
    const auth = stubAuth(400, () => rotate?.());
    const db = await signedIn({ ...SESSION, expiresAt: NOW - 1 });
    rotate = () => writeAuthSession(db, rotated(), NOW);

    // Our refresh spent refresh-1 after the other tab already had; the server refuses
    // it. The stored session is the rotated one, so its token is the answer.
    expect(await readGatewaySession(db, service(auth), NOW)).toEqual({
      kind: 'token',
      accessToken: 'access-2',
    });
    expect(readAuthSession(db)).toMatchObject({
      accessToken: 'access-2',
      refreshToken: 'refresh-2',
    });
  });

  it('never substitutes a different account that signed in mid-refresh', async () => {
    let rotate: (() => void) | undefined;
    const auth = stubAuth(400, () => rotate?.());
    const db = await signedIn({ ...SESSION, expiresAt: NOW - 1 });
    rotate = () =>
      writeAuthSession(db, rotated({ userId: OTHER_ACCOUNT, email: 'b@example.test' }), NOW);

    const outcome = await readGatewaySession(db, service(auth), NOW);

    expect(outcome).toMatchObject({ kind: 'unavailable' });
    expect(JSON.stringify(outcome)).not.toContain('access-2');
    // The other account's session is intact for its own later reads, untouched here.
    expect(readAuthSession(db)).toMatchObject({ userId: OTHER_ACCOUNT, refreshToken: 'refresh-2' });
  });

  it('reports a refused refresh as session-expired, not signed-out', async () => {
    const auth = stubAuth(400);
    const db = await signedIn({ ...SESSION, expiresAt: NOW - 1 });

    expect(await readGatewaySession(db, service(auth), NOW)).toEqual({
      kind: 'session-expired',
      message: 'Your sync session expired. Sign in again.',
    });
  });

  it('reports an unreachable refresh as retryable, never as signed-out', async () => {
    const db = await signedIn({ ...SESSION, expiresAt: NOW - 1 });

    expect(await readGatewaySession(db, service(unreachableAuth()), NOW)).toEqual({
      kind: 'unavailable',
      message: 'Could not reach the sync service. Check your connection.',
    });
  });

  it('reports a device with no session as signed-out', async () => {
    const { db } = await createSqlJsHarness();

    expect(await readGatewaySession(db, service(stubAuth()), NOW)).toEqual({
      kind: 'signed-out',
    });
  });

  it.each<[string, GatewayAccessOutcome]>([
    ['signed out', { kind: 'signed-out' }],
    ['expired', { kind: 'session-expired', message: 'Your sync session expired. Sign in again.' }],
    [
      'unavailable',
      { kind: 'unavailable', message: 'Could not reach the sync service. Check your connection.' },
    ],
  ])('never puts a token, code or email in the %s outcome', async (_name, expected) => {
    expect(JSON.stringify(expected)).not.toContain('refresh-');
    expect(JSON.stringify(expected)).not.toContain('access-');
    expect(JSON.stringify(expected)).not.toContain('@example.test');
  });
});

describe('runSyncPass session end', () => {
  it('reports a refused refresh as a typed session-expired end and signs out', async () => {
    const auth = stubAuth(400);
    const db = await signedIn({ ...SESSION, expiresAt: NOW - 1 });

    const outcome = await runSyncPass(db, service(auth), NOW);

    expect(outcome).toMatchObject({ kind: 'signed-out', reason: 'session-expired' });
    expect(readAuthSession(db)).toBeUndefined();
    expect(JSON.stringify(outcome)).not.toContain('refresh-1');
    expect(JSON.stringify(outcome)).not.toContain('@example.test');
  });

  it('keeps an unreachable refresh retryable and signed in', async () => {
    const db = await signedIn({ ...SESSION, expiresAt: NOW - 1 });

    const outcome = await runSyncPass(db, service(unreachableAuth()), NOW);

    expect(outcome.kind).toBe('failed');
    // A network failure is not a dead session: the next pass retries it.
    expect(readAuthSession(db)).toMatchObject({ refreshToken: 'refresh-1' });
  });

  it('reports a device that was never signed in as signed-out, not expired', async () => {
    const { db } = await createSqlJsHarness();

    expect(await runSyncPass(db, service(stubAuth()), NOW)).toMatchObject({
      kind: 'signed-out',
      reason: 'signed-out',
    });
  });
});

describe('service config resolution', () => {
  it('returns null unless both URL and anon key are present and http(s)', () => {
    expect(resolveSyncServiceConfig({})).toBeNull();
    expect(resolveSyncServiceConfig({ SUPABASE_URL: '  ' })).toBeNull();
    expect(resolveSyncServiceConfig({ SUPABASE_ANON_KEY: 'anon' })).toBeNull();
    expect(
      resolveSyncServiceConfig({ SUPABASE_URL: 'http://sync.test', SUPABASE_ANON_KEY: '' }),
    ).toBeNull();
    expect(
      resolveSyncServiceConfig({ SUPABASE_URL: 'ftp://sync.test', SUPABASE_ANON_KEY: 'anon' }),
    ).toBeNull();
    expect(
      resolveSyncServiceConfig({ SUPABASE_URL: 'http://sync.test', SUPABASE_ANON_KEY: 'anon' }),
    ).toEqual({
      url: 'http://sync.test',
      anonKey: 'anon',
    });
  });

  it('trims the pair and strips trailing slashes from the URL', () => {
    expect(
      resolveSyncServiceConfig({
        SUPABASE_URL: '  https://sync.example.test/base///  ',
        SUPABASE_ANON_KEY: '  anon-key  ',
      }),
    ).toEqual({ url: 'https://sync.example.test/base', anonKey: 'anon-key' });
  });

  it('copies fetchImpl and now only when provided to authConfig', () => {
    const fetchImpl = (async () => new Response('{}')) as unknown as typeof fetch;
    const now = () => 123;
    expect(authConfig({ url: 'http://sync.test', anonKey: 'anon', fetchImpl, now })).toEqual({
      url: 'http://sync.test',
      anonKey: 'anon',
      fetchImpl,
      now,
    });
    expect(authConfig({ url: 'http://sync.test', anonKey: 'anon' })).toEqual({
      url: 'http://sync.test',
      anonKey: 'anon',
    });
  });
});

describe('freshAuthSession through a session store', () => {
  function store(overrides: Partial<AuthSessionStore>): AuthSessionStore {
    return {
      kind: 'browser',
      read: async () => 'refresh-1',
      save: async () => true,
      clear: async () => {},
      ...overrides,
    };
  }

  it('uses store.refresh for a near-expiry token and persists the rotated session', async () => {
    const refresh = async () => ({
      ok: true as const,
      value: {
        ...SESSION,
        slot: 'slot-1',
        accessToken: 'store-access',
        refreshToken: 'store-refresh',
      },
    });
    const { db } = await createSqlJsHarness();
    await initializeAuth(db, store({ refresh }));
    const auth = { ...SESSION, slot: 'slot-1', expiresAt: NOW - 1 };
    writeAuthSession(db, auth, NOW);
    const saved: string[] = [];
    const withSave = store({
      refresh,
      save: async (_subject, id, refreshToken) => {
        saved.push(`${id}:${refreshToken}`);
        return true;
      },
    });
    await initializeAuth(db, withSave);
    // initializeAuth clears the live session when no active metadata exists; re-seed it.
    writeAuthSession(db, auth, NOW);
    setSyncSession(db, { accountId: ACCOUNT, deviceId: 'device', expectedGeneration: 0 }, NOW);

    expect(await readGatewayAccess(db, service(stubAuth()), NOW)).toEqual({
      accessToken: 'store-access',
    });
    expect(saved).toEqual(['slot-1:store-refresh']);
  });

  it('reports unreachable when a store refresh returns another account', async () => {
    const refresh = async () => ({
      ok: true as const,
      value: { ...SESSION, userId: OTHER_ACCOUNT, accessToken: 'other-access' },
    });
    const { db } = await createSqlJsHarness();
    await initializeAuth(db, store({ refresh }));
    writeAuthSession(db, { ...SESSION, slot: 'slot-1', expiresAt: NOW - 1 }, NOW);
    setSyncSession(db, { accountId: ACCOUNT, deviceId: 'device', expectedGeneration: 0 }, NOW);

    const outcome = await readGatewaySession(db, service(stubAuth()), NOW);

    expect(outcome).toMatchObject({ kind: 'unavailable' });
    expect(JSON.stringify(outcome)).not.toContain('other-access');
  });

  it('reports unreachable when the store refuses to save the rotated session', async () => {
    const refresh = async () => ({
      ok: true as const,
      value: {
        ...SESSION,
        slot: 'slot-1',
        accessToken: 'store-access',
        refreshToken: 'store-refresh',
      },
    });
    const { db } = await createSqlJsHarness();
    await initializeAuth(db, store({ refresh, save: async () => false }));
    writeAuthSession(db, { ...SESSION, slot: 'slot-1', expiresAt: NOW - 1 }, NOW);
    setSyncSession(db, { accountId: ACCOUNT, deviceId: 'device', expectedGeneration: 0 }, NOW);

    const outcome = await readGatewaySession(db, service(stubAuth()), NOW);

    expect(outcome).toMatchObject({ kind: 'unavailable' });
    expect(JSON.stringify(outcome)).not.toContain('store-access');
  });

  it('reports unreachable when the stored session object was replaced mid-refresh', async () => {
    const { db } = await createSqlJsHarness();
    const refresh = async () => {
      writeAuthSession(
        db,
        { ...SESSION, slot: 'slot-1', accessToken: 'other-access', refreshToken: 'refresh-2' },
        NOW,
      );
      return { ok: true as const, value: { ...SESSION, accessToken: 'store-access' } };
    };
    await initializeAuth(db, store({ refresh }));
    writeAuthSession(db, { ...SESSION, slot: 'slot-1', expiresAt: NOW - 1 }, NOW);
    setSyncSession(db, { accountId: ACCOUNT, deviceId: 'device', expectedGeneration: 0 }, NOW);

    const outcome = await readGatewaySession(db, service(stubAuth()), NOW);

    expect(outcome).toMatchObject({ kind: 'unavailable' });
    expect(readAuthSession(db)).toMatchObject({ accessToken: 'other-access' });
  });

  it('cleans up the in-flight entry only for the refresh that owns it', async () => {
    let releaseA: (() => void) | undefined;
    let releaseB: (() => void) | undefined;
    const calls: string[] = [];
    const fetchImpl = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body)) as { refresh_token?: string };
      calls.push(body.refresh_token ?? '');
      if (body.refresh_token === 'refresh-a') {
        await new Promise<void>((resolve) => {
          releaseA = resolve;
        });
        return new Response(
          JSON.stringify({
            access_token: 'access-a-new',
            refresh_token: 'refresh-a-new',
            expires_in: 3600,
            user: { id: ACCOUNT, email: 'a@example.test' },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      await new Promise<void>((resolve) => {
        releaseB = resolve;
      });
      return new Response(
        JSON.stringify({
          access_token: 'access-b-new',
          refresh_token: 'refresh-b-new',
          expires_in: 3600,
          user: { id: ACCOUNT, email: 'a@example.test' },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }) as typeof fetch;
    const { db } = await createSqlJsHarness();
    const authA = {
      ...SESSION,
      accessToken: 'access-a',
      refreshToken: 'refresh-a',
      expiresAt: NOW - 1,
    };
    const authB = {
      ...SESSION,
      accessToken: 'access-b',
      refreshToken: 'refresh-b',
      expiresAt: NOW - 1,
    };
    writeAuthSession(db, authA, NOW);
    const serviceB = {
      url: 'http://sync.test',
      anonKey: 'anon',
      fetchImpl,
      now: () => NOW,
    };

    const pendingA = freshAuthSession(db, serviceB, authA, NOW);
    await new Promise((resolve) => setTimeout(resolve, 0));
    writeAuthSession(db, authB, NOW);
    const pendingB = freshAuthSession(db, serviceB, authB, NOW);
    await new Promise((resolve) => setTimeout(resolve, 0));
    releaseA?.();
    const resultA = await pendingA;
    expect(resultA).toEqual({ ok: true, value: authB });
    releaseB?.();
    const resultB = await pendingB;
    expect(resultB).toMatchObject({ ok: true, value: { accessToken: 'access-b-new' } });
    expect(calls).toEqual(['refresh-a', 'refresh-b']);
  });

  it('reports session-expired when the refreshed token is already expired', async () => {
    const fetchImpl = (async () =>
      new Response(
        JSON.stringify({
          access_token: 'access-expired',
          refresh_token: 'refresh-expired',
          expires_in: 0,
          user: { id: ACCOUNT, email: 'a@example.test' },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      )) as typeof fetch;
    const db = await signedIn({ ...SESSION, expiresAt: NOW - 1 });
    const outcome = await readGatewaySession(
      db,
      { url: 'http://sync.test', anonKey: 'anon', fetchImpl, now: () => NOW },
      NOW,
    );
    expect(outcome).toEqual({
      kind: 'session-expired',
      message: 'Your sync session expired. Sign in again.',
    });
  });
});

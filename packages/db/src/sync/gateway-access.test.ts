/**
 * The web gateway's token source (#504), run beside the database like every sync operation.
 * The stub stands in for Supabase's refresh endpoint and counts what reaches it.
 */
import { describe, expect, it } from 'vitest';
import { createSqlJsHarness } from '../testing/sqljs-harness.js';
import { readAuthSession, writeAuthSession } from './account.js';
import type { SyncAuthSession } from './auth.js';
import { readGatewaySession, type GatewayAccessOutcome } from './gateway-access.js';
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

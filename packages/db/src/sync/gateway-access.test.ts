/**
 * The web gateway's token source (#504), run beside the database like every sync operation.
 * The stub stands in for Supabase's refresh endpoint and counts what reaches it.
 */
import { describe, expect, it } from 'vitest';
import { createSqlJsHarness } from '../testing/sqljs-harness.js';
import { readAuthSession, writeAuthSession } from './account.js';
import type { SyncAuthSession } from './auth.js';
import { setSyncSession } from './local-state.js';
import { readGatewayAccess, signOutSync } from './operations.js';

const ACCOUNT = '11111111-1111-4111-8111-111111111111';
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

function stubAuth(status = 200): StubAuth {
  const refreshBodies: unknown[] = [];
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    if (url.pathname !== '/auth/v1/token') {
      return new Response(JSON.stringify({ message: 'unexpected' }), { status: 404 });
    }
    refreshBodies.push(JSON.parse(String(init?.body)));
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
    signOutSync(db);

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

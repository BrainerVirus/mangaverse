import { describe, expect, it, vi } from 'vitest';
import { createSqlJsHarness } from '../testing/sqljs-harness.js';
import { readAuthSession, writeAuthSession } from './account.js';
import { fetchSourceCatalog } from './catalog.js';
import { setSyncSession } from './local-state.js';

const ACCOUNT = '11111111-1111-4111-8111-111111111111';
const NOW = 1_700_000_000_000;

const segment = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');
const TOKEN = `${segment({ alg: 'ES256' })}.${segment({ sub: ACCOUNT, session_id: 'sess-a-0001' })}.sig`;

function service(answer: () => Response | Promise<Response>) {
  const requests: { path: string; token: string | null; body: unknown; signal: unknown }[] = [];
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    requests.push({
      path: new URL(String(input)).pathname,
      token: new Headers(init?.headers).get('Authorization'),
      body: JSON.parse(String(init?.body)),
      signal: init?.signal,
    });
    return answer();
  }) as typeof fetch;
  return {
    requests,
    config: { url: 'http://sync.test', anonKey: 'anon', fetchImpl, now: () => NOW },
  };
}

const json = (status: number, body: unknown) => () =>
  new Response(JSON.stringify(body), { status });

async function signedIn(expiresAt = NOW + 3_600_000) {
  const { db } = await createSqlJsHarness();
  writeAuthSession(
    db,
    {
      userId: ACCOUNT,
      email: 'a@example.test',
      accessToken: TOKEN,
      refreshToken: 'refresh-1',
      sessionId: 'sess-a-0001',
      expiresAt,
      uploadLocalData: true,
    },
    NOW,
  );
  setSyncSession(db, { accountId: ACCOUNT, deviceId: 'device', expectedGeneration: 0 }, NOW);
  return db;
}

describe('fetchSourceCatalog', () => {
  it('asks for the channel with the account token and returns the exact envelope', async () => {
    const envelope = '{"b":1, "a":"é"}';
    const { config, requests } = service(
      json(200, { status: 'current', revision: 7, published_at: '2027-01-01', envelope }),
    );
    expect(await fetchSourceCatalog(await signedIn(), config, { channel: 'nightly' }, NOW)).toEqual(
      {
        kind: 'current',
        revision: 7,
        envelope,
      },
    );
    expect(requests).toEqual([
      {
        path: '/rest/v1/rpc/get_catalog',
        token: `Bearer ${TOKEN}`,
        body: { p_channel: 'nightly', p_known_revision: null },
        signal: expect.any(AbortSignal),
      },
    ]);
  });

  it('sends the known revision and reports unchanged and empty answers', async () => {
    const db = await signedIn();
    const unchanged = service(json(200, { status: 'unchanged', revision: 7 }));
    expect(
      await fetchSourceCatalog(db, unchanged.config, { channel: 'stable', knownRevision: 7 }, NOW),
    ).toEqual({
      kind: 'unchanged',
      revision: 7,
    });
    expect(unchanged.requests[0]?.body).toEqual({ p_channel: 'stable', p_known_revision: 7 });

    const empty = service(json(200, { status: 'empty' }));
    expect(await fetchSourceCatalog(db, empty.config, { channel: 'stable' }, NOW)).toEqual({
      kind: 'empty',
    });
  });

  it('makes no request without a session or a configured service', async () => {
    const { config, requests } = service(json(200, { status: 'empty' }));
    const { db } = await createSqlJsHarness();
    expect(await fetchSourceCatalog(db, config, { channel: 'stable' })).toEqual({
      kind: 'signed-out',
    });
    expect(await fetchSourceCatalog(await signedIn(), null, { channel: 'stable' })).toMatchObject({
      kind: 'failed',
    });
    expect(requests).toEqual([]);
  });

  it('reports an ended session and leaves signing out to the next sync pass', async () => {
    const revoked = service(json(403, { code: '42501', message: 'session revoked' }));
    const db = await signedIn();
    expect(await fetchSourceCatalog(db, revoked.config, { channel: 'stable' }, NOW)).toEqual({
      kind: 'signed-out',
    });
    expect(readAuthSession(db)).toBeDefined();

    const refused = service(json(401, {}));
    const expired = await signedIn(NOW - 1);
    expect(
      await fetchSourceCatalog(
        expired,
        refused.config,
        { channel: 'stable', refreshToken: true },
        NOW,
      ),
    ).toEqual({
      kind: 'signed-out',
    });
    expect(readAuthSession(expired)).toBeDefined();
  });

  it('spends no token refresh unless the reader asked for the request', async () => {
    const { config, requests } = service(json(401, {}));
    const db = await signedIn(NOW + 60_000);
    expect(await fetchSourceCatalog(db, config, { channel: 'stable' }, NOW)).toMatchObject({
      kind: 'failed',
    });
    expect(requests).toEqual([]);

    await fetchSourceCatalog(db, config, { channel: 'stable', refreshToken: true }, NOW);
    expect(requests.map((request) => request.path)).toEqual(['/auth/v1/token']);
  });

  it.each([
    ['a rate limit', json(429, { message: 'slow down' })],
    ['a server without the function', json(404, { code: 'PGRST202' })],
    ['a lost connection', () => Promise.reject(new TypeError('Failed to fetch'))],
    ['a body that is not JSON', () => new Response('<html>')],
    ['an unknown status', json(200, { status: 'later' })],
    ['a missing envelope', json(200, { status: 'current', revision: 7 })],
    ['a revision that is not a number', json(200, { status: 'unchanged', revision: '7' })],
  ])('answers failed, without throwing or leaking the token, for %s', async (_name, answer) => {
    const db = await signedIn();
    const result = await fetchSourceCatalog(db, service(answer).config, { channel: 'stable' }, NOW);
    expect(result.kind).toBe('failed');
    expect(JSON.stringify(result)).not.toContain(TOKEN);
    expect(readAuthSession(db)).toBeDefined();
  });

  it('answers within one time limit, a slow token refresh included', async () => {
    const limit = new AbortController();
    const timeout = vi.spyOn(AbortSignal, 'timeout').mockReturnValue(limit.signal);
    const never = service(() => new Promise<Response>(() => undefined));
    const pending = fetchSourceCatalog(
      await signedIn(NOW - 1),
      never.config,
      { channel: 'stable', refreshToken: true },
      NOW,
    );
    await vi.waitFor(() => expect(never.requests).toHaveLength(1));
    limit.abort();
    expect(await pending).toMatchObject({ kind: 'failed' });
    // The host gives up after 30 s.
    expect(timeout.mock.calls.every(([ms]) => ms < 30_000)).toBe(true);
    timeout.mockRestore();
  });
});

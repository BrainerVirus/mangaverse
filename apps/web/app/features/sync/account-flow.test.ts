// @vitest-environment node
import { describe, expect, it } from 'vitest';
import {
  addLibraryEntry,
  createMangaIdentityWithInitialMapping,
  createSqlJsHarness,
} from '@/data/testing';
import {
  countPendingOutbox,
  currentSyncSession,
  enqueueRecordUpsert,
  readAuthSession,
  readKnownAccount,
  setSyncSession,
  summarizeLocalSyncData,
  writeAuthSession,
  writeKnownAccount,
} from '@/data/sync-repository';
import { resolveSyncConfig } from './config.js';
import {
  cancelSignIn,
  completeSignIn,
  deleteMySyncData,
  removeLocalSyncData,
  requestSignInCode,
  runSyncNow,
  signOut,
  startSignIn,
  uploadAfterGenerationStop,
} from './actions.js';
import { loadSyncOverview } from './status.js';

const CONFIG = { url: 'http://sync.test', anonKey: 'anon' };
const USER_A = '11111111-1111-4111-8111-111111111111';
const USER_B = '22222222-2222-4222-8222-222222222222';
const NOW = 2_000_000;

interface Call {
  readonly url: string;
  readonly method: string;
  readonly body: unknown;
  readonly authorization: string | null;
}

/** A fake Supabase covering auth + the sync RPCs, accepting every push. */
function fakeSupabase(options?: {
  readonly pushStatus?: number;
  /** Answers only the first push with this status, then accepts. */
  readonly firstPushStatus?: number;
  readonly refreshStatus?: number;
  readonly generation?: number;
}): {
  fetchImpl: typeof fetch;
  calls: Call[];
} {
  const calls: Call[] = [];
  let seq = 0;
  let generation = options?.generation ?? 0;
  let pushes = 0;

  const json = (status: number, body: unknown) =>
    new Response(JSON.stringify(body), {
      status,
      headers: { 'Content-Type': 'application/json' },
    });

  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method ?? 'GET';
    const headers = new Headers(init?.headers as HeadersInit | undefined);
    const body = init?.body === undefined ? undefined : JSON.parse(String(init.body));
    calls.push({ url, method, body, authorization: headers.get('Authorization') });

    if (url.includes('/auth/v1/otp')) {
      // Neutral for every address, like GoTrue with create_user: false.
      return json(200, {});
    }
    if (url.includes('/auth/v1/verify')) {
      return json(200, {
        access_token: 'access-token',
        refresh_token: 'refresh-token',
        expires_in: 3600,
        user: { id: body.email === 'b@test' ? USER_B : USER_A },
      });
    }
    if (url.includes('/auth/v1/token')) {
      if (options?.refreshStatus !== undefined) {
        return json(options.refreshStatus, { error_code: 'refresh_token_not_found' });
      }
      return json(200, {
        access_token: 'refreshed-access-token',
        refresh_token: 'refresh-token',
        expires_in: 3600,
        user: { id: USER_A },
      });
    }
    if (url.includes('/rest/v1/accounts?select=generation')) {
      return json(200, [{ generation }]);
    }
    if (url.includes('/rpc/push')) {
      pushes += 1;
      if (options?.pushStatus !== undefined) return json(options.pushStatus, { message: 'nope' });
      if (pushes === 1 && options?.firstPushStatus !== undefined) {
        return json(options.firstPushStatus, { message: 'JWT expired' });
      }
      const accepted: unknown[] = [];
      for (const item of body.p_records as Record<string, unknown>[]) {
        if (typeof item.fields === 'object' && item.fields !== null) {
          for (const [field, value] of Object.entries(
            item.fields as Record<string, { hlc: string }>,
          )) {
            seq += 1;
            accepted.push({
              collection: item.collection,
              record_key: item.record_key,
              field,
              hlc: value.hlc,
              server_seq: seq,
            });
          }
          continue;
        }
        seq += 1;
        accepted.push({
          collection: item.collection,
          record_key: item.record_key,
          hlc: item.hlc,
          server_seq: seq,
        });
      }
      return json(200, { accepted, rejected: [], server_time: new Date(NOW).toISOString() });
    }
    if (url.includes('/rpc/pull')) {
      return json(200, { cursor: 0, has_more: false, records: [], setting_fields: [] });
    }
    if (url.includes('/rpc/delete_my_data')) {
      generation += 1;
      return json(200, { generation });
    }
    return json(404, { message: `unexpected ${url}` });
  }) as typeof fetch;

  return { fetchImpl, calls };
}

async function seedLibrary() {
  const harness = await createSqlJsHarness();
  const created = await createMangaIdentityWithInitialMapping(harness.db, {
    canonicalTitle: 'Sign-in Title',
    status: 'ongoing',
    contentRating: 'safe',
    providerId: 'mangadex',
    providerMangaId: 'sign-in-remote',
  });
  if (!created.ok) throw new Error('seed failed');
  await addLibraryEntry(harness.db, { mangaId: created.value.mangaId, status: 'reading' });
  return harness;
}

async function readySignIn(authUser = 'a@test') {
  const harness = await seedLibrary();
  const { fetchImpl } = fakeSupabase();
  const result = await startSignIn(
    harness.db,
    { ...CONFIG, fetchImpl },
    {
      email: authUser,
      code: 'invite-code',
    },
  );
  if (result.kind !== 'ready') throw new Error(result.message);
  return { harness, result, fetchImpl };
}

describe('resolveSyncConfig', () => {
  it('is null without a URL or key, and for a non-http URL', () => {
    expect(resolveSyncConfig({})).toBeNull();
    expect(resolveSyncConfig({ SUPABASE_URL: 'http://sync.test' })).toBeNull();
    expect(
      resolveSyncConfig({ SUPABASE_URL: 'ftp://sync.test', SUPABASE_ANON_KEY: 'k' }),
    ).toBeNull();
  });

  it('normalizes a trailing slash', () => {
    expect(
      resolveSyncConfig({ SUPABASE_URL: 'https://x.supabase.co/', SUPABASE_ANON_KEY: 'k' }),
    ).toEqual({ url: 'https://x.supabase.co', anonKey: 'k' });
  });
});

describe('code request', () => {
  it('answers neutrally and persists no session before the code is verified', async () => {
    const harness = await createSqlJsHarness();
    const { fetchImpl, calls } = fakeSupabase();

    const requested = await requestSignInCode(harness.db, { ...CONFIG, fetchImpl }, 'unknown@test');

    expect(requested).toEqual({ kind: 'sent' });
    expect(calls[0]?.url).toContain('/auth/v1/otp');
    expect(calls[0]?.body).toEqual({ email: 'unknown@test', create_user: false });
    expect(readAuthSession(harness.db)).toBeUndefined();
    expect(currentSyncSession(harness.db)).toBeUndefined();
  });
});

describe('first sign-in preview', () => {
  it('cannot approve a replacement with stale consent or upload after cancellation', async () => {
    const { harness, result } = await readySignIn();
    const { fetchImpl, calls } = fakeSupabase();
    const config = { ...CONFIG, fetchImpl };
    const next = await startSignIn(harness.db, config, { email: 'b@test', code: 'invite-code' });
    if (next.kind !== 'ready') throw new Error(next.message);
    expect((await completeSignIn(harness.db, config, result.pending, 'upload')).kind).toBe('error');
    await cancelSignIn(harness.db, next.pending);
    expect((await completeSignIn(harness.db, config, next.pending, 'upload')).kind).toBe('error');
    expect(readAuthSession(harness.db)).toBeUndefined();
    expect(calls.some(({ url }) => url.endsWith('/rpc/push'))).toBe(false);
  });

  it('counts the local rows before anything uploads', async () => {
    const { harness, result } = await readySignIn();
    expect(result.kind).toBe('ready');
    if (result.kind !== 'ready') return;
    expect(result.pending.mode).toBe('first');
    expect(result.pending.counts.identities).toBe(1);
    expect(result.pending.counts.libraryEntries).toBe(1);
    // Nothing has been enqueued or persisted by merely authenticating.
    expect(readAuthSession(harness.db)).toBeUndefined();
    expect(currentSyncSession(harness.db)).toBeUndefined();
    expect(countPendingOutbox(harness.db, USER_A)).toBe(0);
  });

  it('uploads only after the user chooses upload', async () => {
    const { harness, result } = await readySignIn();
    const { fetchImpl } = fakeSupabase();
    if (result.kind !== 'ready') return;

    const completed = await completeSignIn(
      harness.db,
      { ...CONFIG, fetchImpl },
      result.pending,
      'upload',
      NOW,
    );

    expect(completed.kind).toBe('signed-in');
    expect(readAuthSession(harness.db)?.uploadLocalData).toBe(true);
    expect(currentSyncSession(harness.db)?.accountId).toBe(USER_A);
    expect(countPendingOutbox(harness.db, USER_A)).toBe(0);
    const overview = await loadSyncOverview(harness.db, true);
    expect(overview.signedIn).toBe(true);
    // The account-scoped hand-off needs the account the local session belongs to.
    expect(overview.accountId).toBe(USER_A);
    expect(overview.email).toBe('a@test');
    expect(overview.pending).toBe(0);
    expect(overview.lastSyncedAt).not.toBeNull();
  });

  it('keep-local stores the session without enqueuing local rows', async () => {
    const { harness, result } = await readySignIn();
    const { fetchImpl } = fakeSupabase();
    if (result.kind !== 'ready') return;

    const completed = await completeSignIn(
      harness.db,
      { ...CONFIG, fetchImpl },
      result.pending,
      'keep',
      NOW,
    );

    expect(completed.kind).toBe('signed-in');
    expect(readAuthSession(harness.db)?.uploadLocalData).toBe(false);
    expect(countPendingOutbox(harness.db, USER_A)).toBe(0);
    expect((await loadSyncOverview(harness.db, true)).uploadLocalData).toBe(false);
  });
});

describe('second account on the same device', () => {
  it('asks instead of uploading, and can clear the previous account rows', async () => {
    const harness = await seedLibrary();
    writeKnownAccount(harness.db, {
      accountId: USER_A,
      email: 'a@test',
      deviceId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    });
    // A releases nothing to the outbox; its bookkeeping predates this sign-in.
    const { fetchImpl } = fakeSupabase();
    const started = await startSignIn(
      harness.db,
      { ...CONFIG, fetchImpl },
      { email: 'b@test', code: 'invite-code' },
    );
    expect(started.kind).toBe('ready');
    if (started.kind !== 'ready') return;
    expect(started.pending.mode).toBe('second-account');
    expect(started.pending.previousEmail).toBe('a@test');
    expect(started.pending.previousAccountId).toBe(USER_A);

    const completed = await completeSignIn(
      harness.db,
      { ...CONFIG, fetchImpl },
      started.pending,
      'remove-previous',
      NOW,
    );
    expect(completed.kind).toBe('signed-in');
    expect(readKnownAccount(harness.db)?.accountId).toBe(USER_B);
    expect(currentSyncSession(harness.db)?.accountId).toBe(USER_B);
    // The library itself is device data and stays.
    expect(summarizeLocalSyncData(harness.db).libraryEntries).toBe(1);
  });
});

describe('sign-out and local removal', () => {
  it('sign-out keeps the library and the held outbox', async () => {
    const { harness, result } = await readySignIn();
    const { fetchImpl } = fakeSupabase();
    if (result.kind !== 'ready') return;
    await completeSignIn(harness.db, { ...CONFIG, fetchImpl }, result.pending, 'keep', NOW);

    // A later change is held in the account outbox.
    enqueueRecordUpsert(harness.db, 'categories', 'cat-held', { id: 'cat-held' }, NOW);
    expect(countPendingOutbox(harness.db, USER_A)).toBe(1);

    signOut(harness.db);

    expect(readAuthSession(harness.db)).toBeUndefined();
    expect(currentSyncSession(harness.db)).toBeUndefined();
    expect((await loadSyncOverview(harness.db, true)).signedIn).toBe(false);
    expect((await loadSyncOverview(harness.db, true)).accountId).toBeNull();
    expect(summarizeLocalSyncData(harness.db).libraryEntries).toBe(1);
    expect(countPendingOutbox(harness.db, USER_A)).toBe(1);
  });

  it('remove-local-data clears only this account rows', async () => {
    const { harness, result } = await readySignIn();
    const { fetchImpl } = fakeSupabase();
    if (result.kind !== 'ready') return;
    await completeSignIn(harness.db, { ...CONFIG, fetchImpl }, result.pending, 'keep', NOW);
    enqueueRecordUpsert(harness.db, 'categories', 'cat-held', { id: 'cat-held' }, NOW);

    removeLocalSyncData(harness.db);

    expect(countPendingOutbox(harness.db, USER_A)).toBe(0);
    expect(readAuthSession(harness.db)).toBeUndefined();
    expect(summarizeLocalSyncData(harness.db).libraryEntries).toBe(1);
  });
});

describe('sync outcomes', () => {
  it('sends a token and records the last sync time', async () => {
    const harness = await seedLibrary();
    const { fetchImpl, calls } = fakeSupabase();
    writeSignInState(harness.db);
    const outcome = await runSyncNow(harness.db, { ...CONFIG, fetchImpl }, NOW);
    expect(outcome.kind).toBe('synced');
    expect(calls.some((call) => call.url.includes('/rpc/pull'))).toBe(true);
    expect((await loadSyncOverview(harness.db, true)).lastSyncedAt).not.toBeNull();
  });

  it('signs out on a 401 when the refresh token is gone too, and keeps local data', async () => {
    const harness = await seedLibrary();
    const { fetchImpl } = fakeSupabase({ pushStatus: 401, refreshStatus: 400 });
    writeSignInState(harness.db, { outbox: true });
    const outcome = await runSyncNow(harness.db, { ...CONFIG, fetchImpl }, NOW);
    expect(outcome.kind).toBe('signed-out');
    expect(readAuthSession(harness.db)).toBeUndefined();
    expect(summarizeLocalSyncData(harness.db).libraryEntries).toBe(1);
    expect(countPendingOutbox(harness.db, USER_A)).toBe(1);
  });

  it('a 401 mid-pass refreshes and retries instead of signing out (#500)', async () => {
    // The access token can expire during a long pass (ensureFresh only refreshes inside
    // two minutes of expiry). Signing out would force an emailed code, and the hosted
    // project sends two emails an hour for everyone.
    const harness = await seedLibrary();
    const { fetchImpl, calls } = fakeSupabase({ firstPushStatus: 401 });
    writeSignInState(harness.db, { outbox: true });
    const outcome = await runSyncNow(harness.db, { ...CONFIG, fetchImpl, now: () => NOW }, NOW);
    expect(outcome.kind).toBe('synced');
    expect(readAuthSession(harness.db)?.accessToken).toBe('refreshed-access-token');
    expect(countPendingOutbox(harness.db, USER_A)).toBe(0);
    const pushes = calls.filter((call) => call.url.includes('/rpc/push'));
    expect(pushes.at(-1)?.authorization).toBe('Bearer refreshed-access-token');
  });

  it('signs out when the server still refuses a freshly refreshed token', async () => {
    const harness = await seedLibrary();
    const { fetchImpl, calls } = fakeSupabase({ pushStatus: 401 });
    writeSignInState(harness.db, { outbox: true });
    const outcome = await runSyncNow(harness.db, { ...CONFIG, fetchImpl, now: () => NOW }, NOW);
    expect(outcome.kind).toBe('signed-out');
    expect(calls.filter((call) => call.url.includes('/auth/v1/token'))).toHaveLength(1);
    expect(countPendingOutbox(harness.db, USER_A)).toBe(1);
  });

  it('delete-my-data refreshes once on a 401 instead of signing out', async () => {
    const harness = await seedLibrary();
    const base = fakeSupabase();
    let deletes = 0;
    const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input).includes('/rpc/delete_my_data') && deletes++ === 0) {
        return new Response(JSON.stringify({ message: 'JWT expired' }), { status: 401 });
      }
      return base.fetchImpl(input, init);
    }) as typeof fetch;
    writeSignInState(harness.db, { outbox: true });
    const result = await deleteMySyncData(
      harness.db,
      { ...CONFIG, fetchImpl, now: () => NOW },
      NOW,
    );
    expect(result.kind).toBe('deleted');
    expect(readAuthSession(harness.db)?.accessToken).toBe('refreshed-access-token');
  });

  it('delete-my-data keeps the rotated refresh token it obtained (#500)', async () => {
    // Refresh tokens rotate: dropping the new one leaves a spent token that, replayed
    // after the 10 s reuse window, makes GoTrue revoke the whole session.
    const harness = await seedLibrary();
    const { fetchImpl } = fakeSupabase();
    writeSignInState(harness.db, { outbox: true, expiresAt: NOW + 60_000 });
    const result = await deleteMySyncData(
      harness.db,
      { ...CONFIG, fetchImpl, now: () => NOW },
      NOW,
    );
    expect(result.kind).toBe('deleted');
    expect(readAuthSession(harness.db)?.refreshToken).toBe('refresh-token');
  });

  it('stops on a newer generation and reports it', async () => {
    const harness = await seedLibrary();
    const { fetchImpl } = fakeSupabase({ generation: 3 });
    writeSignInState(harness.db, { outbox: true });
    const outcome = await runSyncNow(harness.db, { ...CONFIG, fetchImpl }, NOW);
    expect(outcome.kind).toBe('stopped');
    if (outcome.kind !== 'stopped') return;
    expect(outcome.reason).toBe('generation-mismatch');
    expect((await loadSyncOverview(harness.db, true)).generationStopped).toBe(true);
  });

  it('upload-after-generation-stop is an explicit restore and clears the stop', async () => {
    const harness = await seedLibrary();
    const { fetchImpl } = fakeSupabase({ generation: 3 });
    writeSignInState(harness.db, { outbox: true });
    expect((await runSyncNow(harness.db, { ...CONFIG, fetchImpl }, NOW)).kind).toBe('stopped');

    const restored = await uploadAfterGenerationStop(harness.db, { ...CONFIG, fetchImpl }, NOW);
    expect(restored.kind).toBe('synced');
    expect(readAuthSession(harness.db)?.uploadLocalData).toBe(true);
    expect(countPendingOutbox(harness.db, USER_A)).toBe(0);
    expect((await loadSyncOverview(harness.db, true)).generationStopped).toBe(false);
  });

  it('delete-my-data clears the outbox and accepts the new generation', async () => {
    const harness = await seedLibrary();
    const { fetchImpl } = fakeSupabase();
    writeSignInState(harness.db, { outbox: true });
    const result = await deleteMySyncData(harness.db, { ...CONFIG, fetchImpl }, NOW);
    expect(result.kind).toBe('deleted');
    if (result.kind !== 'deleted') return;
    expect(result.generation).toBeGreaterThan(0);
    expect(countPendingOutbox(harness.db, USER_A)).toBe(0);
    const overview = await loadSyncOverview(harness.db, true);
    expect(overview.generationStopped).toBe(false);
  });
});

// Local helpers that write the same rows completeSignIn would, without a network round trip.
function writeSignInState(
  db: Parameters<typeof readAuthSession>[0],
  options?: { outbox?: boolean; expiresAt?: number },
) {
  writeAuthSession(
    db,
    {
      userId: USER_A,
      email: 'a@test',
      accessToken: 'access',
      refreshToken: 'refresh',
      expiresAt: options?.expiresAt ?? 9_000_000,
      uploadLocalData: true,
    },
    NOW,
  );
  setSyncSession(
    db,
    { accountId: USER_A, deviceId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', expectedGeneration: 0 },
    NOW,
  );
  if (options?.outbox === true) {
    enqueueRecordUpsert(db, 'categories', 'cat-1', { id: 'cat-1' }, NOW);
  }
}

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
import { fetchOnboardingState } from '../onboarding/fetch-onboarding-state.js';
import { saveOnboardingState } from '../onboarding/save-onboarding-state.js';
import { completeOnboarding, getDefaultOnboardingState } from '../onboarding/onboarding-state.js';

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
  /** Give each verified user distinct tokens so the fake remote keeps per-account state. */
  readonly splitUsers?: boolean;
}): {
  fetchImpl: typeof fetch;
  calls: Call[];
} {
  const calls: Call[] = [];
  let seq = 0;
  let generation = options?.generation ?? 0;
  let pushes = 0;
  const splitUsers = options?.splitUsers === true;
  const completions = new Map<string, unknown>();
  const userOf = (authorization: string | null): string => {
    if (!splitUsers) return 'default';
    return authorization?.includes(USER_B) === true ? USER_B : USER_A;
  };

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
      const userId = body.email === 'b@test' ? USER_B : USER_A;
      return json(200, {
        access_token: splitUsers ? `access-${userId}` : 'access-token',
        refresh_token: splitUsers ? `refresh-${userId}` : 'refresh-token',
        expires_in: 3600,
        user: { id: userId },
      });
    }
    if (url.includes('/auth/v1/token')) {
      if (options?.refreshStatus !== undefined) {
        return json(options.refreshStatus, { error_code: 'refresh_token_not_found' });
      }
      const refreshedUser = String((body as { refresh_token?: unknown })?.refresh_token ?? '');
      const userId = splitUsers && refreshedUser.includes(USER_B) ? USER_B : USER_A;
      return json(200, {
        access_token: splitUsers ? `access-${userId}` : 'refreshed-access-token',
        refresh_token: splitUsers ? `refresh-${userId}` : 'refresh-token',
        expires_in: 3600,
        user: { id: userId },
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
      const pushingUser = userOf(headers.get('Authorization'));
      for (const item of body.p_records as Record<string, unknown>[]) {
        if (typeof item.fields === 'object' && item.fields !== null) {
          for (const [field, value] of Object.entries(
            item.fields as Record<string, { hlc: string }>,
          )) {
            seq += 1;
            if (field === 'onboardingCompleted') {
              completions.set(pushingUser, {
                collection: item.collection,
                record_key: item.record_key,
                field,
                ...value,
                server_seq: seq,
              });
            }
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
      const completion = completions.get(userOf(headers.get('Authorization')));
      return json(200, {
        cursor: seq,
        has_more: false,
        records: [],
        setting_fields: completion ? [completion] : [],
      });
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

describe('account onboarding', () => {
  type HarnessDb = Awaited<ReturnType<typeof createSqlJsHarness>>['db'];
  async function login(
    config: typeof CONFIG & { fetchImpl: typeof fetch },
    options?: { readonly db?: HarnessDb; readonly email?: string },
  ) {
    const db = options?.db ?? (await createSqlJsHarness()).db;
    const start = await startSignIn(db, config, {
      email: options?.email ?? 'a@test',
      code: 'invite-code',
    });
    if (start.kind !== 'ready') throw new Error(start.message);
    await completeSignIn(db, config, start.pending, 'keep', NOW);
    return db;
  }

  it('restores completion on a fresh browser after an offline finish retries', async () => {
    const { fetchImpl, calls } = fakeSupabase();
    const config = { ...CONFIG, fetchImpl };
    const db = await login(config);
    expect(await fetchOnboardingState(db)).toEqual(getDefaultOnboardingState());
    await saveOnboardingState(db, completeOnboarding(getDefaultOnboardingState()));
    const offline = fakeSupabase({ pushStatus: 503 });
    await runSyncNow(db, { ...CONFIG, fetchImpl: offline.fetchImpl }, NOW);
    expect((await fetchOnboardingState(db)).status).toBe('completed');
    expect(countPendingOutbox(db, USER_A)).toBe(1);
    await runSyncNow(db, config, NOW);
    expect(calls.find((call) => call.url.endsWith('/push'))?.body).toMatchObject({
      p_records: [{ collection: 'app_settings', fields: { onboardingCompleted: { value: true } } }],
    });
    const other = await login(config);
    expect((await fetchOnboardingState(other)).status).toBe('completed');
    expect(countPendingOutbox(other, USER_A)).toBe(0);
  });

  it('transfers a guest completion to the account on the first keep-local sign-in', async () => {
    const { fetchImpl, calls } = fakeSupabase();
    const config = { ...CONFIG, fetchImpl };
    const { db } = await createSqlJsHarness();
    // Guest finishes before signing in: no account and no outbox yet.
    await saveOnboardingState(db, completeOnboarding(getDefaultOnboardingState()));
    expect((await fetchOnboardingState(db)).status).toBe('completed');

    await login(config, { db });

    expect((await fetchOnboardingState(db)).status).toBe('completed');
    expect(countPendingOutbox(db, USER_A)).toBe(0);
    const pushes = calls.filter((call) => call.url.endsWith('/push'));
    expect(pushes.at(-1)?.body).toMatchObject({
      p_records: [
        {
          collection: 'app_settings',
          record_key: `onboarding:${USER_A}`,
          fields: { onboardingCompleted: { value: true } },
        },
      ],
    });
    const other = await login(config);
    expect((await fetchOnboardingState(other)).status).toBe('completed');
  });

  it('keeps per-account completion across a switch and restores it on an account change', async () => {
    const { fetchImpl } = fakeSupabase({ splitUsers: true });
    const config = { ...CONFIG, fetchImpl };
    const db = await login(config, { email: 'a@test' });
    await saveOnboardingState(db, completeOnboarding(getDefaultOnboardingState()));
    await runSyncNow(db, config, NOW);
    await signOut(db);

    // Account B on the same device does not inherit A's local or remote completion.
    await login(config, { db, email: 'b@test' });
    expect(await fetchOnboardingState(db)).toEqual(getDefaultOnboardingState());
    await saveOnboardingState(db, completeOnboarding(getDefaultOnboardingState()));
    await runSyncNow(db, config, NOW);
    await signOut(db);

    // A returns and keeps its own completion; each account's completion lives remotely
    // for a fresh browser as well.
    await login(config, { db, email: 'a@test' });
    expect((await fetchOnboardingState(db)).status).toBe('completed');
    await signOut(db);

    const freshA = await login(config, { email: 'a@test' });
    expect((await fetchOnboardingState(freshA)).status).toBe('completed');
    const freshB = await login(config, { email: 'b@test' });
    expect((await fetchOnboardingState(freshB)).status).toBe('completed');
  });
});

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

describe('account bookkeeping isolation', () => {
  function seedAccountAState(harness: Awaited<ReturnType<typeof seedLibrary>>) {
    harness.raw.run(
      `INSERT INTO app_settings (key, value_json, updated_at)
       VALUES ('extensions.catalog.trust-state', '{"revisions":{"p/d":1}}', '')`,
    );
    harness.raw.run(
      `INSERT INTO sync_outbox
         (id, account_id, collection, record_key, field, hlc, device_id, op, payload_json, created_at)
       VALUES ('a-outbox', ?, 'categories', 'cat-a', '', '0000017000000000-000000', 'dev-a',
         'upsert', '{"id":"cat-a","name":"A"}', '2026-01-01T00:00:00.000Z')`,
      [USER_A],
    );
    harness.raw.run(
      `INSERT INTO sync_acked
         (account_id, collection, record_key, field, hlc, device_id, server_seq, deleted, updated_at)
       VALUES (?, 'categories', 'cat-acked', '', '0000017000000000-000000', 'dev-a', 7, 0, '')`,
      [USER_A],
    );
    harness.raw.run(
      `INSERT INTO sync_pending
         (account_id, collection, record_key, hlc, device_id, deleted, payload_json, server_seq, created_at)
       VALUES (?, 'library_entries', 'pending-a', '0000017000000000-000000', 'dev-a', 0,
         '{"mangaId":"pending-a"}', 8, '2026-01-01T00:00:00.000Z')`,
      [USER_A],
    );
    harness.raw.run(
      `INSERT INTO sync_setting_state
         (account_id, collection, record_key, field, hlc, device_id, updated_at)
       VALUES (?, 'app_settings', 'global', 'explicitContent', '0000017000000000-000000', 'dev-a', '')`,
      [USER_A],
    );
    harness.raw.run(
      `INSERT INTO sync_state (key, value_json, updated_at)
       VALUES (?, '{"cursor":42,"generation":0,"clock":null,"serverTimeMs":null,"serverOffsetMs":null,"lastSyncedAt":null}', '')
       ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json`,
      [`state:${USER_A}`],
    );
  }

  function countRows(harness: Awaited<ReturnType<typeof seedLibrary>>, sql: string) {
    return Number(harness.raw.exec(sql)[0]?.values[0]?.[0] ?? 0);
  }

  function pushRecordKeys(calls: readonly Call[]): string[] {
    return calls
      .filter((call) => call.url.includes('/rpc/push'))
      .flatMap((call) => {
        const body = call.body as {
          readonly p_records?: readonly { readonly record_key?: unknown }[];
        };
        return (body.p_records ?? []).map((item) => String(item.record_key));
      });
  }

  it('never sends the previous account bookkeeping under the new account', async () => {
    const { harness, result } = await readySignIn();
    if (result.kind !== 'ready') return;
    const first = fakeSupabase();
    await completeSignIn(
      harness.db,
      { ...CONFIG, fetchImpl: first.fetchImpl },
      result.pending,
      'keep',
      NOW,
    );
    seedAccountAState(harness);
    await signOut(harness.db);

    const second = fakeSupabase();
    const started = await startSignIn(
      harness.db,
      { ...CONFIG, fetchImpl: second.fetchImpl },
      { email: 'b@test', code: 'invite-code' },
    );
    expect(started.kind).toBe('ready');
    if (started.kind !== 'ready') return;
    expect(started.pending.mode).toBe('second-account');
    await completeSignIn(
      harness.db,
      { ...CONFIG, fetchImpl: second.fetchImpl },
      started.pending,
      'keep',
      NOW,
    );

    // The new account gets its own session; A's rows stay untouched for a later resume.
    expect(currentSyncSession(harness.db)?.accountId).toBe(USER_B);
    expect(
      countRows(harness, `SELECT COUNT(*) FROM sync_outbox WHERE account_id = '${USER_A}'`),
    ).toBe(1);
    expect(
      countRows(harness, `SELECT COUNT(*) FROM sync_acked WHERE account_id = '${USER_A}'`),
    ).toBe(1);
    expect(
      countRows(harness, `SELECT COUNT(*) FROM sync_pending WHERE account_id = '${USER_A}'`),
    ).toBe(1);
    expect(
      countRows(harness, `SELECT COUNT(*) FROM sync_setting_state WHERE account_id = '${USER_A}'`),
    ).toBe(1);
    expect(
      countRows(
        harness,
        `SELECT COUNT(*) FROM sync_state WHERE key = 'state:${USER_A}'
           AND json_extract(value_json, '$.cursor') = 42`,
      ),
    ).toBe(1);
    expect(countPendingOutbox(harness.db, USER_B)).toBe(0);

    // A local edit while B is signed in pushes only B's key, never A's held row.
    enqueueRecordUpsert(harness.db, 'categories', 'cat-b', { id: 'cat-b', name: 'B' }, NOW + 1);
    const synced = await runSyncNow(
      harness.db,
      { ...CONFIG, fetchImpl: second.fetchImpl },
      NOW + 2,
    );
    expect(synced.kind).toBe('synced');
    expect(pushRecordKeys(second.calls)).toEqual(['cat-b']);
    expect(pushRecordKeys(second.calls)).not.toContain('cat-a');
    expect(
      countRows(harness, `SELECT COUNT(*) FROM sync_outbox WHERE account_id = '${USER_A}'`),
    ).toBe(1);
    // Device trust-state stays device-local across the account switch.
    expect(
      countRows(
        harness,
        "SELECT COUNT(*) FROM app_settings WHERE key = 'extensions.catalog.trust-state'",
      ),
    ).toBe(1);
    expect(JSON.stringify(second.calls.map((call) => call.body))).not.toContain('trust-state');
  });

  it('remove-previous clears only the previous account and keeps device-local state', async () => {
    const { harness, result } = await readySignIn();
    if (result.kind !== 'ready') return;
    const first = fakeSupabase();
    await completeSignIn(
      harness.db,
      { ...CONFIG, fetchImpl: first.fetchImpl },
      result.pending,
      'keep',
      NOW,
    );
    seedAccountAState(harness);
    await signOut(harness.db);

    const second = fakeSupabase();
    const started = await startSignIn(
      harness.db,
      { ...CONFIG, fetchImpl: second.fetchImpl },
      { email: 'b@test', code: 'invite-code' },
    );
    if (started.kind !== 'ready') return;
    await completeSignIn(
      harness.db,
      { ...CONFIG, fetchImpl: second.fetchImpl },
      started.pending,
      'remove-previous',
      NOW,
    );

    expect(currentSyncSession(harness.db)?.accountId).toBe(USER_B);
    for (const table of ['sync_outbox', 'sync_acked', 'sync_pending', 'sync_setting_state']) {
      expect(
        countRows(harness, `SELECT COUNT(*) FROM ${table} WHERE account_id = '${USER_A}'`),
      ).toBe(0);
    }
    expect(
      countRows(harness, `SELECT COUNT(*) FROM sync_state WHERE key = 'state:${USER_A}'`),
    ).toBe(0);
    // Device library and device-local trust stay.
    expect(summarizeLocalSyncData(harness.db).libraryEntries).toBe(1);
    expect(
      countRows(
        harness,
        "SELECT COUNT(*) FROM app_settings WHERE key = 'extensions.catalog.trust-state'",
      ),
    ).toBe(1);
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

    await signOut(harness.db);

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

    await removeLocalSyncData(harness.db);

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

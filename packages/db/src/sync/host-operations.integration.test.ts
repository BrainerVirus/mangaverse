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
import type { SyncPushInput, SyncPushResult } from '@app/shared';
import { createDataHostClient, type DataHostClient } from '../data-host-client.js';
import { createDataHost, type DataHost } from '../host/serve.js';
import {
  addLibraryEntry,
  beginSyncSignIn,
  completeSyncSignIn,
  createMangaIdentityWithInitialMapping,
  deleteSyncData,
  listLibraryEntries,
  runSyncPass,
} from '../routed.gen.js';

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
  readonly payload: Record<string, unknown> | null;
  readonly updated_at: string;
  readonly server_seq: number;
}

interface FakeSupabase {
  readonly fetchImpl: typeof fetch;
  readonly requests: string[];
  generation: number;
  /** Records deleted through delete_my_data, proving the server copy was cleared. */
  deletedAccounts: number;
}

const ACCOUNT_A = '11111111-1111-4111-8111-111111111111';

/** A minimal PostgREST + auth stub with the merged merge semantics the engine needs. */
function fakeSupabase(): FakeSupabase {
  const requests: string[] = [];
  const records = new Map<string, StoredRecord>();
  let generation = 0;
  let seq = 0;
  let deletedAccounts = 0;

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

    if (url.pathname === '/auth/v1/token') {
      return json(200, {
        access_token: 'stub-access-token',
        refresh_token: 'stub-refresh-token',
        expires_in: 3600,
        user: { id: ACCOUNT_A, email: String((body as { email?: unknown })?.email ?? 'a@test') },
      });
    }
    if (url.pathname === '/rest/v1/rpc/redeem_invite') {
      return json(200, { invite_id: 'invite-1', generation });
    }
    if (url.pathname === '/rest/v1/accounts') {
      return json(200, [{ generation }]);
    }
    if (url.pathname === '/rest/v1/rpc/push') {
      const input = body as { p_records: SyncPushInput };
      const accepted: SyncPushResult['accepted'][number][] = [];
      const rejected: SyncPushResult['rejected'][number][] = [];
      for (const item of input.p_records as unknown as readonly Record<string, unknown>[]) {
        if (typeof item.fields === 'object' && item.fields !== null) {
          for (const [field, value] of Object.entries(
            item.fields as Record<string, { hlc: string; device_id: string }>,
          )) {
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
          payload: (item.payload ?? null) as Record<string, unknown> | null,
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

  return {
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
  };
}

interface Device {
  readonly host: DataHost;
  readonly client: DataHostClient;
  readonly directory: string;
}

function device(supabase: FakeSupabase): Device {
  const directory = mkdtempSync(join(tmpdir(), 'mangaverse-sync-host-'));
  const host = createDataHost({
    databasePath: join(directory, 'library.sqlite'),
    syncService: { url: 'http://sync.test', anonKey: 'anon-key', fetchImpl: supabase.fetchImpl },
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

async function opened(supabase: FakeSupabase): Promise<Device> {
  const created = device(supabase);
  const result = await created.client.open(null);
  if (!result.ok) throw new Error(result.error.message);
  return created;
}

describe('sync operations in the data host', () => {
  it('signs a second device in by pull, then stops it after delete-my-data', async () => {
    const supabase = fakeSupabase();
    const a = await opened(supabase);
    const b = await opened(supabase);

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
      code: 'invite-code',
    });
    expect(startedA.kind).toBe('ready');
    const signedA = await completeSyncSignIn(a.client.handle, null, 'upload');
    expect(signedA).toMatchObject({ kind: 'signed-in', sync: { kind: 'synced' } });
    expect(supabase.requests).toContain('POST /rest/v1/rpc/push');

    // Device B reuses the invite as a returning account and keeps its empty library.
    const startedB = await beginSyncSignIn(b.client.handle, null, {
      email: 'a@test',
      code: 'invite-code',
    });
    expect(startedB.kind).toBe('ready');
    const signedB = await completeSyncSignIn(b.client.handle, null, 'keep');
    expect(signedB).toMatchObject({ kind: 'signed-in', sync: { kind: 'synced' } });

    const onB = await listLibraryEntries(b.client.handle);
    expect(onB.map((entry) => entry.mangaId)).toEqual([created.value.mangaId]);

    // A deletes the server copy and accepts the next generation.
    const deleted = await deleteSyncData(a.client.handle, null);
    expect(deleted).toEqual({ kind: 'deleted', generation: 1 });
    expect(supabase.deletedAccounts).toBe(1);

    // B must stop, not restore the deleted rows.
    const stopped = await runSyncPass(b.client.handle, null);
    expect(stopped).toMatchObject({ kind: 'stopped', reason: 'generation-mismatch' });
  }, 60_000);
});

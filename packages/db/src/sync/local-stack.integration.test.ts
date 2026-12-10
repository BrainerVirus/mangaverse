/**
 * End-to-end client sync against the LOCAL Supabase stack (#226).
 *
 * Skipped unless `SYNC_LOCAL_STACK=1` (run `pnpm test:sync-client`). It uses two in-memory
 * SQLite databases as two devices on one account, drives the real engine over PostgREST
 * with signed authenticated JWTs, and proves convergence, tombstones, identity merge and
 * row-level isolation. The SQL suite in `supabase/tests` already proves the server merge;
 * this proves the client engine against it.
 */
import { execFileSync } from 'node:child_process';
import { createHmac } from 'node:crypto';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { encodeHlc, HLC_MAX_SERVER_OFFSET_MS } from '@app/shared';
import { createSqlJsHarness, type SqlJsHarness } from '../testing/sqljs-harness.js';
import { createMangaIdentityWithInitialMapping } from '../repositories/identities.js';
import {
  addLibraryEntry,
  listLibraryEntries,
  removeLibraryEntry,
} from '../repositories/library.js';
import { upsertChapterMetadata } from '../repositories/chapters.js';
import { upsertChapterReadState } from '../repositories/read-state.js';
import { updateLibraryEntryReadingProgress } from '../repositories/library.js';
import {
  getAppSettings,
  changeReaderSettings,
  upsertAppSettings,
} from '../repositories/settings.js';
import { createSyncEngine } from './engine.js';
import { enqueueRecordUpsert, readSyncState, setSyncSession } from './local-state.js';
import { createSupabaseSyncTransport, SyncRequestError } from './transport.js';
import type { SyncTransport } from './types.js';
import { chapters, libraryEntries, mangaIdentities } from '../schema.js';
import { toChapterId, toProviderMappingId } from '@app/shared';

const enabled = process.env.SYNC_LOCAL_STACK === '1';

interface StackEnv {
  readonly restUrl: string;
  readonly anonKey: string;
  readonly jwtSecret: string;
  readonly serviceRoleKey: string;
}

function readStack(): StackEnv {
  const repoRoot = resolve(process.cwd(), '../..');
  const output = execFileSync('supabase', ['status', '-o', 'env'], {
    cwd: repoRoot,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const values: Record<string, string> = {};
  for (const line of output.split('\n')) {
    const match = line.match(/^([A-Z0-9_]+)=(.*)$/);
    if (match) values[match[1]!] = match[2]!.replace(/^"(.*)"$/, '$1');
  }
  const restUrl = values.REST_URL ?? 'http://127.0.0.1:54321/rest/v1';
  const anonKey = values.ANON_KEY;
  const jwtSecret = values.JWT_SECRET;
  const serviceRoleKey = values.SERVICE_ROLE_KEY;
  if (!anonKey || !jwtSecret || !serviceRoleKey) {
    throw new Error('local Supabase anon key, JWT secret or service-role key missing');
  }
  return { restUrl, anonKey, jwtSecret, serviceRoleKey };
}

function signJwt(stack: StackEnv, userId: string): string {
  const base64url = (value: string) => Buffer.from(value).toString('base64url');
  const now = Math.floor(Date.now() / 1000);
  const header = base64url(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const payload = base64url(
    JSON.stringify({ iss: 'supabase-demo', role: 'authenticated', sub: userId, exp: now + 3600 }),
  );
  const signature = createHmac('sha256', stack.jwtSecret)
    .update(`${header}.${payload}`)
    .digest('base64url');
  return `${header}.${payload}.${signature}`;
}

/** A PostgREST transport for one signed-in user. */
function transportFor(stack: StackEnv, userId: string): SyncTransport {
  return createSupabaseSyncTransport({ ...stack, accessToken: signJwt(stack, userId) });
}

async function provisionAccount(): Promise<string> {
  const stack = readStack();
  const userId = crypto.randomUUID();
  const response = await fetch(`${stack.restUrl}/accounts`, {
    method: 'POST',
    headers: {
      apikey: stack.serviceRoleKey,
      Authorization: `Bearer ${stack.serviceRoleKey}`,
      'Content-Type': 'application/json',
      'Content-Profile': 'sync',
    },
    body: JSON.stringify({ user_id: userId }),
  });
  if (!response.ok) throw new Error(`local account fixture failed (${response.status})`);
  return userId;
}

function device(
  harness: SqlJsHarness,
  accountId: string,
  deviceId: string,
  transport = transportFor(readStack(), accountId),
  pushChunkSize?: number,
) {
  setSyncSession(harness.db, { accountId, deviceId, expectedGeneration: 0 });
  return createSyncEngine({
    db: harness.db,
    transport,
    session: { accountId, deviceId, expectedGeneration: 0 },
    pullLimit: 200,
    ...(pushChunkSize === undefined ? {} : { pushChunkSize }),
  });
}

async function seedTitle(harness: SqlJsHarness, remote: string) {
  const created = await createMangaIdentityWithInitialMapping(harness.db, {
    canonicalTitle: `Title ${remote}`,
    status: 'ongoing',
    contentRating: 'safe',
    providerId: 'mangadex',
    providerMangaId: remote,
  });
  if (!created.ok) throw new Error('seed failed');
  return created.value;
}

describe.skipIf(!enabled)('sync client against the local stack', () => {
  it('keeps server data deleted when another device is about to send its next push chunk', async () => {
    const accountId = await provisionAccount();
    const a = await createSqlJsHarness();
    const b = await createSqlJsHarness();
    const transport = transportFor(readStack(), accountId);
    const engineA = device(a, accountId, 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', transport);
    let attempts = 0;
    let deletedGeneration: number | undefined;
    const engineB = device(
      b,
      accountId,
      'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
      {
        ...transport,
        async push(input) {
          attempts += 1;
          if (attempts === 2) deletedGeneration = await engineA.deleteMyData();
          return transport.push(input);
        },
      },
      1,
    );
    enqueueRecordUpsert(b.db, 'categories', 'first', { name: 'First' }, 1);
    enqueueRecordUpsert(b.db, 'categories', 'second', { name: 'Second' }, 2);

    const result = await engineB.syncNow();
    const server = await transport.pull({ cursor: 0, limit: 100 });
    expect(deletedGeneration).toBe(1);
    expect(server.records).toEqual([]);
    expect(server.setting_fields).toEqual([]);
    expect(result).toMatchObject({ stopped: 'generation-mismatch', pushed: 1, pulled: 0 });
    expect(b.raw.exec('SELECT record_key FROM sync_outbox')[0]?.values).toEqual([['second']]);
    expect((await engineB.syncNow()).stopped).toBe('generation-mismatch');
    expect(attempts).toBe(2);
  }, 30_000);

  it('learns the server clock from a pull-only pass (FU6)', async () => {
    // FU5's `readGeneration` requires a provisioned account row.
    const accountId = await provisionAccount();
    const b = await createSqlJsHarness();
    // No outbox: only `sync.pull` can return the server clock.
    const engine = device(b, accountId, 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb');
    const result = await engine.syncNow();
    expect(result.stopped).toBeUndefined();

    const state = readSyncState(b.db, accountId);
    expect(state.serverTimeMs ?? 0).toBeGreaterThan(0);
    expect(state.serverOffsetMs ?? -1).toBeGreaterThanOrEqual(0);
    expect(state.serverOffsetMs ?? Infinity).toBeLessThan(HLC_MAX_SERVER_OFFSET_MS);
  }, 30_000);

  it('converges a title with progress and no pages on a second device', async () => {
    const accountId = await provisionAccount();
    const a = await createSqlJsHarness();
    const b = await createSqlJsHarness();
    const engineA = device(a, accountId, 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa');
    const engineB = device(b, accountId, 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb');

    const { mangaId, mappingId } = await seedTitle(a, crypto.randomUUID());
    await addLibraryEntry(a.db, { mangaId, status: 'reading' });
    const chapter = await upsertChapterMetadata(a.db, {
      mangaId,
      providerMappingId: toProviderMappingId(mappingId),
      providerId: 'mangadex',
      providerChapterId: 'ch-1',
      title: 'Chapter 1',
      index: 1,
    });
    expect(chapter.ok).toBe(true);
    if (!chapter.ok) return;
    await upsertChapterReadState(a.db, {
      chapterId: toChapterId(chapter.value.chapterId),
      mangaId,
      providerMappingId: toProviderMappingId(mappingId),
      progress: { readPercent: 42, lastPageIndex: 4, completed: false },
    });
    await updateLibraryEntryReadingProgress(a.db, {
      mangaId,
      chapterId: toChapterId(chapter.value.chapterId),
      progressPercent: 42,
    });

    await engineA.syncNow();
    const pulled = await engineB.syncNow();

    expect(pulled.pulled).toBeGreaterThan(0);
    const entries = await listLibraryEntries(b.db);
    expect(entries.find((entry) => entry.mangaId === mangaId)?.progressPercent).toBe(42);
    expect(b.db.select().from(chapters).all().length).toBe(0);
    expect(pulled.pendingHeld).toBeGreaterThan(0);
    // A device that only pulls never re-enqueues the rows it applies.
    expect(Number(b.raw.exec('SELECT COUNT(*) FROM sync_outbox')[0]?.values[0]?.[0] ?? 0)).toBe(0);
  }, 30_000);

  it('deletes on the other device and does not resurrect', async () => {
    const accountId = await provisionAccount();
    const a = await createSqlJsHarness();
    const b = await createSqlJsHarness();
    const engineA = device(a, accountId, 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa');
    const engineB = device(b, accountId, 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb');
    const { mangaId } = await seedTitle(a, crypto.randomUUID());
    await addLibraryEntry(a.db, { mangaId, status: 'reading' });
    await engineA.syncNow();
    await engineB.syncNow();
    expect((await listLibraryEntries(b.db)).length).toBe(1);

    const entryOnA = a.db.select().from(libraryEntries).all()[0]!;
    await removeLibraryEntry(a.db, entryOnA.id as never);
    await engineA.syncNow();
    await engineB.syncNow();
    expect((await listLibraryEntries(b.db)).length).toBe(0);
    await engineB.syncNow();
    expect((await listLibraryEntries(b.db)).length).toBe(0);
  }, 30_000);

  it('converges the same manga added on two devices to one identity', async () => {
    const accountId = await provisionAccount();
    const a = await createSqlJsHarness();
    const b = await createSqlJsHarness();
    const engineA = device(a, accountId, 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa');
    const engineB = device(b, accountId, 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb');
    const remote = crypto.randomUUID();
    const aTitle = await seedTitle(a, remote);
    const bTitle = await seedTitle(b, remote);
    await addLibraryEntry(a.db, { mangaId: aTitle.mangaId, status: 'reading' });
    await addLibraryEntry(b.db, { mangaId: bTitle.mangaId, status: 'planned' });

    for (let round = 0; round < 6; round += 1) {
      // oxlint-disable-next-line react-doctor/async-await-in-loop -- devices alternate against one server
      await engineA.syncNow();
      // oxlint-disable-next-line react-doctor/async-await-in-loop
      await engineB.syncNow();
    }

    const identitiesA = a.db.select().from(mangaIdentities).all();
    const identitiesB = b.db.select().from(mangaIdentities).all();
    expect(identitiesA.length).toBe(1);
    expect(identitiesB.length).toBe(1);
    expect(identitiesA[0]!.id).toBe(identitiesB[0]!.id);
    expect(a.db.select().from(libraryEntries).all()[0]!.mangaId).toBe(identitiesA[0]!.id);
    expect(b.db.select().from(libraryEntries).all()[0]!.mangaId).toBe(identitiesB[0]!.id);
  }, 60_000);

  it('shares only shareable settings', async () => {
    const accountId = await provisionAccount();
    const a = await createSqlJsHarness();
    const b = await createSqlJsHarness();
    const engineA = device(a, accountId, 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa');
    const engineB = device(b, accountId, 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb');
    const defaults = await getAppSettings(a.db);
    await upsertAppSettings(a.db, {
      ...defaults,
      explicitContent: true,
      imageCacheLimitBytes: 61_000_000,
    });
    await engineA.syncNow();
    await engineB.syncNow();
    const onB = await getAppSettings(b.db);
    expect(onB.explicitContent).toBe(true);
    expect(onB.imageCacheLimitBytes).toBe(defaults.imageCacheLimitBytes);
  }, 30_000);

  it('refuses a second user reading the first user\u2019s rows', async () => {
    const accountId = await provisionAccount();
    const otherUser = crypto.randomUUID();
    const a = await createSqlJsHarness();
    const engineA = device(a, accountId, 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa');
    const { mangaId } = await seedTitle(a, crypto.randomUUID());
    await addLibraryEntry(a.db, { mangaId, status: 'reading' });
    await engineA.syncNow();

    // The other user has no sync.accounts marker, so pull refuses it outright (42501,
    // PostgREST 403) instead of returning an empty page (FU11).
    const otherPull = transportFor(readStack(), otherUser).pull({ cursor: 0, limit: 100 });
    await expect(otherPull).rejects.toBeInstanceOf(SyncRequestError);
    await expect(otherPull).rejects.toMatchObject({ status: 403 });
    await expect(otherPull).rejects.toThrow(/sync account unavailable/);
  }, 30_000);

  it('breaks an equal-HLC tie by device id and converges on the real server', async () => {
    const accountId = await provisionAccount();
    const highDevice = 'ffffffff-ffff-4fff-8fff-ffffffffffff';
    const lowDevice = '00000000-0000-4000-8000-000000000000';
    const a = await createSqlJsHarness();
    const b = await createSqlJsHarness();
    const engineA = device(a, accountId, highDevice);
    const engineB = device(b, accountId, lowDevice);
    await changeReaderSettings(a.db, { scope: 'global', patch: { fitMode: 'width' } });
    await changeReaderSettings(b.db, { scope: 'global', patch: { fitMode: 'height' } });
    const equalHlc = encodeHlc(9_000_000, 2);
    a.raw.run('UPDATE sync_outbox SET hlc = ?', [equalHlc]);
    b.raw.run('UPDATE sync_outbox SET hlc = ?', [equalHlc]);

    for (let round = 0; round < 2; round += 1) {
      // oxlint-disable-next-line react-doctor/async-await-in-loop -- devices alternate against one server
      await engineA.syncNow();
      // oxlint-disable-next-line react-doctor/async-await-in-loop
      await engineB.syncNow();
    }

    const fitModeOf = (harness: SqlJsHarness) =>
      (
        JSON.parse(
          String(
            harness.raw.exec("SELECT settings_json FROM reader_preferences WHERE id = 'global'")[0]
              ?.values[0]?.[0],
          ),
        ) as { fitMode?: string }
      ).fitMode;
    expect(fitModeOf(a)).toBe('width');
    expect(fitModeOf(b)).toBe('width');
  }, 30_000);

  it('holds a collection with no local apply instead of acking and dropping it', async () => {
    const accountId = await provisionAccount();
    const a = await createSqlJsHarness();
    const b = await createSqlJsHarness();
    const engineA = device(a, accountId, 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa');
    const engineB = device(b, accountId, 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb');
    enqueueRecordUpsert(a.db, 'saved_searches', 'ss-1', {
      id: 'ss-1',
      name: 'Saved',
      query: 'q',
    });
    await engineA.syncNow();
    await engineB.syncNow();
    const countOnB = (sql: string) => Number(b.raw.exec(sql)[0]?.values[0]?.[0] ?? 0);
    expect(countOnB('SELECT COUNT(*) FROM sync_pending')).toBe(1);
    expect(countOnB('SELECT COUNT(*) FROM sync_acked')).toBe(0);
    expect(countOnB('SELECT COUNT(*) FROM saved_searches')).toBe(0);
    await engineB.syncNow();
    expect(countOnB('SELECT COUNT(*) FROM sync_pending')).toBe(1);
    expect(countOnB('SELECT COUNT(*) FROM sync_acked')).toBe(0);
    expect(countOnB('SELECT COUNT(*) FROM saved_searches')).toBe(0);
  }, 30_000);
});

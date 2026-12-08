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
import { encodeHlc } from '@app/shared';
import type {
  SyncPullResult,
  SyncPushInput,
  SyncPushResult,
  SyncRecordRow,
  SyncSettingFieldRow,
} from '@app/shared';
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
import { enqueueRecordUpsert, setSyncSession } from './local-state.js';
import type { SyncTransport } from './types.js';
import { chapters, libraryEntries, mangaIdentities } from '../schema.js';
import { toChapterId, toProviderMappingId } from '@app/shared';

const enabled = process.env.SYNC_LOCAL_STACK === '1';

interface StackEnv {
  readonly restUrl: string;
  readonly anonKey: string;
  readonly jwtSecret: string;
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
  if (!anonKey || !jwtSecret) throw new Error('local Supabase anon key or JWT secret missing');
  return { restUrl, anonKey, jwtSecret };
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

function headers(stack: StackEnv, token: string, profile: 'sync' = 'sync'): HeadersInit {
  return {
    apikey: stack.anonKey,
    Authorization: `Bearer ${token}`,
    'Content-Type': 'application/json',
    'Accept-Profile': profile,
    'Content-Profile': profile,
  };
}

/** A PostgREST transport for one signed-in user. */
function transportFor(stack: StackEnv, userId: string): SyncTransport {
  const token = signJwt(stack, userId);
  const rpc = async <T>(path: string, body: unknown): Promise<T> => {
    const response = await fetch(`${stack.restUrl}${path}`, {
      method: 'POST',
      headers: headers(stack, token),
      body: JSON.stringify(body),
    });
    const text = await response.text();
    if (!response.ok) throw new Error(`${path} failed (${response.status}): ${text}`);
    return JSON.parse(text) as T;
  };
  return {
    pull: ({ cursor, limit }) =>
      rpc<SyncPullResult>('/rpc/pull', { p_cursor: cursor, p_limit: limit }),
    push: (records: SyncPushInput) => rpc<SyncPushResult>('/rpc/push', { p_records: records }),
    deleteMyData: () => rpc<{ generation: number }>('/rpc/delete_my_data', {}),
    async readGeneration() {
      const response = await fetch(`${stack.restUrl}/accounts?select=generation`, {
        headers: headers(stack, token),
        method: 'GET',
      });
      const rows = (await response.json()) as { generation: number }[];
      return rows[0]?.generation ?? 0;
    },
  };
}

function device(harness: SqlJsHarness, accountId: string, deviceId: string) {
  setSyncSession(harness.db, { accountId, deviceId, expectedGeneration: 0 });
  return createSyncEngine({
    db: harness.db,
    transport: transportFor(readStack(), accountId),
    session: { accountId, deviceId, expectedGeneration: 0 },
    pullLimit: 200,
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
  it('converges a title with progress and no pages on a second device', async () => {
    const accountId = crypto.randomUUID();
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
    const accountId = crypto.randomUUID();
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
    const accountId = crypto.randomUUID();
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
    const accountId = crypto.randomUUID();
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
    const accountId = crypto.randomUUID();
    const otherUser = crypto.randomUUID();
    const a = await createSqlJsHarness();
    const engineA = device(a, accountId, 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa');
    const { mangaId } = await seedTitle(a, crypto.randomUUID());
    await addLibraryEntry(a.db, { mangaId, status: 'reading' });
    await engineA.syncNow();

    // The other user's own pull is empty; RLS scopes records to auth.uid().
    const otherPull = await transportFor(readStack(), otherUser).pull({ cursor: 0, limit: 100 });
    expect(otherPull.records).toEqual([]);
    expect(otherPull.setting_fields).toEqual([]);
  }, 30_000);

  it('breaks an equal-HLC tie by device id and converges on the real server', async () => {
    const accountId = crypto.randomUUID();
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
    const accountId = crypto.randomUUID();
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

// Keep the helper types referenced for readers of the transport above.
export type { SyncRecordRow, SyncSettingFieldRow };

import { describe, expect, it } from 'vitest';
import { compareHlcOrder, encodeHlc } from '@app/shared';
import type {
  SyncPullResult,
  SyncPushResult,
  SyncRecordRow,
  SyncSettingFieldRow,
} from '@app/shared';
import { createSqlJsHarness, type SqlJsHarness } from '../testing/sqljs-harness.js';
import { createMangaIdentityWithInitialMapping } from '../repositories/identities.js';
import {
  addLibraryEntry,
  removeLibraryEntry,
  updateLibraryEntryReadingProgress,
} from '../repositories/library.js';
import { upsertChapterMetadata } from '../repositories/chapters.js';
import { upsertChapterReadState } from '../repositories/read-state.js';
import { changeReaderSettings, upsertAppSettings } from '../repositories/settings.js';
import { getAppSettings } from '../repositories/settings.js';
import { createSyncEngine } from './engine.js';
import { enqueueRecordUpsert, readSyncState, setSyncSession } from './local-state.js';
import type { SyncSession, SyncTransport } from './types.js';
import { toChapterId, toProviderMappingId } from '@app/shared';

const ACCOUNT = '11111111-1111-4111-8111-111111111111';

/** A minimal in-memory Supabase: merge by (hlc, device), pull ordered by server_seq. */
class FakeServer implements SyncTransport {
  private readonly records = new Map<string, SyncRecordRow>();
  private readonly fields = new Map<string, SyncSettingFieldRow>();
  private seq = 0;
  generation = 0;
  /** The server's wall clock; a test can skew it relative to a device. */
  nowMs = Date.now();

  /** The stored payload for a whole record, or `undefined` when absent. */
  recordPayload(collection: string, recordKey: string): Record<string, unknown> | null | undefined {
    return this.records.get(`${collection}\u0000${recordKey}`)?.payload as
      | Record<string, unknown>
      | null
      | undefined;
  }

  private nextSeq(): number {
    this.seq += 1;
    return this.seq;
  }

  async push({ records, generation }: Parameters<SyncTransport['push']>[0]) {
    if (generation !== this.generation) {
      return { kind: 'generation-mismatch' as const, generation: this.generation };
    }
    const accepted: SyncPushResult['accepted'][number][] = [];
    const rejected: SyncPushResult['rejected'][number][] = [];
    for (const item of records) {
      if ('fields' in item) {
        for (const [field, value] of Object.entries(item.fields)) {
          const key = `${item.collection}\u0000${item.record_key}\u0000${field}`;
          const existing = this.fields.get(key);
          if (
            existing !== undefined &&
            compareHlcOrder(value.hlc, value.device_id, existing.hlc, existing.device_id) <= 0
          ) {
            rejected.push({
              collection: item.collection,
              record_key: item.record_key,
              field,
              reason: 'stale',
            });
            continue;
          }
          const row: SyncSettingFieldRow = {
            collection: item.collection,
            record_key: item.record_key,
            field,
            hlc: value.hlc,
            device_id: value.device_id,
            value: value.value,
            updated_at: new Date(this.nowMs).toISOString(),
            server_seq: this.nextSeq(),
          };
          this.fields.set(key, row);
          accepted.push({
            collection: item.collection,
            record_key: item.record_key,
            field,
            hlc: value.hlc,
            server_seq: row.server_seq,
          });
        }
        continue;
      }
      const key = `${item.collection}\u0000${item.record_key}`;
      const existing = this.records.get(key);
      if (
        existing !== undefined &&
        compareHlcOrder(item.hlc, item.device_id, existing.hlc, existing.device_id) <= 0
      ) {
        rejected.push({
          collection: item.collection,
          record_key: item.record_key,
          reason: 'stale',
        });
        continue;
      }
      const row: SyncRecordRow = {
        collection: item.collection,
        record_key: item.record_key,
        hlc: item.hlc,
        device_id: item.device_id,
        deleted: item.deleted === true,
        deleted_at: item.deleted === true ? new Date(this.nowMs).toISOString() : null,
        payload: item.deleted === true ? null : (item.payload ?? null),
        updated_at: new Date(this.nowMs).toISOString(),
        server_seq: this.nextSeq(),
      };
      this.records.set(key, row);
      accepted.push({
        collection: item.collection,
        record_key: item.record_key,
        hlc: item.hlc,
        server_seq: row.server_seq,
      });
    }
    return {
      kind: 'merged' as const,
      result: { accepted, rejected, server_time: new Date(this.nowMs).toISOString() },
    };
  }

  async pull({ cursor, limit }: { cursor: number; limit: number }): Promise<SyncPullResult> {
    const records = [...this.records.values()]
      .filter((row) => row.server_seq > cursor)
      .sort((a, b) => a.server_seq - b.server_seq);
    const fields = [...this.fields.values()]
      .filter((row) => row.server_seq > cursor)
      .sort((a, b) => a.server_seq - b.server_seq);
    const all = [
      ...records.map((row) => ({ seq: row.server_seq, kind: 'record' as const, row })),
      ...fields.map((row) => ({ seq: row.server_seq, kind: 'field' as const, row })),
    ].sort((a, b) => a.seq - b.seq);
    const page = all.slice(0, limit);
    const recordRows = page
      .filter((entry) => entry.kind === 'record')
      .map((entry) => entry.row as SyncRecordRow);
    const fieldRows = page
      .filter((entry) => entry.kind === 'field')
      .map((entry) => entry.row as SyncSettingFieldRow);
    return {
      cursor: page.length > 0 ? page[page.length - 1]!.seq : cursor,
      has_more: all.length > limit,
      records: recordRows,
      setting_fields: fieldRows,
      server_time: new Date(this.nowMs).toISOString(),
    };
  }

  async deleteMyData() {
    this.records.clear();
    this.fields.clear();
    this.generation += 1;
    return { generation: this.generation };
  }

  async readGeneration(): Promise<number> {
    return this.generation;
  }
}

function device(harness: SqlJsHarness, deviceId: string): SyncSession {
  const session = { accountId: ACCOUNT, deviceId, expectedGeneration: 0 };
  setSyncSession(harness.db, session);
  return session;
}

function engineFor(
  harness: SqlJsHarness,
  server: FakeServer,
  deviceId: string,
  now?: () => number,
) {
  return createSyncEngine({
    db: harness.db,
    transport: server,
    session: { accountId: ACCOUNT, deviceId, expectedGeneration: 0 },
    pullLimit: 100,
    ...(now === undefined ? {} : { now }),
  });
}

async function seedTitle(harness: SqlJsHarness, remote: string) {
  const created = await createMangaIdentityWithInitialMapping(harness.db, {
    canonicalTitle: 'Converging Title',
    status: 'ongoing',
    contentRating: 'safe',
    providerId: 'mangadex',
    providerMangaId: remote,
  });
  if (!created.ok) throw new Error('seed failed');
  return created.value;
}

describe('sync engine', () => {
  it('keeps the device HLC monotonic across enqueues', async () => {
    const harness = await createSqlJsHarness();
    device(harness, 'dev-a');
    const { mangaId } = await seedTitle(harness, 'm-1');
    await addLibraryEntry(harness.db, { mangaId, status: 'reading' });
    const rows =
      harness.raw.exec('SELECT hlc FROM sync_outbox ORDER BY created_at')[0]?.values ?? [];
    expect(rows.length).toBeGreaterThan(0);
    const hlcs = rows.map((row) => String(row[0]));
    for (let i = 1; i < hlcs.length; i += 1) {
      expect(compareHlcOrder(hlcs[i]!, 'a', hlcs[i - 1]!, 'a')).toBeGreaterThan(0);
    }
  });

  it('writes nothing to the outbox when no account is signed in', async () => {
    const harness = await createSqlJsHarness();
    const { mangaId } = await seedTitle(harness, 'm-1');
    await addLibraryEntry(harness.db, { mangaId, status: 'reading' });
    const count = harness.raw.exec('SELECT COUNT(*) FROM sync_outbox')[0]?.values[0]?.[0];
    expect(count).toBe(0);
  });

  it('converges a title with progress onto a second device', async () => {
    const server = new FakeServer();
    const a = await createSqlJsHarness();
    const b = await createSqlJsHarness();
    device(a, 'dev-a');
    device(b, 'dev-b');

    const { mangaId, mappingId } = await seedTitle(a, 'm-1');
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
      progress: { readPercent: 55, lastPageIndex: 5, completed: false },
    });
    await updateLibraryEntryReadingProgress(a.db, {
      mangaId,
      chapterId: toChapterId(chapter.value.chapterId),
      progressPercent: 55,
    });

    await engineFor(a, server, 'dev-a').syncNow();
    const pulled = await engineFor(b, server, 'dev-b').syncNow();

    // Acknowledged changes leave the outbox; nothing is re-sent.
    const outboxCount = a.raw.exec('SELECT COUNT(*) FROM sync_outbox')[0]?.values[0]?.[0];
    expect(outboxCount).toBe(0);
    expect(pulled.pulled).toBeGreaterThan(0);
    const entry = b.db
      .select()
      .from((await import('../schema.js')).libraryEntries)
      .all()
      .find((row) => row.mangaId === mangaId);
    expect(entry?.progressPercent).toBe(55);
    // B has no chapters or pages: the read state is held, not fabricated.
    const chapterRows = (await import('../schema.js')).chapters;
    expect(b.db.select().from(chapterRows).all().length).toBe(0);
    expect(pulled.pendingHeld).toBeGreaterThan(0);
  });

  it('deletes on device B after a tombstone is pulled', async () => {
    const server = new FakeServer();
    const a = await createSqlJsHarness();
    const b = await createSqlJsHarness();
    device(a, 'dev-a');
    device(b, 'dev-b');
    const { mangaId } = await seedTitle(a, 'm-2');
    await addLibraryEntry(a.db, { mangaId, status: 'reading' });
    await engineFor(a, server, 'dev-a').syncNow();
    await engineFor(b, server, 'dev-b').syncNow();

    const entry = b.db
      .select()
      .from((await import('../schema.js')).libraryEntries)
      .all();
    expect(entry.length).toBe(1);

    const entryOnA = a.db
      .select()
      .from((await import('../schema.js')).libraryEntries)
      .all();
    const entryId = entryOnA[0]!.id;
    await removeLibraryEntry(a.db, entryId as never);
    await engineFor(a, server, 'dev-a').syncNow();
    await engineFor(b, server, 'dev-b').syncNow();

    expect(
      b.db
        .select()
        .from((await import('../schema.js')).libraryEntries)
        .all().length,
    ).toBe(0);
    // A second pull does not resurrect it.
    await engineFor(b, server, 'dev-b').syncNow();
    expect(
      b.db
        .select()
        .from((await import('../schema.js')).libraryEntries)
        .all().length,
    ).toBe(0);
  });

  it('converges the same manga added on two devices to one identity', async () => {
    const server = new FakeServer();
    const a = await createSqlJsHarness();
    const b = await createSqlJsHarness();
    device(a, 'dev-a');
    device(b, 'dev-b');
    const aTitle = await seedTitle(a, 'shared-remote');
    const bTitle = await seedTitle(b, 'shared-remote');
    await addLibraryEntry(a.db, { mangaId: aTitle.mangaId, status: 'reading' });
    await addLibraryEntry(b.db, { mangaId: bTitle.mangaId, status: 'planned' });

    for (let round = 0; round < 4; round += 1) {
      await engineFor(a, server, 'dev-a').syncNow();
      await engineFor(b, server, 'dev-b').syncNow();
    }

    const identitiesA = a.db
      .select()
      .from((await import('../schema.js')).mangaIdentities)
      .all();
    const identitiesB = b.db
      .select()
      .from((await import('../schema.js')).mangaIdentities)
      .all();
    expect(identitiesA.length).toBe(1);
    expect(identitiesB.length).toBe(1);
    expect(identitiesA[0]!.id).toBe(identitiesB[0]!.id);
    // Dependents point at the surviving identity.
    const entriesA = a.db
      .select()
      .from((await import('../schema.js')).libraryEntries)
      .all();
    const entriesB = b.db
      .select()
      .from((await import('../schema.js')).libraryEntries)
      .all();
    expect(entriesA.length).toBe(1);
    expect(entriesB.length).toBe(1);
    expect(entriesA[0]!.mangaId).toBe(identitiesA[0]!.id);
    expect(entriesB[0]!.mangaId).toBe(identitiesB[0]!.id);
  });

  it('sends shareable app settings and never device-only ones', async () => {
    const server = new FakeServer();
    const a = await createSqlJsHarness();
    const b = await createSqlJsHarness();
    device(a, 'dev-a');
    device(b, 'dev-b');
    const defaults = await getAppSettings(a.db);
    await upsertAppSettings(a.db, {
      ...defaults,
      explicitContent: true,
      imageCacheLimitBytes: 60_000_000,
    });
    await engineFor(a, server, 'dev-a').syncNow();
    await engineFor(b, server, 'dev-b').syncNow();

    const onB = await getAppSettings(b.db);
    expect(onB.explicitContent).toBe(true);
    // imageCacheLimitBytes is device-only; B keeps its own default.
    expect(onB.imageCacheLimitBytes).toBe(defaults.imageCacheLimitBytes);
  });

  it('stays stopped across passes when the server generation is newer', async () => {
    const server = new FakeServer();
    const a = await createSqlJsHarness();
    const { mangaId } = await seedTitle(a, 'm-3');
    await addLibraryEntry(a.db, { mangaId, status: 'reading' });
    await engineFor(a, server, 'dev-a').syncNow();
    server.generation = 1;
    const result = await engineFor(a, server, 'dev-a').syncNow();
    expect(result.stopped).toBe('generation-mismatch');
    expect((await engineFor(a, server, 'dev-a').syncNow()).stopped).toBe('generation-mismatch');
  });

  it('breaks an equal-HLC tie by device id and converges', async () => {
    const server = new FakeServer();
    const a = await createSqlJsHarness();
    const b = await createSqlJsHarness();
    const highDevice = 'ffffffff-ffff-4fff-8fff-ffffffffffff';
    const lowDevice = '00000000-0000-4000-8000-000000000000';
    device(a, highDevice);
    device(b, lowDevice);
    await changeReaderSettings(a.db, { scope: 'global', patch: { fitMode: 'width' } });
    await changeReaderSettings(b.db, { scope: 'global', patch: { fitMode: 'height' } });
    const equalHlc = encodeHlc(9_000_000, 2);
    a.raw.run('UPDATE sync_outbox SET hlc = ?', [equalHlc]);
    b.raw.run('UPDATE sync_outbox SET hlc = ?', [equalHlc]);

    await engineFor(a, server, highDevice).syncNow();
    await engineFor(b, server, lowDevice).syncNow();
    await engineFor(a, server, highDevice).syncNow();
    await engineFor(b, server, lowDevice).syncNow();

    const settingsOf = (harness: SqlJsHarness) =>
      JSON.parse(
        String(
          harness.raw.exec("SELECT settings_json FROM reader_preferences WHERE id = 'global'")[0]
            ?.values[0]?.[0],
        ),
      ) as { fitMode?: string };
    expect(settingsOf(a).fitMode).toBe('width');
    expect(settingsOf(b).fitMode).toBe('width');
  });

  it('holds a pulled collection it cannot apply instead of acking and dropping it', async () => {
    const server = new FakeServer();
    const a = await createSqlJsHarness();
    const b = await createSqlJsHarness();
    device(a, 'dev-a');
    device(b, 'dev-b');
    enqueueRecordUpsert(a.db, 'saved_searches', 'ss-1', {
      id: 'ss-1',
      name: 'Saved',
      query: 'q',
    });
    await engineFor(a, server, 'dev-a').syncNow();
    await engineFor(b, server, 'dev-b').syncNow();

    const countOf = (sql: string) => Number(b.raw.exec(sql)[0]?.values[0]?.[0] ?? 0);
    expect(countOf('SELECT COUNT(*) FROM sync_pending')).toBe(1);
    expect(countOf('SELECT COUNT(*) FROM sync_acked')).toBe(0);
    expect(countOf('SELECT COUNT(*) FROM saved_searches')).toBe(0);

    // A later pull must not drop the held row.
    await engineFor(b, server, 'dev-b').syncNow();
    expect(countOf('SELECT COUNT(*) FROM sync_pending')).toBe(1);
    expect(countOf('SELECT COUNT(*) FROM sync_acked')).toBe(0);
    expect(countOf('SELECT COUNT(*) FROM saved_searches')).toBe(0);
  });

  it('stores the server offset from a pull-only sync (FU6)', async () => {
    const T = 1_700_000_000_000;
    const HOUR = 3_600_000;
    const server = new FakeServer();
    server.nowMs = T;
    const b = await createSqlJsHarness();
    device(b, 'dev-b');

    // Nothing to push: only `sync.pull` can teach this device the server clock.
    const behind = () => T - HOUR;
    await engineFor(b, server, 'dev-b', behind).syncNow();
    const state = readSyncState(b.db, ACCOUNT);
    expect(state.serverOffsetMs).toBe(HOUR);
    expect(state.serverTimeMs).toBe(T);
  });

  it('calibrates a behind device so its later edit beats a correct device earlier edit (FU6)', async () => {
    const T = 1_700_000_000_000;
    const HOUR = 3_600_000;
    const FIVE_MIN = 5 * 60_000;
    const server = new FakeServer();
    server.nowMs = T;
    const a = await createSqlJsHarness();
    const b = await createSqlJsHarness();
    device(a, 'dev-a');
    device(b, 'dev-b');

    // B is one hour behind and syncs with an empty outbox.
    const behind = () => T - HOUR;
    await engineFor(b, server, 'dev-b', behind).syncNow();
    expect(readSyncState(b.db, ACCOUNT).serverOffsetMs).toBe(HOUR);

    // A edits the record earlier in real time (its clock is correct).
    enqueueRecordUpsert(a.db, 'library_entries', 'manga-1', { marker: 'A' }, T + FIVE_MIN);
    await engineFor(a, server, 'dev-a', () => T + FIVE_MIN).syncNow();
    expect(server.recordPayload('library_entries', 'manga-1')).toEqual({ marker: 'A' });

    // B edits the same record ten minutes after A in real time, but its raw clock reads
    // T − 50 min. Without calibration this stamped below A and lost silently.
    enqueueRecordUpsert(
      b.db,
      'library_entries',
      'manga-1',
      { marker: 'B' },
      T - HOUR + 10 * 60_000,
    );
    await engineFor(b, server, 'dev-b', behind).syncNow();
    expect(server.recordPayload('library_entries', 'manga-1')).toEqual({ marker: 'B' });
  });

  it('rejects an absurd server time instead of jumping the clock far ahead (FU6)', async () => {
    const T = 1_700_000_000_000;
    const server = new FakeServer();
    // More than the 24 h bound: a broken response must not stamp this device in the future.
    server.nowMs = T + 48 * 3_600_000;
    const b = await createSqlJsHarness();
    device(b, 'dev-b');
    await engineFor(b, server, 'dev-b', () => T).syncNow();
    expect(readSyncState(b.db, ACCOUNT).serverOffsetMs).toBe(0);

    enqueueRecordUpsert(b.db, 'library_entries', 'manga-1', { marker: 'B' }, T + 1_000);
    const hlc = String(
      b.raw.exec("SELECT hlc FROM sync_outbox WHERE record_key = 'manga-1'")[0]?.values[0]?.[0],
    );
    expect(Number(hlc.slice(0, 16))).toBe(T + 1_000);
  });

  it('records the offset from a push response too (FU6)', async () => {
    const T = 1_700_000_000_000;
    const HOUR = 3_600_000;
    const server = new FakeServer();
    server.nowMs = T;
    const b = await createSqlJsHarness();
    device(b, 'dev-b');
    enqueueRecordUpsert(b.db, 'library_entries', 'manga-1', { marker: 'B' }, T - HOUR);
    const behind = () => T - HOUR;
    await engineFor(b, server, 'dev-b', behind).syncNow();
    expect(readSyncState(b.db, ACCOUNT).serverOffsetMs).toBe(HOUR);
  });
});

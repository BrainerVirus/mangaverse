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
  createLibraryCategory,
  deleteLibraryCategory,
  removeLibraryEntry,
  updateLibraryCategory,
  updateLibraryEntryReadingProgress,
} from '../repositories/library.js';
import { upsertChapterMetadata } from '../repositories/chapters.js';
import { upsertChapterReadState } from '../repositories/read-state.js';
import {
  changeReaderSettings,
  getProviderSettingsRecord,
  upsertAppSettings,
  upsertProviderSettingsRecord,
  upsertThemeSettings,
} from '../repositories/settings.js';
import { deleteInstalledExtension } from '../repositories/extensions.js';
import { getAppSettings } from '../repositories/settings.js';
import { createSyncEngine } from './engine.js';
import { enqueueRecordUpsert, readSyncState, setSyncSession } from './local-state.js';
import type { SyncSession, SyncTransport } from './types.js';
import { providerMappingKey, toChapterId, toMangaId, toProviderMappingId } from '@app/shared';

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
      readingRecapEnabled: true,
      imageCacheLimitBytes: 60_000_000,
    });
    await engineFor(a, server, 'dev-a').syncNow();
    await engineFor(b, server, 'dev-b').syncNow();

    const onB = await getAppSettings(b.db);
    expect(onB.explicitContent).toBe(true);
    // imageCacheLimitBytes and the reading recap opt-in are device-only; B keeps its defaults.
    expect(onB.imageCacheLimitBytes).toBe(defaults.imageCacheLimitBytes);
    expect(onB.readingRecapEnabled).toBe(false);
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

  it('converges read state by release id when the two devices raw chapter ids diverge', async () => {
    const server = new FakeServer();
    const a = await createSqlJsHarness();
    const b = await createSqlJsHarness();
    device(a, 'dev-a');
    device(b, 'dev-b');
    const { mangaId, mappingId } = await seedTitle(a, 'shared-release');
    await engineFor(a, server, 'dev-a').syncNow();
    await engineFor(b, server, 'dev-b').syncNow();

    const chapterA = await upsertChapterMetadata(a.db, {
      mangaId,
      providerMappingId: toProviderMappingId(mappingId),
      providerId: 'mangadex',
      providerChapterId: 'raw-a',
      releaseId: 'rel-1',
      title: 'Chapter 1',
      index: 1,
    });
    expect(chapterA.ok).toBe(true);
    if (!chapterA.ok) return;
    const mappingRowB = b.raw.exec('SELECT id, manga_id FROM manga_provider_mappings LIMIT 1')[0]!
      .values[0]!;
    const chapterB = await upsertChapterMetadata(b.db, {
      mangaId: toMangaId(String(mappingRowB[1])),
      providerMappingId: toProviderMappingId(String(mappingRowB[0])),
      providerId: 'mangadex',
      providerChapterId: 'raw-b',
      releaseId: 'rel-1',
      title: 'Chapter 1',
      index: 1,
    });
    expect(chapterB.ok).toBe(true);

    await upsertChapterReadState(a.db, {
      chapterId: toChapterId(chapterA.value.chapterId),
      mangaId,
      providerMappingId: toProviderMappingId(mappingId),
      progress: { readPercent: 60, lastPageIndex: 6, completed: false },
    });

    await engineFor(a, server, 'dev-a').syncNow();
    const pulled = await engineFor(b, server, 'dev-b').syncNow();
    expect(pulled.pendingHeld).toBe(0);
    expect(
      b.raw.exec('SELECT read_percent, last_page_index FROM chapter_read_state')[0]?.values,
    ).toEqual([[60, 6]]);
    // No duplicate chapter or read-state rows, and the pull is never echoed.
    expect(b.raw.exec('SELECT COUNT(*) FROM chapters')[0]?.values[0]?.[0]).toBe(1);
    expect(b.raw.exec('SELECT COUNT(*) FROM sync_outbox')[0]?.values[0]?.[0]).toBe(0);
  });

  it('propagates a provider contentSelection removal and rejects an older stale replay', async () => {
    const server = new FakeServer();
    const a = await createSqlJsHarness();
    const b = await createSqlJsHarness();
    device(a, 'dev-a');
    device(b, 'dev-b');
    await upsertProviderSettingsRecord(a.db, {
      providerId: 'mangadex',
      label: 'A',
      settings: { contentSelection: { kind: 'only', tags: ['ja'] }, enabled: true },
    });
    await upsertProviderSettingsRecord(b.db, {
      providerId: 'mangadex',
      label: 'B',
      settings: { contentSelection: { kind: 'only', tags: ['ja'] }, enabled: false },
    });
    // B already agrees locally; only A should seed the server in this fixture.
    b.raw.run('DELETE FROM sync_outbox');
    await engineFor(a, server, 'dev-a').syncNow();
    await engineFor(b, server, 'dev-b').syncNow();
    expect((await getProviderSettingsRecord(b.db, 'mangadex'))?.settings.contentSelection).toEqual({
      kind: 'only',
      tags: ['ja'],
    });

    await deleteInstalledExtension(a.db, 'mangadex');
    await engineFor(a, server, 'dev-a').syncNow();
    await engineFor(b, server, 'dev-b').syncNow();
    expect(await getProviderSettingsRecord(b.db, 'mangadex')).toEqual({
      label: 'B',
      settings: { enabled: false },
    });

    // A stale replica edit ordered before the tombstone is rejected by the server's
    // setting-field HLC and cannot restore the removed selection on either device.
    b.raw.run(
      `INSERT INTO sync_outbox
         (id, account_id, collection, record_key, field, hlc, device_id, op, payload_json, created_at)
       VALUES ('stale-replay', ?, 'provider_settings', 'mangadex', 'contentSelection',
         ?, 'dev-b', 'upsert', ?, '2026-01-01T00:00:00.000Z')`,
      [ACCOUNT, encodeHlc(1, 0), JSON.stringify({ value: { kind: 'all' } })],
    );
    const replay = await engineFor(b, server, 'dev-b').syncNow();
    // The stale rejection drops the outbox row (the server kept the tombstone).
    expect(replay.rejected).toEqual([]);
    expect(
      b.raw.exec("SELECT COUNT(*) FROM sync_outbox WHERE id = 'stale-replay'")[0]?.values,
    ).toEqual([[0]]);
    expect(await getProviderSettingsRecord(b.db, 'mangadex')).toEqual({
      label: 'B',
      settings: { enabled: false },
    });
    await engineFor(a, server, 'dev-a').syncNow();
    expect(await getProviderSettingsRecord(a.db, 'mangadex')).toBeUndefined();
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

describe('sync engine reset comparison', () => {
  const T0 = 1_700_000_000_000;

  function countOf(harness: SqlJsHarness, sql: string): number {
    return Number(harness.raw.exec(sql)[0]?.values[0]?.[0] ?? 0);
  }

  /** Records that this device once acknowledged a row, at a fixed old clock. */
  function ackRow(harness: SqlJsHarness, collection: string, recordKey: string, ms = T0): void {
    harness.raw.run(
      `INSERT INTO sync_acked (account_id, collection, record_key, field, hlc, device_id, server_seq, deleted, updated_at)
       VALUES (?, ?, ?, '', ?, 'dev-a', 1, 0, ?)`,
      [ACCOUNT, collection, recordKey, encodeHlc(ms, 0), new Date(ms).toISOString()],
    );
  }

  function clearOutbox(harness: SqlJsHarness): void {
    harness.raw.run('DELETE FROM sync_outbox');
  }

  function decisionFor(
    decisions: readonly { readonly key: string; readonly decision: string }[],
    collection: string,
    recordKey: string,
  ): string {
    return (
      decisions.find((entry) => entry.key === `${collection}\u0000${recordKey}`)?.decision ??
      'missing'
    );
  }

  it('leaves every acknowledged row in sync when the server still holds them', async () => {
    const server = new FakeServer();
    const a = await createSqlJsHarness();
    device(a, 'dev-a');
    const { mangaId } = await seedTitle(a, 'reset-present');
    await addLibraryEntry(a.db, { mangaId, status: 'reading' });
    const category = await createLibraryCategory(a.db, { name: 'Resettable' });
    expect(category.ok).toBe(true);
    if (!category.ok) return;
    await changeReaderSettings(a.db, { scope: 'global', patch: { fitMode: 'width' } });
    await upsertThemeSettings(a.db, { themeId: 'hanko-pop', dark: true });
    await engineFor(a, server, 'dev-a').syncNow();
    expect(countOf(a, 'SELECT COUNT(*) FROM sync_outbox')).toBe(0);

    // Acknowledged keys this client cannot read back locally must not be treated as
    // deletions: a malformed mapping key and a collection outside the local read switch.
    ackRow(a, 'manga_provider_mappings', 'no-separator');
    ackRow(a, 'tracking_links', 'some-link');

    const { decisions } = await engineFor(a, server, 'dev-a').resetComparison();

    const expectedKeys: readonly (readonly [string, string])[] = [
      ['manga_identities', mangaId],
      ['manga_provider_mappings', providerMappingKey('mangadex', 'reset-present')],
      ['library_entries', mangaId],
      ['categories', category.value],
      ['reader_preferences', 'global'],
      ['theme_preferences', 'global'],
      ['manga_provider_mappings', 'no-separator'],
      ['tracking_links', 'some-link'],
    ];
    for (const [collection, recordKey] of expectedKeys) {
      expect(decisionFor(decisions, collection, recordKey)).toBe('in-sync');
    }
    // Nothing was deleted locally and nothing new was queued for upload.
    expect(countOf(a, 'SELECT COUNT(*) FROM manga_identities')).toBe(1);
    expect(countOf(a, 'SELECT COUNT(*) FROM library_entries')).toBe(1);
    expect(countOf(a, 'SELECT COUNT(*) FROM categories')).toBe(1);
    expect(countOf(a, 'SELECT COUNT(*) FROM sync_outbox')).toBe(0);
  });

  it('keeps a server-deleted category deleted, and a locally edited one restored', async () => {
    const server = new FakeServer();

    // Unedited since it last synced: the server no longer has it, so it stays deleted.
    const stale = await createSqlJsHarness();
    device(stale, 'dev-a');
    const staleCategory = await createLibraryCategory(stale.db, { name: 'Gone' });
    expect(staleCategory.ok).toBe(true);
    if (!staleCategory.ok) return;
    ackRow(stale, 'categories', staleCategory.value);
    clearOutbox(stale);
    const staleResult = await engineFor(stale, server, 'dev-a').resetComparison();
    expect(decisionFor(staleResult.decisions, 'categories', staleCategory.value)).toBe(
      'keep-deleted',
    );
    expect(countOf(stale, 'SELECT COUNT(*) FROM categories')).toBe(0);

    // Edited locally after the acknowledgement: restored and queued for upload.
    const edited = await createSqlJsHarness();
    device(edited, 'dev-a');
    const editedCategory = await createLibraryCategory(edited.db, { name: 'Kept' });
    expect(editedCategory.ok).toBe(true);
    if (!editedCategory.ok) return;
    ackRow(edited, 'categories', editedCategory.value);
    clearOutbox(edited);
    await updateLibraryCategory(edited.db, editedCategory.value, { name: 'Kept and renamed' });
    // The pending edit stays in the outbox (that is what "edited since last sync"
    // reads); the restore re-enqueues from the local row itself.
    const editedResult = await engineFor(edited, server, 'dev-a').resetComparison();
    expect(decisionFor(editedResult.decisions, 'categories', editedCategory.value)).toBe('restore');
    expect(countOf(edited, "SELECT COUNT(*) FROM categories WHERE name = 'Kept and renamed'")).toBe(
      1,
    );
    const outbox = edited.raw.exec(
      "SELECT payload_json FROM sync_outbox WHERE collection = 'categories'",
    )[0]?.values;
    expect(outbox).toHaveLength(1);
    expect(String(outbox![0]![0])).toContain('Kept and renamed');
  });

  it('does not restore when the pending edit orders before the acknowledgement', async () => {
    const harness = await createSqlJsHarness();
    device(harness, 'dev-a');
    const category = await createLibraryCategory(harness.db, { name: 'Stale edit' });
    expect(category.ok).toBe(true);
    if (!category.ok) return;
    // Acknowledged far in the future relative to any edit made below.
    ackRow(harness, 'categories', category.value, Date.now() + 10 * 365 * 86_400_000);
    clearOutbox(harness);
    await updateLibraryCategory(harness.db, category.value, { name: 'Renamed too late' });

    const { decisions } = await engineFor(harness, new FakeServer(), 'dev-a').resetComparison();
    expect(decisionFor(decisions, 'categories', category.value)).toBe('keep-deleted');
    expect(countOf(harness, 'SELECT COUNT(*) FROM categories')).toBe(0);
  });

  it('treats an acknowledged row already gone locally as in sync, queueing nothing', async () => {
    const harness = await createSqlJsHarness();
    device(harness, 'dev-a');
    const category = await createLibraryCategory(harness.db, { name: 'Already gone' });
    expect(category.ok).toBe(true);
    if (!category.ok) return;
    ackRow(harness, 'categories', category.value);
    harness.raw.run('DELETE FROM categories WHERE id = ?', [category.value]);
    clearOutbox(harness);

    const { decisions } = await engineFor(harness, new FakeServer(), 'dev-a').resetComparison();
    expect(decisionFor(decisions, 'categories', category.value)).toBe('in-sync');
    expect(countOf(harness, 'SELECT COUNT(*) FROM sync_outbox')).toBe(0);
  });

  it('applies the server tombstone instead of the deleted server row', async () => {
    const server = new FakeServer();
    const a = await createSqlJsHarness();
    device(a, 'dev-a');
    const category = await createLibraryCategory(a.db, { name: 'Tombstoned' });
    expect(category.ok).toBe(true);
    if (!category.ok) return;
    await engineFor(a, server, 'dev-a').syncNow();
    await deleteLibraryCategory(a.db, category.value);
    await engineFor(a, server, 'dev-a').syncNow();

    // Device B still holds the category and once acknowledged it; the tombstone means
    // the server does not "presently hold" a live row, so B keeps it deleted.
    const b = await createSqlJsHarness();
    device(b, 'dev-b');
    b.raw.run("INSERT INTO categories (id, name, pinned) VALUES (?, 'Tombstoned', 0)", [
      category.value,
    ]);
    ackRow(b, 'categories', category.value);
    clearOutbox(b);

    const { decisions } = await engineFor(b, server, 'dev-b').resetComparison();
    expect(decisionFor(decisions, 'categories', category.value)).toBe('keep-deleted');
    expect(countOf(b, 'SELECT COUNT(*) FROM categories')).toBe(0);
  });

  it.each([
    ['manga_identities'],
    ['library_entries'],
    ['reader_preferences'],
    ['theme_preferences'],
  ] as const)('keeps a missing %s deleted locally', async (collection) => {
    const harness = await createSqlJsHarness();
    device(harness, 'dev-a');
    let recordKey: string;
    if (collection === 'manga_identities' || collection === 'library_entries') {
      const { mangaId } = await seedTitle(harness, `reset-${collection}`);
      if (collection === 'library_entries') {
        await addLibraryEntry(harness.db, { mangaId, status: 'reading' });
      }
      recordKey = mangaId;
    } else if (collection === 'reader_preferences') {
      await changeReaderSettings(harness.db, { scope: 'global', patch: { fitMode: 'height' } });
      recordKey = 'global';
    } else {
      await upsertThemeSettings(harness.db, { themeId: 'hanko-pop', dark: false });
      recordKey = 'global';
    }
    ackRow(harness, collection, recordKey);
    clearOutbox(harness);

    const { decisions } = await engineFor(harness, new FakeServer(), 'dev-a').resetComparison();
    expect(decisionFor(decisions, collection, recordKey)).toBe('keep-deleted');
    const remaining =
      collection === 'library_entries'
        ? countOf(harness, 'SELECT COUNT(*) FROM library_entries')
        : collection === 'manga_identities'
          ? countOf(harness, 'SELECT COUNT(*) FROM manga_identities')
          : collection === 'reader_preferences'
            ? countOf(harness, 'SELECT COUNT(*) FROM reader_preferences')
            : countOf(harness, 'SELECT COUNT(*) FROM theme_preferences');
    expect(remaining).toBe(0);
  });

  it('decides keep-deleted for an acknowledged mapping the server no longer holds', async () => {
    const harness = await createSqlJsHarness();
    device(harness, 'dev-a');
    await seedTitle(harness, 'reset-mapping');
    const recordKey = providerMappingKey('mangadex', 'reset-mapping');
    ackRow(harness, 'manga_provider_mappings', recordKey);
    clearOutbox(harness);

    const { decisions } = await engineFor(harness, new FakeServer(), 'dev-a').resetComparison();
    expect(decisionFor(decisions, 'manga_provider_mappings', recordKey)).toBe('keep-deleted');
    // The identity itself was never acknowledged as deleted, so it stays.
    expect(countOf(harness, 'SELECT COUNT(*) FROM manga_identities')).toBe(1);
  });
});

describe('sync engine push and pull edge paths', () => {
  function rawOutbox(
    harness: SqlJsHarness,
    row: {
      id?: string;
      collection: string;
      recordKey: string;
      field?: string | null;
      hlc?: string;
      op?: string;
      payloadJson?: string | null;
    },
  ): void {
    harness.raw.run(
      `INSERT INTO sync_outbox (id, account_id, collection, record_key, field, hlc, device_id, op, payload_json, created_at)
       VALUES (?, ?, ?, ?, ?, ?, 'dev-a', ?, ?, '2026-01-01T00:00:00.000Z')`,
      [
        row.id ?? 'outbox-1',
        ACCOUNT,
        row.collection,
        row.recordKey,
        row.field === undefined ? '' : row.field,
        row.hlc ?? encodeHlc(9_500_000, 0),
        row.op ?? 'upsert',
        row.payloadJson === undefined ? JSON.stringify({ id: 'x' }) : row.payloadJson,
      ],
    );
  }

  function stubTransport(overrides: Partial<SyncTransport>): SyncTransport {
    return {
      push: async () => ({
        kind: 'merged',
        result: { accepted: [], rejected: [], server_time: new Date().toISOString() },
      }),
      pull: async ({ cursor }) => ({
        cursor,
        has_more: false,
        records: [],
        setting_fields: [],
        server_time: new Date().toISOString(),
      }),
      deleteMyData: async () => ({ generation: 1 }),
      readGeneration: async () => 0,
      ...overrides,
    };
  }

  function acceptedFor(
    records: Parameters<SyncTransport['push']>[0]['records'],
  ): SyncPushResult['accepted'] {
    const accepted: SyncPushResult['accepted'][number][] = [];
    for (const item of records) {
      if ('fields' in item) {
        for (const [field, value] of Object.entries(item.fields)) {
          accepted.push({
            collection: item.collection,
            record_key: item.record_key,
            field,
            hlc: value.hlc,
            server_seq: 1,
          });
        }
        continue;
      }
      accepted.push({
        collection: item.collection,
        record_key: item.record_key,
        hlc: item.hlc,
        server_seq: 1,
      });
    }
    return accepted;
  }

  it('pushes rows with null field and payload fallbacks, and skips non-setting per-field rows', async () => {
    const harness = await createSqlJsHarness();
    device(harness, 'dev-a');
    rawOutbox(harness, {
      id: 'whole',
      collection: 'categories',
      recordKey: 'cat-raw',
      field: null,
      payloadJson: null,
      op: 'delete',
    });
    rawOutbox(harness, {
      id: 'field-skip',
      collection: 'categories',
      recordKey: 'cat-raw',
      field: 'not-a-setting',
      payloadJson: JSON.stringify({ value: 1 }),
    });
    rawOutbox(harness, {
      id: 'setting-no-value',
      collection: 'app_settings',
      recordKey: 'global',
      field: 'explicitContent',
      payloadJson: JSON.stringify({ other: 1 }),
    });
    const pushed: unknown[] = [];
    const server = new FakeServer();
    const engine = createSyncEngine({
      db: harness.db,
      transport: stubTransport({
        push: async (input) => {
          pushed.push(input);
          return {
            kind: 'merged',
            result: {
              accepted: acceptedFor(input.records),
              rejected: [],
              server_time: new Date().toISOString(),
            },
          };
        },
        readGeneration: async () => server.generation,
      }),
      session: { accountId: ACCOUNT, deviceId: 'dev-a', expectedGeneration: 0 },
    });

    const result = await engine.syncNow();
    expect(result.pushed).toBe(2);
    // The skipped per-field category row never appears in the input.
    expect((pushed[0] as { records: unknown[] }).records).toHaveLength(2);
    const pushedText = JSON.stringify(pushed[0]);
    expect(pushedText).toContain('"deleted":true');
    expect(pushedText).not.toContain('not-a-setting');
    // The settings value without a value key pushes null.
    expect(pushedText).toContain('"explicitContent":{"hlc"');
    expect(pushedText).toContain('"value":null');
    // The skip-only row remains in the outbox until a later pass can send nothing;
    // the empty-input break stops the loop without spinning.
    expect(
      harness.raw.exec("SELECT COUNT(*) FROM sync_outbox WHERE id = 'field-skip'")[0]
        ?.values[0]?.[0],
    ).toBe(1);
  });

  it('covers ack and stale-drop guards when outbox rows vanish or change during push', async () => {
    const harness = await createSqlJsHarness();
    device(harness, 'dev-a');
    rawOutbox(harness, { id: 'vanish', collection: 'categories', recordKey: 'cat-vanish' });
    rawOutbox(harness, { id: 'changed', collection: 'categories', recordKey: 'cat-changed' });

    const transport = stubTransport({
      push: async ({ records }) => {
        // Simulate a concurrent local edit removing one row and advancing another.
        harness.raw.run("DELETE FROM sync_outbox WHERE id = 'vanish'");
        harness.raw.run("UPDATE sync_outbox SET hlc = ? WHERE id = 'changed'", [
          encodeHlc(9_999_000, 0),
        ]);
        return {
          kind: 'merged',
          result: {
            accepted: records
              .filter((item) => !('fields' in item))
              .map((item) => ({
                collection: item.collection,
                // One accepted key is not in the index; one matches a vanished/changed row.
                record_key: 'not-in-index',
                hlc: 'hlc',
                server_seq: 1,
              }))
              .concat([
                {
                  collection: 'categories',
                  record_key: 'cat-vanish',
                  hlc: 'hlc',
                  server_seq: 2,
                },
                {
                  collection: 'categories',
                  record_key: 'cat-changed',
                  hlc: 'hlc',
                  server_seq: 3,
                },
              ]),
            rejected: [{ reason: 'stale', collection: 'categories', record_key: 'missing-stale' }],
            server_time: new Date().toISOString(),
          },
        };
      },
    });
    const first = await createSyncEngine({
      db: harness.db,
      transport,
      session: { accountId: ACCOUNT, deviceId: 'dev-a', expectedGeneration: 0 },
    }).syncNow();
    expect(first.stopped).toBeUndefined();
    expect(first.rejected).toEqual([]);
    expect(first.pushed).toBeGreaterThan(0);
    expect(harness.raw.exec('SELECT COUNT(*) FROM sync_outbox')[0]?.values[0]?.[0]).toBe(0);
    expect(
      harness.raw.exec(
        "SELECT COUNT(*) FROM sync_acked WHERE collection = 'categories' AND record_key = 'cat-changed'",
      )[0]?.values[0]?.[0],
    ).toBe(1);
    expect(
      harness.raw.exec(
        "SELECT COUNT(*) FROM sync_acked WHERE collection = 'categories' AND record_key = 'cat-vanish'",
      )[0]?.values[0]?.[0],
    ).toBe(0);

    // Second scenario: stale rejection of rows that vanish/change during push.
    const harness2 = await createSqlJsHarness();
    device(harness2, 'dev-a');
    rawOutbox(harness2, { id: 'stale-vanish', collection: 'categories', recordKey: 'cat-sv' });
    rawOutbox(harness2, { id: 'stale-changed', collection: 'categories', recordKey: 'cat-sc' });
    const second = await createSyncEngine({
      db: harness2.db,
      transport: stubTransport({
        push: async ({ records }) => {
          harness2.raw.run("DELETE FROM sync_outbox WHERE id = 'stale-vanish'");
          harness2.raw.run("UPDATE sync_outbox SET hlc = ? WHERE id = 'stale-changed'", [
            encodeHlc(9_999_000, 0),
          ]);
          return {
            kind: 'merged',
            result: {
              accepted: [],
              rejected: [
                { reason: 'other' },
                { reason: 'stale', collection: 'categories', record_key: 'unknown-stale' },
                ...records
                  .filter((item) => !('fields' in item))
                  .flatMap((item) => [
                    {
                      reason: 'stale' as const,
                      collection: item.collection,
                      record_key: item.record_key,
                    },
                  ]),
              ],
              server_time: 'not-a-date',
            },
          };
        },
      }),
      session: { accountId: ACCOUNT, deviceId: 'dev-a', expectedGeneration: 0 },
    }).syncNow();
    expect(second.stopped).toBeUndefined();
    expect(second.pushed).toBe(0);
    expect(second.rejected).toEqual([{ reason: 'other' }, { reason: 'other' }]);
    expect(harness2.raw.exec('SELECT COUNT(*) FROM sync_outbox')[0]?.values[0]?.[0]).toBe(0);
    expect(harness2.raw.exec('SELECT COUNT(*) FROM sync_acked')[0]?.values[0]?.[0]).toBe(0);
  });

  it('accepts a newer remote generation when the local state lags the expected one', async () => {
    const harness = await createSqlJsHarness();
    device(harness, 'dev-a');
    const { writeSyncState } = await import('./local-state.js');
    writeSyncState(harness.db, ACCOUNT, { generation: 7 }, Date.now());
    const server = new FakeServer();
    server.generation = 0;
    const result = await createSyncEngine({
      db: harness.db,
      transport: server,
      session: { accountId: ACCOUNT, deviceId: 'dev-a', expectedGeneration: 0 },
    }).syncNow();
    expect(result.stopped).toBeUndefined();
    expect(readSyncState(harness.db, ACCOUNT).generation).toBe(0);
  });

  it('stops pulling when a page makes no progress and retries later, and accepts multiple pages', async () => {
    const harness = await createSqlJsHarness();
    device(harness, 'dev-a');
    let pulls = 0;
    const held = await createSyncEngine({
      db: harness.db,
      transport: stubTransport({
        pull: async () => {
          pulls += 1;
          return {
            cursor: pulls,
            has_more: true,
            records: [
              {
                collection: 'manga_titles',
                record_key: 'orphan',
                hlc: encodeHlc(9_000_000 + pulls, 0),
                device_id: 'dev-remote',
                deleted: false,
                deleted_at: null,
                payload: { mangaId: 'missing-identity', value: 'Orphan' },
                updated_at: new Date().toISOString(),
                server_seq: pulls,
              },
            ],
            setting_fields: [],
            server_time: 'not-a-date',
          };
        },
      }),
      session: { accountId: ACCOUNT, deviceId: 'dev-a', expectedGeneration: 0 },
    }).syncNow();
    expect(held.pendingHeld).toBe(1);
    // The loop breaks after a page that applied nothing and held work, instead of spinning.
    expect(pulls).toBe(1);

    // A page with more data continues across has_more with a valid server time.
    const harness2 = await createSqlJsHarness();
    device(harness2, 'dev-a');
    let page = 0;
    const synced = await createSyncEngine({
      db: harness2.db,
      transport: stubTransport({
        pull: async () => {
          page += 1;
          return {
            cursor: page,
            has_more: page < 2,
            records:
              page === 1
                ? [
                    {
                      collection: 'categories',
                      record_key: 'cat-page-1',
                      hlc: encodeHlc(9_100_000, 0),
                      device_id: 'dev-remote',
                      deleted: false,
                      deleted_at: null,
                      payload: { id: 'cat-page-1', name: 'Page One' },
                      updated_at: new Date().toISOString(),
                      server_seq: 1,
                    },
                  ]
                : [],
            setting_fields: [],
            ...(page === 1 ? { server_time: new Date().toISOString() } : {}),
          };
        },
      }),
      session: { accountId: ACCOUNT, deviceId: 'dev-a', expectedGeneration: 0 },
    }).syncNow();
    expect(synced.pulled).toBe(1);
    expect(page).toBe(2);
  });

  it('keeps pulling past a page with no opened rows when has_more is true and cursor advances', async () => {
    const harness = await createSqlJsHarness();
    device(harness, 'dev-a');
    let calls = 0;
    const synced = await createSyncEngine({
      db: harness.db,
      transport: stubTransport({
        pull: async ({ cursor }) => {
          calls += 1;
          if (cursor === 0) {
            return {
              cursor: 2,
              has_more: true,
              records: [],
              setting_fields: [],
              server_time: new Date().toISOString(),
            };
          }
          return {
            cursor: 3,
            has_more: false,
            records: [
              {
                collection: 'categories',
                record_key: 'cat-after-unopened',
                hlc: encodeHlc(9_200_000, 0),
                device_id: 'dev-remote',
                deleted: false,
                deleted_at: null,
                payload: { id: 'cat-after-unopened', name: 'After Unopened Page' },
                updated_at: new Date().toISOString(),
                server_seq: 3,
              },
            ],
            setting_fields: [],
            server_time: new Date().toISOString(),
          };
        },
      }),
      session: { accountId: ACCOUNT, deviceId: 'dev-a', expectedGeneration: 0 },
    }).syncNow();
    expect(calls).toBe(2);
    expect(synced.pulled).toBe(1);
    expect(synced.cursor).toBe(3);
  });

  it('stops pulling when an empty page reports has_more without advancing the cursor', async () => {
    const harness = await createSqlJsHarness();
    device(harness, 'dev-a');
    let calls = 0;
    const synced = await createSyncEngine({
      db: harness.db,
      transport: stubTransport({
        pull: async ({ cursor }) => {
          calls += 1;
          return {
            cursor,
            has_more: true,
            records: [],
            setting_fields: [],
            server_time: new Date().toISOString(),
          };
        },
      }),
      session: { accountId: ACCOUNT, deviceId: 'dev-a', expectedGeneration: 0 },
    }).syncNow();
    expect(calls).toBe(1);
    expect(synced.pulled).toBe(0);
    expect(synced.cursor).toBe(0);
  });

  it('does not rewind the cursor when an empty pull page returns a lower cursor', async () => {
    const harness = await createSqlJsHarness();
    device(harness, 'dev-a');
    const { writeSyncState } = await import('./local-state.js');
    writeSyncState(harness.db, ACCOUNT, { cursor: 5 }, Date.now());
    const synced = await createSyncEngine({
      db: harness.db,
      transport: stubTransport({
        pull: async () => ({
          cursor: 2,
          has_more: false,
          records: [],
          setting_fields: [],
          server_time: new Date().toISOString(),
        }),
      }),
      session: { accountId: ACCOUNT, deviceId: 'dev-a', expectedGeneration: 0 },
    }).syncNow();
    expect(synced.cursor).toBe(5);
    expect(readSyncState(harness.db, ACCOUNT).cursor).toBe(5);
  });

  it('treats acknowledged rows missing locally as in sync without queueing deletes', async () => {
    const harness = await createSqlJsHarness();
    device(harness, 'dev-a');
    const keys: readonly (readonly [string, string])[] = [
      ['manga_identities', 'missing-identity'],
      ['manga_provider_mappings', providerMappingKey('mangadex', 'missing-remote')],
      ['library_entries', 'missing-identity'],
      ['categories', 'missing-category'],
      ['reader_preferences', 'global'],
      ['theme_preferences', 'global'],
    ];
    for (const [collection, recordKey] of keys) {
      harness.raw.run(
        `INSERT INTO sync_acked (account_id, collection, record_key, field, hlc, device_id, server_seq, deleted, updated_at)
         VALUES (?, ?, ?, '', ?, 'dev-a', 1, 0, '2026-01-01T00:00:00.000Z')`,
        [ACCOUNT, collection, recordKey, encodeHlc(1_700_000_000_000, 0)],
      );
    }
    const { decisions } = await createSyncEngine({
      db: harness.db,
      transport: stubTransport({}),
      session: { accountId: ACCOUNT, deviceId: 'dev-a', expectedGeneration: 0 },
    }).resetComparison();
    expect(decisions.every((entry) => entry.decision === 'in-sync')).toBe(true);
    expect(harness.raw.exec('SELECT COUNT(*) FROM sync_outbox')[0]?.values[0]?.[0]).toBe(0);
  });
});

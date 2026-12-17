import { describe, expect, it } from 'vitest';
import { createSqlJsHarness, type SqlJsHarness } from '../testing/sqljs-harness.js';
import { getReadingRecap } from './reading-recap.js';

function seedIdentity(raw: SqlJsHarness['raw'], id: string) {
  raw.run(
    `INSERT INTO manga_identities
      (id, canonical_title, status, content_rating, merged, default_provider_mapping_id)
     VALUES (?, ?, 'ongoing', 'safe', 0, ?)`,
    [id, `Title ${id}`, `map-${id}`],
  );
}

function addHistory(
  raw: SqlJsHarness['raw'],
  id: string,
  mangaId: string,
  chapterId: string,
  readAt: string,
) {
  raw.run(
    `INSERT INTO reading_history (id, manga_id, chapter_id, read_at, provider_mapping_id)
     VALUES (?, ?, ?, ?, NULL)`,
    [id, mangaId, chapterId, readAt],
  );
}

function addLibraryEntry(
  raw: SqlJsHarness['raw'],
  id: string,
  mangaId: string,
  addedAt: string | null,
) {
  raw.run(
    `INSERT INTO library_entries
      (id, manga_id, favorite, status, unread_count, added_at, updated_at)
     VALUES (?, ?, 0, 'reading', 0, ?, NULL)`,
    [id, mangaId, addedAt],
  );
}

describe('getReadingRecap repository', () => {
  it('returns zero counts and the range on an empty database', async () => {
    const { db, raw } = await createSqlJsHarness();
    const recap = await getReadingRecap(db, {
      period: 'week',
      timeZone: 'UTC',
      now: '2026-12-16T15:30:00.000Z',
    });
    expect(recap).toEqual({
      period: 'week',
      timeZone: 'UTC',
      start: '2026-12-14T00:00:00.000Z',
      end: '2026-12-21T00:00:00.000Z',
      chaptersRead: 0,
      seriesRead: 0,
      newTitles: 0,
    });
    raw.close();
  });

  it('dedupes checkpoints by chapter, counts distinct series and applies [start, end) boundaries', async () => {
    const { db, raw } = await createSqlJsHarness();
    seedIdentity(raw, 'm-a');
    seedIdentity(raw, 'm-b');
    seedIdentity(raw, 'm-c');
    seedIdentity(raw, 'm-d');

    // Week range in UTC: [2026-12-14T00:00:00.000Z, 2026-12-21T00:00:00.000Z).
    addHistory(raw, 'h1', 'm-a', 'ch-1', '2026-12-14T00:00:00.000Z'); // start inclusive
    addHistory(raw, 'h2', 'm-a', 'ch-1', '2026-12-15T10:00:00.000Z'); // duplicate chapter
    addHistory(raw, 'h3', 'm-a', 'ch-2', '2026-12-16T09:00:00.000Z');
    addHistory(raw, 'h4', 'm-b', 'ch-3', '2026-12-20T23:59:59.999Z');
    addHistory(raw, 'h5', 'm-b', 'ch-4', '2026-12-21T00:00:00.000Z'); // end exclusive
    addHistory(raw, 'h6', 'm-a', 'ch-5', '2026-12-13T23:59:59.999Z'); // before start

    addLibraryEntry(raw, 'lib-a', 'm-a', '2026-12-14T00:00:00.000Z'); // start inclusive
    addLibraryEntry(raw, 'lib-b', 'm-b', '2026-12-21T00:00:00.000Z'); // end exclusive
    addLibraryEntry(raw, 'lib-c', 'm-c', '2026-12-13T23:59:59.999Z'); // before start
    addLibraryEntry(raw, 'lib-null', 'm-d', null); // legacy row without addedAt

    const recap = await getReadingRecap(db, {
      period: 'week',
      timeZone: 'UTC',
      now: '2026-12-16T15:30:00.000Z',
    });
    expect(recap).toMatchObject({
      chaptersRead: 3,
      seriesRead: 2,
      newTitles: 1,
    });
    raw.close();
  });

  it('buckets by the local calendar in the requested time zone', async () => {
    const { db, raw } = await createSqlJsHarness();
    seedIdentity(raw, 'm-a');
    // 07:00Z on 2026-12-14 is Sunday 23:00 in Los Angeles (previous week) but
    // Monday 21:00 in Kiritimati (current week).
    addHistory(raw, 'h1', 'm-a', 'ch-1', '2026-12-14T07:00:00.000Z');

    const la = await getReadingRecap(db, {
      period: 'week',
      timeZone: 'America/Los_Angeles',
      now: '2026-12-16T15:30:00.000Z',
    });
    expect(la).toMatchObject({
      start: '2026-12-14T08:00:00.000Z',
      end: '2026-12-21T08:00:00.000Z',
      chaptersRead: 0,
      seriesRead: 0,
    });

    const kiribati = await getReadingRecap(db, {
      period: 'week',
      timeZone: 'Pacific/Kiritimati',
      now: '2026-12-16T15:30:00.000Z',
    });
    expect(kiribati).toMatchObject({
      chaptersRead: 1,
      seriesRead: 1,
    });
    raw.close();
  });

  it('uses the calendar month and crosses the year boundary', async () => {
    const { db, raw } = await createSqlJsHarness();
    seedIdentity(raw, 'm-a');
    seedIdentity(raw, 'm-b');
    addHistory(raw, 'h1', 'm-a', 'ch-dec', '2026-12-01T00:00:00.000Z');
    addHistory(raw, 'h2', 'm-a', 'ch-jan', '2027-01-01T00:00:00.000Z');
    addHistory(raw, 'h3', 'm-a', 'ch-nov', '2026-11-30T23:59:59.999Z');
    addLibraryEntry(raw, 'lib-dec', 'm-a', '2026-12-31T23:59:59.999Z');
    addLibraryEntry(raw, 'lib-jan', 'm-b', '2027-01-01T00:00:00.000Z');

    const recap = await getReadingRecap(db, {
      period: 'month',
      timeZone: 'UTC',
      now: '2026-12-16T15:30:00.000Z',
    });
    expect(recap).toEqual({
      period: 'month',
      timeZone: 'UTC',
      start: '2026-12-01T00:00:00.000Z',
      end: '2027-01-01T00:00:00.000Z',
      chaptersRead: 1,
      seriesRead: 1,
      newTitles: 1,
    });
    raw.close();
  });

  it('rejects an invalid now instant', async () => {
    const { db, raw } = await createSqlJsHarness();
    await expect(
      getReadingRecap(db, { period: 'week', timeZone: 'UTC', now: 'not-a-date' }),
    ).rejects.toThrow('Reading recap needs a valid now instant.');
    raw.close();
  });
});

import { eq } from 'drizzle-orm';
import { describe, expect, it, vi } from 'vitest';
import { toChapterId, toChapterPageId, toMangaId, toProviderId } from '@app/shared';
import { createSqlJsHarness } from '../testing/sqljs-harness.js';
import { mangaIdentities, mangaTitles, readingHistory } from '../schema.js';
import { createMangaIdentityWithInitialMapping } from './identities.js';
import { addProviderMapping } from './identities.js';
import { addLibraryEntry, getLibraryEntryForManga } from './library.js';
import { getReadingRecap } from './reading-recap.js';
import { upsertChapterWithPages } from './chapters.js';
import {
  appendReadingHistory,
  clearReadingHistory,
  deleteReadingHistoryEntries,
  restoreReadingHistoryEntries,
  getChapterReadState,
  listReadingHistory,
  markPreviousChaptersCompleted,
  queryReadingHistory,
  refreshLibraryUnreadCount,
  setChapterCompleted,
  upsertChapterReadState,
} from './read-state.js';

async function seed() {
  const { db, raw } = await createSqlJsHarness();
  const created = await createMangaIdentityWithInitialMapping(db, {
    canonicalTitle: 'Read state fixture',
    status: 'ongoing',
    contentRating: 'safe',
    providerId: toProviderId('prov-a'),
    providerMangaId: 'read-state',
  });
  if (!created.ok) throw new Error(created.error.message);
  const { mangaId, mappingId } = created.value;
  await addLibraryEntry(db, { mangaId, status: 'reading' });

  const ids = [toChapterId('ch-1'), toChapterId('ch-2'), toChapterId('ch-3')];
  for (const [index, chapterId] of ids.entries()) {
    await upsertChapterWithPages(db, {
      chapterId,
      mangaId,
      providerMappingId: mappingId,
      providerId: 'prov-a',
      title: `Chapter ${index + 1}`,
      index: index + 1,
      pages: [0, 1].map((pageIndex) => ({
        id: toChapterPageId(`${chapterId}-${pageIndex}`),
        index: pageIndex,
        image: { url: `https://example.com/${chapterId}/${pageIndex}.jpg` },
      })),
    });
  }
  return { db, raw, mangaId, mappingId, ids };
}

describe('setChapterCompleted', () => {
  it('Given a chapter, When marking read then unread, Then progress and the library unread count both follow', async () => {
    const { db, raw, mangaId, mappingId, ids } = await seed();
    expect(await refreshLibraryUnreadCount(db, mangaId, mappingId)).toBe(3);

    expect((await setChapterCompleted(db, ids[1]!, true)).ok).toBe(true);
    expect(await getChapterReadState(db, ids[1]!)).toMatchObject({
      progress: { completed: true, readPercent: 100, lastPageIndex: 1 },
    });
    expect((await getLibraryEntryForManga(db, mangaId))?.unreadCount).toBe(2);

    // Unread clears the completion and the page, without the read timestamp
    // guard rejecting the backwards move.
    expect((await setChapterCompleted(db, ids[1]!, false)).ok).toBe(true);
    expect(await getChapterReadState(db, ids[1]!)).toMatchObject({
      progress: { completed: false, readPercent: 0, lastPageIndex: 0 },
    });
    expect((await getLibraryEntryForManga(db, mangaId))?.unreadCount).toBe(3);
    raw.close();
  });

  it('Given a read state written in the same millisecond, When marking unread, Then the explicit action still wins', async () => {
    const { db, raw, mangaId, ids } = await seed();
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-01-01T00:00:00.000Z'));
    try {
      expect((await setChapterCompleted(db, ids[1]!, true)).ok).toBe(true);
      expect((await setChapterCompleted(db, ids[1]!, false)).ok).toBe(true);
      expect(await getChapterReadState(db, ids[1]!)).toMatchObject({
        progress: { completed: false, readPercent: 0, lastPageIndex: 0 },
      });
      expect((await getLibraryEntryForManga(db, mangaId))?.unreadCount).toBe(3);
    } finally {
      vi.useRealTimers();
      raw.close();
    }
  });

  it('Given a missing chapter, When marking it read, Then it reports the missing chapter', async () => {
    const { db, raw } = await seed();
    const result = await setChapterCompleted(db, toChapterId('missing'), true);
    expect(result).toMatchObject({ ok: false, error: { code: 'db.read_state.chapter_missing' } });
    raw.close();
  });
});

describe('markPreviousChaptersCompleted', () => {
  it('Given a middle chapter open, When marking previous read, Then only earlier chapters of that mapping change and unread counts refresh', async () => {
    const { db, raw, mangaId, ids } = await seed();

    // A second mapping from the same provider must be left untouched.
    const second = await addProviderMapping(db, {
      mangaId,
      providerId: toProviderId('prov-a'),
      providerMangaId: 'read-state-second',
    });
    if (!second.ok) throw new Error(second.error.message);
    for (const index of [1, 2]) {
      await upsertChapterWithPages(db, {
        chapterId: toChapterId(`second-${index}`),
        mangaId,
        providerMappingId: second.value,
        providerId: 'prov-a',
        title: `Second ${index}`,
        index,
        pages: [],
      });
    }

    expect(await markPreviousChaptersCompleted(db, ids[2]!)).toMatchObject({
      ok: true,
      value: { updated: 2 },
    });
    expect((await getChapterReadState(db, ids[0]!))?.progress.completed).toBe(true);
    expect((await getChapterReadState(db, ids[1]!))?.progress.completed).toBe(true);
    expect(await getChapterReadState(db, ids[2]!)).toBeUndefined();
    expect(await getChapterReadState(db, toChapterId('second-1'))).toBeUndefined();
    expect(await getChapterReadState(db, toChapterId('second-2'))).toBeUndefined();
    expect((await getLibraryEntryForManga(db, mangaId))?.unreadCount).toBe(1);
    raw.close();
  });

  it('Given the first chapter open, When marking previous read, Then nothing is written', async () => {
    const { db, raw, mangaId, ids } = await seed();
    expect(await markPreviousChaptersCompleted(db, ids[0]!)).toMatchObject({
      ok: true,
      value: { updated: 0 },
    });
    expect((await getLibraryEntryForManga(db, mangaId))?.unreadCount).toBe(3);
    raw.close();
  });
});

describe('reading history data layer (#764 H1)', () => {
  it('deduplicates repeated saves of the same chapter on the same UTC day while keeping separate days', async () => {
    const { db, raw, mangaId, mappingId, ids } = await seed();

    await appendReadingHistory(db, {
      mangaId,
      chapterId: ids[0]!,
      providerMappingId: mappingId,
      readAt: '2026-12-26T10:00:00.000Z',
    });
    await appendReadingHistory(db, {
      mangaId,
      chapterId: ids[0]!,
      providerMappingId: mappingId,
      readAt: '2026-12-26T10:15:00.000Z',
    });
    // Out-of-order older save on the same day does not move readAt backwards.
    await appendReadingHistory(db, {
      mangaId,
      chapterId: ids[0]!,
      readAt: '2026-12-26T09:30:00.000Z',
    });
    // Reading the same chapter on another day keeps its own row.
    await appendReadingHistory(db, {
      mangaId,
      chapterId: ids[0]!,
      readAt: '2026-12-25T20:00:00.000Z',
    });

    const rawRows = await listReadingHistory(db);
    expect(rawRows).toHaveLength(2);
    expect(rawRows.map((row) => row.readAt)).toEqual([
      '2026-12-26T10:15:00.000Z',
      '2026-12-25T20:00:00.000Z',
    ]);
    raw.close();
  });

  it('collapses legacy same-day duplicate rows on read without rewriting them and deletes all collapsed rowIds', async () => {
    const { db, raw, mangaId, mappingId, ids } = await seed();
    // Simulate legacy pre-H1 rows written per progress save.
    await db.insert(readingHistory).values([
      {
        id: 'legacy-1',
        mangaId,
        chapterId: ids[0]!,
        readAt: '2026-12-20T11:00:00.000Z',
        providerMappingId: mappingId,
      },
      {
        id: 'legacy-2',
        mangaId,
        chapterId: ids[0]!,
        readAt: '2026-12-20T11:10:00.000Z',
        providerMappingId: mappingId,
      },
      {
        id: 'legacy-3',
        mangaId,
        chapterId: ids[1]!,
        readAt: '2026-12-20T12:00:00.000Z',
        providerMappingId: mappingId,
      },
    ]);

    const result = await queryReadingHistory(db, { timeZone: 'UTC' });
    expect(result.total).toBe(2);
    expect(result.hasMore).toBe(false);
    expect(result.items[0]).toMatchObject({
      id: 'legacy-3',
      rowIds: ['legacy-3'],
      mangaTitle: 'Read state fixture',
      chapterId: ids[1],
      chapterTitle: 'Chapter 2',
      chapterIndex: 2,
      providerId: 'prov-a',
      readAt: '2026-12-20T12:00:00.000Z',
    });
    expect(result.items[1]).toMatchObject({
      id: 'legacy-2',
      rowIds: ['legacy-2', 'legacy-1'],
      chapterId: ids[0],
      chapterIndex: 1,
      readAt: '2026-12-20T11:10:00.000Z',
    });
    // Raw rows were not rewritten on read.
    expect(await listReadingHistory(db)).toHaveLength(3);

    // Deleting the collapsed item removes every underlying duplicate row.
    const removed = await deleteReadingHistoryEntries(db, result.items[1]!.rowIds);
    expect(removed.deleted).toBe(2);
    expect((await listReadingHistory(db)).map((row) => row.id)).toEqual(['legacy-3']);

    // Undo puts the same rows back once; a row whose title is gone is skipped.
    const orphan = { ...removed.rows[0]!, id: 'orphan', mangaId: toMangaId('gone') };
    expect(await restoreReadingHistoryEntries(db, [...removed.rows, orphan])).toEqual({
      restored: 2,
    });
    expect(await restoreReadingHistoryEntries(db, removed.rows)).toEqual({ restored: 0 });
    expect(await queryReadingHistory(db, { timeZone: 'UTC' })).toEqual(result);
    raw.close();
  });

  it('filters reading history by canonical and alternative titles and paginates collapsed items', async () => {
    const { db, raw, mangaId, ids } = await seed();
    const second = await createMangaIdentityWithInitialMapping(db, {
      canonicalTitle: 'Éclair Chronicles',
      status: 'ongoing',
      contentRating: 'safe',
      providerId: toProviderId('prov-b'),
      providerMangaId: 'eclair-1',
    });
    if (!second.ok) throw new Error(second.error.message);
    db.update(mangaIdentities)
      .set({ coverImageUrl: 'https://example.com/eclair.jpg' })
      .where(eq(mangaIdentities.id, second.value.mangaId))
      .run();
    db.insert(mangaTitles)
      .values({ id: 'alt-title-1', mangaId: second.value.mangaId, value: 'Lightning Pastry' })
      .run();
    const eclairChapter = toChapterId('eclair-ch-1');
    await upsertChapterWithPages(db, {
      chapterId: eclairChapter,
      mangaId: second.value.mangaId,
      providerMappingId: second.value.mappingId,
      providerId: 'prov-b',
      title: 'Prologue',
      index: 1,
      pages: [],
    });

    await appendReadingHistory(db, {
      mangaId,
      chapterId: ids[0]!,
      readAt: '2026-12-26T08:00:00.000Z',
    });
    await appendReadingHistory(db, {
      mangaId: second.value.mangaId,
      chapterId: eclairChapter,
      readAt: '2026-12-26T09:00:00.000Z',
    });
    await appendReadingHistory(db, {
      mangaId,
      chapterId: ids[1]!,
      readAt: '2026-12-26T10:00:00.000Z',
    });

    const byCanonical = await queryReadingHistory(db, { query: 'ÉCLAIR', timeZone: 'UTC' });
    expect(byCanonical.total).toBe(1);
    expect(byCanonical.items[0]).toMatchObject({
      mangaTitle: 'Éclair Chronicles',
      coverImageUrl: 'https://example.com/eclair.jpg',
      providerId: 'prov-b',
    });

    const byAlt = await queryReadingHistory(db, { query: 'pastry', timeZone: 'UTC' });
    expect(byAlt.total).toBe(1);
    expect(byAlt.items[0]?.mangaId).toBe(second.value.mangaId);

    const page1 = await queryReadingHistory(db, { limit: 2, offset: 0, timeZone: 'UTC' });
    expect(page1.total).toBe(3);
    expect(page1.hasMore).toBe(true);
    expect(page1.items.map((item) => item.chapterId)).toEqual([ids[1], eclairChapter]);

    const page2 = await queryReadingHistory(db, { limit: 2, offset: 2, timeZone: 'UTC' });
    expect(page2.total).toBe(3);
    expect(page2.hasMore).toBe(false);
    expect(page2.items.map((item) => item.chapterId)).toEqual([ids[0]]);
    raw.close();
  });

  it('clears by time period (hour, today, 7d, 30d, all) without touching read progress or read marks, while updating recap stats', async () => {
    const { db, raw, mangaId, mappingId, ids } = await seed();
    const now = '2026-12-26T15:00:00.000Z';

    // Mark ch-1 completed so we can verify progress survives every history clear.
    await upsertChapterReadState(db, {
      chapterId: ids[0]!,
      mangaId,
      providerMappingId: mappingId,
      progress: {
        readPercent: 100,
        lastPageIndex: 1,
        completed: true,
        startedAt: '2026-12-26T14:30:00.000Z',
        updatedAt: '2026-12-26T14:30:00.000Z',
      },
    });
    await refreshLibraryUnreadCount(db, mangaId, mappingId);

    // Seed 5 entries spanning every clear window.
    await appendReadingHistory(db, {
      mangaId,
      chapterId: ids[0]!,
      readAt: '2026-12-26T14:30:00.000Z', // within last hour
    });
    await appendReadingHistory(db, {
      mangaId,
      chapterId: ids[1]!,
      readAt: '2026-12-26T02:00:00.000Z', // today (UTC), older than 1 hour
    });
    await appendReadingHistory(db, {
      mangaId,
      chapterId: ids[2]!,
      readAt: '2026-12-23T12:00:00.000Z', // within 7 days
    });
    await appendReadingHistory(db, {
      mangaId,
      chapterId: ids[0]!,
      readAt: '2026-12-05T12:00:00.000Z', // within 30 days
    });
    await appendReadingHistory(db, {
      mangaId,
      chapterId: ids[1]!,
      readAt: '2026-10-01T12:00:00.000Z', // older than 30 days
    });

    const recapBefore = await getReadingRecap(db, { period: 'week', timeZone: 'UTC', now });
    expect(recapBefore.chaptersRead).toBe(3);

    expect(await clearReadingHistory(db, { period: 'hour', timeZone: 'UTC', now })).toMatchObject({
      deleted: 1,
      rows: [{ readAt: '2026-12-26T14:30:00.000Z' }],
    });
    expect(await listReadingHistory(db)).toHaveLength(4);

    expect(await clearReadingHistory(db, { period: 'today', timeZone: 'UTC', now })).toMatchObject({
      deleted: 1,
      rows: [{ readAt: '2026-12-26T02:00:00.000Z' }],
    });
    expect(await listReadingHistory(db)).toHaveLength(3);

    expect(await clearReadingHistory(db, { period: '7d', timeZone: 'UTC', now })).toMatchObject({
      deleted: 1,
      rows: [{ readAt: '2026-12-23T12:00:00.000Z' }],
    });
    expect(await listReadingHistory(db)).toHaveLength(2);
    // Activity recap drops after clearing this week's history.
    const recapAfterWeekClear = await getReadingRecap(db, { period: 'week', timeZone: 'UTC', now });
    expect(recapAfterWeekClear.chaptersRead).toBe(0);

    expect(await clearReadingHistory(db, { period: '30d', timeZone: 'UTC', now })).toMatchObject({
      deleted: 1,
      rows: [{ readAt: '2026-12-05T12:00:00.000Z' }],
    });
    expect(await listReadingHistory(db)).toHaveLength(1);

    // Clearing everything has no Undo, so it returns no rows.
    expect(await clearReadingHistory(db, { period: 'all', timeZone: 'UTC', now })).toEqual({
      deleted: 1,
      rows: [],
    });
    expect(await listReadingHistory(db)).toHaveLength(0);

    // Chapter progress and library unread counts remain completely intact.
    expect(await getChapterReadState(db, ids[0]!)).toMatchObject({
      progress: { completed: true, readPercent: 100, lastPageIndex: 1 },
    });
    expect((await getLibraryEntryForManga(db, mangaId))?.unreadCount).toBe(2);
    raw.close();
  });
});

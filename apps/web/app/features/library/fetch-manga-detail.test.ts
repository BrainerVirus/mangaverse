// @vitest-environment node
import { describe, expect, it } from 'vitest';
import {
  addLibraryEntry,
  createMangaIdentityWithInitialMapping,
  updateLibraryEntryReadingProgress,
  upsertChapterReadState,
  upsertChapterWithPages,
  createSqlJsHarness,
} from '@/data/testing';
import { toChapterId, toMangaId, toProviderId } from '@app/shared';
import {
  fetchMangaDetail,
  fetchNextUnreadChapter,
  countLoadedChapters,
  fetchStartChapter,
} from './fetch-manga-detail.js';

describe('fetchMangaDetail', () => {
  it('returns null when manga identity is missing', async () => {
    const { db } = await createSqlJsHarness();
    const detail = await fetchMangaDetail(db, toMangaId('missing-manga'));
    expect(detail).toBeNull();
  });

  it('never returns undefined for dev-style ids missing from local db', async () => {
    const { db } = await createSqlJsHarness();
    const detail = await fetchMangaDetail(db, toMangaId('dev-md-801513ba-test'));
    expect(detail).not.toBeUndefined();
    expect(detail).toBeNull();
  });

  it('returns manga identity, chapters, and library entry from local db', async () => {
    const { db } = await createSqlJsHarness();

    const created = await createMangaIdentityWithInitialMapping(db, {
      canonicalTitle: 'Detail Target',
      status: 'ongoing',
      contentRating: 'safe',
      providerId: toProviderId('prov-a'),
      providerMangaId: 'detail-1',
      language: 'en',
    });
    expect(created.ok).toBe(true);
    if (!created.ok) return;

    const { mangaId, mappingId } = created.value;

    await upsertChapterWithPages(db, {
      chapterId: toChapterId('chapter-1'),
      mangaId,
      providerMappingId: mappingId,
      title: 'Chapter 1',
      index: 1,
      pages: [],
    });

    await addLibraryEntry(db, { mangaId, status: 'reading' });

    const detail = await fetchMangaDetail(db, mangaId);
    expect(detail).toBeDefined();
    expect(detail?.manga.canonicalTitle).toBe('Detail Target');
    expect(detail?.chapters).toHaveLength(1);
    expect(detail?.libraryEntry?.mangaId).toBe(mangaId);
    expect(detail?.continueChapterId).toBe(toChapterId('chapter-1'));
  });

  it('finds the next unread chapter after the last read, or none once all are read', async () => {
    const { db } = await createSqlJsHarness();
    const created = await createMangaIdentityWithInitialMapping(db, {
      canonicalTitle: 'Unread Target',
      status: 'ongoing',
      contentRating: 'safe',
      providerId: toProviderId('prov-a'),
      providerMangaId: 'unread-1',
      language: 'en',
    });
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    const { mangaId, mappingId } = created.value;
    for (const index of [1, 2, 3]) {
      await upsertChapterWithPages(db, {
        chapterId: toChapterId(`unread-ch-${String(index)}`),
        mangaId,
        providerMappingId: mappingId,
        providerId: toProviderId('prov-a'),
        providerChapterId: `unread-remote-${String(index)}`,
        title: `Chapter ${String(index)}`,
        index,
        pages: [],
      });
    }
    await addLibraryEntry(db, { mangaId, status: 'reading' });
    expect((await fetchNextUnreadChapter(db, mangaId))?.id).toBe(toChapterId('unread-ch-1'));
    expect((await fetchStartChapter(db, mangaId))?.id).toBe(toChapterId('unread-ch-1'));
    expect(await countLoadedChapters(db, mangaId)).toBe(3);
    expect(await countLoadedChapters(db, toMangaId('missing-title'))).toBe(0);

    await upsertChapterReadState(db, {
      chapterId: toChapterId('unread-ch-1'),
      mangaId,
      providerMappingId: mappingId,
      progress: { readPercent: 100, lastPageIndex: 1, completed: true },
    });
    await updateLibraryEntryReadingProgress(db, {
      mangaId,
      chapterId: toChapterId('unread-ch-1'),
      progressPercent: 100,
    });
    expect((await fetchNextUnreadChapter(db, mangaId))?.id).toBe(toChapterId('unread-ch-2'));

    for (const index of [2, 3]) {
      await upsertChapterReadState(db, {
        chapterId: toChapterId(`unread-ch-${String(index)}`),
        mangaId,
        providerMappingId: mappingId,
        progress: { readPercent: 100, lastPageIndex: 1, completed: true },
      });
    }
    expect(await fetchNextUnreadChapter(db, mangaId)).toBeUndefined();
    // Starting goes back to the chapter last open, even with every chapter read.
    await updateLibraryEntryReadingProgress(db, {
      mangaId,
      chapterId: toChapterId('unread-ch-2'),
      progressPercent: 100,
    });
    expect((await fetchStartChapter(db, mangaId))?.id).toBe(toChapterId('unread-ch-2'));
    expect(await fetchStartChapter(db, toMangaId('missing-title'))).toBeUndefined();
    expect(await fetchNextUnreadChapter(db, toMangaId('missing-title'))).toBeUndefined();
  });
});

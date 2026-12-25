// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { toChapterId, toMangaId } from '@app/shared';
import {
  createMangaIdentityWithInitialMapping,
  createSqlJsHarness,
  upsertChapterWithPages,
  upsertDownload,
  type AppDrizzleDb,
} from '@/data/testing';
import { libraryQueryKeys } from '@/features/library/query-keys.js';
import { fetchLibraryOfflineSummaries } from './fetch-library-offline.js';
import { listChaptersForManga } from '@/data/manga-detail-repository';
import { chapterRows, summarizeOfflineRows } from '@/features/library/chapter-rows.js';
import { fetchMangaDownloads } from './fetch-manga-downloads.js';
import { offlineSummaryFromCounts } from './offline-summary.js';

async function addTitle(db: AppDrizzleDb, title: string) {
  const created = await createMangaIdentityWithInitialMapping(db, {
    canonicalTitle: title,
    status: 'ongoing',
    contentRating: 'safe',
    providerId: 'mangadex',
    providerMangaId: title,
  });
  if (!created.ok) throw new Error('expected identity');
  return created.value;
}

async function addChapter(
  db: AppDrizzleDb,
  title: Awaited<ReturnType<typeof addTitle>>,
  chapterId: string,
  index: number,
  release: { readonly language?: string; readonly volume?: string } = {},
): Promise<void> {
  const result = await upsertChapterWithPages(db, {
    chapterId: toChapterId(chapterId),
    mangaId: title.mangaId,
    providerMappingId: title.mappingId,
    title: `Chapter ${index}`,
    index,
    pages: [],
    releaseId: chapterId,
    ...release,
  });
  if (!result.ok) throw new Error('expected chapter');
}

describe('fetchLibraryOfflineSummaries', () => {
  it('returns one summary per requested title in a single bulk read', async () => {
    const { db } = await createSqlJsHarness();
    const partialTitle = await addTitle(db, 'partial');
    await addChapter(db, partialTitle, 'p-1', 1);
    await addChapter(db, partialTitle, 'p-2', 2);
    await addChapter(db, partialTitle, 'p-3', 3);
    await upsertDownload(db, {
      chapterId: 'p-1',
      mangaId: partialTitle.mangaId,
      providerId: 'mangadex',
      status: 'complete',
    });
    await upsertDownload(db, {
      chapterId: 'p-2',
      mangaId: partialTitle.mangaId,
      providerId: 'mangadex',
      status: 'failed',
    });
    await addChapter(db, partialTitle, 'p-4', 4);

    const completeTitle = await addTitle(db, 'complete');
    await addChapter(db, completeTitle, 'c-1', 1);
    await upsertDownload(db, {
      chapterId: 'c-1',
      mangaId: completeTitle.mangaId,
      providerId: 'mangadex',
      status: 'partial',
    });

    const unavailableId = toMangaId('no-chapters');
    const requested = [partialTitle.mangaId, completeTitle.mangaId, unavailableId];
    const summaries = await fetchLibraryOfflineSummaries(db, requested);

    expect([...summaries.keys()]).toEqual(requested);
    const partial = summaries.get(partialTitle.mangaId);
    expect(partial).toEqual({
      state: 'partial',
      offlineChapters: 1,
      totalChapters: 4,
      failedChapters: 1,
    });
    expect(summaries.get(completeTitle.mangaId)).toEqual(
      offlineSummaryFromCounts({ totalChapters: 1, offlineChapters: 1, failedChapters: 0 }),
    );
    expect(summaries.get(unavailableId)).toEqual({
      state: 'unavailable',
      offlineChapters: 0,
      totalChapters: 0,
      failedChapters: 0,
    });

    // The map reflects a later download state without a second query design.
    await upsertDownload(db, {
      chapterId: 'p-2',
      mangaId: partialTitle.mangaId,
      providerId: 'mangadex',
      status: 'complete',
    });
    await upsertDownload(db, {
      chapterId: 'p-3',
      mangaId: partialTitle.mangaId,
      providerId: 'mangadex',
      status: 'complete',
    });
    await upsertDownload(db, {
      chapterId: 'p-4',
      mangaId: partialTitle.mangaId,
      providerId: 'mangadex',
      status: 'complete',
    });
    const updated = await fetchLibraryOfflineSummaries(db, [partialTitle.mangaId]);
    expect(updated.get(partialTitle.mangaId)).toMatchObject({
      state: 'complete',
      offlineChapters: 4,
      failedChapters: 0,
    });
  });

  it('counts what the title page counts, for chapters in several languages and volumes', async () => {
    const { db } = await createSqlJsHarness();
    const title = await addTitle(db, 'languages');
    await addChapter(db, title, 'en-1', 1, { language: 'en', volume: '1' });
    await addChapter(db, title, 'es-1', 1, { language: 'es' });
    await addChapter(db, title, 'en-2-v1', 2, { language: 'en', volume: '1' });
    await addChapter(db, title, 'en-2-v2', 2, { language: 'en', volume: '2' });
    await addChapter(db, title, 'es-2-v2', 2, { language: 'es', volume: '2' });
    for (const [chapterId, status] of [
      ['es-1', 'complete'],
      ['en-1', 'failed'],
      ['en-2-v2', 'failed'],
    ] as const) {
      await upsertDownload(db, {
        chapterId,
        mangaId: title.mangaId,
        providerId: 'mangadex',
        status,
      });
    }
    const onCard = (await fetchLibraryOfflineSummaries(db, [title.mangaId])).get(title.mangaId);
    const rows = chapterRows(await listChaptersForManga(db, title.mangaId), {
      downloads: await fetchMangaDownloads(db, title.mangaId),
    });
    expect(onCard).toMatchObject({ offlineChapters: 1, totalChapters: 3, failedChapters: 1 });
    expect(onCard).toEqual(summarizeOfflineRows(rows));
  });

  it('handles an empty request and deduplicates titles', async () => {
    const { db } = await createSqlJsHarness();
    expect((await fetchLibraryOfflineSummaries(db, [])).size).toBe(0);

    const title = await addTitle(db, 'dedupe');
    await addChapter(db, title, 'd-1', 1);
    const summaries = await fetchLibraryOfflineSummaries(db, [title.mangaId, title.mangaId]);
    expect([...summaries.keys()]).toEqual([title.mangaId]);
    expect(summaries.get(title.mangaId)?.state).toBe('none');
  });

  it('nests the offline summaries query key under the bulk invalidation prefix', () => {
    const key = libraryQueryKeys.offlineSummaries([toMangaId('m2'), toMangaId('m1')]);
    expect(key.slice(0, 2)).toEqual(libraryQueryKeys.offlineSummariesAll());
    expect(libraryQueryKeys.offlineSummaries([toMangaId('m1'), toMangaId('m2')])).toEqual(key);
  });
});

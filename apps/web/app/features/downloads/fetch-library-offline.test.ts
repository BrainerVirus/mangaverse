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
import { offlineSummaryFromCounts, summarizeOffline } from './offline-summary.js';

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
): Promise<void> {
  const result = await upsertChapterWithPages(db, {
    chapterId: toChapterId(chapterId),
    mangaId: title.mangaId,
    providerMappingId: title.mappingId,
    title: `Chapter ${index}`,
    index,
    pages: [],
  });
  if (!result.ok) throw new Error('expected chapter');
}

describe('fetchLibraryOfflineSummaries', () => {
  it('returns one summary per requested title in a single bulk read and agrees with summarizeOffline', async () => {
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
    expect(partial).toEqual(
      summarizeOffline(
        [{ id: 'p-1' }, { id: 'p-2' }, { id: 'p-3' }, { id: 'p-4' }],
        [
          { chapterId: 'p-1', status: 'complete' },
          { chapterId: 'p-2', status: 'failed' },
        ],
      ),
    );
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

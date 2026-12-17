import type { LocalDataHandle } from '@/data/local-data-handle';
import { listMangaOfflineSummaries } from '@/data/downloads-repository';
import type { MangaId } from '@app/shared';

import { offlineSummaryFromCounts, type OfflineSummary } from './offline-summary.js';

/**
 * One bulk read of offline availability for the library cards and shelves on screen.
 * Every requested title gets a summary; a title without saved chapters is `unavailable`.
 */
export async function fetchLibraryOfflineSummaries(
  db: LocalDataHandle,
  mangaIds: readonly MangaId[],
): Promise<ReadonlyMap<MangaId, OfflineSummary>> {
  const unique = [...new Set(mangaIds)];
  if (unique.length === 0) return new Map();
  const rows = await listMangaOfflineSummaries(db, unique);
  const byMangaId = new Map(rows.map((row) => [row.mangaId as string, row]));
  return new Map(
    unique.map((mangaId): [MangaId, OfflineSummary] => {
      const row = byMangaId.get(mangaId);
      return [
        mangaId,
        offlineSummaryFromCounts(
          row ?? { totalChapters: 0, offlineChapters: 0, failedChapters: 0 },
        ),
      ];
    }),
  );
}

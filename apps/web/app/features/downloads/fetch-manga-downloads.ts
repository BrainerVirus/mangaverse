import type { LocalDataHandle } from '@/data/local-data-handle';
import { listDownloadsForManga } from '@/data/downloads-repository';
import type { MangaId } from '@app/shared';

import type { ChapterDownloadState } from './types.js';

/** One title's download rows, shaped for the chapter list. */
export async function fetchMangaDownloads(
  db: LocalDataHandle,
  mangaId: MangaId,
): Promise<ChapterDownloadState[]> {
  const rows = await listDownloadsForManga(db, mangaId);
  return rows.map((row) => ({
    chapterId: row.chapterId as ChapterDownloadState['chapterId'],
    status: row.status,
    pageCount: row.pageCount,
    completedPages: row.completedPages,
    failedPages: row.failedPageIndexes.length,
  }));
}

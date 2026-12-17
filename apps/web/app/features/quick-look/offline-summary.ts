import type { Chapter } from '@app/shared';
import type { ChapterDownloadState } from '@/features/downloads/types.js';

type OfflineState = 'unavailable' | 'none' | 'partial' | 'complete';

interface OfflineSummary {
  readonly state: OfflineState;
  /** Chapters readable offline: a complete or partial download row still has pages on disk. */
  readonly offlineChapters: number;
  readonly totalChapters: number;
  /** Rows whose download failed before saving any page. */
  readonly failedChapters: number;
}

/** A chapter counts as offline when its download finished complete or partial. */
function isOfflineStatus(status: ChapterDownloadState['status']): boolean {
  return status === 'complete' || status === 'partial';
}

/**
 * Offline summary for a title: complete/partial download rows over its local chapter total.
 * Only rows whose chapter is in the title's chapter list count (stale/foreign rows are
 * ignored for both offline and failed totals); each chapter counts at most once;
 * queued/downloading/cancelled rows are ignored.
 */
export function summarizeOffline(
  chapters: readonly Chapter[],
  downloads: readonly ChapterDownloadState[] | undefined,
): OfflineSummary {
  const totalChapters = chapters.length;
  if (totalChapters === 0) {
    return { state: 'unavailable', offlineChapters: 0, totalChapters: 0, failedChapters: 0 };
  }
  const knownChapterIds = new Set<string>(chapters.map((chapter) => chapter.id));
  const offlineIds = new Set<string>();
  const failedIds = new Set<string>();
  for (const row of downloads ?? []) {
    if (!knownChapterIds.has(row.chapterId)) continue;
    if (isOfflineStatus(row.status)) offlineIds.add(row.chapterId);
    else if (row.status === 'failed') failedIds.add(row.chapterId);
  }
  const offlineChapters = offlineIds.size;
  const failedChapters = failedIds.size;
  const state: OfflineState =
    offlineChapters === 0 ? 'none' : offlineChapters >= totalChapters ? 'complete' : 'partial';
  return { state, offlineChapters, totalChapters, failedChapters };
}

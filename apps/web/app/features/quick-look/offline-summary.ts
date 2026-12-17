import type { Chapter } from '@app/shared';
import type { ChapterDownloadState } from '@/features/downloads/types.js';

export type OfflineState = 'unavailable' | 'none' | 'partial' | 'complete';

export interface OfflineSummary {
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
 * Counts each chapter at most once, ignores queued/downloading/cancelled rows, and reports
 * failed rows separately so the pane can name a failed download without calling it offline.
 */
export function summarizeOffline(
  chapters: readonly Chapter[],
  downloads: readonly ChapterDownloadState[] | undefined,
): OfflineSummary {
  const totalChapters = chapters.length;
  if (totalChapters === 0) {
    return { state: 'unavailable', offlineChapters: 0, totalChapters: 0, failedChapters: 0 };
  }
  const offlineIds = new Set<string>();
  const failedIds = new Set<string>();
  for (const row of downloads ?? []) {
    if (isOfflineStatus(row.status)) offlineIds.add(row.chapterId);
    else if (row.status === 'failed') failedIds.add(row.chapterId);
  }
  const offlineChapters = Math.min(totalChapters, offlineIds.size);
  const failedChapters = failedIds.size;
  const state: OfflineState =
    offlineChapters === 0 ? 'none' : offlineChapters >= totalChapters ? 'complete' : 'partial';
  return { state, offlineChapters, totalChapters, failedChapters };
}

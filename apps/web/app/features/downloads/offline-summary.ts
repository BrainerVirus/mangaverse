/** Title-level offline availability derived from local chapters and download rows. */
export type OfflineState = 'unavailable' | 'none' | 'partial' | 'complete';

export interface OfflineSummary {
  readonly state: OfflineState;
  /** Chapters readable offline: a complete or partial download row still has pages on disk. */
  readonly offlineChapters: number;
  readonly totalChapters: number;
  /** Rows whose download failed before saving any page. */
  readonly failedChapters: number;
}

/** The raw per-title counts a summary is built from (also the bulk SQL aggregate shape). */
export interface OfflineCounts {
  readonly totalChapters: number;
  readonly offlineChapters: number;
  readonly failedChapters: number;
}

export interface OfflineChapterLike {
  readonly id: string;
}

export interface OfflineDownloadLike {
  readonly chapterId: string;
  readonly status: 'queued' | 'downloading' | 'complete' | 'failed' | 'partial' | 'cancelled';
}

/** A chapter counts as offline when its download finished complete or partial. */
function isOfflineStatus(status: OfflineDownloadLike['status']): boolean {
  return status === 'complete' || status === 'partial';
}

/**
 * Derives the title-level state from counts, clamping every count to the title's chapter
 * total. No chapters leaves availability unknown (`unavailable`), never `none`.
 */
export function offlineSummaryFromCounts(counts: OfflineCounts): OfflineSummary {
  const totalChapters = Math.max(0, Math.floor(counts.totalChapters));
  if (totalChapters === 0) {
    return { state: 'unavailable', offlineChapters: 0, totalChapters: 0, failedChapters: 0 };
  }
  const offlineChapters = Math.min(totalChapters, Math.max(0, Math.floor(counts.offlineChapters)));
  const failedChapters = Math.min(totalChapters, Math.max(0, Math.floor(counts.failedChapters)));
  const state: OfflineState =
    offlineChapters === 0 ? 'none' : offlineChapters >= totalChapters ? 'complete' : 'partial';
  return { state, offlineChapters, totalChapters, failedChapters };
}

/**
 * Offline summary for a title: complete/partial download rows over its local chapter total.
 * Only rows whose chapter is in the title's chapter list count (stale/foreign rows are
 * ignored for both offline and failed totals); each chapter counts at most once;
 * queued/downloading/cancelled rows are ignored.
 */
export function summarizeOffline(
  chapters: readonly OfflineChapterLike[],
  downloads: readonly OfflineDownloadLike[] | undefined,
): OfflineSummary {
  const totalChapters = chapters.length;
  if (totalChapters === 0) {
    return offlineSummaryFromCounts({ totalChapters: 0, offlineChapters: 0, failedChapters: 0 });
  }
  const knownChapterIds = new Set<string>(chapters.map((chapter) => chapter.id));
  const offlineIds = new Set<string>();
  const failedIds = new Set<string>();
  for (const row of downloads ?? []) {
    if (!knownChapterIds.has(row.chapterId)) continue;
    if (isOfflineStatus(row.status)) offlineIds.add(row.chapterId);
    else if (row.status === 'failed') failedIds.add(row.chapterId);
  }
  return offlineSummaryFromCounts({
    totalChapters,
    offlineChapters: offlineIds.size,
    failedChapters: failedIds.size,
  });
}

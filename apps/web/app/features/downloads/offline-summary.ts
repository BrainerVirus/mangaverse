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

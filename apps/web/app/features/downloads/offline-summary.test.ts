import { describe, expect, it } from 'vitest';
import { offlineSummaryFromCounts } from './offline-summary.js';

describe('offlineSummaryFromCounts', () => {
  it.each([
    [{ totalChapters: 0, offlineChapters: 3, failedChapters: 2 }, 'unavailable', 0, 0],
    [{ totalChapters: -2, offlineChapters: 1, failedChapters: 1 }, 'unavailable', 0, 0],
    [{ totalChapters: 3, offlineChapters: 0, failedChapters: 1 }, 'none', 0, 1],
    [{ totalChapters: 3, offlineChapters: 1, failedChapters: 2 }, 'partial', 1, 2],
    [{ totalChapters: 3, offlineChapters: 3, failedChapters: 0 }, 'complete', 3, 0],
    [{ totalChapters: 3, offlineChapters: 9, failedChapters: 9 }, 'complete', 3, 3],
  ])('reads %j as %s, never past the total', (counts, state, offlineChapters, failedChapters) => {
    expect(offlineSummaryFromCounts(counts)).toEqual({
      state,
      offlineChapters,
      failedChapters,
      totalChapters: Math.max(0, counts.totalChapters),
    });
  });
});

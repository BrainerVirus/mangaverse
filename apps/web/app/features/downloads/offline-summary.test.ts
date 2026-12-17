import { describe, expect, it } from 'vitest';
import type { Chapter, ChapterId } from '@app/shared';
import type { ChapterDownloadState } from '@/features/downloads/types.js';
import { offlineSummaryFromCounts, summarizeOffline } from './offline-summary.js';

const chapter = (id: string): Chapter => ({
  id: id as ChapterId,
  mangaId: 'm1' as never,
  title: `Chapter ${id}`,
  index: Number(id.replace(/\D/g, '')) || 1,
  pages: [],
});

const download = (
  chapterId: string,
  status: ChapterDownloadState['status'],
): ChapterDownloadState => ({
  chapterId: chapterId as ChapterId,
  status,
  pageCount: 10,
  completedPages: status === 'complete' ? 10 : status === 'partial' ? 4 : 0,
  failedPages: status === 'partial' ? 6 : status === 'failed' ? 10 : 0,
});

describe('summarizeOffline', () => {
  const chapters = [chapter('c1'), chapter('c2'), chapter('c3'), chapter('c4')];

  it('returns unavailable when the title has no chapters', () => {
    expect(summarizeOffline([], [download('c1', 'complete')])).toEqual({
      state: 'unavailable',
      offlineChapters: 0,
      totalChapters: 0,
      failedChapters: 0,
    });
  });

  it('returns none when there are no downloads or only non-offline rows', () => {
    expect(summarizeOffline(chapters, undefined)).toEqual({
      state: 'none',
      offlineChapters: 0,
      totalChapters: 4,
      failedChapters: 0,
    });
    const summary = summarizeOffline(chapters, [
      download('c1', 'queued'),
      download('c2', 'downloading'),
      download('c3', 'cancelled'),
    ]);
    expect(summary).toEqual({
      state: 'none',
      offlineChapters: 0,
      totalChapters: 4,
      failedChapters: 0,
    });
  });

  it('counts complete and partial chapters and reports failed rows separately', () => {
    const summary = summarizeOffline(chapters, [
      download('c1', 'complete'),
      download('c2', 'partial'),
      download('c3', 'failed'),
      download('c4', 'queued'),
    ]);
    expect(summary).toEqual({
      state: 'partial',
      offlineChapters: 2,
      totalChapters: 4,
      failedChapters: 1,
    });
  });

  it('counts duplicate rows once and reports complete when every chapter is offline', () => {
    const summary = summarizeOffline(chapters, [
      download('c1', 'complete'),
      download('c1', 'complete'),
      download('c2', 'partial'),
      download('c3', 'complete'),
      download('c4', 'complete'),
      download('c4', 'complete'),
    ]);
    expect(summary).toEqual({
      state: 'complete',
      offlineChapters: 4,
      totalChapters: 4,
      failedChapters: 0,
    });
  });

  it('filters download rows to chapters in the title chapter list for offline and failed counts', () => {
    const twoChapters = [chapter('c1'), chapter('c2')];
    const summary = summarizeOffline(twoChapters, [
      download('c1', 'complete'),
      download('c3', 'complete'),
      download('c4', 'complete'),
      download('c5', 'failed'),
    ]);
    expect(summary).toEqual({
      state: 'partial',
      offlineChapters: 1,
      totalChapters: 2,
      failedChapters: 0,
    });
    const foreignOnly = summarizeOffline(twoChapters, [
      download('c3', 'complete'),
      download('c4', 'partial'),
      download('c5', 'failed'),
    ]);
    expect(foreignOnly).toEqual({
      state: 'none',
      offlineChapters: 0,
      totalChapters: 2,
      failedChapters: 0,
    });
  });

  it('agrees with the shared counts constructor and clamps overflowing counts', () => {
    const inputs = [
      { totalChapters: 0, offlineChapters: 3, failedChapters: 2 },
      { totalChapters: 3, offlineChapters: 0, failedChapters: 1 },
      { totalChapters: 3, offlineChapters: 1, failedChapters: 2 },
      { totalChapters: 3, offlineChapters: 3, failedChapters: 0 },
      { totalChapters: 3, offlineChapters: 9, failedChapters: 9 },
      { totalChapters: -2, offlineChapters: 1, failedChapters: 1 },
    ];
    for (const input of inputs) {
      const summary = offlineSummaryFromCounts(input);
      expect(summary.offlineChapters).toBeLessThanOrEqual(summary.totalChapters);
      expect(summary.failedChapters).toBeLessThanOrEqual(summary.totalChapters);
      expect(summarizeOffline(chapters.slice(0, Math.max(0, input.totalChapters)), [])).toEqual(
        offlineSummaryFromCounts({
          totalChapters: Math.max(0, input.totalChapters),
          offlineChapters: 0,
          failedChapters: 0,
        }),
      );
    }
    expect(offlineSummaryFromCounts(inputs[4]!)).toEqual({
      state: 'complete',
      offlineChapters: 3,
      totalChapters: 3,
      failedChapters: 3,
    });
  });

  it('matches Quick Look inputs for a real chapter list and download set', () => {
    const summary = summarizeOffline(chapters, [
      download('c1', 'complete'),
      download('c2', 'partial'),
      download('c3', 'failed'),
    ]);
    expect(summary).toEqual(
      offlineSummaryFromCounts({
        totalChapters: 4,
        offlineChapters: 2,
        failedChapters: 1,
      }),
    );
    expect(summary).toMatchObject({ state: 'partial', offlineChapters: 2, totalChapters: 4 });
  });
});

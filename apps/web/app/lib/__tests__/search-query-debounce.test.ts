import { describe, expect, it, vi } from 'vitest';
import { SEARCH_QUERY_DEBOUNCE_MS, createQueryCommitScheduler } from '../search-query-debounce.js';

describe('search query debounce', () => {
  it('commits only the settled term after a burst of keystrokes', () => {
    vi.useFakeTimers();
    try {
      const commit = vi.fn<(query: string) => void>();
      const scheduler = createQueryCommitScheduler(commit);

      scheduler.schedule('b');
      vi.advanceTimersByTime(100);
      scheduler.schedule('be');
      vi.advanceTimersByTime(100);
      scheduler.schedule('berserk');
      expect(commit).not.toHaveBeenCalled();

      vi.advanceTimersByTime(SEARCH_QUERY_DEBOUNCE_MS - 1);
      expect(commit).not.toHaveBeenCalled();
      vi.advanceTimersByTime(1);
      expect(commit).toHaveBeenCalledTimes(1);
      expect(commit).toHaveBeenCalledWith('berserk');
    } finally {
      vi.useRealTimers();
    }
  });

  it('commits a cleared query immediately so provider queries disable at once', () => {
    vi.useFakeTimers();
    try {
      const commit = vi.fn<(query: string) => void>();
      const scheduler = createQueryCommitScheduler(commit);

      scheduler.schedule('berserk');
      scheduler.schedule('   ');

      expect(commit).toHaveBeenCalledTimes(1);
      expect(commit).toHaveBeenCalledWith('   ');
      vi.advanceTimersByTime(SEARCH_QUERY_DEBOUNCE_MS * 2);
      expect(commit).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('flush commits a saved search now and cancels the pending timer', () => {
    vi.useFakeTimers();
    try {
      const commit = vi.fn<(query: string) => void>();
      const scheduler = createQueryCommitScheduler(commit);

      scheduler.schedule('partial');
      scheduler.flush('saved query');

      expect(commit).toHaveBeenCalledTimes(1);
      expect(commit).toHaveBeenCalledWith('saved query');
      vi.advanceTimersByTime(SEARCH_QUERY_DEBOUNCE_MS * 2);
      expect(commit).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });
});

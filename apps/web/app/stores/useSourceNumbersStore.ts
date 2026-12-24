import { create } from 'zustand';
import type { MangaId } from '@app/shared';

export interface ChapterNews {
  readonly chapter: string;
  readonly newChapters: number;
}

/**
 * Numbers a source gives apart from its lists: readers' scores and the chapters that just came
 * out. One store, so a number that lands late renders the one card that shows it, and a title
 * seen on Discover keeps its score on Search.
 */
const useSourceNumbersStore = create<{
  readonly scores: ReadonlyMap<MangaId, number>;
  readonly news: ReadonlyMap<MangaId, ChapterNews>;
}>(() => ({ scores: new Map(), news: new Map() }));

export function addCommunityScores(scores: ReadonlyMap<MangaId, number>): void {
  if (scores.size === 0) return;
  useSourceNumbersStore.setState((state) => ({ scores: new Map([...state.scores, ...scores]) }));
}

export function addChapterNews(news: ReadonlyMap<MangaId, ChapterNews>): void {
  if (news.size === 0) return;
  useSourceNumbersStore.setState((state) => ({ news: new Map([...state.news, ...news]) }));
}

export function useCommunityScore(mangaId: MangaId): number | undefined {
  return useSourceNumbersStore((state) => state.scores.get(mangaId));
}

export function useChapterNews(mangaId: MangaId): ChapterNews | undefined {
  return useSourceNumbersStore((state) => state.news.get(mangaId));
}

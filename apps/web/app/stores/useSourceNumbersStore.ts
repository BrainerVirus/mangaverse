import { create } from 'zustand';
import type { MangaId } from '@app/shared';

export interface ChapterNews {
  readonly chapter: string;
  readonly newChapters: number;
}

/** What a source's readers say about a title: their score, 0 to 10, and how many follow it. */
export interface CommunityNumbers {
  readonly score?: number;
  readonly followers?: number;
}

/**
 * Numbers a source gives apart from its lists: readers' numbers and the chapters that just came
 * out. One store, so a number that lands late renders the one card that shows it, and a title
 * seen on Discover keeps its score on Search.
 */
const useSourceNumbersStore = create<{
  readonly community: ReadonlyMap<MangaId, CommunityNumbers>;
  readonly news: ReadonlyMap<MangaId, ChapterNews>;
}>(() => ({ community: new Map(), news: new Map() }));

export function addCommunityNumbers(numbers: ReadonlyMap<MangaId, CommunityNumbers>): void {
  if (numbers.size === 0) return;
  useSourceNumbersStore.setState((state) => ({
    community: new Map([...state.community, ...numbers]),
  }));
}

export function addChapterNews(news: ReadonlyMap<MangaId, ChapterNews>): void {
  if (news.size === 0) return;
  useSourceNumbersStore.setState((state) => ({ news: new Map([...state.news, ...news]) }));
}

export function useCommunityScore(mangaId: MangaId): number | undefined {
  return useSourceNumbersStore((state) => state.community.get(mangaId)?.score);
}

export function useFollowers(mangaId: MangaId): number | undefined {
  return useSourceNumbersStore((state) => state.community.get(mangaId)?.followers);
}

export function useChapterNews(mangaId: MangaId): ChapterNews | undefined {
  return useSourceNumbersStore((state) => state.news.get(mangaId));
}

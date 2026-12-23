import { create } from 'zustand';
import type { MangaId } from '@app/shared';

export interface ChapterNews {
  readonly chapter: string;
  readonly newChapters: number;
}

/** One store, so a number that lands late renders the one row that shows it. */
const useSourceNumbersStore = create<{
  readonly news: ReadonlyMap<MangaId, ChapterNews>;
}>(() => ({ news: new Map() }));

export function addChapterNews(news: ReadonlyMap<MangaId, ChapterNews>): void {
  if (news.size === 0) return;
  useSourceNumbersStore.setState((state) => ({ news: new Map([...state.news, ...news]) }));
}

export function useChapterNews(mangaId: MangaId): ChapterNews | undefined {
  return useSourceNumbersStore((state) => state.news.get(mangaId));
}

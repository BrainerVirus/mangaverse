import type { ChapterId, MangaId } from '@app/shared';

export const readerQueryKeys = {
  all: ['reader'] as const,
  chapter: (chapterId: ChapterId) => [...readerQueryKeys.all, 'chapter', chapterId] as const,
  /** The chapter picker's list for one title. */
  chapterList: (mangaId: MangaId, providerId: string) =>
    [...readerQueryKeys.all, 'chapter-list', mangaId, providerId] as const,
  /** Provider page hydration for a locally empty chapter; never part of the local read. */
  chapterHydration: (chapterId: ChapterId) =>
    [...readerQueryKeys.all, 'chapter-hydration', chapterId] as const,
};

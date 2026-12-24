import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { LocalDataHandle } from '@/data/local-data-handle';
import { chaptersInLanguages, libraryQueryKeys } from '@/features/library';
import {
  chapterLanguageOptions,
  runChapterLanguageAction,
} from '@/queries/manga-detail-route-helpers.js';
import { hydrateProviderChaptersForMapping } from '@/queries/provider-query-options.js';
import { readerQueryKeys, type ReaderPageData } from '@app/reader/core';
import type { ContentSelection } from '@app/shared';
import { fetchReaderChapters } from '../data/fetch-reader-page.js';

/** The open chapter's siblings and the title's language, read when the picker opens. */
export function useReaderChapters({
  db,
  data,
  open,
  online,
}: {
  readonly db: LocalDataHandle | null;
  readonly data: ReaderPageData;
  readonly open: boolean;
  readonly online: boolean;
}) {
  const queryClient = useQueryClient();
  const { mangaId, providerId, chapterId } = data;
  const listKey = readerQueryKeys.chapterList(mangaId, providerId);
  const list = useQuery({
    queryKey: listKey,
    queryFn: () => fetchReaderChapters(db!, { mangaId, providerId }),
    enabled: open && db !== null,
    // The list opens on what is saved now: a download or another tab may have changed it.
    staleTime: 0,
    meta: { feedback: { surface: 'inline' } },
  });
  const canFetch = online && list.data?.canFetch === true;

  const language = useMutation({
    meta: { feedback: { surface: 'inline' } },
    mutationFn: async (next: ContentSelection | undefined) => {
      if (db === null || list.data === undefined) return { loadFailed: false };
      await runChapterLanguageAction(db, mangaId, next);
      const { mapping, saved } = list.data;
      const isSaved =
        next === undefined ||
        (next.kind === 'only' && chaptersInLanguages(saved, next.tags).length > 0);
      if (isSaved || !canFetch || mapping === undefined) return { loadFailed: false };
      // The choice is saved either way; a source that will not answer is a separate failure.
      return hydrateProviderChaptersForMapping(db, mangaId, mapping).then(
        () => ({ loadFailed: false }),
        () => ({ loadFailed: true }),
      );
    },
    onSettled: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: listKey }),
        // Next and Previous follow the title's language.
        queryClient.invalidateQueries({ queryKey: readerQueryKeys.chapter(chapterId) }),
        queryClient.invalidateQueries({ queryKey: libraryQueryKeys.all, refetchType: 'none' }),
      ]);
    },
  });

  return {
    list: list.data,
    isError: list.isError,
    options: chapterLanguageOptions({
      chapters: list.data?.saved ?? [],
      mappingId: undefined,
      available: list.data?.mapping?.availableLanguages,
      canFetch,
    }),
    language: {
      title: language.isPending ? language.variables : list.data?.title,
      isPending: language.isPending,
      saveFailed: language.isError,
      loadFailed: language.data?.loadFailed === true,
      choose: language.mutate,
    },
  };
}

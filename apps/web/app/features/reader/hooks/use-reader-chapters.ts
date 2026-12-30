import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { LocalDataHandle } from '@/data/local-data-handle';
import { libraryQueryKeys } from '@/features/library';
import { runChapterLanguageAction } from '@/queries/manga-detail-route-helpers.js';
import { hydrateProviderChaptersForMapping } from '@/queries/provider-query-options.js';
import { readerQueryKeys, type ReaderPageData } from '@app/reader/core';
import { fetchReaderChapters, type ReaderChapterList } from '../data/fetch-reader-page.js';

/** The open chapter's siblings and the title's language, read when the picker opens. */
export function useReaderChapters({
  db,
  data,
  open,
}: {
  readonly db: LocalDataHandle | null;
  readonly data: ReaderPageData;
  readonly open: boolean;
}) {
  const { mangaId, providerId } = data;
  return useQuery({
    queryKey: readerQueryKeys.chapterList(mangaId, providerId),
    queryFn: () => fetchReaderChapters(db!, { mangaId, providerId }),
    enabled: open && db !== null,
    // The list opens on what is saved now: a download or another tab may have changed it.
    staleTime: 0,
    meta: { feedback: { surface: 'inline' } },
  });
}

/**
 * Brings a language with no saved chapters from the source once its face is in front. It stores
 * chapters only: the title keeps the language it had. `language` is undefined when there is
 * nothing to ask for.
 */
export function useLanguageChapters({
  db,
  data,
  mapping,
  language,
}: {
  readonly db: LocalDataHandle | null;
  readonly data: ReaderPageData;
  readonly mapping: ReaderChapterList['mapping'];
  readonly language: string | undefined;
}) {
  const queryClient = useQueryClient();
  const listKey = readerQueryKeys.chapterList(data.mangaId, data.providerId);
  return useQuery({
    queryKey: [...listKey, 'language', language ?? null],
    queryFn: async () => {
      // Turning away does not stop the request, and turning back finds it again.
      await hydrateProviderChaptersForMapping(db!, data.mangaId, mapping!, undefined, {
        kind: 'only',
        tags: [language!],
      });
      await Promise.all([
        // Exact: this query's own key starts with the list's.
        queryClient.invalidateQueries({ queryKey: listKey, exact: true }),
        queryClient.invalidateQueries({ queryKey: libraryQueryKeys.all, refetchType: 'none' }),
      ]);
      return true;
    },
    enabled: language !== undefined && db !== null && mapping !== undefined,
    staleTime: Infinity,
    retry: false,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    meta: { feedback: { surface: 'inline' }, providerNetwork: true },
  });
}

/** Makes a language the title's own, so Next and Previous follow a chapter opened in it. */
export function useChooseChapterLanguage({
  db,
  data,
}: {
  readonly db: LocalDataHandle | null;
  readonly data: ReaderPageData;
}) {
  const queryClient = useQueryClient();
  return useMutation({
    meta: { feedback: { surface: 'inline' } },
    mutationFn: async (language: string) => {
      await runChapterLanguageAction(db, data.mangaId, { kind: 'only', tags: [language] });
      await Promise.all([
        queryClient.invalidateQueries({
          queryKey: readerQueryKeys.chapterList(data.mangaId, data.providerId),
          exact: true,
        }),
        queryClient.invalidateQueries({ queryKey: libraryQueryKeys.all, refetchType: 'none' }),
      ]);
    },
  });
}

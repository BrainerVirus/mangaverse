import { useRef } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useNavigate, useRouter } from '@tanstack/react-router';
import { useStateReducer } from '@app/design-system';
import type { MangaId } from '@app/shared';
import type { LocalDataHandle } from '@/data/local-data-handle';
import { fetchStartChapter } from '@/features/library';
import { readerSessionState } from '../lib/navigation-history.js';
import { stopLoadedChapters } from './loaded-chapters.js';
import { mangaDetailRefreshQueryOptions } from './manga-detail-refresh.js';

/**
 * Opens a title in the reader from a page that only knows its name and cover: at the chapter last
 * read, else the first. A title never opened has no chapters here yet, so its source is asked
 * once. When that gives none, its own page opens instead: that page says why, and offers Retry.
 */
export function useStartReading(db: LocalDataHandle | null): {
  readonly startingMangaId: MangaId | undefined;
  readonly startReading: (mangaId: MangaId) => void;
} {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const router = useRouter();
  const latest = useRef<symbol>(undefined);
  const [startingMangaId, setStarting] = useStateReducer<MangaId | undefined, MangaId | undefined>(
    (_, next) => next,
    undefined,
  );

  const startReading = (mangaId: MangaId) => {
    if (db === null) return;
    const attempt = Symbol('start-reading');
    latest.current = attempt;
    const from = router.latestLocation.href;
    setStarting(mangaId);
    const find = async () => {
      const saved = await fetchStartChapter(db, mangaId);
      if (saved !== undefined) return saved;
      await stopLoadedChapters(queryClient, mangaId);
      await queryClient.fetchQuery({
        ...mangaDetailRefreshQueryOptions(db, queryClient, mangaId),
        staleTime: 0,
      });
      return fetchStartChapter(db, mangaId);
    };
    void find()
      .catch(() => undefined)
      .then((chapter) => {
        // A later tap, or a reader who went somewhere else meanwhile, wins.
        if (latest.current !== attempt) return undefined;
        setStarting(undefined);
        if (router.latestLocation.href !== from) return undefined;
        if (chapter === undefined) {
          return navigate({ to: '/manga/$id', params: { id: mangaId } });
        }
        return navigate({
          to: '/reader/$chapterId',
          params: { chapterId: chapter.id },
          state: (previous) => ({ ...previous, ...readerSessionState }),
        });
      });
  };

  return { startingMangaId, startReading };
}

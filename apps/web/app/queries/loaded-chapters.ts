import { queryOptions, type QueryClient } from '@tanstack/react-query';
import type { MangaId } from '@app/shared';
import type { LocalDataHandle } from '@/data/local-data-handle';
import { countLoadedChapters } from '@/features/library';
import { mangaDetailRefreshQueryOptions } from './manga-detail-refresh.js';

const STALE_MS = 5 * 60 * 1000;

/**
 * How many chapters a title has, for a source whose lists do not say. A title never opened is
 * asked for once, the same request its own page makes, and what it brings stays in the local
 * database: so the count is there next time, and "Read ch. 1" opens at once. A failure is silent.
 */
export function loadedChaptersQueryOptions(
  db: LocalDataHandle,
  queryClient: QueryClient,
  mangaId: MangaId,
) {
  return queryOptions<number | null>({
    queryKey: ['loaded-chapters', mangaId],
    queryFn: async () => {
      const saved = await countLoadedChapters(db, mangaId);
      if (saved > 0) return saved;
      await queryClient
        .fetchQuery({ ...mangaDetailRefreshQueryOptions(db, queryClient, mangaId), staleTime: 0 })
        .catch(() => undefined);
      const loaded = await countLoadedChapters(db, mangaId);
      return loaded > 0 ? loaded : null;
    },
    staleTime: STALE_MS,
    retry: false,
    meta: { feedback: { surface: 'silent' }, providerNetwork: true },
  });
}

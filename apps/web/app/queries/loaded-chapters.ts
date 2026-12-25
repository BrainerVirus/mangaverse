import { queryOptions, type QueryClient } from '@tanstack/react-query';
import type { MangaId } from '@app/shared';
import type { LocalDataHandle } from '@/data/local-data-handle';
import { countLoadedChapters, fetchMangaDetail } from '@/features/library';
import { publishRefreshedDetail } from '../lib/manga-refresh-queue.js';
import { getBindingForMangaId } from '../lib/provider-registry.js';
import { BACKGROUND_LIMITS, isResting, rest } from './background-requests.js';
import { fetchProviderMangaDetail } from './provider-query-options.js';

const STALE_MS = 5 * 60 * 1000;

/** Until when a title whose source had no chapters for it is not asked for again. */
const emptyUntil = new Map<MangaId, number>();

function loadedChaptersQueryKey(mangaId: MangaId): readonly unknown[] {
  return ['loaded-chapters', mangaId];
}

/** Asks the source directly: a job in the refresh queue would hold back what the user opens. */
async function loadChapters(
  db: LocalDataHandle,
  queryClient: QueryClient,
  mangaId: MangaId,
  signal: AbortSignal,
): Promise<void> {
  const binding = getBindingForMangaId(mangaId);
  if (binding === null || isResting(binding.providerId)) return;
  if ((emptyUntil.get(mangaId) ?? 0) > Date.now()) return;
  const local = await fetchMangaDetail(db, mangaId);
  if (signal.aborted) return;
  await fetchProviderMangaDetail(db, binding, mangaId, local, signal, BACKGROUND_LIMITS).then(
    (loaded) => {
      if (loaded?.chapters.length === 0) emptyUntil.set(mangaId, Date.now() + STALE_MS);
      publishRefreshedDetail(queryClient, mangaId, loaded);
    },
    () => {
      // Leaving the page is no refusal.
      if (!signal.aborted) rest(binding.providerId);
    },
  );
}

/**
 * How many chapters a title has, for a source whose lists do not say. A title never opened is
 * asked for once, and what it brings stays in the local database: so the count is there next time,
 * and "Read ch. 1" opens at once. It is an extra: it stays out of the refresh queue, stops with
 * the page, and a failure is silent and leaves the source alone for a while.
 */
export function loadedChaptersQueryOptions(
  db: LocalDataHandle,
  queryClient: QueryClient,
  mangaId: MangaId,
) {
  return queryOptions<number | null>({
    queryKey: loadedChaptersQueryKey(mangaId),
    queryFn: async ({ signal }) => {
      const saved = await countLoadedChapters(db, mangaId);
      if (saved > 0) return saved;
      await loadChapters(db, queryClient, mangaId, signal);
      const loaded = await countLoadedChapters(db, mangaId);
      return loaded > 0 ? loaded : null;
    },
    // With no count, the next visit looks again: the title may have been opened since. That is a
    // local read; the source itself is left alone while it rests or just said it has no chapters.
    staleTime: ({ state }) => (state.data === null ? 0 : STALE_MS),
    refetchOnWindowFocus: false,
    retry: false,
    meta: { feedback: { surface: 'silent' }, providerNetwork: true },
  });
}

/** A tap on the title asks the source itself, so a count still on its way makes room for it. */
export async function stopLoadedChapters(
  queryClient: QueryClient,
  mangaId: MangaId,
): Promise<void> {
  await queryClient.cancelQueries({ queryKey: loadedChaptersQueryKey(mangaId), exact: true });
}

import type { AppDrizzleDb } from '@app/db';
import type { ProviderContext, ProviderContract } from '@app/extensions-sdk/contract-types';
import { loadProviderSettings } from '@app/extensions';
import {
  getPrimaryProviderMapping,
  toProviderMangaId,
  type MangaId,
  type MangaIdentity,
} from '@app/shared';
import { useQueries, useQuery } from '@tanstack/react-query';
import { addChapterNews, addCommunityNumbers } from '@/stores/useSourceNumbersStore.js';
import { getProviderBinding, resolveInstalledProvider } from '../lib/provider-registry.js';
import { BACKGROUND_LIMITS, isResting, rest, REST_MS } from './background-requests.js';

const DAY_MS = 24 * 60 * 60 * 1000;
/** Five full previews. The request URL stays under the gateway's 4096 characters. */
const MAX_IDS = 80;
/** As long as Discover's own lists stay fresh. */
const NEWS_STALE_MS = 5 * 60 * 1000;

/** When each title was last asked about, so no title is asked twice in a day. */
const askedAt = new Map<MangaId, number>();

/** Neither request is urgent, so neither waits long. */
async function numbersContext(
  db: AppDrizzleDb,
  providerId: string,
  provider: ProviderContract,
): Promise<ProviderContext> {
  return {
    manifest: provider.manifest,
    providerId,
    settings: await loadProviderSettings(db, providerId),
    ...BACKGROUND_LIMITS,
  };
}

/** Whether a title's own source sends its score after the list, so its card keeps a line for it. */
export function hasLateNumbers(manga: MangaIdentity): boolean {
  const providerId = getPrimaryProviderMapping(manga)?.providerId;
  return providerId !== undefined && getProviderBinding(providerId)?.lateNumbers === true;
}

/** Titles by source, only for sources that score apart from their lists. */
function titlesBySource(mangas: readonly MangaIdentity[]): ReadonlyMap<string, readonly MangaId[]> {
  const bySource = new Map<string, Set<MangaId>>();
  for (const manga of mangas) {
    const providerId = getPrimaryProviderMapping(manga)?.providerId;
    if (providerId === undefined || manga.communityScore !== undefined) continue;
    if (!hasLateNumbers(manga)) continue;
    const ids = bySource.get(providerId) ?? new Set();
    bySource.set(providerId, ids.add(manga.id));
  }
  return new Map([...bySource].map(([providerId, ids]) => [providerId, [...ids]]));
}

/** Asks one source about the titles it was not asked about today: one request for a page. */
async function loadCommunityNumbers(
  db: AppDrizzleDb,
  providerId: string,
  mangaIds: readonly MangaId[],
): Promise<null> {
  const now = Date.now();
  const wanted = mangaIds.filter((id) => (askedAt.get(id) ?? 0) + DAY_MS <= now);
  if (wanted.length === 0 || isResting(providerId)) return null;
  const page = wanted.slice(0, MAX_IDS);
  for (const id of page) askedAt.set(id, now);
  await askForNumbers(db, providerId, page).catch(() => {
    for (const id of page) askedAt.delete(id);
    return rest(providerId);
  });
  // One page after another, never together.
  return loadCommunityNumbers(db, providerId, wanted.slice(MAX_IDS));
}

async function askForNumbers(
  db: AppDrizzleDb,
  providerId: string,
  page: readonly MangaId[],
): Promise<null> {
  const binding = getProviderBinding(providerId);
  const provider = await resolveInstalledProvider(db, providerId);
  if (binding === null || provider?.getCommunityNumbers === undefined) return null;
  const appIds = new Map(page.map((id) => [binding.parseAppMangaId(id), id]));
  const numbers = await provider.getCommunityNumbers(
    await numbersContext(db, providerId, provider),
    [...appIds.keys()].filter((id) => id !== null).map(toProviderMangaId),
  );
  addCommunityNumbers(
    new Map(
      [...numbers].flatMap(([id, own]) => {
        const mangaId = appIds.get(id);
        return mangaId === undefined ? [] : [[mangaId, own] as const];
      }),
    ),
  );
  return null;
}

/**
 * Loads the readers' numbers of the titles on screen once their lists have settled (`ready`). It has no
 * loading or error state: `ResultCard` reads each score from the store when there is one. Returns
 * whether every source has answered, or refused: what follows a score on its line waits for that.
 */
export function useCommunityNumbers(
  db: AppDrizzleDb | null,
  mangas: readonly MangaIdentity[] | undefined,
  ready: boolean,
): boolean {
  const sources = useQueries({
    queries: [...titlesBySource(mangas ?? [])].map(([providerId, ids]) => ({
      queryKey: ['community-numbers', providerId, ids],
      queryFn: () => loadCommunityNumbers(db!, providerId, ids),
      enabled: db !== null && ready,
      staleTime: REST_MS,
      gcTime: 0,
      retry: false,
      meta: { feedback: { surface: 'inline' as const }, providerNetwork: true },
    })),
  });
  return ready && sources.every((source) => !source.isPending);
}

/** The chapters that just came out, for the titles shown. Silent, like the scores. */
async function loadChapterNews(
  db: AppDrizzleDb,
  providerId: string,
  mangaIds: readonly MangaId[],
): Promise<null> {
  const binding = getProviderBinding(providerId);
  const provider = await resolveInstalledProvider(db, providerId);
  if (binding === null || provider?.getChapterNews === undefined) return null;
  const news = await provider.getChapterNews(await numbersContext(db, providerId, provider));
  addChapterNews(
    new Map(
      mangaIds.flatMap((id) => {
        const own = news.get(binding.parseAppMangaId(id) ?? '');
        return own === undefined ? [] : [[id, own] as const];
      }),
    ),
  );
  return null;
}

/** Loads the news of a "latest" list once every list has settled (`ready`). */
export function useChapterNewsOf(
  db: AppDrizzleDb | null,
  providerId: string | null,
  latest: readonly MangaIdentity[],
  ready: boolean,
): void {
  const ids = latest.map((manga) => manga.id);
  useQuery({
    queryKey: ['chapter-news', providerId, ids],
    queryFn: async () =>
      isResting(providerId!)
        ? null
        : loadChapterNews(db!, providerId!, ids).catch(() => rest(providerId!)),
    enabled:
      db !== null &&
      ready &&
      ids.length > 0 &&
      providerId !== null &&
      getProviderBinding(providerId)?.lateNumbers === true,
    staleTime: NEWS_STALE_MS,
    gcTime: 0,
    retry: false,
    meta: { feedback: { surface: 'inline' as const }, providerNetwork: true },
  });
}

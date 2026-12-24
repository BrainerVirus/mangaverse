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
import { addChapterNews, addCommunityScores } from '@/stores/useSourceNumbersStore.js';
import { getProviderBinding, resolveInstalledProvider } from '../lib/provider-registry.js';

const DAY_MS = 24 * 60 * 60 * 1000;
/** After a refusal (a 429, or a gateway that does not allow the request yet) the source rests. */
const REST_MS = 30 * 60 * 1000;
/** Five full previews. The request URL stays under the gateway's 4096 characters. */
const MAX_IDS = 80;
/** As long as Discover's own lists stay fresh. */
const NEWS_STALE_MS = 5 * 60 * 1000;
const TIMEOUT_MS = 15_000;
const GATE_WAIT_MS = 10_000;

/** When each title was last asked about, so no title is asked twice in a day. */
const askedAt = new Map<MangaId, number>();
const restUntil = new Map<string, number>();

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
    timeoutMs: TIMEOUT_MS,
    maxGateWaitMs: GATE_WAIT_MS,
  };
}

/** Titles by source, only for sources that score apart from their lists. */
function titlesBySource(mangas: readonly MangaIdentity[]): ReadonlyMap<string, readonly MangaId[]> {
  const bySource = new Map<string, Set<MangaId>>();
  for (const manga of mangas) {
    const providerId = getPrimaryProviderMapping(manga)?.providerId;
    if (providerId === undefined || manga.communityScore !== undefined) continue;
    if (getProviderBinding(providerId)?.lateNumbers !== true) continue;
    const ids = bySource.get(providerId) ?? new Set();
    bySource.set(providerId, ids.add(manga.id));
  }
  return new Map([...bySource].map(([providerId, ids]) => [providerId, [...ids]]));
}

/** Leaves a source that refused alone for a while. The numbers are extras: a failure is silent. */
function rest(providerId: string): null {
  restUntil.set(providerId, Date.now() + REST_MS);
  return null;
}

function isResting(providerId: string): boolean {
  return (restUntil.get(providerId) ?? 0) > Date.now();
}

/** Asks one source about the titles it was not asked about today: one request for a page. */
async function loadCommunityScores(
  db: AppDrizzleDb,
  providerId: string,
  mangaIds: readonly MangaId[],
): Promise<null> {
  const now = Date.now();
  const wanted = mangaIds.filter((id) => (askedAt.get(id) ?? 0) + DAY_MS <= now);
  if (wanted.length === 0 || isResting(providerId)) return null;
  const page = wanted.slice(0, MAX_IDS);
  for (const id of page) askedAt.set(id, now);
  await askForScores(db, providerId, page).catch(() => {
    for (const id of page) askedAt.delete(id);
    return rest(providerId);
  });
  // One page after another, never together.
  return loadCommunityScores(db, providerId, wanted.slice(MAX_IDS));
}

async function askForScores(
  db: AppDrizzleDb,
  providerId: string,
  page: readonly MangaId[],
): Promise<null> {
  const binding = getProviderBinding(providerId);
  const provider = await resolveInstalledProvider(db, providerId);
  if (binding === null || provider?.getCommunityScores === undefined) return null;
  const appIds = new Map(page.map((id) => [binding.parseAppMangaId(id), id]));
  const scores = await provider.getCommunityScores(
    await numbersContext(db, providerId, provider),
    [...appIds.keys()].filter((id) => id !== null).map(toProviderMangaId),
  );
  addCommunityScores(
    new Map(
      [...scores].flatMap(([id, score]) => {
        const mangaId = appIds.get(id);
        return mangaId === undefined ? [] : [[mangaId, score] as const];
      }),
    ),
  );
  return null;
}

/**
 * Loads the scores of the titles on screen once their lists have settled (`ready`). It has no
 * loading or error state: `ResultCard` reads each score from the store when there is one. Returns
 * whether every source has answered, or refused: what follows a score on its line waits for that.
 */
export function useCommunityScores(
  db: AppDrizzleDb | null,
  mangas: readonly MangaIdentity[] | undefined,
  ready: boolean,
): boolean {
  const sources = useQueries({
    queries: [...titlesBySource(mangas ?? [])].map(([providerId, ids]) => ({
      queryKey: ['community-scores', providerId, ids],
      queryFn: () => loadCommunityScores(db!, providerId, ids),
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

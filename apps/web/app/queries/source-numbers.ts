import type { AppDrizzleDb } from '@app/db';
import type { ProviderContext, ProviderContract } from '@app/extensions-sdk/contract-types';
import { loadProviderSettings } from '@app/extensions';
import type { MangaId, MangaIdentity } from '@app/shared';
import { useQuery } from '@tanstack/react-query';
import { addChapterNews } from '@/stores/useSourceNumbersStore.js';
import { getProviderBinding, resolveInstalledProvider } from '../lib/provider-registry.js';

/** After a refusal (a 429, or a gateway that does not allow the request yet) the source rests. */
const REST_MS = 30 * 60 * 1000;
/** As long as Discover's own lists stay fresh. */
const NEWS_STALE_MS = 5 * 60 * 1000;
const TIMEOUT_MS = 15_000;
const GATE_WAIT_MS = 10_000;

const restUntil = new Map<string, number>();

/** The request is not urgent, so it never waits long. */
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

/** Leaves a source that refused alone for a while. The numbers are extras. */
function rest(providerId: string): null {
  restUntil.set(providerId, Date.now() + REST_MS);
  return null;
}

function isResting(providerId: string): boolean {
  return (restUntil.get(providerId) ?? 0) > Date.now();
}

/** The chapters that just came out, for the titles shown. A failure is silent. */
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

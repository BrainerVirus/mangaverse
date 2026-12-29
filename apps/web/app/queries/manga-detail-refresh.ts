import type { AppDrizzleDb } from '@app/db';
import { queryOptions, type QueryClient } from '@tanstack/react-query';
import { isCancellationError, UserFacingError, type MangaId } from '@app/shared';

import { fetchMangaDetail, libraryQueryKeys } from '@/features/library';
import { shouldRefreshMangaDetail } from '../lib/manga-detail-persist.js';
import {
  drainMangaRefreshQueue,
  enqueueMangaRefresh,
  hasMangaRefreshJob,
  logMangaRefreshFailure,
  resetMangaRefreshJob,
} from '../lib/manga-refresh-queue.js';
import { getBindingForMangaId, getRefusalForMangaId } from '../lib/provider-registry.js';
import { ROUTE_DATA_HANDOFF_GC_MS, warmRouteQuery } from '../lib/route-data.js';
import {
  retryTransient,
  transientRecoveryInterval,
  transientRecoveryOnResume,
  transientRetryDelay,
} from './transient-retry.js';

/**
 * Kept outside `libraryQueryKeys.all`: the queue's own invalidation must never
 * refetch this query and feed a fresh provider call straight back into itself.
 */
function mangaDetailRefreshQueryKey(mangaId: MangaId): readonly unknown[] {
  return ['manga-detail-refresh', mangaId];
}

/** A function, not an inline check: the signal can change across the awaits between checks. */
function isCancelled(signal: AbortSignal | undefined): boolean {
  return signal?.aborted === true;
}

/**
 * A registered provider binding is the only case where a refresh can do work.
 * A held or revoked owner also runs, so the refresh reports its typed refusal
 * (with zero provider calls) instead of silently skipping.
 */
export function canRefreshMangaDetail(mangaId: MangaId): boolean {
  return getBindingForMangaId(mangaId) !== null || getRefusalForMangaId(mangaId) !== null;
}

/**
 * The local half of the split. Its query function only reads SQLite, so the
 * detail surface can render while a provider call is still pending or absent.
 */
export function localMangaDetailQueryOptions(db: AppDrizzleDb, mangaId: MangaId) {
  return queryOptions({
    queryKey: libraryQueryKeys.detail(mangaId),
    queryFn: () => fetchMangaDetail(db, mangaId),
    // A failed read the route loader met is the page's to show, with Retry; not read twice.
    retryOnMount: false,
  });
}

/**
 * The background half of the local-first split: the surface reads SQLite, and
 * this query only persists provider data and writes it into the detail cache.
 * A cached title whose chapter list is already local needs no provider call.
 */
export async function refreshMangaDetailForRoute(
  db: AppDrizzleDb,
  queryClient: QueryClient,
  mangaId: MangaId,
  signal?: AbortSignal,
): Promise<boolean> {
  const [local, queued] = await Promise.all([
    fetchMangaDetail(db, mangaId),
    hasMangaRefreshJob(db, mangaId),
  ]);
  if (!queued && !shouldRefreshMangaDetail(local)) return false;
  // Cancelled before any durable work (an abandoned navigation): the queue is left as it was.
  if (isCancelled(signal)) return false;

  if (local === null || local.chapters.length === 0) {
    // With nothing to read here, opening the title is a fresh chance: an earlier failure's backoff
    // must not answer for the source.
    await resetMangaRefreshJob(db, mangaId, 'detail');
  } else if (!queued) {
    await enqueueMangaRefresh(db, mangaId, 'detail');
  }
  // Held back from the queue's log: when nothing is saved locally this call is
  // the page, so its failure is rethrown and the query cache logs it once.
  const failures: unknown[] = [];
  let cancelled = false;
  await drainMangaRefreshQueue(
    db,
    queryClient,
    { mangaId, ...(signal === undefined ? {} : { signal }) },
    {
      log: (error) => failures.push(error),
      onCancel: () => {
        cancelled = true;
      },
    },
  );
  if (signal?.aborted === true || cancelled) return true;

  const realFailures = failures.filter((error) => !isCancellationError(error));
  // Cached data is on screen, so a failed refresh stays a background event.
  if (local !== null) {
    for (const error of realFailures) logMangaRefreshFailure(error);
    return true;
  }
  if (realFailures.length > 0) throw realFailures[0];
  if (failures.length > 0) return true;
  // The job sat out its backoff: still nothing to show, and the user can retry.
  if (await hasMangaRefreshJob(db, mangaId)) {
    throw new UserFacingError("The source didn't respond last time. Try again.", {
      kind: 'provider-unavailable',
    });
  }
  return true;
}

/** The detail page's Retry: the job runs now whatever its backoff, then the page reads again. */
export async function retryMangaDetailRefresh(
  db: AppDrizzleDb,
  queryClient: QueryClient,
  mangaId: MangaId,
): Promise<void> {
  await resetMangaRefreshJob(db, mangaId, 'detail');
  await queryClient.resetQueries({ queryKey: mangaDetailRefreshQueryKey(mangaId), exact: true });
}

export function mangaDetailRefreshQueryOptions(
  db: AppDrizzleDb,
  queryClient: QueryClient,
  mangaId: MangaId,
) {
  return queryOptions({
    queryKey: mangaDetailRefreshQueryKey(mangaId),
    queryFn: ({ signal }) => refreshMangaDetailForRoute(db, queryClient, mangaId, signal),
    // Transient failures (5xx, timeout, short rate limit) retry silently behind the calm
    // skeleton first, then recover on bounded backoff, reconnect or window focus if they
    // exhaust. Permanent failures (404, DNS, TLS, blocked) surface without wasted retries,
    // and a mount never reruns a failure the route loader already met.
    retry: retryTransient,
    retryDelay: transientRetryDelay,
    refetchInterval: transientRecoveryInterval,
    refetchOnReconnect: transientRecoveryOnResume,
    refetchOnWindowFocus: transientRecoveryOnResume,
    retryOnMount: false,
    staleTime: Infinity,
    // Long enough for the page to take over what its route loader warmed, a failure included;
    // `warmMangaDetail` forgets the leftover on the next visit, so every visit checks again.
    gcTime: ROUTE_DATA_HANDOFF_GC_MS,
    meta: { feedback: { surface: 'silent' }, providerNetwork: true },
  });
}

/** Stops a refresh that was given up, so the queue is free for the next title; a page's own stays. */
export async function stopMangaDetailRefresh(
  queryClient: QueryClient,
  mangaId: MangaId,
): Promise<void> {
  await queryClient.cancelQueries({
    queryKey: mangaDetailRefreshQueryKey(mangaId),
    exact: true,
    predicate: (query) => query.getObserversCount() === 0,
  });
}

/** A settled refresh no page shows is an earlier visit's answer; this visit must check again. */
function forgetEarlierRefresh(queryClient: QueryClient, mangaId: MangaId): void {
  queryClient.removeQueries({
    queryKey: mangaDetailRefreshQueryKey(mangaId),
    exact: true,
    predicate: (query) => query.getObserversCount() === 0 && query.state.fetchStatus === 'idle',
  });
}

/** A hover warm-up still reading locally: a navigation to its title can promote it. */
interface PendingHover {
  /** Set once a navigation commits to the title; aborts with that navigation. */
  navigation: AbortSignal | null;
}

const pendingHovers = new Map<MangaId, Set<PendingHover>>();

/**
 * Called when a navigation (not a hover) commits to a title, from the route's `beforeLoad`. The
 * router may hand that navigation a hover's loader that is still reading locally instead of
 * running the loader again; such a warm-up then goes on into the source refresh as the
 * navigation's own, during the navigation. With no hover in flight this does nothing.
 */
export function promoteMangaDetailHover(mangaId: MangaId, navigation: AbortSignal): void {
  for (const hover of pendingHovers.get(mangaId) ?? []) hover.navigation = navigation;
}

function trackHover(mangaId: MangaId): { hover: PendingHover; done: () => void } {
  const hover: PendingHover = { navigation: null };
  const hovers = pendingHovers.get(mangaId) ?? new Set<PendingHover>();
  hovers.add(hover);
  pendingHovers.set(mangaId, hovers);
  return {
    hover,
    done: () => {
      hovers.delete(hover);
      if (hovers.size === 0 && pendingHovers.get(mangaId) === hovers) pendingHovers.delete(mangaId);
    },
  };
}

/** Aborts when either signal does: a promoted hover stops with the hover or the navigation. */
function eitherAborted(first: AbortSignal | undefined, second: AbortSignal): AbortSignal {
  const controller = new AbortController();
  const abort = () => controller.abort();
  for (const signal of [first, second]) {
    if (signal === undefined) continue;
    if (signal.aborted) abort();
    else signal.addEventListener('abort', abort, { once: true });
  }
  return controller.signal;
}

/**
 * The route loader's half of the detail page. Local-first: the SQLite read decides, and a title
 * with anything saved opens at once while the page refreshes it beside the surface. A hover
 * (`preload`) only reads locally: the source refresh enqueues durable work, which waits for a
 * real navigation, either a loader of its own or this hover's, promoted by the navigation while
 * the local read was still running (`promoteMangaDetailHover`). Only a title with nothing saved
 * then waits on its source, through the same refresh query the page reads, so the page picks up
 * the request in flight. An abandoned loader (`signal`) starts nothing new and cancels the
 * refresh while no page shows it. Each visit first forgets an earlier visit's settled refresh,
 * so a reopened title is checked again.
 */
export async function warmMangaDetail(
  queryClient: QueryClient,
  db: AppDrizzleDb,
  mangaId: MangaId,
  { signal, preload = false }: { readonly signal?: AbortSignal; readonly preload?: boolean } = {},
): Promise<void> {
  if (!preload) forgetEarlierRefresh(queryClient, mangaId);
  const tracked = preload ? trackHover(mangaId) : null;
  const local = await warmRouteQuery(
    queryClient,
    localMangaDetailQueryOptions(db, mangaId),
    signal,
  ).finally(() => tracked?.done());

  let visit = signal;
  if (tracked !== null) {
    // A hover alone stops here: it never asks the source or writes the queue.
    if (tracked.hover.navigation === null) return;
    forgetEarlierRefresh(queryClient, mangaId);
    visit = eitherAborted(signal, tracked.hover.navigation);
  }
  if (local !== null || !canRefreshMangaDetail(mangaId)) return;
  if (visit?.aborted === true) return;
  await warmRouteQuery(
    queryClient,
    mangaDetailRefreshQueryOptions(db, queryClient, mangaId),
    visit,
  );
}

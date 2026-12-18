import type { AppDrizzleDb } from '@app/db';
import {
  fetchLibraryCardIndex,
  fetchLibraryItemsByIds,
  fetchLibraryOverview,
  fetchLibraryTitleMatches,
  fetchRecentLibrary,
  libraryQueryKeys,
  readLibraryUpdateReport,
  RECENT_LIBRARY_LIMIT,
} from '@/features/library';
import type { LibraryFilter, LibraryShelfPredicate, MangaId } from '@app/shared';
import { queryOptions } from '@tanstack/react-query';
import { QUERY_GC_TIMES, QUERY_STALE_TIMES } from './query-timing.js';

export function recentLibraryQueryOptions(db: AppDrizzleDb, limit = RECENT_LIBRARY_LIMIT) {
  return queryOptions({
    queryKey: libraryQueryKeys.recent(limit),
    queryFn: () => fetchRecentLibrary(db, limit),
    staleTime: QUERY_STALE_TIMES.library,
    gcTime: QUERY_GC_TIMES.library,
  });
}

/** Bounded local title search for the palette's Open title commands; blank never queries. */
export function libraryTitleSearchQueryOptions(db: AppDrizzleDb, query: string, limit: number) {
  const trimmed = query.trim();
  return queryOptions({
    queryKey: libraryQueryKeys.titleSearch(trimmed, limit),
    queryFn: () => fetchLibraryTitleMatches(db, trimmed, limit),
    enabled: trimmed.length > 0,
    staleTime: 0,
    gcTime: QUERY_GC_TIMES.library,
  });
}

/** Library titles for stored recent target ids; missing titles are omitted, not errors. */
export function libraryTitleTargetsQueryOptions(db: AppDrizzleDb, mangaIds: readonly MangaId[]) {
  const unique = [...new Set(mangaIds)];
  return queryOptions({
    queryKey: libraryQueryKeys.titleTargets(unique),
    queryFn: () => fetchLibraryItemsByIds(db, unique),
    enabled: unique.length > 0,
    staleTime: QUERY_STALE_TIMES.library,
    gcTime: QUERY_GC_TIMES.library,
  });
}

/** Continue reading and recently updated, narrowed by the page's active filter and shelf. */
export function libraryOverviewQueryOptions(
  db: AppDrizzleDb,
  filter: LibraryFilter = {},
  predicate?: LibraryShelfPredicate,
) {
  return queryOptions({
    queryKey: libraryQueryKeys.overview(filter, predicate),
    queryFn: () =>
      fetchLibraryOverview(db, { filter, ...(predicate === undefined ? {} : { predicate }) }),
    staleTime: QUERY_STALE_TIMES.library,
    gcTime: QUERY_GC_TIMES.library,
  });
}

/** Library entries keyed by manga id plus categories, for result-card badges and quick actions. */
export function libraryCardIndexQueryOptions(db: AppDrizzleDb) {
  return queryOptions({
    queryKey: [...libraryQueryKeys.all, 'card-index'] as const,
    queryFn: () => fetchLibraryCardIndex(db),
    staleTime: QUERY_STALE_TIMES.library,
    gcTime: QUERY_GC_TIMES.library,
  });
}

/** The last update-check report, read back after a reload. */
export function libraryUpdateReportQueryOptions(db: AppDrizzleDb) {
  return queryOptions({
    queryKey: libraryQueryKeys.updateReport(),
    // A query must resolve a value: no report yet is `null`, never undefined.
    queryFn: async () => (await readLibraryUpdateReport(db)) ?? null,
    staleTime: 0,
    gcTime: QUERY_GC_TIMES.library,
  });
}

import type { AppDrizzleDb } from '@app/db';
import { queryOptions } from '@tanstack/react-query';
import {
  fetchActiveReleaseEvents,
  fetchUnseenReleaseCount,
  libraryQueryKeys,
} from '@/features/library';
import { QUERY_GC_TIMES } from './query-timing.js';

/** Active release radar events for Library → Updates. */
export function activeReleaseEventsQueryOptions(db: AppDrizzleDb) {
  return queryOptions({
    queryKey: libraryQueryKeys.activeReleaseEvents(),
    queryFn: () => fetchActiveReleaseEvents(db),
    staleTime: 0,
    gcTime: QUERY_GC_TIMES.library,
  });
}

/** Unseen active release count for the Library navigation badge. */
export function unseenReleaseCountQueryOptions(db: AppDrizzleDb) {
  return queryOptions({
    queryKey: libraryQueryKeys.unseenReleaseCount(),
    queryFn: () => fetchUnseenReleaseCount(db),
    staleTime: 0,
    gcTime: QUERY_GC_TIMES.library,
    retry: false,
  });
}

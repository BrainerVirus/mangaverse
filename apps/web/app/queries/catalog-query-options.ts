import type { AppDrizzleDb } from '@app/db';
import { loadSourceCatalog } from '@app/extensions/core/catalog';
import { queryOptions } from '@tanstack/react-query';

import { currentAppChannel } from '@/lib/app-channel';
import { QUERY_GC_TIMES, QUERY_STALE_TIMES } from './query-timing.js';

export const sourceCatalogQueryKey = ['source-catalog'] as const;

/**
 * The saved source catalogue, verified on read. It never asks the server:
 * `refreshSourceCatalogNow` and the sync scheduler do, and invalidate this.
 */
export function sourceCatalogQueryOptions(db: AppDrizzleDb) {
  const channel = currentAppChannel();
  return queryOptions({
    queryKey: [...sourceCatalogQueryKey, channel],
    queryFn: () => loadSourceCatalog(db, { channel }),
    staleTime: QUERY_STALE_TIMES.settings,
    gcTime: QUERY_GC_TIMES.settings,
    meta: { feedback: { surface: 'silent' } },
  });
}

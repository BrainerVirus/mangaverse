import type { AppDrizzleDb } from '@app/db';
import type { QueryClient } from '@tanstack/react-query';

/**
 * Warm the one route cache the user is likely to open next. The library page is not
 * prefetched: it reads host collections directly (#210), so a `libraryPageQueryOptions`
 * cache would never be read. Settings are not prefetched either: ShellAppearanceBridge,
 * ThemeSettingsBridge, and the reader route already own those reads.
 *
 * The search query graph (provider fan-out included) is imported here rather than at
 * module scope, so it stays out of the entry chunk that gates the first paint; this
 * already runs on idle after the database opens.
 */
export function prefetchCoreLocalData(queryClient: QueryClient, db: AppDrizzleDb): Promise<void> {
  return import('./search-query-options.js').then(({ searchPageQueryOptions }) =>
    queryClient.prefetchQuery(searchPageQueryOptions(db)).then(() => undefined),
  );
}

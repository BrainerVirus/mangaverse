import type { Query } from '@tanstack/react-query';

/**
 * Whether a local-database change (another tab's commit, or this tab's own write seen
 * through the shell) should refetch this query.
 *
 * A change converges the queries that read the database. Provider-network reads are
 * excluded: they never read the database, and a failed call appends the provider
 * failure log — a database change — so refetching them here would make a failure
 * fetch itself again (Discover previews looping while a source refuses requests).
 * They rerun only when their own surface asks: Retry, or the next route visit.
 */
export function shouldRefetchAfterLocalDbChange(query: Query): boolean {
  return query.meta?.providerNetwork !== true;
}

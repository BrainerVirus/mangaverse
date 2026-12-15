import type { AppDrizzleDb } from '@app/db';
import { contentSelectionKey, type ContentSelection } from '@app/shared';
import { queryOptions } from '@tanstack/react-query';
import {
  fetchProviderQueryScope,
  fetchProviderQueryScopes,
  type ProviderScopeTarget,
} from '../lib/provider-query-scope.js';
import { QUERY_GC_TIMES, QUERY_STALE_TIMES } from './query-timing.js';

export const providerSelectionQueryKeys = {
  all: ['provider-selection'] as const,
  search: (providerIds: readonly string[], appSelectionToken: string, searchLanguage: string) =>
    [
      ...providerSelectionQueryKeys.all,
      'search',
      [...providerIds].sort(),
      appSelectionToken,
      searchLanguage,
    ] as const,
  provider: (providerId: string, appSelectionToken: string) =>
    [...providerSelectionQueryKeys.all, 'provider', providerId, appSelectionToken] as const,
};

/**
 * Local-only search scope read: every active provider's effective selection
 * (including the temporary search filter) plus its approval revision. Keyed by
 * the app choice and temporary filter so a settings change can never reuse the
 * previous scope, and invalidated when provider settings change.
 */
export function searchSelectionScopesQueryOptions(
  db: AppDrizzleDb,
  providers: readonly ProviderScopeTarget[],
  appSelection: ContentSelection,
  searchLanguage?: string,
) {
  const providerIds = providers.map((provider) => provider.providerId);
  return queryOptions({
    queryKey: providerSelectionQueryKeys.search(
      providerIds,
      contentSelectionKey(appSelection),
      searchLanguage ?? '',
    ),
    queryFn: () =>
      fetchProviderQueryScopes(
        db,
        providers,
        searchLanguage === undefined ? {} : { searchLanguage },
      ),
    staleTime: QUERY_STALE_TIMES.search,
    gcTime: QUERY_GC_TIMES.search,
  });
}

/** One provider's local scope read for surfaces keyed by a single provider. */
export function providerSelectionScopeQueryOptions(
  db: AppDrizzleDb,
  providerId: string,
  appSelection: ContentSelection,
) {
  return queryOptions({
    queryKey: providerSelectionQueryKeys.provider(providerId, contentSelectionKey(appSelection)),
    queryFn: () => fetchProviderQueryScope(db, providerId),
    staleTime: QUERY_STALE_TIMES.search,
    gcTime: QUERY_GC_TIMES.search,
  });
}

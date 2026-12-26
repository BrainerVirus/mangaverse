import type { QueryClient } from '@tanstack/react-query';
import { libraryQueryKeys } from '@/features/library/query-keys.js';
import { migrationQueryKeys } from '@/features/migration/query-keys.js';
import { discoverQueryKeys, searchQueryKeys } from '@/features/search/query-keys.js';
import { providerSelectionQueryKeys } from '../queries/provider-selection-query-options.js';

/**
 * Language-dependent provider caches for one title: related titles, chapter
 * hydration and the pending detail refresh queue. The live chapter window is a
 * local collection keyed by the effective languages, so switching selection
 * reads its own collection instead of evicting stored chapters or downloads.
 */
export function invalidateProviderDetailQueries(queryClient: QueryClient): void {
  void queryClient.invalidateQueries({ queryKey: ['manga-detail-refresh'] });
  void queryClient.invalidateQueries({ queryKey: ['manga-detail-chapters'] });
  void queryClient.invalidateQueries({
    predicate: (query) =>
      query.queryKey[0] === libraryQueryKeys.all[0] &&
      query.queryKey[1] === 'detail' &&
      (query.queryKey[3] === 'recommendations' || query.queryKey[3] === 'related'),
  });
  void queryClient.invalidateQueries({ queryKey: providerSelectionQueryKeys.all });
}

/**
 * Content-language or provider-override change: every language-dependent
 * provider query is invalidated (proposal §5, §S12). Persisted manga/chapter
 * identity is untouched, and downloads/cached pages stay addressable.
 */
export function invalidateProviderContentQueries(queryClient: QueryClient): void {
  void queryClient.invalidateQueries({ queryKey: searchQueryKeys.all });
  void queryClient.invalidateQueries({ queryKey: discoverQueryKeys.all });
  void queryClient.invalidateQueries({ queryKey: migrationQueryKeys.all });
  void queryClient.invalidateQueries({ queryKey: libraryQueryKeys.updateReport() });
  void queryClient.invalidateQueries({ queryKey: libraryQueryKeys.overviewAll() });
  void queryClient.invalidateQueries({ queryKey: libraryQueryKeys.detailAll() });
  invalidateProviderDetailQueries(queryClient);
}

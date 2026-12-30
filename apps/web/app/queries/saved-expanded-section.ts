import type { InfiniteData, QueryPersister } from '@tanstack/react-query';
import type { discoverQueryKeys } from '@/features/search';

import { isResultsPage, savedResults } from '../lib/saved-results.js';
import type { ProviderSectionPage, ProviderSectionPosition } from './provider-discover.js';

/** The section's key, or the resting key of a page with no section open. */
type SectionKey =
  | ReturnType<typeof discoverQueryKeys.section>
  | readonly ['discover', 'section', 'idle', boolean];
type SectionPages = InfiniteData<ProviderSectionPage, ProviderSectionPosition>;

function isFirstPage(data: unknown): data is SectionPages {
  const { pages, pageParams } = (data ?? {}) as Partial<Record<keyof SectionPages, unknown>>;
  return (
    Array.isArray(pages) &&
    pages.length === 1 &&
    isResultsPage(pages[0]) &&
    typeof Reflect.get(pages[0], 'offset') === 'number' &&
    Array.isArray(pageParams) &&
    pageParams.length === 1
  );
}

/**
 * An opened section keeps its first page only. Later pages load as the reader scrolls, and a
 * restored long list would refetch every page in turn.
 *
 * Query types an infinite query's persister by its page, but hands it the whole paged value.
 */
export const savedExpandedSection = savedResults<SectionPages>({
  kind: 'discover',
  isUsable: isFirstPage,
  select: ({ pages, pageParams }) =>
    (pages[0]?.results.length ?? 0) > 0
      ? { pages: pages.slice(0, 1), pageParams: pageParams.slice(0, 1) }
      : undefined,
  resultsOf: ({ pages }) => pages[0]?.results,
}) as unknown as QueryPersister<ProviderSectionPage, SectionKey, ProviderSectionPosition>;

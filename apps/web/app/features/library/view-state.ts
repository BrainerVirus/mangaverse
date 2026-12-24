import type { LibraryFilter, LibraryViewState } from '@app/shared';

export const DEFAULT_LIBRARY_VIEW_STATE: LibraryViewState = {
  layout: 'grid',
  sort: { key: 'date_added', direction: 'desc' },
  filter: {},
};

export function withLibraryLayout(
  viewState: LibraryViewState,
  layout: LibraryViewState['layout'],
): LibraryViewState {
  return { ...viewState, layout };
}

export function hasLibraryFilters(filter: LibraryViewState['filter']): boolean {
  return (
    (filter.query ?? '').trim().length > 0 ||
    (filter.categoryIds?.length ?? 0) > 0 ||
    (filter.statuses?.length ?? 0) > 0 ||
    filter.favoritesOnly === true ||
    (filter.providerIds?.length ?? 0) > 0
  );
}

function sameIdSet(a: readonly string[] | undefined, b: readonly string[] | undefined): boolean {
  const left = [...new Set(a ?? [])].sort();
  const right = [...new Set(b ?? [])].sort();
  return left.length === right.length && left.every((value, index) => value === right[index]);
}

/** Whether two library filters describe the same view (canonical, order-insensitive ids). */
export function libraryFiltersEqual(a: LibraryFilter, b: LibraryFilter): boolean {
  return (
    (a.query?.trim() ?? '') === (b.query?.trim() ?? '') &&
    sameIdSet(a.categoryIds, b.categoryIds) &&
    sameIdSet(a.statuses, b.statuses) &&
    (a.favoritesOnly === true) === (b.favoritesOnly === true) &&
    sameIdSet(a.providerIds, b.providerIds)
  );
}

/** A copy safe to apply to view state without sharing stored array references. */
export function cloneLibraryFilter(filter: LibraryFilter): LibraryFilter {
  return {
    ...(filter.query !== undefined ? { query: filter.query } : {}),
    ...(filter.categoryIds !== undefined ? { categoryIds: [...filter.categoryIds] } : {}),
    ...(filter.statuses !== undefined ? { statuses: [...filter.statuses] } : {}),
    ...(filter.favoritesOnly === true ? { favoritesOnly: true } : {}),
    ...(filter.providerIds !== undefined ? { providerIds: [...filter.providerIds] } : {}),
  };
}

/** Filters the sheet owns; the query, category and sort are already visible in the row. */
export function countActiveFilters(viewState: LibraryViewState): number {
  const { filter } = viewState;
  return [
    (filter.statuses?.length ?? 0) > 0,
    (filter.providerIds?.length ?? 0) > 0,
    filter.favoritesOnly === true,
  ].filter(Boolean).length;
}

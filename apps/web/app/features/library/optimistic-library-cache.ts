import { compareCategories } from '@/i18n/formatters';
import type {
  LibraryCategory,
  LibraryEntry,
  LibraryEntryId,
  LibraryStatus,
  MangaId,
  MangaIdentity,
} from '@app/shared';

import type { LibraryItem, LibraryOrganizationAction, MangaDetailData } from './types.js';
import { libraryQueryKeys } from './query-keys.js';

export interface QueryCacheReader {
  getQueriesData<T>(filters: {
    queryKey: readonly unknown[];
  }): Array<[readonly unknown[], T | undefined]>;
  setQueryData<T>(queryKey: readonly unknown[], data: T | undefined): void;
}

/**
 * The library grid is fed by host collections (#210), not by a query cache, so these
 * helpers only patch the manga detail query that mounted the write. They must not pretend
 * to update a page: a page cache they could not keep `total` in step with is never read.
 */
function createOptimisticEntry(
  mangaId: MangaId,
  manga: MangaIdentity,
  status: LibraryStatus,
  entryId: LibraryEntryId,
  favorite = false,
): LibraryItem {
  const now = new Date().toISOString();
  const entry: LibraryEntry = {
    id: entryId,
    mangaId,
    favorite,
    categoryIds: [],
    status,
    unreadCount: 0,
    addedAt: now,
    updatedAt: now,
  };
  return { entry, manga };
}

function isLibraryDetailQueryKey(queryKey: readonly unknown[], mangaId: MangaId): boolean {
  return (
    queryKey[0] === libraryQueryKeys.all[0] && queryKey[1] === 'detail' && queryKey[2] === mangaId
  );
}

interface LibraryCardIndexCacheShape {
  readonly entriesByManga: ReadonlyMap<MangaId, LibraryEntry>;
  readonly categories: readonly LibraryCategory[];
}

function isCardIndexQueryKey(queryKey: readonly unknown[]): boolean {
  return queryKey[0] === libraryQueryKeys.all[0] && queryKey[1] === 'card-index';
}

function getCardIndexQueries(
  queryClient: QueryCacheReader,
): Array<[readonly unknown[], LibraryCardIndexCacheShape | undefined]> {
  return queryClient
    .getQueriesData<LibraryCardIndexCacheShape>({ queryKey: libraryQueryKeys.all })
    .filter(([queryKey]) => isCardIndexQueryKey(queryKey));
}

function patchCardIndexEntries(
  queryClient: QueryCacheReader,
  update: (entries: Map<MangaId, LibraryEntry>) => boolean,
): void {
  for (const [queryKey, index] of getCardIndexQueries(queryClient)) {
    if (index === undefined) continue;
    const entries = new Map(index.entriesByManga);
    if (!update(entries)) continue;
    queryClient.setQueryData(queryKey, { ...index, entriesByManga: entries });
  }
}

function getLibraryDetailQueries(
  queryClient: QueryCacheReader,
  mangaId: MangaId,
): Array<[readonly unknown[], MangaDetailData | null | undefined]> {
  return queryClient
    .getQueriesData<MangaDetailData | null>({ queryKey: libraryQueryKeys.all })
    .filter(([queryKey]) => isLibraryDetailQueryKey(queryKey, mangaId));
}

function getAllLibraryDetailQueries(
  queryClient: QueryCacheReader,
): Array<[readonly unknown[], MangaDetailData | null | undefined]> {
  return queryClient
    .getQueriesData<MangaDetailData | null>({ queryKey: libraryQueryKeys.all })
    .filter(([queryKey]) => queryKey[0] === libraryQueryKeys.all[0] && queryKey[1] === 'detail');
}

export function optimisticallyAddMangaToLibrary(
  queryClient: QueryCacheReader,
  mangaId: MangaId,
  manga: MangaIdentity,
  entryId: LibraryEntryId,
  status: LibraryStatus = 'planned',
): void {
  const optimisticItem = createOptimisticEntry(mangaId, manga, status, entryId);
  for (const [queryKey, detail] of getLibraryDetailQueries(queryClient, mangaId)) {
    if (detail === undefined || detail === null) continue;
    queryClient.setQueryData(queryKey, {
      ...detail,
      libraryEntry: optimisticItem.entry,
    });
  }
  patchCardIndexEntries(queryClient, (entries) => {
    entries.set(mangaId, optimisticItem.entry);
    return true;
  });
}

export function optimisticallyRestoreLibraryEntry(
  queryClient: QueryCacheReader,
  entry: LibraryEntry,
): void {
  for (const [queryKey, detail] of getLibraryDetailQueries(queryClient, entry.mangaId)) {
    if (detail === undefined || detail === null) continue;
    queryClient.setQueryData(queryKey, { ...detail, libraryEntry: entry });
  }
  patchCardIndexEntries(queryClient, (entries) => {
    entries.set(entry.mangaId, entry);
    return true;
  });
}

export function optimisticallyRemoveMangaFromLibrary(
  queryClient: QueryCacheReader,
  mangaId: MangaId,
): void {
  for (const [queryKey, detail] of getLibraryDetailQueries(queryClient, mangaId)) {
    if (detail === undefined || detail === null) continue;
    queryClient.setQueryData(queryKey, {
      ...detail,
      libraryEntry: undefined,
    });
  }
  patchCardIndexEntries(queryClient, (entries) => entries.delete(mangaId));
}

export function optimisticallySetMangaFavorite(
  queryClient: QueryCacheReader,
  mangaId: MangaId,
  favorite: boolean,
): void {
  for (const [queryKey, detail] of getLibraryDetailQueries(queryClient, mangaId)) {
    if (detail === undefined || detail === null || detail.libraryEntry === undefined) continue;
    queryClient.setQueryData(queryKey, {
      ...detail,
      libraryEntry: { ...detail.libraryEntry, favorite },
    });
  }
  patchCardIndexEntries(queryClient, (entries) => {
    const entry = entries.get(mangaId);
    if (entry === undefined) return false;
    entries.set(mangaId, { ...entry, favorite });
    return true;
  });
}

function mutatedEntry(entry: LibraryEntry, action: LibraryOrganizationAction): LibraryEntry {
  switch (action.type) {
    case 'set_entry_categories':
      return { ...entry, categoryIds: [...action.categoryIds] };
    case 'add_entry_categories':
      return {
        ...entry,
        categoryIds: [...new Set([...entry.categoryIds, ...action.categoryIds])],
      };
    case 'remove_entry_categories': {
      const removed = new Set(action.categoryIds);
      return {
        ...entry,
        categoryIds: entry.categoryIds.filter((id) => !removed.has(id)),
      };
    }
    case 'set_entries_status':
      return { ...entry, status: action.status };
    case 'set_entries_favorite':
      return { ...entry, favorite: action.favorite };
    default:
      return entry;
  }
}

function applyCategoryAction(
  categories: readonly LibraryCategory[] | undefined,
  action: LibraryOrganizationAction,
): readonly LibraryCategory[] | undefined {
  if (categories === undefined) return undefined;
  let next: LibraryCategory[] = [...categories];
  if (action.type === 'rename_category') {
    next = next.map((category) => {
      if (category.id !== action.categoryId) return category;
      const color = action.color?.trim();
      if (color !== undefined && color.length > 0) {
        return { ...category, name: action.name.trim(), color };
      }
      const withoutColor = { ...category };
      delete withoutColor.color;
      return { ...withoutColor, name: action.name.trim() };
    });
  } else if (action.type === 'delete_category') {
    next = next.filter((category) => category.id !== action.categoryId);
  } else if (action.type === 'set_category_pinned') {
    next = next.map((category) =>
      category.id === action.categoryId ? { ...category, pinned: action.pinned } : category,
    );
  } else if (action.type === 'reorder_categories') {
    const positions = new Map(action.categoryIds.map((id, index) => [id, index]));
    next = next.map((category) => {
      const sortIndex = positions.get(category.id);
      return sortIndex === undefined ? category : { ...category, sortIndex };
    });
  }
  return next.sort(compareCategories);
}

export function optimisticallyApplyLibraryOrganizationAction(
  queryClient: QueryCacheReader,
  action: LibraryOrganizationAction,
): void {
  const targetedEntryIds = 'entryIds' in action ? new Set(action.entryIds) : new Set<string>();

  for (const [queryKey, detail] of getAllLibraryDetailQueries(queryClient)) {
    if (detail === undefined || detail === null) continue;
    const categories = applyCategoryAction(detail.categories, action);
    const libraryEntry =
      detail.libraryEntry !== undefined && targetedEntryIds.has(detail.libraryEntry.id)
        ? mutatedEntry(detail.libraryEntry, action)
        : detail.libraryEntry;
    queryClient.setQueryData(queryKey, {
      ...detail,
      libraryEntry,
      ...(categories === undefined ? {} : { categories }),
    });
  }

  for (const [queryKey, index] of getCardIndexQueries(queryClient)) {
    if (index === undefined) continue;
    const categories = applyCategoryAction(index.categories, action);
    let entriesChanged = false;
    const entries = new Map(index.entriesByManga);
    for (const [mangaId, entry] of entries) {
      if (!targetedEntryIds.has(entry.id)) continue;
      const next = mutatedEntry(entry, action);
      if (next === entry) continue;
      entries.set(mangaId, next);
      entriesChanged = true;
    }
    if (!entriesChanged && categories === undefined) continue;
    queryClient.setQueryData(queryKey, {
      ...index,
      entriesByManga: entries,
      ...(categories === undefined ? {} : { categories }),
    });
  }
}

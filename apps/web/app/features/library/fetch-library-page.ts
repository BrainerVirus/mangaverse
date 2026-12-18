import type { LocalDataHandle } from '@/data/local-data-handle';
import type {
  LibraryCategory,
  LibraryEntry,
  LibraryEntryId,
  LibraryShelfPredicate,
  LibraryViewState,
  MangaId,
} from '@app/shared';
import type { LibraryItem, LibraryPageData } from './types.js';

/** The first page a view loads; more pages are asked for as the user scrolls. */
export const LIBRARY_PAGE_SIZE = 200;

export interface LibraryPageRequest {
  readonly limit?: number;
  readonly offset?: number;
  /** Optional smart-shelf predicate ANDed with the view filter. */
  readonly predicate?: LibraryShelfPredicate;
}

export interface LibraryItemPage {
  readonly items: LibraryItem[];
  readonly total: number;
}

/**
 * One bounded page of a view, filtered, ordered and counted by SQLite. The text query
 * is part of the filter, so a match on page three is found even though page one is loaded.
 */
export async function fetchLibraryItems(
  db: LocalDataHandle,
  viewState: LibraryViewState,
  request: LibraryPageRequest = {},
): Promise<LibraryItemPage> {
  const { listLibraryEntryPage } = await import('@/data/library-repository');
  const page = await listLibraryEntryPage(db, {
    filter: viewState.filter,
    ...(request.predicate === undefined ? {} : { predicate: request.predicate }),
    sort: viewState.sort,
    limit: request.limit ?? LIBRARY_PAGE_SIZE,
    ...(request.offset === undefined ? {} : { offset: request.offset }),
  });
  return { items: await withIdentities(db, page.items), total: page.total };
}

/**
 * One title as the view shows it, read on its own: undefined when it does not match the
 * view's filter, or ranks after `before` in the view's order. A row refresh reads this
 * instead of the whole page.
 */
export async function fetchLibraryItem(
  db: LocalDataHandle,
  viewState: LibraryViewState,
  entryId: LibraryEntryId,
  before?: LibraryEntryId,
  predicate?: LibraryShelfPredicate,
): Promise<LibraryItem | undefined> {
  const { listLibraryEntryPage } = await import('@/data/library-repository');
  const page = await listLibraryEntryPage(db, {
    filter: viewState.filter,
    ...(predicate === undefined ? {} : { predicate }),
    sort: viewState.sort,
    entryIds: before === undefined ? [entryId] : [entryId, before],
    limit: 1,
  });
  const entries = page.items.filter((entry) => entry.id === entryId);
  return (await withIdentities(db, entries))[0];
}

async function withIdentities(
  db: LocalDataHandle,
  entries: readonly LibraryEntry[],
): Promise<LibraryItem[]> {
  const { getMangaIdentities } = await import('@/data/library-repository');
  const identities = await getMangaIdentities(
    db,
    entries.map((entry) => entry.mangaId),
  );
  const identityById = new Map(identities.map((identity) => [identity.id, identity]));
  return entries.flatMap((entry): LibraryItem[] => {
    const manga = identityById.get(entry.mangaId);
    return manga === undefined ? [] : [{ entry, manga }];
  });
}

/**
 * The match count for a view on its own, so a page can show "200 of 1,000" without
 * loading the rest. The page query bounds rows, never the count.
 */
export async function fetchLibraryTotal(
  db: LocalDataHandle,
  viewState: LibraryViewState,
  predicate?: LibraryShelfPredicate,
): Promise<number> {
  const { listLibraryEntryPage } = await import('@/data/library-repository');
  const page = await listLibraryEntryPage(db, {
    filter: viewState.filter,
    ...(predicate === undefined ? {} : { predicate }),
    limit: 0,
  });
  return page.total;
}

/** How many library titles a smart-shelf predicate matches right now (whole library). */
export async function fetchLibraryShelfCount(
  db: LocalDataHandle,
  predicate: LibraryShelfPredicate,
): Promise<number> {
  const { listLibraryEntryPage } = await import('@/data/library-repository');
  const page = await listLibraryEntryPage(db, { predicate, limit: 0 });
  return page.total;
}

/** One local read of the library's entries and categories for the Search/Discover card menus. */
export interface LibraryCardIndex {
  readonly entriesByManga: ReadonlyMap<MangaId, LibraryEntry>;
  readonly categories: readonly LibraryCategory[];
}

/**
 * Every library entry keyed by manga id plus the title categories, for result-card
 * membership badges and quick actions. The library mutations invalidate it with `library`.
 */
export async function fetchLibraryCardIndex(db: LocalDataHandle): Promise<LibraryCardIndex> {
  const { listLibraryCategories, listLibraryEntries } = await import('@/data/library-repository');
  const [entries, categories] = await Promise.all([
    listLibraryEntries(db),
    listLibraryCategories(db),
  ]);
  return {
    entriesByManga: new Map(entries.map((entry) => [entry.mangaId, entry])),
    categories,
  };
}

export async function fetchLibraryPage(
  db: LocalDataHandle,
  viewState: LibraryViewState,
  request: LibraryPageRequest = {},
): Promise<LibraryPageData> {
  const { listLibraryCategories, listLibraryProviderIds } =
    await import('@/data/library-repository');
  const [page, categories, providers] = await Promise.all([
    fetchLibraryItems(db, viewState, request),
    listLibraryCategories(db),
    listLibraryProviderIds(db),
  ]);

  return {
    items: page.items,
    total: page.total,
    categories,
    providers,
    viewState,
  };
}

/** Library titles whose title or alternate title matches `query`, bounded for the palette. */
export async function fetchLibraryTitleMatches(
  db: LocalDataHandle,
  query: string,
  limit: number,
): Promise<LibraryItem[]> {
  const trimmed = query.trim();
  if (trimmed.length === 0 || limit <= 0) return [];
  const viewState: LibraryViewState = {
    layout: 'grid',
    sort: { key: 'title', direction: 'asc' },
    filter: { query: trimmed },
  };
  const page = await fetchLibraryItems(db, viewState, { limit });
  return page.items;
}

/** Library items for stored manga ids, in the stored order; removed titles are left out. */
export async function fetchLibraryItemsByIds(
  db: LocalDataHandle,
  mangaIds: readonly MangaId[],
): Promise<LibraryItem[]> {
  const unique = [...new Set(mangaIds)];
  if (unique.length === 0) return [];
  const { getLibraryEntryForManga, getMangaIdentities } = await import('@/data/library-repository');
  const entries = (
    await Promise.all(unique.map((mangaId) => getLibraryEntryForManga(db, mangaId)))
  ).flatMap((entry): LibraryEntry[] => (entry === undefined ? [] : [entry]));
  if (entries.length === 0) return [];
  const identities = await getMangaIdentities(
    db,
    entries.map((entry) => entry.mangaId),
  );
  const identityById = new Map(identities.map((identity) => [identity.id, identity]));
  return entries.flatMap((entry): LibraryItem[] => {
    const manga = identityById.get(entry.mangaId);
    return manga === undefined ? [] : [{ entry, manga }];
  });
}

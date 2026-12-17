// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { QueryClient } from '@tanstack/react-query';
import {
  toCategoryId,
  toLibraryEntryId,
  toMangaId,
  toProviderId,
  toProviderMangaId,
  toProviderMappingId,
} from '@app/shared';
import type { MangaIdentity } from '@app/shared';
import { DEFAULT_LIBRARY_VIEW_STATE } from './view-state.js';
import { libraryQueryKeys } from './query-keys.js';
import type { LibraryPageData, MangaDetailData } from './types.js';
import {
  optimisticallyAddMangaToLibrary,
  optimisticallyApplyLibraryOrganizationAction,
  optimisticallyRemoveMangaFromLibrary,
  optimisticallySetMangaFavorite,
} from './optimistic-library-cache.js';

const mangaId = toMangaId('manga-1');
const entryIdFor = (id: string) => toLibraryEntryId(`entry-${id}`);

const manga: MangaIdentity = {
  id: mangaId,
  canonicalTitle: 'Optimistic Manga',
  alternativeTitles: [],
  authors: [],
  artists: [],
  tags: [],
  status: 'ongoing',
  contentRating: 'safe',
  providerMappings: [
    {
      id: toProviderMappingId('mapping-1'),
      providerId: toProviderId('prov-a'),
      providerMangaId: toProviderMangaId('remote-1'),
    },
  ],
  defaultProviderMappingId: toProviderMappingId('mapping-1'),
  merged: false,
};

const pageData: LibraryPageData = {
  items: [],
  total: 0,
  categories: [],
  viewState: DEFAULT_LIBRARY_VIEW_STATE,
};

const detailData: MangaDetailData = {
  manga,
  chapters: [],
  libraryEntry: undefined,
  continueChapterId: undefined,
};

function detailClient() {
  const queryClient = new QueryClient();
  queryClient.setQueryData(libraryQueryKeys.detail(mangaId), detailData);
  return queryClient;
}

const detailOf = (queryClient: QueryClient) =>
  queryClient.getQueryData<MangaDetailData>(libraryQueryKeys.detail(mangaId));

describe('optimistic-library-cache', () => {
  it('adds manga to the detail query', () => {
    const queryClient = detailClient();

    optimisticallyAddMangaToLibrary(queryClient, mangaId, manga, entryIdFor(mangaId), 'planned');

    expect(detailOf(queryClient)?.libraryEntry?.status).toBe('planned');
    expect(detailOf(queryClient)?.libraryEntry?.mangaId).toBe(mangaId);
  });

  it('removes manga from the detail query', () => {
    const queryClient = detailClient();
    optimisticallyAddMangaToLibrary(queryClient, mangaId, manga, entryIdFor(mangaId));

    optimisticallyRemoveMangaFromLibrary(queryClient, mangaId);

    expect(detailOf(queryClient)?.libraryEntry).toBeUndefined();
  });

  it('updates favorite state on the detail entry', () => {
    const queryClient = detailClient();
    optimisticallyAddMangaToLibrary(queryClient, mangaId, manga, entryIdFor(mangaId));

    optimisticallySetMangaFavorite(queryClient, mangaId, true);

    expect(detailOf(queryClient)?.libraryEntry?.favorite).toBe(true);
  });

  it('leaves the grid query cache alone: the grid is fed by host collections', () => {
    const queryClient = detailClient();
    const pageKey = libraryQueryKeys.page(DEFAULT_LIBRARY_VIEW_STATE);
    queryClient.setQueryData(pageKey, pageData);

    optimisticallyAddMangaToLibrary(queryClient, mangaId, manga, entryIdFor(mangaId));

    expect(queryClient.getQueryData<LibraryPageData>(pageKey)?.items).toHaveLength(0);
  });

  it('patches the search/discover card index optimistically for add, remove and favorite', () => {
    const queryClient = detailClient();
    const cardIndexKey = [...libraryQueryKeys.all, 'card-index'] as const;
    queryClient.setQueryData(cardIndexKey, {
      entriesByManga: new Map(),
      categories: [],
    });

    optimisticallyAddMangaToLibrary(queryClient, mangaId, manga, entryIdFor(mangaId));
    expect(
      queryClient
        .getQueryData<{ entriesByManga: ReadonlyMap<string, { id: string; favorite: boolean }> }>(
          cardIndexKey,
        )
        ?.entriesByManga.get(mangaId)?.id,
    ).toBe(entryIdFor(mangaId));

    optimisticallySetMangaFavorite(queryClient, mangaId, true);
    const index = queryClient.getQueryData<{
      entriesByManga: ReadonlyMap<string, { favorite: boolean }>;
    }>(cardIndexKey);
    expect(index?.entriesByManga.get(mangaId)?.favorite).toBe(true);

    optimisticallyRemoveMangaFromLibrary(queryClient, mangaId);
    const removed = queryClient.getQueryData<{
      entriesByManga: ReadonlyMap<string, unknown>;
    }>(cardIndexKey);
    expect(removed?.entriesByManga.has(mangaId)).toBe(false);
  });

  it('patches the card index status and categories through organization actions', () => {
    const queryClient = detailClient();
    const cardIndexKey = [...libraryQueryKeys.all, 'card-index'] as const;
    const categoryId = toCategoryId('category-card');
    queryClient.setQueryData(cardIndexKey, {
      entriesByManga: new Map([
        [
          mangaId,
          {
            id: entryIdFor(mangaId),
            mangaId,
            favorite: false,
            categoryIds: [],
            status: 'planned',
            unreadCount: 0,
          },
        ],
      ]),
      categories: [{ id: categoryId, name: 'Old Name' }],
    });

    optimisticallyApplyLibraryOrganizationAction(queryClient, {
      type: 'set_entries_status',
      entryIds: [entryIdFor(mangaId)],
      status: 'reading',
    });
    optimisticallyApplyLibraryOrganizationAction(queryClient, {
      type: 'set_entry_categories',
      entryIds: [entryIdFor(mangaId)],
      categoryIds: [categoryId],
    });
    optimisticallyApplyLibraryOrganizationAction(queryClient, {
      type: 'rename_category',
      categoryId,
      name: 'Card Shelf',
    });
    const index = queryClient.getQueryData<{
      entriesByManga: ReadonlyMap<string, { status: string; categoryIds: readonly string[] }>;
      categories: readonly { name: string }[];
    }>(cardIndexKey);
    expect(index?.entriesByManga.get(mangaId)?.status).toBe('reading');
    expect(index?.entriesByManga.get(mangaId)?.categoryIds).toEqual([categoryId]);
    expect(index?.categories.map((category) => category.name)).toEqual(['Card Shelf']);
  });
});

describe('optimistic library organization', () => {
  it('applies category assignments and status to the detail entry', () => {
    const queryClient = detailClient();
    optimisticallyAddMangaToLibrary(queryClient, mangaId, manga, entryIdFor(mangaId));

    const categoryId = toCategoryId('category-1');
    optimisticallyApplyLibraryOrganizationAction(queryClient, {
      type: 'add_entry_categories',
      entryIds: [entryIdFor(mangaId)],
      categoryIds: [categoryId],
    });

    expect(detailOf(queryClient)?.libraryEntry?.categoryIds).toEqual([categoryId]);

    optimisticallyApplyLibraryOrganizationAction(queryClient, {
      type: 'set_entries_status',
      entryIds: [entryIdFor(mangaId)],
      status: 'completed',
    });
    expect(detailOf(queryClient)?.libraryEntry?.status).toBe('completed');
  });

  it('adds with the planned defaults: empty categories, zero unread, matching timestamps', () => {
    const queryClient = detailClient();

    optimisticallyAddMangaToLibrary(queryClient, mangaId, manga, entryIdFor(mangaId));

    const entry = detailOf(queryClient)?.libraryEntry;
    expect(entry).toMatchObject({
      status: 'planned',
      favorite: false,
      categoryIds: [],
      unreadCount: 0,
    });
    expect(entry?.addedAt).toBe(entry?.updatedAt);
    expect(Number.isNaN(Date.parse(entry!.addedAt!))).toBe(false);
  });

  it('only patches the detail query for the requested manga', () => {
    const queryClient = detailClient();
    const otherId = toMangaId('manga-2');
    queryClient.setQueryData(libraryQueryKeys.detail(otherId), {
      ...detailData,
      manga: { ...manga, id: otherId },
    });

    optimisticallyAddMangaToLibrary(queryClient, mangaId, manga, entryIdFor(mangaId));
    optimisticallyRemoveMangaFromLibrary(queryClient, otherId);

    expect(detailOf(queryClient)?.libraryEntry?.mangaId).toBe(mangaId);
    expect(
      queryClient.getQueryData<MangaDetailData>(libraryQueryKeys.detail(otherId))?.libraryEntry,
    ).toBeUndefined();
  });

  it('skips detail queries whose data is undefined instead of inventing an entry', () => {
    const queryClient = new QueryClient();
    queryClient.setQueryData(libraryQueryKeys.detail(mangaId), undefined);

    optimisticallyAddMangaToLibrary(queryClient, mangaId, manga, entryIdFor(mangaId));
    optimisticallyRemoveMangaFromLibrary(queryClient, mangaId);
    optimisticallySetMangaFavorite(queryClient, mangaId, true);
    optimisticallyApplyLibraryOrganizationAction(queryClient, {
      type: 'set_entries_favorite',
      entryIds: [entryIdFor(mangaId)],
      favorite: true,
    });

    expect(detailOf(queryClient)).toBeUndefined();
  });

  it('favorite on a detail without an entry changes nothing', () => {
    const queryClient = detailClient();

    optimisticallySetMangaFavorite(queryClient, mangaId, true);

    expect(detailOf(queryClient)?.libraryEntry).toBeUndefined();
  });

  it('set_entry_categories replaces (not merges) the entry categories', () => {
    const queryClient = detailClient();
    optimisticallyAddMangaToLibrary(queryClient, mangaId, manga, entryIdFor(mangaId));
    optimisticallyApplyLibraryOrganizationAction(queryClient, {
      type: 'add_entry_categories',
      entryIds: [entryIdFor(mangaId)],
      categoryIds: [toCategoryId('a'), toCategoryId('b')],
    });

    optimisticallyApplyLibraryOrganizationAction(queryClient, {
      type: 'set_entry_categories',
      entryIds: [entryIdFor(mangaId)],
      categoryIds: [toCategoryId('c')],
    });

    expect(detailOf(queryClient)?.libraryEntry?.categoryIds).toEqual([toCategoryId('c')]);
  });

  it('add_entry_categories dedupes against categories already on the entry', () => {
    const queryClient = detailClient();
    optimisticallyAddMangaToLibrary(queryClient, mangaId, manga, entryIdFor(mangaId));
    optimisticallyApplyLibraryOrganizationAction(queryClient, {
      type: 'set_entry_categories',
      entryIds: [entryIdFor(mangaId)],
      categoryIds: [toCategoryId('a')],
    });

    optimisticallyApplyLibraryOrganizationAction(queryClient, {
      type: 'add_entry_categories',
      entryIds: [entryIdFor(mangaId)],
      categoryIds: [toCategoryId('a'), toCategoryId('b')],
    });

    expect(detailOf(queryClient)?.libraryEntry?.categoryIds).toEqual([
      toCategoryId('a'),
      toCategoryId('b'),
    ]);
  });

  it('remove_entry_categories drops only the named categories', () => {
    const queryClient = detailClient();
    optimisticallyAddMangaToLibrary(queryClient, mangaId, manga, entryIdFor(mangaId));
    optimisticallyApplyLibraryOrganizationAction(queryClient, {
      type: 'set_entry_categories',
      entryIds: [entryIdFor(mangaId)],
      categoryIds: [toCategoryId('a'), toCategoryId('b'), toCategoryId('c')],
    });

    optimisticallyApplyLibraryOrganizationAction(queryClient, {
      type: 'remove_entry_categories',
      entryIds: [entryIdFor(mangaId)],
      categoryIds: [toCategoryId('b'), toCategoryId('missing')],
    });

    expect(detailOf(queryClient)?.libraryEntry?.categoryIds).toEqual([
      toCategoryId('a'),
      toCategoryId('c'),
    ]);
  });

  it('set_entries_favorite patches only targeted entries', () => {
    const queryClient = detailClient();
    optimisticallyAddMangaToLibrary(queryClient, mangaId, manga, entryIdFor(mangaId));

    optimisticallyApplyLibraryOrganizationAction(queryClient, {
      type: 'set_entries_favorite',
      entryIds: [toLibraryEntryId('someone-else')],
      favorite: true,
    });
    expect(detailOf(queryClient)?.libraryEntry?.favorite).toBe(false);

    optimisticallyApplyLibraryOrganizationAction(queryClient, {
      type: 'set_entries_favorite',
      entryIds: [entryIdFor(mangaId)],
      favorite: true,
    });
    expect(detailOf(queryClient)?.libraryEntry?.favorite).toBe(true);
  });

  it('renames a category with a trimmed non-empty color, and drops the color when none is given', () => {
    const queryClient = new QueryClient();
    const colored = toCategoryId('colored');
    const plain = toCategoryId('plain');
    queryClient.setQueryData(libraryQueryKeys.detail(mangaId), {
      ...detailData,
      categories: [
        { id: colored, name: 'Old', color: '#111111' },
        { id: plain, name: 'Keep', color: '#222222' },
      ],
    });

    optimisticallyApplyLibraryOrganizationAction(queryClient, {
      type: 'rename_category',
      categoryId: colored,
      name: '  New Name  ',
      color: '  #333333  ',
    });
    optimisticallyApplyLibraryOrganizationAction(queryClient, {
      type: 'rename_category',
      categoryId: plain,
      name: 'Renamed Plain',
      color: '   ',
    });

    const categories = detailOf(queryClient)?.categories ?? [];
    expect(categories.find((c) => c.id === colored)).toEqual({
      id: colored,
      name: 'New Name',
      color: '#333333',
    });
    const renamedPlain = categories.find((c) => c.id === plain);
    expect(renamedPlain?.name).toBe('Renamed Plain');
    expect(renamedPlain).not.toHaveProperty('color');
  });

  it('deletes a category from the detail categories', () => {
    const queryClient = new QueryClient();
    const gone = toCategoryId('gone');
    const kept = toCategoryId('kept');
    queryClient.setQueryData(libraryQueryKeys.detail(mangaId), {
      ...detailData,
      categories: [
        { id: gone, name: 'Gone' },
        { id: kept, name: 'Kept' },
      ],
    });

    optimisticallyApplyLibraryOrganizationAction(queryClient, {
      type: 'delete_category',
      categoryId: gone,
    });

    expect(detailOf(queryClient)?.categories).toEqual([{ id: kept, name: 'Kept' }]);
  });

  it('reorder assigns indices to listed categories, keeps unlisted sortIndex, then sorts', () => {
    const queryClient = new QueryClient();
    const a = toCategoryId('a');
    const b = toCategoryId('b');
    const c = toCategoryId('c');
    const d = toCategoryId('d');
    queryClient.setQueryData(libraryQueryKeys.detail(mangaId), {
      ...detailData,
      categories: [
        { id: a, name: 'A', sortIndex: 0 },
        { id: b, name: 'B', sortIndex: 1 },
        { id: c, name: 'C', sortIndex: 2 },
        { id: d, name: 'D', sortIndex: 9 },
      ],
    });

    optimisticallyApplyLibraryOrganizationAction(queryClient, {
      type: 'reorder_categories',
      categoryIds: [c, a, b],
    });

    // C first (0), then A (1), B (2); unlisted D keeps its 9 and stays last.
    expect((detailOf(queryClient)?.categories ?? []).map((category) => category.id)).toEqual([
      c,
      a,
      b,
      d,
    ]);
    expect(
      detailOf(queryClient)?.categories?.find((category) => category.id === d)?.sortIndex,
    ).toBe(9);
  });

  it('patches pinned category state on the detail categories', () => {
    const queryClient = new QueryClient();
    const categoryId = toCategoryId('category-1');
    queryClient.setQueryData(libraryQueryKeys.detail(mangaId), {
      ...detailData,
      categories: [{ id: categoryId, name: 'Action' }],
    });

    optimisticallyApplyLibraryOrganizationAction(queryClient, {
      type: 'set_category_pinned',
      categoryId,
      pinned: true,
    });

    expect(detailOf(queryClient)?.categories?.[0]?.pinned).toBe(true);
  });
});

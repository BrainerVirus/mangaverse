import { beforeEach, describe, expect, it, vi } from 'vitest';
import { QueryClient } from '@tanstack/react-query';
import { libraryQueryKeys, type MangaDetailData } from '@/features/library';
import {
  toCategoryId,
  toLibraryEntryId,
  toMangaId,
  toProviderId,
  toProviderMappingId,
} from '@app/shared';
import {
  createAddToLibraryMutationOptions,
  createLibraryOrganizationMutationOptions,
  createRemoveFromLibraryMutationOptions,
  createToggleFavoriteMutationOptions,
} from '../library-mutation-options.js';
import { err, ok } from '@app/shared';
import type * as LibraryModule from '@/features/library';

const actionMocks = vi.hoisted(() => ({
  addMangaToLibrary: vi.fn<(...args: never[]) => Promise<unknown>>(),
  removeMangaFromLibrary: vi.fn<(...args: never[]) => Promise<unknown>>(),
  setMangaFavorite: vi.fn<(...args: never[]) => Promise<unknown>>(),
  applyLibraryOrganizationAction: vi.fn<(...args: never[]) => Promise<unknown>>(),
  enqueueMangaRefresh: vi.fn<(...args: never[]) => Promise<void>>(),
  drainMangaRefreshQueue: vi.fn<(...args: never[]) => Promise<void>>(),
  feedbackLog: vi.fn<(...args: never[]) => void>(),
}));

vi.mock('@/features/library', async (importOriginal) => {
  const actual = await importOriginal<typeof LibraryModule>();
  return {
    ...actual,
    addMangaToLibrary: actionMocks.addMangaToLibrary,
    removeMangaFromLibrary: actionMocks.removeMangaFromLibrary,
    setMangaFavorite: actionMocks.setMangaFavorite,
    applyLibraryOrganizationAction: actionMocks.applyLibraryOrganizationAction,
  };
});

vi.mock('../../lib/manga-refresh-queue.js', () => ({
  enqueueMangaRefresh: actionMocks.enqueueMangaRefresh,
  drainMangaRefreshQueue: actionMocks.drainMangaRefreshQueue,
}));

vi.mock('../../lib/app-feedback.js', () => ({
  feedback: { log: actionMocks.feedbackLog },
}));

const mangaId = toMangaId('manga-mutation-1');
const otherMangaId = toMangaId('manga-mutation-2');
const newEntryId = toLibraryEntryId('entry-client-generated');
const existingEntryId = toLibraryEntryId('entry-existing');

const detailData: MangaDetailData = {
  manga: {
    id: mangaId,
    canonicalTitle: 'Mutation Manga',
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
        providerMangaId: 'remote-1',
        language: 'en',
      },
    ],
    defaultProviderMappingId: toProviderMappingId('mapping-1'),
    merged: false,
  },
  chapters: [],
  libraryEntry: undefined,
  continueChapterId: undefined,
};

const otherDetailData: MangaDetailData = {
  ...detailData,
  manga: {
    ...detailData.manga,
    id: otherMangaId,
    canonicalTitle: 'Other Mutation Manga',
  },
};

const detailOf = (queryClient: QueryClient, id = mangaId) =>
  queryClient.getQueryData<MangaDetailData>(libraryQueryKeys.detail(id));

/** Detail caches only: the library grid now reads host collections, not a page query. */
function seedDetails(queryClient: QueryClient): void {
  queryClient.setQueryData(libraryQueryKeys.detail(mangaId), detailData);
  queryClient.setQueryData(libraryQueryKeys.detail(otherMangaId), otherDetailData);
}

function seedExistingEntry(queryClient: QueryClient): void {
  seedDetails(queryClient);
  queryClient.setQueryData(libraryQueryKeys.detail(mangaId), {
    ...detailData,
    libraryEntry: {
      id: existingEntryId,
      mangaId,
      favorite: false,
      categoryIds: [],
      status: 'planned' as const,
      unreadCount: 0,
    },
  });
}

describe('library mutation options', () => {
  it('uses the client-generated id and rolls back only the failed add', async () => {
    const queryClient = new QueryClient();
    seedDetails(queryClient);
    const invalidate = vi.spyOn(queryClient, 'invalidateQueries').mockResolvedValue(undefined);

    const options = createAddToLibraryMutationOptions(null, queryClient, mangaId);
    await options.onMutate?.(newEntryId);

    expect(detailOf(queryClient)?.libraryEntry).toMatchObject({ id: newEntryId, mangaId });

    options.onError?.(new Error('db unavailable'));
    expect(detailOf(queryClient)?.libraryEntry).toBeUndefined();
    expect(invalidate).toHaveBeenCalledWith({ queryKey: libraryQueryKeys.all });
  });

  it('does not clobber a concurrent optimistic add when one fails', async () => {
    const queryClient = new QueryClient();
    seedDetails(queryClient);

    const first = createAddToLibraryMutationOptions(null, queryClient, mangaId);
    const second = createAddToLibraryMutationOptions(null, queryClient, otherMangaId);
    const firstId = toLibraryEntryId('entry-first');
    const secondId = toLibraryEntryId('entry-second');

    await first.onMutate?.(firstId);
    await second.onMutate?.(secondId);
    expect(detailOf(queryClient)?.libraryEntry?.id).toBe(firstId);
    expect(detailOf(queryClient, otherMangaId)?.libraryEntry?.id).toBe(secondId);

    first.onError?.(new Error('first failed'));
    expect(detailOf(queryClient)?.libraryEntry).toBeUndefined();
    expect(detailOf(queryClient, otherMangaId)?.libraryEntry?.id).toBe(secondId);
  });

  it('clears the optimistic remove and relies on the refetch to restore it', async () => {
    const queryClient = new QueryClient();
    seedExistingEntry(queryClient);
    const invalidate = vi.spyOn(queryClient, 'invalidateQueries').mockResolvedValue(undefined);

    const options = createRemoveFromLibraryMutationOptions({} as never, queryClient, mangaId);
    await options.onMutate?.();
    expect(detailOf(queryClient)?.libraryEntry).toBeUndefined();

    options.onError?.(new Error('failed'));
    expect(detailOf(queryClient)?.libraryEntry).toBeUndefined();
    expect(invalidate).toHaveBeenCalledWith({ queryKey: libraryQueryKeys.all });
  });

  it('rolls back the optimistic favorite by refetching, not by restoring a snapshot', async () => {
    const queryClient = new QueryClient();
    seedExistingEntry(queryClient);
    const invalidate = vi.spyOn(queryClient, 'invalidateQueries').mockResolvedValue(undefined);

    const options = createToggleFavoriteMutationOptions({} as never, queryClient, mangaId);
    await options.onMutate?.(true);
    expect(detailOf(queryClient)?.libraryEntry?.favorite).toBe(true);

    options.onError?.(new Error('failed'), true);
    // The rollback is the invalidation refetch, not a snapshot: the optimistic flag
    // must still be there for the refetch to correct.
    expect(detailOf(queryClient)?.libraryEntry?.favorite).toBe(true);
    expect(invalidate).toHaveBeenCalledWith({ queryKey: libraryQueryKeys.all });
  });

  it('applies category pinning optimistically before the refetch', async () => {
    const queryClient = new QueryClient();
    const categoryId = toCategoryId('category-pin');
    queryClient.setQueryData(libraryQueryKeys.detail(mangaId), {
      ...detailData,
      categories: [{ id: categoryId, name: 'Pinned' }],
    });

    const options = createLibraryOrganizationMutationOptions(null, queryClient);
    await options.onMutate?.({ type: 'set_category_pinned', categoryId, pinned: true });

    expect(detailOf(queryClient)?.categories).toMatchObject([{ id: categoryId, pinned: true }]);
  });

  it('invalidates library queries after settled mutations', () => {
    const queryClient = new QueryClient();
    const invalidateSpy = vi.spyOn(queryClient, 'invalidateQueries').mockResolvedValue(undefined);
    const db = {} as never;

    createAddToLibraryMutationOptions(db, queryClient, mangaId).onSettled?.();
    createRemoveFromLibraryMutationOptions(db, queryClient, mangaId).onSettled?.();
    createToggleFavoriteMutationOptions(db, queryClient, mangaId).onSettled?.();
    createLibraryOrganizationMutationOptions(db, queryClient).onSettled?.();

    expect(invalidateSpy).toHaveBeenCalledTimes(4);
  });
});

describe('library mutation functions', () => {
  const db = { id: 'fake-db' } as never;

  beforeEach(() => {
    actionMocks.addMangaToLibrary.mockReset();
    actionMocks.removeMangaFromLibrary.mockReset();
    actionMocks.setMangaFavorite.mockReset();
    actionMocks.applyLibraryOrganizationAction.mockReset();
    actionMocks.enqueueMangaRefresh.mockReset().mockResolvedValue(undefined);
    actionMocks.drainMangaRefreshQueue.mockReset().mockResolvedValue(undefined);
    actionMocks.feedbackLog.mockReset();
  });

  it('add: a null db throws before any write', async () => {
    const options = createAddToLibraryMutationOptions(null, new QueryClient(), mangaId);

    await expect(options.mutationFn(newEntryId)).rejects.toThrow('Local database is not ready.');
    expect(actionMocks.addMangaToLibrary).not.toHaveBeenCalled();
  });

  it('add: a failed write surfaces the repository message and queues nothing', async () => {
    actionMocks.addMangaToLibrary.mockResolvedValue(
      err({ code: 'db.library.duplicate', message: 'Already in your library.' }),
    );
    const options = createAddToLibraryMutationOptions(db, new QueryClient(), mangaId);

    await expect(options.mutationFn(newEntryId)).rejects.toThrow('Already in your library.');
    expect(actionMocks.enqueueMangaRefresh).not.toHaveBeenCalled();
  });

  it('add: a saved entry queues a refresh and returns the entry id', async () => {
    actionMocks.addMangaToLibrary.mockResolvedValue(ok(newEntryId));
    const options = createAddToLibraryMutationOptions(db, new QueryClient(), mangaId);

    await expect(options.mutationFn(newEntryId)).resolves.toBe(newEntryId);
    expect(actionMocks.addMangaToLibrary).toHaveBeenCalledWith(db, mangaId, 'planned', newEntryId);
    expect(actionMocks.enqueueMangaRefresh).toHaveBeenCalledWith(db, mangaId, 'add');
  });

  it('add: a queue write failure is logged but never undoes the saved entry', async () => {
    actionMocks.addMangaToLibrary.mockResolvedValue(ok(newEntryId));
    const queueError = new Error('settings write failed');
    actionMocks.enqueueMangaRefresh.mockRejectedValue(queueError);
    const options = createAddToLibraryMutationOptions(db, new QueryClient(), mangaId);

    await expect(options.mutationFn(newEntryId)).resolves.toBe(newEntryId);
    expect(actionMocks.feedbackLog).toHaveBeenCalledWith(queueError, 'manga refresh queue');
  });

  it('add: onSuccess drains the refresh for this manga only when a db exists', () => {
    const queryClient = new QueryClient();

    createAddToLibraryMutationOptions(db, queryClient, mangaId).onSuccess?.(
      newEntryId,
      newEntryId,
      undefined,
    );
    expect(actionMocks.drainMangaRefreshQueue).toHaveBeenCalledWith(db, queryClient, { mangaId });

    actionMocks.drainMangaRefreshQueue.mockClear();
    createAddToLibraryMutationOptions(null, queryClient, mangaId).onSuccess?.(
      newEntryId,
      newEntryId,
      undefined,
    );
    expect(actionMocks.drainMangaRefreshQueue).not.toHaveBeenCalled();
  });

  it('add: onMutate without a cached detail creates no optimistic entry', async () => {
    const queryClient = new QueryClient();

    await createAddToLibraryMutationOptions(db, queryClient, mangaId).onMutate?.(newEntryId);

    expect(detailOf(queryClient)).toBeUndefined();
  });

  it('remove: null db throws; a failed removal surfaces the repository message', async () => {
    await expect(
      createRemoveFromLibraryMutationOptions(null, new QueryClient(), mangaId).mutationFn(),
    ).rejects.toThrow('Local database is not ready.');

    actionMocks.removeMangaFromLibrary.mockResolvedValue(
      err({ code: 'library.entry_missing', message: 'Manga is not in the library.' }),
    );
    await expect(
      createRemoveFromLibraryMutationOptions(db, new QueryClient(), mangaId).mutationFn(),
    ).rejects.toThrow('Manga is not in the library.');
  });

  it('remove: success delegates and resolves', async () => {
    actionMocks.removeMangaFromLibrary.mockResolvedValue(ok(undefined));

    await expect(
      createRemoveFromLibraryMutationOptions(db, new QueryClient(), mangaId).mutationFn(),
    ).resolves.toBeUndefined();
    expect(actionMocks.removeMangaFromLibrary).toHaveBeenCalledWith(db, mangaId);
  });

  it('favorite: null db throws; a failed write surfaces the repository message', async () => {
    await expect(
      createToggleFavoriteMutationOptions(null, new QueryClient(), mangaId).mutationFn(true),
    ).rejects.toThrow('Local database is not ready.');

    actionMocks.setMangaFavorite.mockResolvedValue(
      err({ code: 'library.entry_missing', message: 'Manga is not in the library.' }),
    );
    await expect(
      createToggleFavoriteMutationOptions(db, new QueryClient(), mangaId).mutationFn(true),
    ).rejects.toThrow('Manga is not in the library.');
  });

  it('favorite: success forwards the flag', async () => {
    actionMocks.setMangaFavorite.mockResolvedValue(ok(undefined));

    await expect(
      createToggleFavoriteMutationOptions(db, new QueryClient(), mangaId).mutationFn(false),
    ).resolves.toBeUndefined();
    expect(actionMocks.setMangaFavorite).toHaveBeenCalledWith(db, mangaId, false);
  });

  it('organization: null db throws; a failed action surfaces the repository message', async () => {
    const action = {
      type: 'set_entries_favorite',
      entryIds: [existingEntryId],
      favorite: true,
    } as const;
    await expect(
      createLibraryOrganizationMutationOptions(null, new QueryClient()).mutationFn(action),
    ).rejects.toThrow('Local database is not ready.');

    actionMocks.applyLibraryOrganizationAction.mockResolvedValue(
      err({ code: 'db.write', message: 'category missing' }),
    );
    await expect(
      createLibraryOrganizationMutationOptions(db, new QueryClient()).mutationFn(action),
    ).rejects.toThrow('category missing');
  });

  it('organization: success forwards the action untouched', async () => {
    const action = {
      type: 'set_category_pinned',
      categoryId: toCategoryId('cat-1'),
      pinned: true,
    } as const;
    actionMocks.applyLibraryOrganizationAction.mockResolvedValue(ok(undefined));

    await expect(
      createLibraryOrganizationMutationOptions(db, new QueryClient()).mutationFn(action),
    ).resolves.toBeUndefined();
    expect(actionMocks.applyLibraryOrganizationAction).toHaveBeenCalledWith(db, action);
  });

  it('organization: onError invalidates the library queries', () => {
    const queryClient = new QueryClient();
    const invalidate = vi.spyOn(queryClient, 'invalidateQueries').mockResolvedValue(undefined);

    createLibraryOrganizationMutationOptions(db, queryClient).onError?.(new Error('failed'));

    expect(invalidate).toHaveBeenCalledWith({ queryKey: libraryQueryKeys.all });
  });

  it('settled mutations without a db do not invalidate', () => {
    const queryClient = new QueryClient();
    const invalidate = vi.spyOn(queryClient, 'invalidateQueries').mockResolvedValue(undefined);

    createAddToLibraryMutationOptions(null, queryClient, mangaId).onSettled?.();
    createRemoveFromLibraryMutationOptions(null, queryClient, mangaId).onSettled?.();
    createToggleFavoriteMutationOptions(null, queryClient, mangaId).onSettled?.();
    createLibraryOrganizationMutationOptions(null, queryClient).onSettled?.();

    expect(invalidate).not.toHaveBeenCalled();
  });
});

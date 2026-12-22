import { msg } from '@lingui/core/macro';
import type { AppDrizzleDb } from '@app/db';
import {
  addMangaToLibrary,
  applyLibraryOrganizationAction,
  libraryQueryKeys,
  optimisticallyAddMangaToLibrary,
  optimisticallyApplyLibraryOrganizationAction,
  optimisticallyRemoveMangaFromLibrary,
  optimisticallyRestoreLibraryEntry,
  optimisticallySetMangaFavorite,
  removeMangaFromLibrary,
  restoreMangaToLibrary,
  setMangaFavorite,
  type LibraryOrganizationAction,
  type MangaDetailData,
} from '@/features/library';
import type { LibraryEntry, LibraryEntryId, MangaId, MangaIdentity } from '@app/shared';
import type { QueryClient } from '@tanstack/react-query';
import { i18n } from '@/i18n/runtime';
import { feedback } from '../lib/app-feedback.js';
import { saveFeedback } from '../lib/feedback.js';
import { drainMangaRefreshQueue, enqueueMangaRefresh } from '../lib/manga-refresh-queue.js';

function assertDb(db: AppDrizzleDb | null): asserts db is AppDrizzleDb {
  if (db === null) {
    throw new Error(
      i18n._(msg({ id: 'library.dbNotReady', message: 'Local database is not ready.' })),
    );
  }
}

function invalidateLibraryQueries(queryClient: QueryClient): void {
  void queryClient.invalidateQueries({ queryKey: libraryQueryKeys.all });
}

export function createAddToLibraryMutationOptions(
  db: AppDrizzleDb | null,
  queryClient: QueryClient,
  mangaId: MangaId,
  manga?: MangaIdentity,
  { announce = true }: { readonly announce?: boolean } = {},
) {
  return {
    meta: saveFeedback(
      i18n._(
        msg({
          id: 'library.addError',
          message: 'Could not add this title to your library.',
        }),
      ),
      // A caller with its own toast (the one that offers Undo) does not need a second one.
      announce ? i18n._(msg({ id: 'library.added', message: 'Added to library' })) : undefined,
    ),
    mutationFn: async (entryId: LibraryEntryId) => {
      assertDb(db);
      // Save first: the local entry is the durable outcome even when the
      // provider is unreachable. Only then queue the provider refresh (O5).
      const result =
        manga === undefined
          ? await addMangaToLibrary(db, mangaId, 'planned', entryId)
          : await addMangaToLibrary(db, mangaId, 'planned', entryId, manga);
      if (!result.ok) {
        throw new Error(result.error.message);
      }
      await enqueueMangaRefresh(db, mangaId, 'add').catch((error: unknown) => {
        // The entry is already saved; a queue write failure must not undo it.
        feedback.log(error, 'manga refresh queue');
      });
      return result.value;
    },
    onSuccess: () => {
      if (db !== null) {
        void drainMangaRefreshQueue(db, queryClient, { mangaId }).catch(() => undefined);
      }
    },
    onMutate: async (entryId: LibraryEntryId) => {
      await queryClient.cancelQueries({ queryKey: libraryQueryKeys.all });
      await queryClient.cancelQueries({ queryKey: libraryQueryKeys.detail(mangaId) });

      const detail = queryClient.getQueryData<MangaDetailData | null>(
        libraryQueryKeys.detail(mangaId),
      );
      const identity = detail?.manga ?? manga;
      if (identity !== undefined) {
        optimisticallyAddMangaToLibrary(queryClient, mangaId, identity, entryId);
      }
    },
    onError: () => {
      // The write failed, so the optimistic row is the only trace: remove it
      // instead of restoring a whole-page snapshot that could clobber a
      // concurrent optimistic mutation.
      optimisticallyRemoveMangaFromLibrary(queryClient, mangaId);
      invalidateLibraryQueries(queryClient);
    },
    onSettled: () => {
      if (db !== null) {
        invalidateLibraryQueries(queryClient);
      }
    },
  };
}

export function createRemoveFromLibraryMutationOptions(
  db: AppDrizzleDb | null,
  queryClient: QueryClient,
  mangaId: MangaId,
) {
  return {
    meta: saveFeedback(
      i18n._(
        msg({
          id: 'library.removeError',
          message: 'Could not remove this title from your library.',
        }),
      ),
    ),
    mutationFn: async () => {
      assertDb(db);
      const result = await removeMangaFromLibrary(db, mangaId);
      if (!result.ok) {
        throw new Error(result.error.message);
      }
    },
    onMutate: async () => {
      await queryClient.cancelQueries({ queryKey: libraryQueryKeys.all });
      await queryClient.cancelQueries({ queryKey: libraryQueryKeys.detail(mangaId) });

      optimisticallyRemoveMangaFromLibrary(queryClient, mangaId);
    },
    onError: () => {
      // The local row still exists; let the targeted refetch put it back
      // without rewriting unrelated optimistic patches.
      invalidateLibraryQueries(queryClient);
    },
    onSettled: () => {
      if (db !== null) {
        invalidateLibraryQueries(queryClient);
      }
    },
  };
}

/** Undo of a removal: the same entry again, with its progress, status, favorite and categories. */
export function createRestoreToLibraryMutationOptions(
  db: AppDrizzleDb | null,
  queryClient: QueryClient,
) {
  return {
    meta: saveFeedback(
      i18n._(
        msg({
          id: 'library.addError',
          message: 'Could not add this title to your library.',
        }),
      ),
    ),
    mutationFn: async (entry: LibraryEntry) => {
      assertDb(db);
      const result = await restoreMangaToLibrary(db, entry);
      if (!result.ok) {
        throw new Error(result.error.message);
      }
    },
    onMutate: async (entry: LibraryEntry) => {
      await queryClient.cancelQueries({ queryKey: libraryQueryKeys.all });
      optimisticallyRestoreLibraryEntry(queryClient, entry);
    },
    onError: (_error: unknown, entry: LibraryEntry) => {
      optimisticallyRemoveMangaFromLibrary(queryClient, entry.mangaId);
    },
    onSettled: () => {
      invalidateLibraryQueries(queryClient);
    },
  };
}

export function createToggleFavoriteMutationOptions(
  db: AppDrizzleDb | null,
  queryClient: QueryClient,
  mangaId: MangaId,
) {
  return {
    meta: saveFeedback(
      i18n._(msg({ id: 'library.favoriteError', message: 'Could not update favorites.' })),
    ),
    mutationFn: async (favorite: boolean) => {
      assertDb(db);
      const result = await setMangaFavorite(db, mangaId, favorite);
      if (!result.ok) {
        throw new Error(result.error.message);
      }
    },
    onMutate: async (favorite: boolean) => {
      await queryClient.cancelQueries({ queryKey: libraryQueryKeys.all });
      await queryClient.cancelQueries({ queryKey: libraryQueryKeys.detail(mangaId) });

      optimisticallySetMangaFavorite(queryClient, mangaId, favorite);
    },
    onError: () => {
      invalidateLibraryQueries(queryClient);
    },
    onSettled: () => {
      if (db !== null) {
        invalidateLibraryQueries(queryClient);
      }
    },
  };
}

export function createLibraryOrganizationMutationOptions(
  db: AppDrizzleDb | null,
  queryClient: QueryClient,
) {
  return {
    meta: saveFeedback(
      i18n._(msg({ id: 'library.updateError', message: 'Could not update your library.' })),
    ),
    mutationFn: async (action: LibraryOrganizationAction): Promise<void> => {
      assertDb(db);
      const result = await applyLibraryOrganizationAction(db, action);
      if (!result.ok) {
        throw new Error(result.error.message);
      }
    },
    onMutate: async (action: LibraryOrganizationAction) => {
      await queryClient.cancelQueries({ queryKey: libraryQueryKeys.all });
      optimisticallyApplyLibraryOrganizationAction(queryClient, action);
    },
    onError: () => {
      invalidateLibraryQueries(queryClient);
    },
    onSettled: () => {
      if (db !== null) {
        invalidateLibraryQueries(queryClient);
      }
    },
  };
}

import type { LocalDataHandle } from '@/data/local-data-handle';
import type {
  LibraryCategory,
  LibraryFilter,
  LibrarySavedView,
  LibraryShelfPredicate,
  LibraryViewId,
  ProviderId,
} from '@app/shared';

export async function fetchLibrarySavedViews(
  db: LocalDataHandle,
): Promise<readonly LibrarySavedView[]> {
  const { listLibraryViews } = await import('@/data/library-repository');
  return listLibraryViews(db);
}

export interface CreateSavedLibraryViewInput {
  readonly name: string;
  readonly filter?: LibraryFilter;
  readonly predicate?: LibraryShelfPredicate;
}

export async function createSavedLibraryView(
  db: LocalDataHandle,
  input: CreateSavedLibraryViewInput,
): Promise<LibraryViewId> {
  const { createLibraryView } = await import('@/data/library-repository');
  const result = await createLibraryView(db, input);
  if (!result.ok) throw result.error;
  return result.value;
}

export async function updateSavedLibraryView(
  db: LocalDataHandle,
  id: LibraryViewId,
  input: { readonly name: string; readonly predicate: LibraryShelfPredicate },
): Promise<void> {
  const { updateLibraryView } = await import('@/data/library-repository');
  const result = await updateLibraryView(db, id, input);
  if (!result.ok) throw result.error;
}

export async function renameSavedLibraryView(
  db: LocalDataHandle,
  id: LibraryViewId,
  name: string,
): Promise<void> {
  const { renameLibraryView } = await import('@/data/library-repository');
  const result = await renameLibraryView(db, id, { name });
  if (!result.ok) throw result.error;
}

export interface ShelfEditorOptions {
  readonly categories: readonly LibraryCategory[];
  readonly providers: readonly ProviderId[];
}

/** Categories and providers already present in the library, for the shelf rule editor. */
export async function fetchShelfEditorOptions(db: LocalDataHandle): Promise<ShelfEditorOptions> {
  const { listLibraryCategories, listLibraryProviderIds } =
    await import('@/data/library-repository');
  const [categories, providers] = await Promise.all([
    listLibraryCategories(db),
    listLibraryProviderIds(db),
  ]);
  return { categories, providers };
}

export async function deleteSavedLibraryView(
  db: LocalDataHandle,
  id: LibraryViewId,
): Promise<void> {
  const { deleteLibraryView } = await import('@/data/library-repository');
  const result = await deleteLibraryView(db, id);
  if (!result.ok) throw result.error;
}

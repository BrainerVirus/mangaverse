import type { LocalDataHandle } from '@/data/local-data-handle';
import type { LibraryFilter, LibrarySavedView, LibraryViewId } from '@app/shared';

export async function fetchLibrarySavedViews(
  db: LocalDataHandle,
): Promise<readonly LibrarySavedView[]> {
  const { listLibraryViews } = await import('@/data/library-repository');
  return listLibraryViews(db);
}

export async function createSavedLibraryView(
  db: LocalDataHandle,
  input: { readonly name: string; readonly filter: LibraryFilter },
): Promise<LibraryViewId> {
  const { createLibraryView } = await import('@/data/library-repository');
  const result = await createLibraryView(db, input);
  if (!result.ok) throw result.error;
  return result.value;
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

export async function deleteSavedLibraryView(
  db: LocalDataHandle,
  id: LibraryViewId,
): Promise<void> {
  const { deleteLibraryView } = await import('@/data/library-repository');
  const result = await deleteLibraryView(db, id);
  if (!result.ok) throw result.error;
}

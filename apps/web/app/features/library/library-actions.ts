import type { LocalDataHandle } from '@/data/local-data-handle';
import type {
  AppResult,
  CategoryId,
  ChapterId,
  LibraryEntry,
  LibraryEntryId,
  LibraryStatus,
  MangaId,
  MangaIdentity,
} from '@app/shared';
import { createAppError, err, ok } from '@app/shared';
import type { LibraryOrganizationAction } from './types.js';

export async function addMangaToLibrary(
  db: LocalDataHandle,
  mangaId: MangaId,
  status: LibraryStatus = 'planned',
  entryId?: LibraryEntryId,
  manga?: MangaIdentity,
): Promise<AppResult<LibraryEntryId>> {
  if (manga !== undefined && manga.id === mangaId) {
    const { persistMangaLocally } = await import('@/lib/manga-detail-persist.js');
    await persistMangaLocally(db, manga);
  }
  const { addLibraryEntry } = await import('@/data/library-repository');
  return addLibraryEntry(db, {
    mangaId,
    status,
    ...(entryId === undefined ? {} : { id: entryId }),
  });
}

export async function removeMangaFromLibrary(
  db: LocalDataHandle,
  mangaId: MangaId,
): Promise<AppResult<void>> {
  const { getLibraryEntryForManga, removeLibraryEntry } = await import('@/data/library-repository');
  const entry = await getLibraryEntryForManga(db, mangaId);
  if (entry === undefined) {
    return err(
      createAppError({ code: 'library.entry_missing', message: 'Manga is not in the library.' }),
    );
  }

  await removeLibraryEntry(db, entry.id);
  return ok(undefined);
}

/** Puts back an entry `removeMangaFromLibrary` took out, exactly as it was. */
export async function restoreMangaToLibrary(
  db: LocalDataHandle,
  { updatedAt: _updatedAt, ...entry }: LibraryEntry,
): Promise<AppResult<LibraryEntryId>> {
  const { restoreLibraryEntry } = await import('@/data/library-repository');
  return restoreLibraryEntry(db, entry);
}

export async function setMangaFavorite(
  db: LocalDataHandle,
  mangaId: MangaId,
  favorite: boolean,
): Promise<AppResult<void>> {
  const { getLibraryEntryForManga, setLibraryEntryFavorite } =
    await import('@/data/library-repository');
  const entry = await getLibraryEntryForManga(db, mangaId);
  if (entry === undefined) {
    return err(
      createAppError({ code: 'library.entry_missing', message: 'Manga is not in the library.' }),
    );
  }

  return setLibraryEntryFavorite(db, entry.id, favorite);
}

/** Marks one chapter read or unread and reports the stored library unread count. */
export async function setChapterRead(
  db: LocalDataHandle,
  mangaId: MangaId,
  chapterId: ChapterId,
  read: boolean,
): Promise<AppResult<number>> {
  const [{ getChapter, setChapterCompleted }, { getLibraryEntryForManga }] = await Promise.all([
    import('@/data/reader-repository'),
    import('@/data/library-repository'),
  ]);
  const chapter = await getChapter(db, chapterId);
  if (chapter === undefined || chapter.mangaId !== mangaId) {
    return err(
      createAppError({ code: 'db.read_state.chapter_missing', message: 'Chapter does not exist.' }),
    );
  }

  const written = await setChapterCompleted(db, chapterId, read);
  if (!written.ok) return written;
  return ok((await getLibraryEntryForManga(db, mangaId))?.unreadCount ?? 0);
}

/** Marks every earlier chapter of the same source read, like a "catch up" action. */
export async function markPreviousChaptersRead(
  db: LocalDataHandle,
  mangaId: MangaId,
  chapterId: ChapterId,
): Promise<AppResult<number>> {
  const [{ getChapter, markPreviousChaptersCompleted }, { getLibraryEntryForManga }] =
    await Promise.all([import('@/data/reader-repository'), import('@/data/library-repository')]);
  const target = await getChapter(db, chapterId);
  if (target === undefined || target.mangaId !== mangaId) {
    return err(
      createAppError({ code: 'db.read_state.chapter_missing', message: 'Chapter does not exist.' }),
    );
  }

  const written = await markPreviousChaptersCompleted(db, chapterId);
  if (!written.ok) return written;
  return ok((await getLibraryEntryForManga(db, mangaId))?.unreadCount ?? 0);
}

/** Runs one library organization write and maps every DB guard to an AppResult. */
export async function applyLibraryOrganizationAction(
  db: LocalDataHandle,
  action: LibraryOrganizationAction,
): Promise<AppResult<void>> {
  const repository = await import('@/data/library-repository');
  switch (action.type) {
    case 'create_category': {
      const created = await repository.createLibraryCategory(db, {
        name: action.name,
        ...(action.color === undefined ? {} : { color: action.color }),
      });
      return created.ok ? ok(undefined) : created;
    }
    case 'rename_category':
      return repository.updateLibraryCategory(db, action.categoryId, {
        name: action.name,
        ...(action.color === undefined ? {} : { color: action.color }),
      });
    case 'delete_category':
      return repository.deleteLibraryCategory(db, action.categoryId);
    case 'set_category_pinned':
      return repository.setLibraryCategoryPinned(db, action.categoryId, action.pinned);
    case 'reorder_categories':
      return repository.reorderLibraryCategories(db, action.categoryIds);
    case 'set_entry_categories':
      return setEntryCategories(db, action.entryIds, action.categoryIds);
    case 'add_entry_categories':
      return repository.addLibraryEntriesToCategories(db, action.entryIds, action.categoryIds);
    case 'remove_entry_categories':
      return repository.removeLibraryEntriesFromCategories(db, action.entryIds, action.categoryIds);
    case 'set_entries_status':
      return repository.setLibraryEntriesStatus(db, action.entryIds, action.status);
    case 'set_entries_favorite':
      return repository.setLibraryEntriesFavorite(db, action.entryIds, action.favorite);
  }
}

async function setEntryCategories(
  db: LocalDataHandle,
  entryIds: readonly LibraryEntryId[],
  categoryIds: readonly CategoryId[],
): Promise<AppResult<void>> {
  const { setLibraryEntryCategories } = await import('@/data/library-repository');
  for (const entryId of entryIds) {
    const result = await setLibraryEntryCategories(db, entryId, categoryIds);
    if (!result.ok) return result;
  }
  return ok(undefined);
}

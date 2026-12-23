// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { err, ok } from '@app/shared';

const mocks = vi.hoisted(() => ({
  addLibraryEntry: vi.fn<(...args: never[]) => Promise<unknown>>(),
  getLibraryEntryForManga: vi.fn<(...args: never[]) => Promise<unknown>>(),
  removeLibraryEntry: vi.fn<(...args: never[]) => Promise<unknown>>(),
  restoreLibraryEntry: vi.fn<(...args: never[]) => Promise<unknown>>(),
  setLibraryEntryFavorite: vi.fn<(...args: never[]) => Promise<unknown>>(),
  setLibraryEntryCategories: vi.fn<(...args: never[]) => Promise<unknown>>(),
  createLibraryCategory: vi.fn<(...args: never[]) => Promise<unknown>>(),
  updateLibraryCategory: vi.fn<(...args: never[]) => Promise<unknown>>(),
  deleteLibraryCategory: vi.fn<(...args: never[]) => Promise<unknown>>(),
  setLibraryCategoryPinned: vi.fn<(...args: never[]) => Promise<unknown>>(),
  reorderLibraryCategories: vi.fn<(...args: never[]) => Promise<unknown>>(),
  addLibraryEntriesToCategories: vi.fn<(...args: never[]) => Promise<unknown>>(),
  removeLibraryEntriesFromCategories: vi.fn<(...args: never[]) => Promise<unknown>>(),
  setLibraryEntriesStatus: vi.fn<(...args: never[]) => Promise<unknown>>(),
  setLibraryEntriesFavorite: vi.fn<(...args: never[]) => Promise<unknown>>(),
  getChapter: vi.fn<(...args: never[]) => Promise<unknown>>(),
  setChapterCompleted: vi.fn<(...args: never[]) => Promise<unknown>>(),
  markPreviousChaptersCompleted: vi.fn<(...args: never[]) => Promise<unknown>>(),
}));

vi.mock('@/data/library-repository', () => ({
  addLibraryEntry: mocks.addLibraryEntry,
  getLibraryEntryForManga: mocks.getLibraryEntryForManga,
  removeLibraryEntry: mocks.removeLibraryEntry,
  restoreLibraryEntry: mocks.restoreLibraryEntry,
  setLibraryEntryFavorite: mocks.setLibraryEntryFavorite,
  setLibraryEntryCategories: mocks.setLibraryEntryCategories,
  createLibraryCategory: mocks.createLibraryCategory,
  updateLibraryCategory: mocks.updateLibraryCategory,
  deleteLibraryCategory: mocks.deleteLibraryCategory,
  setLibraryCategoryPinned: mocks.setLibraryCategoryPinned,
  reorderLibraryCategories: mocks.reorderLibraryCategories,
  addLibraryEntriesToCategories: mocks.addLibraryEntriesToCategories,
  removeLibraryEntriesFromCategories: mocks.removeLibraryEntriesFromCategories,
  setLibraryEntriesStatus: mocks.setLibraryEntriesStatus,
  setLibraryEntriesFavorite: mocks.setLibraryEntriesFavorite,
}));

vi.mock('@/data/reader-repository', () => ({
  getChapter: mocks.getChapter,
  setChapterCompleted: mocks.setChapterCompleted,
  markPreviousChaptersCompleted: mocks.markPreviousChaptersCompleted,
}));

import {
  addMangaToLibrary,
  applyLibraryOrganizationAction,
  markPreviousChaptersRead,
  removeMangaFromLibrary,
  setChapterRead,
  setMangaFavorite,
} from './library-actions.js';
import { toCategoryId, toChapterId, toLibraryEntryId, toMangaId } from '@app/shared';

const db = { id: 'fake-db' } as never;
const mangaId = toMangaId('manga-1');
const entryId = toLibraryEntryId('entry-1');
const chapterId = toChapterId('chapter-1');
const categoryId = toCategoryId('cat-1');

beforeEach(() => {
  for (const mock of Object.values(mocks)) mock.mockReset();
});

describe('addMangaToLibrary', () => {
  it('defaults to planned without an explicit id', async () => {
    mocks.addLibraryEntry.mockResolvedValue(ok(entryId));

    await expect(addMangaToLibrary(db, mangaId)).resolves.toEqual(ok(entryId));
    expect(mocks.addLibraryEntry).toHaveBeenCalledWith(db, { mangaId, status: 'planned' });
  });

  it('passes an explicit status and entry id through', async () => {
    mocks.addLibraryEntry.mockResolvedValue(ok(entryId));

    await addMangaToLibrary(db, mangaId, 'reading', entryId);

    expect(mocks.addLibraryEntry).toHaveBeenCalledWith(db, {
      mangaId,
      status: 'reading',
      id: entryId,
    });
  });
});

describe('removeMangaFromLibrary', () => {
  it('Given the manga is not in the library, Then it reports the typed missing-entry error', async () => {
    mocks.getLibraryEntryForManga.mockResolvedValue(undefined);

    const result = await removeMangaFromLibrary(db, mangaId);

    expect(result).toMatchObject({
      ok: false,
      error: { code: 'library.entry_missing', message: 'Manga is not in the library.' },
    });
    expect(mocks.removeLibraryEntry).not.toHaveBeenCalled();
  });

  it('Given an entry, Then it removes that entry and succeeds', async () => {
    mocks.getLibraryEntryForManga.mockResolvedValue({ id: entryId });
    mocks.removeLibraryEntry.mockResolvedValue(undefined);

    await expect(removeMangaFromLibrary(db, mangaId)).resolves.toEqual(ok(undefined));
    expect(mocks.removeLibraryEntry).toHaveBeenCalledWith(db, entryId);
  });
});

describe('setMangaFavorite', () => {
  it('Given no entry, Then it reports the typed missing-entry error', async () => {
    mocks.getLibraryEntryForManga.mockResolvedValue(undefined);

    const result = await setMangaFavorite(db, mangaId, true);

    expect(result).toMatchObject({
      ok: false,
      error: { code: 'library.entry_missing', message: 'Manga is not in the library.' },
    });
    expect(mocks.setLibraryEntryFavorite).not.toHaveBeenCalled();
  });

  it('Given an entry, Then the repository result passes through untouched', async () => {
    mocks.getLibraryEntryForManga.mockResolvedValue({ id: entryId });
    const failure = err({ code: 'db.write', message: 'write failed' });
    mocks.setLibraryEntryFavorite.mockResolvedValue(failure);

    await expect(setMangaFavorite(db, mangaId, false)).resolves.toBe(failure);
    expect(mocks.setLibraryEntryFavorite).toHaveBeenCalledWith(db, entryId, false);
  });
});

describe('setChapterRead', () => {
  it('Given an unknown chapter, Then it reports chapter_missing', async () => {
    mocks.getChapter.mockResolvedValue(undefined);

    const result = await setChapterRead(db, mangaId, chapterId, true);

    expect(result).toMatchObject({
      ok: false,
      error: { code: 'db.read_state.chapter_missing', message: 'Chapter does not exist.' },
    });
    expect(mocks.setChapterCompleted).not.toHaveBeenCalled();
  });

  it('Given a chapter of another manga, Then it reports chapter_missing', async () => {
    mocks.getChapter.mockResolvedValue({ mangaId: toMangaId('other') });

    const result = await setChapterRead(db, mangaId, chapterId, true);

    expect(result).toMatchObject({ ok: false, error: { code: 'db.read_state.chapter_missing' } });
    expect(mocks.setChapterCompleted).not.toHaveBeenCalled();
  });

  it('a failed completion write passes through as the result', async () => {
    mocks.getChapter.mockResolvedValue({ mangaId });
    const failure = err({ code: 'db.write', message: 'write failed' });
    mocks.setChapterCompleted.mockResolvedValue(failure);

    await expect(setChapterRead(db, mangaId, chapterId, true)).resolves.toBe(failure);
    expect(mocks.setChapterCompleted).toHaveBeenCalledWith(db, chapterId, true);
  });

  it('reports the stored unread count after marking', async () => {
    mocks.getChapter.mockResolvedValue({ mangaId });
    mocks.setChapterCompleted.mockResolvedValue(ok(undefined));
    mocks.getLibraryEntryForManga.mockResolvedValue({ unreadCount: 4 });

    await expect(setChapterRead(db, mangaId, chapterId, true)).resolves.toEqual(ok(4));
  });

  it('reports zero when the manga has no library entry', async () => {
    mocks.getChapter.mockResolvedValue({ mangaId });
    mocks.setChapterCompleted.mockResolvedValue(ok(undefined));
    mocks.getLibraryEntryForManga.mockResolvedValue(undefined);

    await expect(setChapterRead(db, mangaId, chapterId, false)).resolves.toEqual(ok(0));
  });
});

describe('markPreviousChaptersRead', () => {
  it('Given an unknown target chapter, Then it reports chapter_missing', async () => {
    mocks.getChapter.mockResolvedValue(undefined);

    const result = await markPreviousChaptersRead(db, mangaId, chapterId);

    expect(result).toMatchObject({ ok: false, error: { code: 'db.read_state.chapter_missing' } });
    expect(mocks.markPreviousChaptersCompleted).not.toHaveBeenCalled();
  });

  it('Given a target of another manga, Then it reports chapter_missing', async () => {
    mocks.getChapter.mockResolvedValue({ mangaId: toMangaId('other') });

    const result = await markPreviousChaptersRead(db, mangaId, chapterId);

    expect(result).toMatchObject({ ok: false, error: { code: 'db.read_state.chapter_missing' } });
  });

  it('a failed write passes through as the result', async () => {
    mocks.getChapter.mockResolvedValue({ mangaId });
    const failure = err({ code: 'db.write', message: 'write failed' });
    mocks.markPreviousChaptersCompleted.mockResolvedValue(failure);

    await expect(markPreviousChaptersRead(db, mangaId, chapterId)).resolves.toBe(failure);
    expect(mocks.markPreviousChaptersCompleted).toHaveBeenCalledWith(db, chapterId);
  });

  it('reports the stored unread count after marking previous chapters', async () => {
    mocks.getChapter.mockResolvedValue({ mangaId });
    mocks.markPreviousChaptersCompleted.mockResolvedValue(ok(undefined));
    mocks.getLibraryEntryForManga.mockResolvedValue({ unreadCount: 2 });

    await expect(markPreviousChaptersRead(db, mangaId, chapterId)).resolves.toEqual(ok(2));
  });
});

describe('applyLibraryOrganizationAction', () => {
  it('create_category without a color sends no color key and maps success to undefined', async () => {
    mocks.createLibraryCategory.mockResolvedValue(ok(categoryId));

    await expect(
      applyLibraryOrganizationAction(db, { type: 'create_category', name: 'Action' }),
    ).resolves.toEqual(ok(undefined));
    expect(mocks.createLibraryCategory).toHaveBeenCalledWith(db, { name: 'Action' });
  });

  it('create_category with a color forwards it, and a failure passes through untouched', async () => {
    const failure = err({ code: 'db.constraint', message: 'duplicate name' });
    mocks.createLibraryCategory.mockResolvedValue(failure);

    await expect(
      applyLibraryOrganizationAction(db, {
        type: 'create_category',
        name: 'Action',
        color: '#f00',
      }),
    ).resolves.toBe(failure);
    expect(mocks.createLibraryCategory).toHaveBeenCalledWith(db, {
      name: 'Action',
      color: '#f00',
    });
  });

  it.each([
    [
      'rename_category without color',
      { type: 'rename_category', categoryId, name: 'New' } as const,
      'updateLibraryCategory',
      [db, categoryId, { name: 'New' }],
    ],
    [
      'rename_category with color',
      { type: 'rename_category', categoryId, name: 'New', color: '#0f0' } as const,
      'updateLibraryCategory',
      [db, categoryId, { name: 'New', color: '#0f0' }],
    ],
    [
      'delete_category',
      { type: 'delete_category', categoryId } as const,
      'deleteLibraryCategory',
      [db, categoryId],
    ],
    [
      'set_category_pinned',
      { type: 'set_category_pinned', categoryId, pinned: true } as const,
      'setLibraryCategoryPinned',
      [db, categoryId, true],
    ],
    [
      'reorder_categories',
      { type: 'reorder_categories', categoryIds: [categoryId] } as const,
      'reorderLibraryCategories',
      [db, [categoryId]],
    ],
    [
      'add_entry_categories',
      { type: 'add_entry_categories', entryIds: [entryId], categoryIds: [categoryId] } as const,
      'addLibraryEntriesToCategories',
      [db, [entryId], [categoryId]],
    ],
    [
      'remove_entry_categories',
      { type: 'remove_entry_categories', entryIds: [entryId], categoryIds: [categoryId] } as const,
      'removeLibraryEntriesFromCategories',
      [db, [entryId], [categoryId]],
    ],
    [
      'set_entries_status',
      { type: 'set_entries_status', entryIds: [entryId], status: 'completed' } as const,
      'setLibraryEntriesStatus',
      [db, [entryId], 'completed'],
    ],
    [
      'set_entries_favorite',
      { type: 'set_entries_favorite', entryIds: [entryId], favorite: true } as const,
      'setLibraryEntriesFavorite',
      [db, [entryId], true],
    ],
  ])(
    '%s delegates to the repository and returns its result untouched',
    async (_label, action, mockName, args) => {
      const failure = err({ code: 'db.write', message: 'nope' });
      const mock = mocks[mockName as keyof typeof mocks] as ReturnType<typeof vi.fn>;
      mock.mockResolvedValue(failure);

      await expect(applyLibraryOrganizationAction(db, action as never)).resolves.toBe(failure);
      expect(mock).toHaveBeenCalledWith(...(args as never[]));
    },
  );

  it('set_entry_categories applies to every entry in order', async () => {
    const other = toLibraryEntryId('entry-2');
    mocks.setLibraryEntryCategories.mockResolvedValue(ok(undefined));

    await expect(
      applyLibraryOrganizationAction(db, {
        type: 'set_entry_categories',
        entryIds: [entryId, other],
        categoryIds: [categoryId],
      }),
    ).resolves.toEqual(ok(undefined));
    expect(mocks.setLibraryEntryCategories.mock.calls).toEqual([
      [db, entryId, [categoryId]],
      [db, other, [categoryId]],
    ]);
  });

  it('set_entry_categories stops at the first failure without touching later entries', async () => {
    const other = toLibraryEntryId('entry-2');
    const failure = err({ code: 'db.write', message: 'second category missing' });
    mocks.setLibraryEntryCategories.mockResolvedValue(failure);

    await expect(
      applyLibraryOrganizationAction(db, {
        type: 'set_entry_categories',
        entryIds: [entryId, other],
        categoryIds: [categoryId],
      }),
    ).resolves.toBe(failure);
    expect(mocks.setLibraryEntryCategories).toHaveBeenCalledTimes(1);
  });

  it('set_entry_categories with no entries is a successful no-op', async () => {
    await expect(
      applyLibraryOrganizationAction(db, {
        type: 'set_entry_categories',
        entryIds: [],
        categoryIds: [categoryId],
      }),
    ).resolves.toEqual(ok(undefined));
    expect(mocks.setLibraryEntryCategories).not.toHaveBeenCalled();
  });
});

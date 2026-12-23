/**
 * @vitest-environment jsdom
 */
import { createRef, type Ref } from 'react';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useImperativeHandle } from 'react';
import { QueryClient } from '@tanstack/react-query';
import { notify } from '@app/design-system';
import {
  toChapterId,
  toMangaId,
  toProviderId,
  toProviderMangaId,
  toProviderMappingId,
  type ChapterId,
  type LibraryCategory,
  type LibraryEntry,
  type MangaId,
  type MangaIdentity,
} from '@app/shared';
import {
  addLibraryEntry,
  createLibraryCategory,
  createMangaIdentityWithInitialMapping,
  createSqlJsHarness,
  getLibraryEntryForManga,
  getMangaIdentity,
  setLibraryEntryCategories,
  setLibraryEntryFavorite,
  updateLibraryEntryReadingProgress,
  upsertChapterReadState,
  upsertChapterWithPages,
  type AppDrizzleDb,
} from '@/data/testing';
import { listLibraryEntries, listLibraryCategories } from '@/data/library-repository';
import { libraryQueryKeys } from '@/features/library/query-keys.js';
import type { LibraryOrganizationAction } from '@/features/library/types.js';
import { LocaleScope } from '@/i18n/LocaleScope';
import { LibraryHeart } from '@/components/manga/LibraryHeart.js';
import { useQuickLookStore } from '@/stores/useQuickLookStore.js';
import { useMangaCardActions, type MangaCardActions } from '../use-manga-card-actions.js';

process.env.MANGAVERSE_MIGRATIONS_FOLDER ??= join(
  dirname(fileURLToPath(import.meta.url)),
  '../../../../../../packages/db/migrations',
);

const downloadState = vi.hoisted(() => ({
  engine: null as {
    enqueue: ReturnType<typeof vi.fn<(chapterId: ChapterId) => Promise<void>>>;
  } | null,
}));

vi.mock('@/features/downloads/downloads-provider.js', () => ({
  useDownloadEngine: () => downloadState.engine,
}));

function Probe({
  db,
  queryClient,
  categories,
  onOrganize,
  actionsRef,
}: {
  readonly db: AppDrizzleDb | null;
  readonly queryClient: QueryClient;
  readonly categories?: readonly LibraryCategory[];
  readonly onOrganize?: (action: LibraryOrganizationAction) => Promise<void>;
  readonly actionsRef: Ref<MangaCardActions>;
}) {
  const actions = useMangaCardActions({
    db,
    queryClient,
    ...(categories === undefined ? {} : { categories }),
    ...(onOrganize === undefined ? {} : { onOrganize }),
  });
  useImperativeHandle(actionsRef, () => actions, [actions]);
  return <>{actions.dialogs}</>;
}

async function seedTitle(
  db: AppDrizzleDb,
  title: string,
  options: { readonly inLibrary?: boolean } = {},
): Promise<{
  mangaId: MangaId;
  mappingId: ReturnType<typeof toProviderMappingId>;
  manga: MangaIdentity;
}> {
  const created = await createMangaIdentityWithInitialMapping(db, {
    canonicalTitle: title,
    status: 'ongoing',
    contentRating: 'safe',
    providerId: toProviderId('prov-a'),
    providerMangaId: `remote-${title.toLowerCase()}`,
  });
  if (!created.ok) throw new Error('failed to seed manga');
  const { mangaId, mappingId } = created.value;
  if (options.inLibrary !== false) {
    const added = await addLibraryEntry(db, { mangaId, status: 'reading' });
    if (!added.ok) throw new Error('failed to seed entry');
  }
  const manga = await getMangaIdentity(db, mangaId);
  if (manga === undefined) throw new Error('seeded manga missing');
  return { mangaId, mappingId, manga };
}

async function seedChapter(
  db: AppDrizzleDb,
  mangaId: MangaId,
  mappingId: ReturnType<typeof toProviderMappingId>,
  index: number,
): Promise<ChapterId> {
  const chapterId = toChapterId(`chapter-${String(index)}`);
  const written = await upsertChapterWithPages(db, {
    chapterId,
    mangaId,
    providerMappingId: mappingId,
    providerId: toProviderId('prov-a'),
    providerChapterId: `remote-ch-${String(index)}`,
    title: `Chapter ${String(index)}`,
    index,
    pages: [],
  });
  if (!written.ok) throw new Error('failed to seed chapter');
  return chapterId;
}

async function markRead(
  db: AppDrizzleDb,
  mangaId: MangaId,
  mappingId: ReturnType<typeof toProviderMappingId>,
  chapterId: ChapterId,
): Promise<void> {
  const result = await upsertChapterReadState(db, {
    chapterId,
    mangaId,
    providerMappingId: mappingId,
    progress: { readPercent: 100, lastPageIndex: 1, completed: true },
  });
  if (!result.ok) throw new Error('failed to mark read');
  await updateLibraryEntryReadingProgress(db, {
    mangaId,
    chapterId,
    progressPercent: 100,
  });
}

function providerOnlySnapshot(): MangaIdentity {
  const remoteId = '29999999-1111-4111-8111-111111111111';
  const mapping = {
    id: toProviderMappingId(`dev-md-map-${remoteId}`),
    providerId: toProviderId('mangadex'),
    providerMangaId: toProviderMangaId(remoteId),
    providerTitle: 'Provider Only Card',
    providerUrl: `https://mangadex.org/title/${remoteId}`,
  };
  return {
    id: toMangaId(`dev-md-${remoteId}`),
    canonicalTitle: 'Provider Only Card',
    alternativeTitles: [],
    authors: [],
    artists: [],
    tags: [],
    status: 'unknown',
    contentRating: 'unknown',
    providerMappings: [mapping],
    defaultProviderMappingId: mapping.id,
    merged: false,
  };
}

describe('card quick actions with the real repositories', () => {
  let db: AppDrizzleDb;
  let raw: Awaited<ReturnType<typeof createSqlJsHarness>>['raw'];
  let queryClient: QueryClient;
  let actionsRef = createRef<MangaCardActions>();
  let notifySuccess: ReturnType<typeof vi.spyOn>;
  let notifyFailure: ReturnType<typeof vi.spyOn>;

  beforeEach(async () => {
    const harness = await createSqlJsHarness();
    db = harness.db;
    raw = harness.raw;
    queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    actionsRef = createRef<MangaCardActions>();
    downloadState.engine = {
      enqueue: vi.fn<(chapterId: ChapterId) => Promise<void>>(async () => {}),
    };
    notifySuccess = vi.spyOn(notify, 'success').mockImplementation(() => {});
    notifyFailure = vi.spyOn(notify, 'failure').mockImplementation(() => {});
    useQuickLookStore.setState({ target: null });
  });

  afterEach(() => {
    notifySuccess.mockRestore();
    notifyFailure.mockRestore();
    useQuickLookStore.setState({ target: null });
    downloadState.engine = null;
  });

  it('persists a provider-only card snapshot before adding it to the library', async () => {
    const manga = providerOnlySnapshot();
    expect(await getMangaIdentity(db, manga.id)).toBeUndefined();
    expect(await getLibraryEntryForManga(db, manga.id)).toBeUndefined();
    render(<Probe db={db} queryClient={queryClient} actionsRef={actionsRef} />);

    act(() => actionsRef.current?.runAction(manga, 'add-to-library'));

    await waitFor(async () => {
      const entry = await getLibraryEntryForManga(db, manga.id);
      expect(entry?.mangaId).toBe(manga.id);
      expect(entry?.status).toBe('planned');
    });
    const persisted = await getMangaIdentity(db, manga.id);
    expect(persisted?.canonicalTitle).toBe('Provider Only Card');
    expect(persisted?.providerMappings.map((mapping) => mapping.id)).toEqual([
      manga.defaultProviderMappingId,
    ]);
    expect((await listLibraryEntries(db)).some((entry) => entry.mangaId === manga.id)).toBe(true);
  });

  it('toggles favorite optimistically in the card index cache, writes the DB and toasts', async () => {
    const { mangaId, manga } = await seedTitle(db, 'Favorite Card');
    let entry = await getLibraryEntryForManga(db, mangaId);
    if (entry === undefined) throw new Error('entry missing');
    queryClient.setQueryData([...libraryQueryKeys.all, 'card-index'], {
      entriesByManga: new Map([[mangaId, entry]]),
      categories: [],
    });
    render(<Probe db={db} queryClient={queryClient} actionsRef={actionsRef} />);

    act(() => actionsRef.current?.runAction(manga, 'toggle-favorite', entry));
    await waitFor(async () => {
      expect((await getLibraryEntryForManga(db, mangaId))?.favorite).toBe(true);
    });
    expect(notifySuccess).toHaveBeenCalledWith('Added to favorites');
    const index = queryClient.getQueryData<{
      entriesByManga: ReadonlyMap<MangaId, LibraryEntry>;
    }>([...libraryQueryKeys.all, 'card-index']);
    expect(index?.entriesByManga.get(mangaId)?.favorite).toBe(true);

    entry = await getLibraryEntryForManga(db, mangaId);
    if (entry === undefined) throw new Error('entry missing');
    act(() => actionsRef.current?.runAction(manga, 'toggle-favorite', entry));
    await waitFor(async () => {
      expect((await getLibraryEntryForManga(db, mangaId))?.favorite).toBe(false);
    });
    expect(notifySuccess).toHaveBeenCalledWith('Removed from favorites');
  });

  it('sets every status value, writing the DB and announcing the localized status', async () => {
    const { mangaId, manga } = await seedTitle(db, 'Status Card');
    const entry = await getLibraryEntryForManga(db, mangaId);
    if (entry === undefined) throw new Error('entry missing');
    render(<Probe db={db} queryClient={queryClient} actionsRef={actionsRef} />);
    const cases = [
      ['reading', 'Reading'],
      ['completed', 'Completed'],
      ['on_hold', 'On hold'],
      ['dropped', 'Dropped'],
      ['planned', 'Planned'],
    ] as const;

    for (const [status, label] of cases) {
      act(() => actionsRef.current?.runAction(manga, `status:${status}`, entry));
      await waitFor(async () => {
        expect((await getLibraryEntryForManga(db, mangaId))?.status).toBe(status);
      });
      expect(notifySuccess).toHaveBeenLastCalledWith(`Status set to ${label}`);
    }
  });

  it('opens the single-title categories dialog preseeded and saves through the organization mutation', async () => {
    const { mangaId, manga } = await seedTitle(db, 'Categories Card');
    const created = await createLibraryCategory(db, { name: 'Fantasy' });
    if (!created.ok) throw new Error('category seed failed');
    const categoryId = created.value;
    const entry = await getLibraryEntryForManga(db, mangaId);
    if (entry === undefined) throw new Error('entry missing');
    const categories = await listLibraryCategories(db);
    render(
      <Probe db={db} queryClient={queryClient} categories={categories} actionsRef={actionsRef} />,
    );

    act(() => actionsRef.current?.runAction(manga, 'categories', entry));
    const dialog = await screen.findByRole('dialog', { name: 'Categories' });
    expect(dialog).toBeVisible();
    const checkbox = screen.getByLabelText('Fantasy');
    expect(checkbox).not.toBeChecked();
    fireEvent.click(checkbox);
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(async () => {
      expect((await getLibraryEntryForManga(db, mangaId))?.categoryIds).toEqual([categoryId]);
    });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('shows the remove confirmation; cancel keeps the entry and confirm removes it', async () => {
    const { mangaId, manga } = await seedTitle(db, 'Remove Card');
    const entry = await getLibraryEntryForManga(db, mangaId);
    if (entry === undefined) throw new Error('entry missing');
    render(<Probe db={db} queryClient={queryClient} actionsRef={actionsRef} />);

    act(() => actionsRef.current?.runAction(manga, 'remove-from-library', entry));
    expect(await screen.findByRole('alertdialog')).toHaveTextContent(
      'Remove “Remove Card” from your library?',
    );
    fireEvent.click(screen.getByRole('button', { name: 'Keep in library' }));
    expect(await getLibraryEntryForManga(db, mangaId)).toBeDefined();

    act(() => actionsRef.current?.runAction(manga, 'remove-from-library', entry));
    fireEvent.click(await screen.findByRole('button', { name: 'Remove title' }));
    await waitFor(async () => {
      expect(await getLibraryEntryForManga(db, mangaId)).toBeUndefined();
    });
  });

  it('unhearts at once and Undo brings back the same entry, not a fresh one', async () => {
    const { mangaId, manga } = await seedTitle(db, 'Undo Card');
    const category = await createLibraryCategory(db, { name: 'Fantasy' });
    if (!category.ok) throw new Error('category seed failed');
    const seeded = await getLibraryEntryForManga(db, mangaId);
    if (seeded === undefined) throw new Error('entry missing');
    await setLibraryEntryFavorite(db, seeded.id, true);
    await setLibraryEntryCategories(db, seeded.id, [category.value]);
    await updateLibraryEntryReadingProgress(db, { mangaId, progressPercent: 42 });
    const before = await getLibraryEntryForManga(db, mangaId);
    const undoable = vi.spyOn(notify, 'undoable').mockImplementation(() => {});
    render(
      <LocaleScope>
        <Probe db={db} queryClient={queryClient} actionsRef={actionsRef} />
        <LibraryHeart mangaId={mangaId} title="Undo Card" saved tabIndex={0} onToggle={() => {}} />
      </LocaleScope>,
    );
    const heart = screen.getByRole('button', { name: 'Save to library: Undo Card' });

    act(() => actionsRef.current?.runAction(manga, 'unheart', seeded));
    // Same frame: the heart is off and Undo is offered before the save has run.
    expect(heart).toHaveAttribute('aria-pressed', 'false');
    expect(undoable).toHaveBeenCalledWith(
      expect.objectContaining({ message: 'Removed from library', undoLabel: 'Undo' }),
    );
    await waitFor(async () => {
      expect(await getLibraryEntryForManga(db, mangaId)).toBeUndefined();
    });

    act(() => {
      undoable.mock.calls[0]?.[0].onUndo();
    });
    expect(heart).toHaveAttribute('aria-pressed', 'true');
    await waitFor(async () => {
      expect(await getLibraryEntryForManga(db, mangaId)).toBeDefined();
    });
    const { updatedAt: _now, ...restored } = (await getLibraryEntryForManga(db, mangaId))!;
    const { updatedAt: _then, ...original } = before!;
    expect(restored).toEqual(original);
    expect(undoable).toHaveBeenCalledTimes(1);
    undoable.mockRestore();
  });

  /** A saved title with everything a reader can put on it, and hearts that never touch a real toast. */
  async function seedOrganized(title: string) {
    const { mangaId, manga } = await seedTitle(db, title);
    const category = await createLibraryCategory(db, { name: 'Fantasy' });
    const seeded = await getLibraryEntryForManga(db, mangaId);
    if (!category.ok || seeded === undefined) throw new Error('seed failed');
    await setLibraryEntryFavorite(db, seeded.id, true);
    await setLibraryEntryCategories(db, seeded.id, [category.value]);
    await updateLibraryEntryReadingProgress(db, { mangaId, progressPercent: 42 });
    raw.run('UPDATE library_entries SET notes = ?, added_at = ?', [
      'Reread vol. 3',
      '2024-01-02T03:04:05.000Z',
    ]);
    const withoutStamp = async () => {
      const entry = await getLibraryEntryForManga(db, mangaId);
      if (entry === undefined) return undefined;
      const { updatedAt: _updatedAt, ...rest } = entry;
      return rest;
    };
    const before = await withoutStamp();
    expect(before).toMatchObject({ favorite: true, notes: 'Reread vol. 3', progressPercent: 42 });
    return { mangaId, manga, before, current: withoutStamp };
  }

  it('brings the whole entry back when the heart is tapped off and then on, Undo untouched', async () => {
    const { manga, before, current } = await seedOrganized('Second Tap Card');
    const undoable = vi.spyOn(notify, 'undoable').mockImplementation(() => {});
    render(<Probe db={db} queryClient={queryClient} actionsRef={actionsRef} />);

    act(() => actionsRef.current?.runAction(manga, 'unheart'));
    await waitFor(async () => expect(await current()).toBeUndefined());
    act(() => actionsRef.current?.runAction(manga, 'add-to-library'));
    await waitFor(async () => expect(await current()).toEqual(before));

    // The toast now says "Added"; its Undo removes, and one more tap still restores everything.
    act(() => {
      undoable.mock.calls.at(-1)?.[0].onUndo();
    });
    await waitFor(async () => expect(await current()).toBeUndefined());
    act(() => actionsRef.current?.runAction(manga, 'add-to-library'));
    await waitFor(async () => expect(await current()).toEqual(before));
    undoable.mockRestore();
  });

  it('keeps the entry through taps faster than the saves behind them', async () => {
    const { manga, before, current } = await seedOrganized('Rapid Card');
    const undoable = vi.spyOn(notify, 'undoable').mockImplementation(() => {});
    render(
      <LocaleScope>
        <Probe db={db} queryClient={queryClient} actionsRef={actionsRef} />
        <LibraryHeart mangaId={manga.id} title="Rapid" saved tabIndex={0} onToggle={() => {}} />
      </LocaleScope>,
    );
    const invalidated = vi.spyOn(queryClient, 'invalidateQueries');

    act(() => {
      for (const action of ['unheart', 'add-to-library', 'unheart', 'add-to-library']) {
        actionsRef.current?.runAction(manga, action);
      }
    });
    expect(screen.getByRole('button', { name: 'Save to library: Rapid' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    // Each of the four saves reloads the library twice: once settled, once released.
    await waitFor(() => expect(invalidated.mock.calls.length).toBeGreaterThanOrEqual(8));
    expect(await current()).toEqual(before);
    undoable.mockRestore();
  });

  it('keeps the removed entry when restoring it fails, so the next tap still restores it', async () => {
    const { manga, before, current } = await seedOrganized('Failed Restore Card');
    const undoable = vi.spyOn(notify, 'undoable').mockImplementation(() => {});
    const dismiss = vi.spyOn(notify, 'dismissUndoable').mockImplementation(() => {});
    render(
      <LocaleScope>
        <Probe db={db} queryClient={queryClient} actionsRef={actionsRef} />
        <LibraryHeart
          mangaId={manga.id}
          title="Failed Restore"
          saved={false}
          tabIndex={0}
          onToggle={() => {}}
        />
      </LocaleScope>,
    );
    const heart = screen.getByRole('button', { name: 'Save to library: Failed Restore' });
    act(() => actionsRef.current?.runAction(manga, 'unheart'));
    await waitFor(async () => expect(await current()).toBeUndefined());

    raw.run(
      "CREATE TRIGGER broken BEFORE INSERT ON library_category_memberships BEGIN SELECT RAISE(ABORT, 'disk is full'); END",
    );
    act(() => {
      undoable.mock.calls[0]?.[0].onUndo();
    });
    expect(heart).toHaveAttribute('aria-pressed', 'true');
    await waitFor(() => expect(heart).toHaveAttribute('aria-pressed', 'false'));
    expect(dismiss).toHaveBeenCalledWith(manga.id);
    expect(await current()).toBeUndefined();

    raw.run('DROP TRIGGER broken');
    act(() => actionsRef.current?.runAction(manga, 'add-to-library'));
    await waitFor(async () => expect(await current()).toEqual(before));
    undoable.mockRestore();
    dismiss.mockRestore();
  });

  it('turns the heart back and drops the Undo offer when the save fails', async () => {
    const manga = providerOnlySnapshot();
    const undoable = vi.spyOn(notify, 'undoable').mockImplementation(() => {});
    const dismiss = vi.spyOn(notify, 'dismissUndoable').mockImplementation(() => {});
    const broken = new Proxy(db, {
      get() {
        throw new Error('disk is full');
      },
    });
    render(
      <LocaleScope>
        <Probe db={broken} queryClient={queryClient} actionsRef={actionsRef} />
        <LibraryHeart
          mangaId={manga.id}
          title="Broken"
          saved={false}
          tabIndex={0}
          onToggle={() => {}}
        />
      </LocaleScope>,
    );
    const heart = screen.getByRole('button', { name: 'Save to library: Broken' });
    act(() => actionsRef.current?.runAction(manga, 'add-to-library'));
    expect(heart).toHaveAttribute('aria-pressed', 'true');
    await waitFor(() => expect(heart).toHaveAttribute('aria-pressed', 'false'));
    expect(dismiss).toHaveBeenCalledWith(manga.id);
    expect(notifyFailure).toHaveBeenCalledTimes(1);
    undoable.mockRestore();
    dismiss.mockRestore();
  });

  it('downloads the next unread chapter after the last read, enqueues once and toasts', async () => {
    const { mangaId, mappingId, manga } = await seedTitle(db, 'Download Card');
    const first = await seedChapter(db, mangaId, mappingId, 1);
    const second = await seedChapter(db, mangaId, mappingId, 2);
    await seedChapter(db, mangaId, mappingId, 3);
    await markRead(db, mangaId, mappingId, first);
    const entry = await getLibraryEntryForManga(db, mangaId);
    if (entry === undefined) throw new Error('entry missing');
    render(<Probe db={db} queryClient={queryClient} actionsRef={actionsRef} />);

    act(() => {
      actionsRef.current?.runAction(manga, 'download-next-unread', entry);
      actionsRef.current?.runAction(manga, 'download-next-unread', entry);
    });

    await waitFor(() => expect(downloadState.engine?.enqueue).toHaveBeenCalledTimes(1));
    expect(downloadState.engine?.enqueue).toHaveBeenCalledWith(second);
    expect(notifySuccess).toHaveBeenCalledWith('Downloading chapter 2');
  });

  it('does nothing when there is no unread chapter', async () => {
    const { mangaId, mappingId, manga } = await seedTitle(db, 'All Read Card');
    const only = await seedChapter(db, mangaId, mappingId, 1);
    await markRead(db, mangaId, mappingId, only);
    const entry = await getLibraryEntryForManga(db, mangaId);
    if (entry === undefined) throw new Error('entry missing');
    render(<Probe db={db} queryClient={queryClient} actionsRef={actionsRef} />);

    act(() => actionsRef.current?.runAction(manga, 'download-next-unread', entry));
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(downloadState.engine?.enqueue).not.toHaveBeenCalled();
    expect(notifySuccess).not.toHaveBeenCalled();
    expect(notifyFailure).not.toHaveBeenCalled();
  });

  it('shows the normalized failure toast when enqueueing the next unread chapter fails', async () => {
    const { mangaId, mappingId, manga } = await seedTitle(db, 'Failing Download Card');
    const chapter = await seedChapter(db, mangaId, mappingId, 1);
    const entry = await getLibraryEntryForManga(db, mangaId);
    if (entry === undefined) throw new Error('entry missing');
    downloadState.engine = {
      enqueue: vi.fn<(chapterId: ChapterId) => Promise<void>>(async () => {
        throw new Error('INTERNAL provider secret');
      }),
    };
    render(<Probe db={db} queryClient={queryClient} actionsRef={actionsRef} />);

    act(() => actionsRef.current?.runAction(manga, 'download-next-unread', entry));

    await waitFor(() =>
      expect(notifyFailure).toHaveBeenCalledWith(
        expect.objectContaining({ message: "The source isn't responding. Try again in a moment." }),
      ),
    );
    expect(notifyFailure.mock.calls[0]?.[0]).not.toHaveProperty(
      'message',
      'INTERNAL provider secret',
    );
    expect(downloadState.engine.enqueue).toHaveBeenCalledWith(chapter);
  });

  it('opens Quick look with the card target including its library entry id', async () => {
    const { mangaId, manga } = await seedTitle(db, 'Quick Look Card');
    const entry = await getLibraryEntryForManga(db, mangaId);
    if (entry === undefined) throw new Error('entry missing');
    render(<Probe db={db} queryClient={queryClient} actionsRef={actionsRef} />);

    act(() => actionsRef.current?.runAction(manga, 'quick-look', entry));

    expect(useQuickLookStore.getState().target).toEqual({
      mangaId,
      entryId: entry.id,
      manga,
    });
  });

  it('routes favorite and status through the provided optimistic organizer when one is supplied', async () => {
    const { mangaId, manga } = await seedTitle(db, 'Organizer Card');
    const entry = await getLibraryEntryForManga(db, mangaId);
    if (entry === undefined) throw new Error('entry missing');
    const onOrganize = vi.fn<(action: LibraryOrganizationAction) => Promise<void>>(async () => {});
    render(
      <Probe db={db} queryClient={queryClient} onOrganize={onOrganize} actionsRef={actionsRef} />,
    );

    act(() => actionsRef.current?.runAction(manga, 'toggle-favorite', entry));
    await waitFor(() =>
      expect(onOrganize).toHaveBeenCalledWith({
        type: 'set_entries_favorite',
        entryIds: [entry.id],
        favorite: true,
      }),
    );
    act(() => actionsRef.current?.runAction(manga, 'status:completed', entry));
    await waitFor(() =>
      expect(onOrganize).toHaveBeenCalledWith({
        type: 'set_entries_status',
        entryIds: [entry.id],
        status: 'completed',
      }),
    );
    // The page's organizer owns the DB write; this path only calls it.
    expect((await getLibraryEntryForManga(db, mangaId))?.favorite).toBe(false);
    expect(notifySuccess).toHaveBeenCalledWith('Added to favorites');
    expect(notifySuccess).toHaveBeenCalledWith('Status set to Completed');
  });
});

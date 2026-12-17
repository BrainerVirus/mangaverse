/**
 * @vitest-environment jsdom
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  toChapterId,
  toLibraryEntryId,
  toMangaId,
  toProviderId,
  toProviderMappingId,
  type Chapter,
  type ChapterId,
  type LibraryEntry,
  type LibraryEntryId,
  type LibraryStatus,
  type MangaId,
  type MangaIdentity,
} from '@app/shared';
import type { ChapterDownloadState } from '@/features/downloads/types.js';
import { useQuickLookStore } from '@/stores/useQuickLookStore.js';
import { QuickLookHost } from './QuickLookHost.js';

const fixture = vi.hoisted(() => {
  const state = {
    mangas: new Map<string, MangaIdentity>(),
    chapters: new Map<string, Chapter[]>(),
    entries: new Map<string, LibraryEntry>(),
    downloads: new Map<string, ChapterDownloadState[]>(),
    failDetail: false,
    detailGate: null as Promise<void> | null,
  };
  const addLibraryEntry = vi.fn<
    (
      db: unknown,
      input: { mangaId: MangaId; status: LibraryStatus; id?: LibraryEntryId },
    ) => Promise<unknown>
  >(async (_db, input) => {
    const entry: LibraryEntry = {
      id: input.id ?? toLibraryEntryId('new-entry'),
      mangaId: input.mangaId,
      favorite: false,
      categoryIds: [],
      status: input.status,
      unreadCount: 0,
    };
    state.entries.set(input.mangaId, entry);
    return { ok: true, value: entry.id };
  });
  const setLibraryEntriesStatus = vi.fn<
    (db: unknown, entryIds: readonly LibraryEntryId[], status: LibraryStatus) => Promise<unknown>
  >(async (_db, entryIds, status) => {
    for (const [mangaId, entry] of state.entries) {
      if (entryIds.includes(entry.id)) state.entries.set(mangaId, { ...entry, status });
    }
    return { ok: true, value: undefined };
  });
  return { state, addLibraryEntry, setLibraryEntriesStatus };
});

vi.mock('@/providers/local-db-provider.js', () => ({
  useLocalDb: () => ({}) as never,
  useLocalDbStatus: () => 'ready' as const,
}));
vi.mock('@/data/manga-detail-repository', () => ({
  getMangaIdentity: vi.fn<(db: unknown, id: MangaId) => Promise<MangaIdentity | undefined>>(
    async (_db, id) => {
      if (fixture.state.detailGate !== null) await fixture.state.detailGate;
      if (fixture.state.failDetail) throw new Error('local read failed');
      return fixture.state.mangas.get(id);
    },
  ),
  listChaptersForManga: vi.fn<(db: unknown, id: MangaId) => Promise<Chapter[]>>(
    async (_db, id) => fixture.state.chapters.get(id) ?? [],
  ),
  listChapterReadStatesForManga: vi.fn<() => Promise<never[]>>(async () => []),
}));
vi.mock('@/data/library-repository', () => ({
  getLibraryEntryForManga: vi.fn<(db: unknown, id: MangaId) => Promise<LibraryEntry | undefined>>(
    async (_db, id) => fixture.state.entries.get(id),
  ),
  getLibraryEntryUnreadCount: vi.fn<(db: unknown, entry: LibraryEntry) => Promise<number>>(
    async (_db, entry) => entry.unreadCount,
  ),
  listLibraryCategories: vi.fn<() => Promise<never[]>>(async () => []),
  addLibraryEntry: fixture.addLibraryEntry,
  setLibraryEntriesStatus: fixture.setLibraryEntriesStatus,
}));
vi.mock('@/data/downloads-repository', () => ({
  listDownloadsForManga: vi.fn<(db: unknown, id: MangaId) => Promise<ChapterDownloadState[]>>(
    async (_db, id) => fixture.state.downloads.get(id) ?? [],
  ),
}));
vi.mock('@/lib/manga-refresh-queue.js', () => ({
  enqueueMangaRefresh: vi.fn<() => Promise<void>>(async () => {}),
  drainMangaRefreshQueue: vi.fn<() => Promise<void>>(async () => {}),
}));

const MANGA_ID = toMangaId('manga-one');
const OTHER_ID = toMangaId('manga-two');
const mappingId = toProviderMappingId('map-one');
const providerId = toProviderId('mangadex');

function makeManga(id: MangaId, title: string, author = 'A. Author'): MangaIdentity {
  return {
    id,
    canonicalTitle: title,
    alternativeTitles: [],
    authors: [{ name: author }],
    artists: [],
    tags: [],
    status: 'ongoing',
    contentRating: 'safe',
    providerMappings: [
      {
        id: mappingId,
        providerId,
        providerMangaId: `ext-${id}` as never,
        providerUrl: 'https://example.com/manga',
      },
    ],
    defaultProviderMappingId: mappingId,
    merged: false,
  };
}

function makeChapter(id: string, index: number): Chapter {
  return {
    id: toChapterId(id),
    mangaId: MANGA_ID,
    providerMappingId: mappingId,
    providerId,
    title: `Chapter ${index}`,
    index,
    pages: [],
  };
}

function makeEntry(mangaId: MangaId): LibraryEntry {
  return {
    id: toLibraryEntryId('entry-one'),
    mangaId,
    favorite: false,
    categoryIds: [],
    status: 'reading',
    unreadCount: 2,
    progressPercent: 40,
    lastReadChapterId: toChapterId('ch-2'),
  };
}

function setDocked(docked: boolean): void {
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: docked && query === '(min-width: 1280px)',
    media: query,
    addEventListener: vi.fn<() => void>(),
    removeEventListener: vi.fn<() => void>(),
  }));
}

function resetFixture(): void {
  fixture.state.mangas.clear();
  fixture.state.chapters.clear();
  fixture.state.entries.clear();
  fixture.state.downloads.clear();
  fixture.state.failDetail = false;
  fixture.state.detailGate = null;
  fixture.addLibraryEntry.mockClear();
  fixture.setLibraryEntriesStatus.mockClear();
}

function renderHost(
  options: {
    readonly target?: { readonly mangaId: MangaId; readonly manga?: MangaIdentity };
    readonly withGridCard?: boolean;
  } = {},
) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const onOpenManga = vi.fn<(mangaId: MangaId) => void>();
  const onOpenChapter = vi.fn<(chapterId: ChapterId) => void>();
  const card = options.withGridCard === false ? null : 'card';
  const view = render(
    <QueryClientProvider client={client}>
      <QuickLookHost
        onOpenManga={onOpenManga}
        onOpenChapter={onOpenChapter}
        sourceLabels={{ mangadex: 'MangaDex' }}
      />
      {card === null ? null : (
        <button type="button" data-roving-index={0} tabIndex={0}>
          Card
        </button>
      )}
    </QueryClientProvider>,
  );
  if (options.target !== undefined) {
    act(() => useQuickLookStore.getState().open(options.target!));
  }
  return { ...view, client, onOpenManga, onOpenChapter };
}

describe('QuickLookHost', () => {
  beforeEach(() => {
    resetFixture();
    useQuickLookStore.setState({ target: null });
    setDocked(true);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    useQuickLookStore.setState({ target: null });
  });

  it('renders a non-modal docked complementary pane at 1280px with the motion classes and no dialog semantics', async () => {
    const manga = makeManga(MANGA_ID, 'Docked Title');
    fixture.state.mangas.set(MANGA_ID, manga);
    fixture.state.entries.set(MANGA_ID, makeEntry(MANGA_ID));
    fixture.state.chapters.set(MANGA_ID, [makeChapter('ch-1', 1), makeChapter('ch-2', 2)]);
    const { onOpenManga } = renderHost({ target: { mangaId: MANGA_ID, manga } });

    const dock = await screen.findByRole('complementary', { name: 'Quick look' });
    await within(dock).findByRole('heading', { name: 'Docked Title', level: 2 });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(dock).not.toHaveAttribute('aria-modal');
    expect(dock.querySelector('[aria-modal]')).toBeNull();

    const motionWrapper = dock.firstElementChild;
    expect(motionWrapper).toHaveClass(
      'animate-in',
      'fade-in',
      'slide-in-from-right-6',
      'duration-standard',
      'ease-settle',
      'motion-reduce:animate-none',
    );
    const preview = dock.querySelector('[data-testid="quick-look-preview"]');
    expect(preview).toHaveClass(
      'animate-in',
      'fade-in',
      'duration-micro',
      'motion-reduce:animate-none',
    );
    expect(preview).not.toHaveClass('slide-in-from-right-6');

    const card = screen.getByRole('button', { name: 'Card' });
    card.focus();
    expect(document.activeElement).toBe(card);
    expect(onOpenManga).not.toHaveBeenCalled();
  });

  it('updates the preview when the grid target changes without remounting the dock shell', async () => {
    const first = makeManga(MANGA_ID, 'First Title', 'First Author');
    const second = makeManga(OTHER_ID, 'Second Title', 'Second Author');
    fixture.state.mangas.set(MANGA_ID, first);
    fixture.state.mangas.set(OTHER_ID, second);
    renderHost({ target: { mangaId: MANGA_ID, manga: first } });

    const dock = await screen.findByRole('complementary', { name: 'Quick look' });
    await within(dock).findByText('First Author');
    act(() => useQuickLookStore.getState().follow({ mangaId: OTHER_ID, manga: second }));
    await within(dock).findByText('Second Author');
    expect(within(dock).getByRole('heading', { name: 'Second Title' })).toBeInTheDocument();
    expect(screen.getByRole('complementary', { name: 'Quick look' })).toBe(dock);
  });

  it('closes the docked pane with Escape, ignores prevented Escape and popup-owned Escape, and closes with X returning focus to the grid card', async () => {
    const manga = makeManga(MANGA_ID, 'Docked Title');
    fixture.state.mangas.set(MANGA_ID, manga);
    const user = userEvent.setup();
    renderHost({ target: { mangaId: MANGA_ID, manga } });
    await screen.findByRole('complementary', { name: 'Quick look' });
    const card = screen.getByRole('button', { name: 'Card' });
    card.focus();

    const prevented = new KeyboardEvent('keydown', { key: 'Escape', cancelable: true });
    prevented.preventDefault();
    window.dispatchEvent(prevented);
    expect(useQuickLookStore.getState().target).not.toBeNull();

    const popup = document.createElement('div');
    popup.setAttribute('role', 'listbox');
    const inner = document.createElement('button');
    popup.append(inner);
    document.body.append(popup);
    fireEvent.keyDown(inner, { key: 'Escape' });
    expect(useQuickLookStore.getState().target).not.toBeNull();
    popup.remove();

    fireEvent.keyDown(window, { key: 'Escape' });
    expect(useQuickLookStore.getState().target).toBeNull();
    expect(screen.queryByRole('complementary', { name: 'Quick look' })).toBeNull();

    act(() => useQuickLookStore.getState().open({ mangaId: MANGA_ID, manga }));
    const reopened = await screen.findByRole('complementary', { name: 'Quick look' });
    await within(reopened).findByRole('heading', { name: 'Docked Title', level: 2 });
    await user.click(within(reopened).getByRole('button', { name: 'Close quick look' }));
    expect(useQuickLookStore.getState().target).toBeNull();
    expect(document.activeElement).toBe(card);
  });

  it('saves a reading status change through the existing library mutation', async () => {
    const manga = makeManga(MANGA_ID, 'Docked Title');
    fixture.state.mangas.set(MANGA_ID, manga);
    fixture.state.entries.set(MANGA_ID, makeEntry(MANGA_ID));
    const user = userEvent.setup();
    renderHost({ target: { mangaId: MANGA_ID, manga } });

    const trigger = await screen.findByRole('combobox', { name: 'Reading status' });
    fireEvent.keyDown(trigger, { key: 'ArrowDown' });
    await user.click(await screen.findByRole('option', { name: 'Completed' }));

    await waitFor(() =>
      expect(fixture.setLibraryEntriesStatus).toHaveBeenCalledWith(
        expect.anything(),
        [toLibraryEntryId('entry-one')],
        'completed',
      ),
    );
    await waitFor(() =>
      expect(screen.getByRole('combobox', { name: 'Reading status' })).toHaveTextContent(
        'Completed',
      ),
    );
  });

  it('adds a provider-only title to the library with pending feedback and refreshes the preview', async () => {
    const manga = makeManga(MANGA_ID, 'Provider Only');
    let release: (() => void) | undefined;
    const pending = new Promise<void>((resolve) => {
      release = resolve;
    });
    fixture.addLibraryEntry.mockImplementation(async (_db, input) => {
      await pending;
      const entry: LibraryEntry = {
        id: input.id ?? toLibraryEntryId('new-entry'),
        mangaId: input.mangaId,
        favorite: false,
        categoryIds: [],
        status: input.status,
        unreadCount: 0,
      };
      fixture.state.entries.set(input.mangaId, entry);
      fixture.state.mangas.set(input.mangaId, manga);
      return { ok: true, value: entry.id };
    });
    const user = userEvent.setup();
    renderHost({ target: { mangaId: MANGA_ID, manga } });

    const dock = await screen.findByRole('complementary', { name: 'Quick look' });
    await within(dock).findByText('Provider Only');
    const add = await within(dock).findByRole('button', { name: 'Add to library' });
    await user.click(add);
    expect(await within(dock).findByRole('button', { name: 'Adding…' })).toBeDisabled();
    expect(fixture.addLibraryEntry).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ mangaId: MANGA_ID, status: 'planned' }),
    );
    act(() => release?.());
    await waitFor(() =>
      expect(within(dock).getByRole('combobox', { name: 'Reading status' })).toBeInTheDocument(),
    );
    expect(within(dock).queryByRole('button', { name: 'Add to library' })).toBeNull();
  });

  it('opens details and chapters through the page callbacks and closes', async () => {
    const manga = makeManga(MANGA_ID, 'Docked Title');
    fixture.state.mangas.set(MANGA_ID, manga);
    fixture.state.entries.set(MANGA_ID, makeEntry(MANGA_ID));
    fixture.state.chapters.set(MANGA_ID, [makeChapter('ch-1', 1), makeChapter('ch-2', 2)]);
    const user = userEvent.setup();
    const { onOpenManga, onOpenChapter } = renderHost({ target: { mangaId: MANGA_ID, manga } });

    const dock = await screen.findByRole('complementary', { name: 'Quick look' });
    await user.click(await within(dock).findByRole('button', { name: 'Continue' }));
    expect(onOpenChapter).toHaveBeenCalledWith(toChapterId('ch-2'));
    expect(useQuickLookStore.getState().target).toBeNull();

    act(() => useQuickLookStore.getState().open({ mangaId: MANGA_ID, manga }));
    const reopened = await screen.findByRole('complementary', { name: 'Quick look' });
    await user.click(await within(reopened).findByRole('button', { name: 'Open details' }));
    expect(onOpenManga).toHaveBeenCalledWith(MANGA_ID);
    expect(useQuickLookStore.getState().target).toBeNull();
  });

  it('shows the loading skeleton, the error state with Retry, and the not-found state', async () => {
    const manga = makeManga(MANGA_ID, 'Local Failure');
    let release: (() => void) | undefined;
    fixture.state.detailGate = new Promise<void>((resolve) => {
      release = resolve;
    });
    fixture.state.failDetail = true;
    const user = userEvent.setup();
    renderHost({ target: { mangaId: MANGA_ID, manga } });
    const dock = await screen.findByRole('complementary', { name: 'Quick look' });
    expect(within(dock).getByTestId('quick-look-loading')).toBeInTheDocument();
    await act(async () => {
      release?.();
    });
    expect(await within(dock).findByText('Couldn’t load preview')).toBeInTheDocument();

    fixture.state.detailGate = null;
    fixture.state.failDetail = false;
    fixture.state.mangas.set(MANGA_ID, manga);
    await user.click(within(dock).getByRole('button', { name: /Retry/ }));
    await within(dock).findByText('A. Author');
  });

  it('shows the not-found empty state when neither local data nor a card snapshot exists', async () => {
    renderHost({ target: { mangaId: MANGA_ID } });
    const dock = await screen.findByRole('complementary', { name: 'Quick look' });
    expect(await within(dock).findByText('Manga not found')).toBeInTheDocument();
  });

  it('uses the right Sheet below 1280px with title, description, close and focus return', async () => {
    setDocked(false);
    const manga = makeManga(MANGA_ID, 'Sheet Title');
    fixture.state.mangas.set(MANGA_ID, manga);
    fixture.state.entries.set(MANGA_ID, makeEntry(MANGA_ID));
    const user = userEvent.setup();
    const { onOpenManga } = renderHost({ withGridCard: false });
    const trigger = document.createElement('button');
    trigger.textContent = 'Opener';
    document.body.append(trigger);
    trigger.focus();
    act(() => useQuickLookStore.getState().open({ mangaId: MANGA_ID, manga }));

    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByRole('heading', { name: 'Sheet Title' })).toBeInTheDocument();
    expect(
      within(dialog).getByText('Preview this title without leaving the grid.'),
    ).toBeInTheDocument();
    expect(dialog).toHaveClass('max-w-md');
    expect(dialog).toHaveAttribute('aria-modal', 'true');
    expect(await within(dialog).findByTestId('quick-look-preview')).toBeInTheDocument();
    expect(await within(dialog).findByText('A. Author')).toBeInTheDocument();

    await user.click(within(dialog).getByRole('button', { name: 'Close' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(useQuickLookStore.getState().target).toBeNull();
    expect(document.activeElement).toBe(trigger);
    trigger.remove();
    expect(onOpenManga).not.toHaveBeenCalled();
  });

  it('closes the Sheet with Escape', async () => {
    setDocked(false);
    const manga = makeManga(MANGA_ID, 'Sheet Title');
    fixture.state.mangas.set(MANGA_ID, manga);
    const user = userEvent.setup();
    renderHost({ target: { mangaId: MANGA_ID, manga } });
    const dialog = await screen.findByRole('dialog');
    await user.keyboard('{Escape}');
    await waitFor(() => expect(useQuickLookStore.getState().target).toBeNull());
    expect(dialog).not.toBeInTheDocument();
  });
});

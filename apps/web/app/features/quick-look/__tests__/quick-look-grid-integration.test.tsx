/**
 * @vitest-environment jsdom
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render, screen, waitFor, within } from '@testing-library/react';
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
  type MangaId,
  type MangaIdentity,
} from '@app/shared';
import type * as MotionModule from '@app/design-system/motion';
import { DEFAULT_LIBRARY_VIEW_STATE } from '@/features/library/view-state.js';
import type { LibraryItem } from '@/features/library/types.js';
import { LibraryPage } from '@/features/library/components/LibraryPage.js';
import { SearchPage } from '@/features/search/components/SearchPage.js';
import { DiscoverPage } from '@/features/search/components/DiscoverPage.js';
import { useQuickLookStore } from '@/stores/useQuickLookStore.js';
import { QuickLookHost } from '../components/QuickLookHost.js';

const fixture = vi.hoisted(() => {
  const state = {
    mangas: new Map<string, MangaIdentity>(),
    chapters: new Map<string, Chapter[]>(),
    entries: new Map<string, LibraryEntry>(),
    downloads: new Map<string, never[]>(),
  };
  const addLibraryEntry = vi.fn<() => Promise<unknown>>(async () => ({
    ok: true,
    value: toLibraryEntryId('new-entry'),
  }));
  const setLibraryEntriesStatus = vi.fn<() => Promise<unknown>>(async () => ({
    ok: true,
    value: undefined,
  }));
  return { state, addLibraryEntry, setLibraryEntriesStatus };
});

vi.mock('@/providers/local-db-provider.js', () => ({
  useLocalDb: () => ({}) as never,
  useLocalDbStatus: () => 'ready' as const,
}));
vi.mock('@/data/manga-detail-repository', () => ({
  getMangaIdentity: vi.fn<(db: unknown, id: MangaId) => Promise<MangaIdentity | undefined>>(
    async (_db, id) => fixture.state.mangas.get(id),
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
  listDownloadsForManga: vi.fn<() => Promise<never[]>>(async () => []),
}));
vi.mock('@/lib/manga-refresh-queue.js', () => ({
  enqueueMangaRefresh: vi.fn<() => Promise<void>>(async () => {}),
  drainMangaRefreshQueue: vi.fn<() => Promise<void>>(async () => {}),
}));
vi.mock('@app/design-system/motion', async (importOriginal) => {
  const actual = await importOriginal<typeof MotionModule>();
  return {
    ...actual,
    useGridStaggerReveal: () => ({ current: null }),
    useSkeletonReveal: () => ({ current: null }),
  };
});

if (typeof Element.prototype.scrollIntoView !== 'function') {
  Element.prototype.scrollIntoView = () => {};
}

const mappingId = toProviderMappingId('map-one');
const providerId = toProviderId('p');

function makeManga(id: string, title: string, author = `Author ${id}`): MangaIdentity {
  return {
    id: toMangaId(id),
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

function makeChapter(mangaId: string, index: number): Chapter {
  return {
    id: toChapterId(`${mangaId}-ch-${index}`),
    mangaId: toMangaId(mangaId),
    providerMappingId: mappingId,
    providerId,
    title: `Chapter ${index}`,
    index,
    pages: [],
  };
}

function makeEntry(id: string, mangaId: string): LibraryEntry {
  return {
    id: toLibraryEntryId(`entry-${id}`),
    mangaId: toMangaId(mangaId),
    favorite: false,
    categoryIds: [],
    status: 'reading',
    unreadCount: 1,
    progressPercent: 50,
    lastReadChapterId: toChapterId(`${mangaId}-ch-1`),
  };
}

function seedManga(id: string, title: string, author?: string): MangaIdentity {
  const manga = makeManga(id, title, author);
  fixture.state.mangas.set(manga.id, manga);
  fixture.state.chapters.set(manga.id, [makeChapter(id, 1), makeChapter(id, 2)]);
  fixture.state.entries.set(manga.id, makeEntry(id, id));
  return manga;
}

function libraryItem(manga: MangaIdentity): LibraryItem {
  const entry = fixture.state.entries.get(manga.id)!;
  return { entry, manga };
}

function renderWithQuery(ui: React.ReactElement) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={client}>{ui}</QueryClientProvider>);
}

const originalMatchMedia = window.matchMedia;

function stubMatchMedia(matches: (query: string) => boolean): void {
  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    value: (query: string) => ({
      matches: matches(query),
      media: query,
      addEventListener: vi.fn<() => void>(),
      removeEventListener: vi.fn<() => void>(),
    }),
  });
}

function focusCard(name: RegExp): HTMLElement {
  const card = screen.getAllByRole('button', { name })[0]!;
  act(() => {
    card.focus();
  });
  return card;
}

describe('Quick Look grid integration (Library, Search, Discover expanded)', () => {
  beforeEach(() => {
    fixture.state.mangas.clear();
    fixture.state.chapters.clear();
    fixture.state.entries.clear();
    fixture.state.downloads.clear();
    useQuickLookStore.setState({ target: null });
    stubMatchMedia((query) => query === '(min-width: 1280px)');
  });

  afterEach(() => {
    Object.defineProperty(window, 'matchMedia', {
      configurable: true,
      value: originalMatchMedia,
    });
    useQuickLookStore.setState({ target: null });
  });

  it('Library: Space toggles the docked pane without navigating, arrow moves the preview, Escape closes, Enter/click open details, and bulk mode keeps Space for selection', async () => {
    const first = seedManga('m1', 'Library One', 'Author One');
    const second = seedManga('m2', 'Library Two', 'Author Two');
    const onOpenManga = vi.fn<(mangaId: MangaId) => void>();
    const onOpenChapter = vi.fn<(chapterId: ChapterId) => void>();
    expect(window.matchMedia('(min-width: 1280px)').matches).toBe(true);
    const user = userEvent.setup();
    renderWithQuery(
      <LibraryPage
        data={{
          items: [libraryItem(first), libraryItem(second)],
          total: 2,
          categories: [],
          viewState: DEFAULT_LIBRARY_VIEW_STATE,
        }}
        isLoading={false}
        isError={false}
        viewState={DEFAULT_LIBRARY_VIEW_STATE}
        onViewStateChange={() => {}}
        onOpenManga={onOpenManga}
        onOpenChapter={onOpenChapter}
        quickLookHost={
          <QuickLookHost
            onOpenManga={onOpenManga}
            onOpenChapter={onOpenChapter}
            sourceLabels={{ p: 'Provider' }}
          />
        }
      />,
    );

    const cardOne = focusCard(/Library One/);
    await user.keyboard(' ');
    const dock = await screen.findByRole('complementary', { name: 'Quick look' });
    await within(dock).findByRole('heading', { name: 'Library One', level: 2 });
    expect(useQuickLookStore.getState().target?.mangaId).toBe(first.id);
    expect(onOpenManga).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(cardOne);

    await user.keyboard('{ArrowRight}');
    await waitFor(() =>
      expect(
        within(dock).getByRole('heading', { name: 'Library Two', level: 2 }),
      ).toBeInTheDocument(),
    );
    expect(useQuickLookStore.getState().target?.mangaId).toBe(second.id);

    await user.keyboard('{Escape}');
    expect(screen.queryByRole('complementary', { name: 'Quick look' })).toBeNull();
    expect(useQuickLookStore.getState().target).toBeNull();
    expect(onOpenManga).not.toHaveBeenCalled();

    await user.keyboard('{Enter}');
    expect(onOpenManga).toHaveBeenCalledWith(second.id);

    const cardTwo = focusCard(/Library Two/);
    await user.click(cardTwo);
    expect(onOpenManga).toHaveBeenCalledTimes(2);

    // Space toggles closed again when pressed twice on the same card.
    focusCard(/Library One/);
    await user.keyboard(' ');
    expect(useQuickLookStore.getState().target?.mangaId).toBe(first.id);
    await user.keyboard(' ');
    expect(useQuickLookStore.getState().target).toBeNull();

    // Bulk mode: Space stays the selection toggle and Quick Look is closed on entry.
    await user.keyboard(' ');
    expect(useQuickLookStore.getState().target).not.toBeNull();
    await user.click(screen.getByRole('button', { name: /^Filters/ }));
    await user.click(await screen.findByRole('button', { name: 'Select titles' }));
    expect(useQuickLookStore.getState().target).toBeNull();
    expect(screen.queryByRole('complementary', { name: 'Quick look' })).toBeNull();
    focusCard(/Library One/);
    await user.keyboard(' ');
    expect(useQuickLookStore.getState().target).toBeNull();
    expect(screen.getByText('1 selected')).toBeInTheDocument();
  });

  it('Search: Space opens Quick Look, arrows follow focus, Escape closes and Enter opens the detail route', async () => {
    const first = seedManga('m1', 'Search One', 'Author One');
    const second = seedManga('m2', 'Search Two', 'Author Two');
    const onOpenManga = vi.fn<(mangaId: MangaId) => void>();
    const onOpenChapter = vi.fn<(chapterId: ChapterId) => void>();
    const user = userEvent.setup();
    renderWithQuery(
      <SearchPage
        data={{
          results: [first, second],
          recentSearches: [],
          viewState: { query: 'search' },
        }}
        isLoading={false}
        isError={false}
        viewState={{ query: 'search' }}
        onViewStateChange={() => {}}
        onOpenManga={onOpenManga}
        onOpenChapter={onOpenChapter}
      />,
    );

    const card = focusCard(/Search One/);
    await user.keyboard(' ');
    const dock = await screen.findByRole('complementary', { name: 'Quick look' });
    await within(dock).findByRole('heading', { name: 'Search One', level: 2 });
    expect(onOpenManga).not.toHaveBeenCalled();

    await user.keyboard('{ArrowRight}');
    await waitFor(() =>
      expect(
        within(dock).getByRole('heading', { name: 'Search Two', level: 2 }),
      ).toBeInTheDocument(),
    );
    expect(onOpenChapter).not.toHaveBeenCalled();

    await user.keyboard('{Enter}');
    expect(onOpenManga).toHaveBeenCalledWith(second.id);

    await act(async () => {
      useQuickLookStore.getState().open({ mangaId: first.id, manga: first });
    });
    await screen.findByRole('complementary', { name: 'Quick look' });
    act(() => card.focus());
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('complementary', { name: 'Quick look' })).toBeNull();
  });

  it('Discover expanded: Space opens the pane, arrows move the preview, Escape closes and Enter opens details', async () => {
    const first = seedManga('m1', 'Discover One', 'Author One');
    const second = seedManga('m2', 'Discover Two', 'Author Two');
    const onOpenManga = vi.fn<(mangaId: MangaId) => void>();
    const onOpenChapter = vi.fn<(chapterId: ChapterId) => void>();
    const user = userEvent.setup();
    renderWithQuery(
      <DiscoverPage
        data={{
          providers: [
            {
              providerId: 'p',
              providerName: 'Provider',
              sections: [
                {
                  id: 'latest',
                  title: 'Latest',
                  capability: 'discovery.latest',
                  results: [],
                },
              ],
            },
          ],
        }}
        selectedProviderId="p"
        expandedSection={{ providerId: 'p', sectionId: 'latest' }}
        expandedSectionState={{
          title: 'Latest',
          results: [first, second],
          isLoading: false,
          isFetchingNextPage: false,
          hasNextPage: false,
        }}
        isLoading={false}
        onSelectProvider={() => {}}
        onOpenManga={onOpenManga}
        onOpenChapter={onOpenChapter}
        onSeeAllSection={() => {}}
        onBackFromSection={() => {}}
      />,
    );

    focusCard(/Discover One/);
    await user.keyboard(' ');
    const dock = await screen.findByRole('complementary', { name: 'Quick look' });
    await within(dock).findByRole('heading', { name: 'Discover One', level: 2 });

    await user.keyboard('{ArrowRight}');
    await waitFor(() =>
      expect(
        within(dock).getByRole('heading', { name: 'Discover Two', level: 2 }),
      ).toBeInTheDocument(),
    );

    await user.keyboard('{Enter}');
    expect(onOpenManga).toHaveBeenCalledWith(second.id);

    await act(async () => {
      useQuickLookStore.getState().open({ mangaId: second.id, manga: second });
    });
    await screen.findByRole('complementary', { name: 'Quick look' });
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('complementary', { name: 'Quick look' })).toBeNull();
  });

  it('ignores modified, repeated and composing Space presses and shows the Sheet below 1280px', async () => {
    stubMatchMedia(() => false);
    const first = seedManga('m1', 'Sheet One', 'Author One');
    const onOpenManga = vi.fn<(mangaId: MangaId) => void>();
    renderWithQuery(
      <LibraryPage
        data={{
          items: [libraryItem(first)],
          total: 1,
          categories: [],
          viewState: DEFAULT_LIBRARY_VIEW_STATE,
        }}
        isLoading={false}
        isError={false}
        viewState={DEFAULT_LIBRARY_VIEW_STATE}
        onViewStateChange={() => {}}
        onOpenManga={onOpenManga}
        quickLookHost={<QuickLookHost onOpenManga={onOpenManga} sourceLabels={{ p: 'Provider' }} />}
      />,
    );
    const card = focusCard(/Sheet One/);
    const modified = new KeyboardEvent('keydown', {
      key: ' ',
      shiftKey: true,
      bubbles: true,
      cancelable: true,
    });
    act(() => {
      card.dispatchEvent(modified);
    });
    expect(useQuickLookStore.getState().target).toBeNull();
    const repeated = new KeyboardEvent('keydown', {
      key: ' ',
      repeat: true,
      bubbles: true,
      cancelable: true,
    });
    act(() => {
      card.dispatchEvent(repeated);
    });
    expect(useQuickLookStore.getState().target).toBeNull();
    const composing = new KeyboardEvent('keydown', {
      key: ' ',
      isComposing: true,
      bubbles: true,
      cancelable: true,
    });
    act(() => {
      card.dispatchEvent(composing);
    });
    expect(useQuickLookStore.getState().target).toBeNull();

    const user = userEvent.setup();
    await user.keyboard(' ');
    expect(await screen.findByRole('dialog')).toBeInTheDocument();
    expect(useQuickLookStore.getState().target?.mangaId).toBe(first.id);
  });
});

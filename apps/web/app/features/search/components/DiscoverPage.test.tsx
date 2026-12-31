/**
 * @vitest-environment jsdom
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ReactNode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import {
  toLibraryEntryId,
  toMangaId,
  toProviderMappingId,
  type AppErrorKind,
  type LibraryEntry,
  type MangaIdentity,
  type NetworkCause,
} from '@app/shared';
import { DiscoverPage } from './DiscoverPage.js';
import {
  DISCOVER_PREVIEW_SIZE,
  DISCOVER_RAIL_NEXT_PAGE_SKELETON_COUNT,
  DISCOVER_SECTION_PAGE_SIZE,
} from '../discover-sizes.js';
import { resetTouchScrollActivity, TOUCH_TAP_SLOP_PX } from '@/lib/touch-tap-guard.js';

if (typeof Element.prototype.scrollIntoView !== 'function') {
  Element.prototype.scrollIntoView = () => {};
}

describe('DiscoverPage', () => {
  it('fills the shell main instead of rendering a second main landmark', () => {
    const { container } = render(
      <DiscoverPage
        data={{ providers: [] }}
        selectedProviderId={null}
        expandedSection={null}
        isLoading={false}
        onSelectProvider={() => {}}
        onOpenManga={() => {}}
        onSeeAllSection={() => {}}
        onBackFromSection={() => {}}
      />,
    );

    expect(container.querySelector('main')).toBeNull();
    expect(screen.getByRole('region', { name: 'Discover' })).toBeInTheDocument();
  });
});

const MANGA: MangaIdentity = {
  id: toMangaId('m1'),
  canonicalTitle: 'One',
  alternativeTitles: [],
  authors: [],
  artists: [],
  tags: [],
  status: 'ongoing',
  contentRating: 'safe',
  providerMappings: [],
  defaultProviderMappingId: toProviderMappingId('map-1'),
  merged: false,
};

function pageData(
  sections: readonly {
    readonly id: string;
    readonly title: string;
    readonly status?: 'ok' | 'empty' | 'error' | 'loading';
    readonly error?: {
      readonly kind: AppErrorKind;
      readonly message: string;
      readonly networkCause?: NetworkCause;
      readonly details?: string;
      readonly transient?: boolean;
    };
    readonly results?: readonly MangaIdentity[];
    readonly hasMore?: boolean;
    readonly isFetchingNextPage?: boolean;
    readonly nextPageError?: {
      readonly kind: AppErrorKind;
      readonly message: string;
      readonly details?: string;
      readonly transient?: boolean;
    };
  }[],
) {
  return {
    providers: [
      {
        providerId: 'p',
        providerName: 'Provider',
        sections: sections.map((section) => ({
          capability: `discovery.${section.id}`,
          results: section.results ?? [],
          ...section,
        })),
      },
    ],
  };
}

function renderPage(props: Partial<Parameters<typeof DiscoverPage>[0]> = {}) {
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <DiscoverPage
        data={pageData([{ id: 'latest', title: 'Latest', status: 'ok', results: [MANGA] }])}
        selectedProviderId="p"
        expandedSection={null}
        isLoading={false}
        onSelectProvider={() => {}}
        onOpenManga={() => {}}
        onSeeAllSection={() => {}}
        onBackFromSection={() => {}}
        {...props}
      />
    </QueryClientProvider>,
  );
}

describe('Discover’s poster and shaped sections', () => {
  const titles = Array.from({ length: 7 }, (_, index) => ({
    ...MANGA,
    id: toMangaId(`poster-${index}`),
    canonicalTitle: `Poster ${index}`,
  }));
  const trending = pageData([
    { id: 'trending', title: 'Trending', status: 'ok', results: titles },
    { id: 'latest', title: 'Latest', status: 'ok', results: [MANGA] },
  ]);

  // The heart's pop registers GSAP's plugins, which read `matchMedia`; jsdom has none.
  const { matchMedia } = globalThis;
  beforeEach(() => {
    vi.stubGlobal('matchMedia', () => ({
      matches: false,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
    }));
  });
  // Not `unstubAllGlobals`: that would also drop the shared setup's own stubs.
  afterEach(() => vi.stubGlobal('matchMedia', matchMedia));

  it('Given a loaded Trending section, Then the poster lists its first five titles and each reaches its handlers', () => {
    const onOpenManga = vi.fn<(mangaId: MangaIdentity['id']) => void>();
    const onStartReading = vi.fn<(mangaId: MangaIdentity['id']) => void>();
    const onResultAction = vi.fn<(manga: MangaIdentity, action: string) => void>();
    renderPage({
      data: trending,
      libraryMangaIds: new Set([titles[1]!.id]),
      onOpenManga,
      onStartReading,
      onResultAction,
    });
    const hero = screen.getByTestId('discover-spotlight');
    const slides = within(hero).getAllByRole('listitem');
    expect(within(hero).getByRole('list', { name: 'Trending' })).toBeInTheDocument();
    expect(slides).toHaveLength(5);

    fireEvent.click(within(slides[1]!).getByRole('button', { name: 'Poster 1' }));
    expect(onOpenManga).toHaveBeenLastCalledWith(titles[1]!.id);
    const read = within(slides[1]!).getByRole('button', { name: 'Read ch. 1' });
    expect(read).toHaveAccessibleDescription('Poster 1');
    fireEvent.click(read);
    expect(onStartReading).toHaveBeenLastCalledWith(titles[1]!.id);

    const saved = within(slides[1]!).getByRole('button', { name: 'Save to library: Poster 1' });
    expect(saved).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(saved);
    expect(onResultAction).toHaveBeenLastCalledWith(titles[1], 'unheart');
    fireEvent.click(within(slides[0]!).getByRole('button', { name: 'Save to library: Poster 0' }));
    expect(onResultAction).toHaveBeenLastCalledWith(titles[0], 'add-to-library');
  });

  it('suppresses horizontal touch swipes starting on poster Read and Heart buttons while keeping stationary taps instant', () => {
    resetTouchScrollActivity();
    const onStartReading = vi.fn<(mangaId: MangaIdentity['id']) => void>();
    const onResultAction = vi.fn<(manga: MangaIdentity, action: string) => void>();
    renderPage({
      data: trending,
      onStartReading,
      onResultAction,
    });
    const slide = within(screen.getByTestId('discover-spotlight')).getAllByRole('listitem')[0]!;
    const read = within(slide).getByRole('button', { name: 'Read ch. 1' });
    const heart = within(slide).getByRole('button', { name: 'Save to library: Poster 0' });

    // Horizontal swipe starting on Read CTA must not launch chapter 1.
    fireEvent.pointerDown(read, {
      pointerType: 'touch',
      isPrimary: true,
      pointerId: 1,
      clientX: 120,
      clientY: 200,
    });
    fireEvent.pointerMove(read, {
      pointerType: 'touch',
      isPrimary: true,
      pointerId: 1,
      clientX: 120 - (TOUCH_TAP_SLOP_PX + 8),
      clientY: 200,
    });
    fireEvent.pointerUp(read, {
      pointerType: 'touch',
      isPrimary: true,
      pointerId: 1,
      clientX: 120 - (TOUCH_TAP_SLOP_PX + 8),
      clientY: 200,
    });
    fireEvent.click(read, { detail: 1 });
    expect(onStartReading).not.toHaveBeenCalled();

    // Horizontal swipe starting on Heart must not toggle library membership.
    fireEvent.pointerDown(heart, {
      pointerType: 'touch',
      isPrimary: true,
      pointerId: 2,
      clientX: 220,
      clientY: 200,
    });
    fireEvent.pointerMove(heart, {
      pointerType: 'touch',
      isPrimary: true,
      pointerId: 2,
      clientX: 220 + TOUCH_TAP_SLOP_PX + 8,
      clientY: 200,
    });
    fireEvent.pointerUp(heart, {
      pointerType: 'touch',
      isPrimary: true,
      pointerId: 2,
      clientX: 220 + TOUCH_TAP_SLOP_PX + 8,
      clientY: 200,
    });
    fireEvent.click(heart, { detail: 1 });
    expect(onResultAction).not.toHaveBeenCalled();

    // Stationary taps on both buttons fire immediately.
    fireEvent.pointerDown(read, {
      pointerType: 'touch',
      isPrimary: true,
      pointerId: 3,
      clientX: 120,
      clientY: 200,
    });
    fireEvent.pointerUp(read, {
      pointerType: 'touch',
      isPrimary: true,
      pointerId: 3,
      clientX: 121,
      clientY: 201,
    });
    fireEvent.click(read, { detail: 1 });
    expect(onStartReading).toHaveBeenCalledWith(titles[0]!.id);

    fireEvent.pointerDown(heart, {
      pointerType: 'touch',
      isPrimary: true,
      pointerId: 4,
      clientX: 220,
      clientY: 200,
    });
    fireEvent.pointerUp(heart, {
      pointerType: 'touch',
      isPrimary: true,
      pointerId: 4,
      clientX: 220,
      clientY: 200,
    });
    fireEvent.click(heart, { detail: 1 });
    expect(onResultAction).toHaveBeenCalledWith(titles[0], 'add-to-library');
    resetTouchScrollActivity();
  });

  it('Given every kind of section, Then they come in the page’s order, each in its own shape, and open, save and name their titles', () => {
    const onSeeAllSection = vi.fn<(providerId: string, sectionId: string) => void>();
    const onOpenManga = vi.fn<(mangaId: MangaIdentity['id']) => void>();
    const onResultAction = vi.fn<(manga: MangaIdentity, action: string) => void>();
    const many = Array.from({ length: 16 }, (_, index) => ({
      ...MANGA,
      id: toMangaId(`many-${index}`),
      canonicalTitle: `Many ${index}`,
    }));
    renderPage({
      data: {
        providers: pageData(
          ['trending', 'popular', 'finished', 'latest'].map((id) => ({
            id,
            title: id,
            status: 'ok' as const,
            results: many,
          })),
        ).providers.map((provider) => ({
          ...provider,
          genres: [{ id: 'genre-action', title: 'Action' }],
        })),
      },
      onSeeAllSection,
      onOpenManga,
      onResultAction,
    });
    const cards = (id: string) =>
      Array.from(
        screen.getByTestId(`discover-section-${id}`).querySelectorAll('[data-manga-card]'),
      ).map((card) => card.getAttribute('data-density'));
    expect(
      screen
        .getAllByRole('heading', { level: 2 })
        .flatMap((heading) => (heading.id ? [heading.textContent] : []))
        .slice(-5),
    ).toEqual([
      'New chapters',
      'Most read',
      'Browse by genre',
      'Finished: read in one go',
      'trending',
    ]);
    expect(cards('latest')).toEqual(Array(9).fill('line'));
    expect(cards('popular')).toEqual(Array(9).fill('cover'));
    expect(cards('finished')).toEqual(Array(14).fill('tile'));
    // A narrow page shows three, five and eight; the places after those start hidden.
    const shown = (id: string) =>
      Array.from(screen.getByTestId(`discover-section-${id}`).querySelectorAll('li')).filter(
        (place) => !place.classList.contains('hidden'),
      );
    expect(['latest', 'popular', 'finished'].map((id) => shown(id).length)).toEqual([3, 5, 8]);
    expect(cards('trending')).toHaveLength(16);

    const chart = within(screen.getByRole('list', { name: 'Most read' })).getAllByRole('listitem');
    expect(chart[1]).toHaveTextContent('2.');
    const wall = screen.getByRole('list', { name: 'Finished: read in one go' });
    fireEvent.click(within(wall).getByRole('button', { name: 'Many 3' }));
    expect(onOpenManga).toHaveBeenLastCalledWith(many[3]!.id);
    expect(
      within(wall).getByRole('button', { name: 'More actions for Many 3' }),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Action' }));
    expect(onSeeAllSection.mock.lastCall?.[1]).toBe('genre-action');
    fireEvent.click(screen.getByTestId('discover-section-popular-see-all'));
    expect(onSeeAllSection.mock.lastCall?.[1]).toBe('popular');
  });

  it('Given a title being looked up, Then its button is busy and ignores taps, and one already started continues', () => {
    const onStartReading = vi.fn<(mangaId: MangaIdentity['id']) => void>();
    const entry = { mangaId: titles[1]!.id, lastReadChapterId: 'ch-9' } as unknown as LibraryEntry;
    renderPage({
      data: trending,
      onStartReading,
      startingMangaId: titles[0]!.id,
      libraryEntries: new Map([[titles[1]!.id, entry]]),
    });
    const slides = within(screen.getByTestId('discover-spotlight')).getAllByRole('listitem');
    const busy = within(slides[0]!).getByRole('button', { name: 'Read ch. 1' });
    expect(busy).toHaveAttribute('aria-busy', 'true');
    fireEvent.click(busy);
    expect(onStartReading).not.toHaveBeenCalled();
    expect(within(slides[1]!).queryByRole('button', { name: 'Read ch. 1' })).toBeNull();
    fireEvent.click(within(slides[1]!).getByRole('button', { name: 'Continue' }));
    expect(onStartReading).toHaveBeenCalledWith(titles[1]!.id);
  });

  it('Given a source that tells the chapter count, Then the line under the title shows it and never names the source', () => {
    renderPage({
      data: pageData([
        { id: 'trending', title: 'Trending', results: [{ ...MANGA, chapterCount: 142 }] },
      ]),
    });
    const facts = document.querySelector('[data-poster-facts]');
    expect(facts).toHaveTextContent('142 ch.');
    expect(facts).not.toHaveTextContent('Provider');
  });

  it('Given a source whose lists give no count, Then only the poster on screen asks, and the line shows the answer', async () => {
    const asked: string[] = [];
    renderPage({
      data: trending,
      loadedChapters: (mangaId) => ({
        queryKey: ['loaded-chapters', mangaId],
        queryFn: () => {
          asked.push(mangaId);
          return Promise.resolve(37);
        },
      }),
    });
    await waitFor(() =>
      expect(document.querySelector('[data-poster-facts]')).toHaveTextContent('37 ch.'),
    );
    expect(asked).toEqual([titles[0]!.id]);
  });

  it('Given the poster leads, Then the search button lies over it; a "See all" page has none', () => {
    const onOpenSearch = vi.fn<() => void>();
    const { unmount } = renderPage({ data: trending, onOpenSearch });
    fireEvent.click(screen.getByRole('button', { name: 'Search' }));
    expect(onOpenSearch).toHaveBeenCalledOnce();
    unmount();
    renderPage({
      onOpenSearch,
      expandedSection: { providerId: 'p', sectionId: 'latest' },
      expandedSectionState: {
        title: 'Latest',
        results: [MANGA],
        isLoading: false,
        isFetchingNextPage: false,
        hasNextPage: false,
      },
    });
    expect(screen.queryByRole('button', { name: 'Search' })).toBeNull();
  });

  it('Given one title, Then there are no position bars', () => {
    renderPage({ data: pageData([{ id: 'trending', title: 'Trending', results: [MANGA] }]) });
    expect(screen.queryByRole('button', { name: /^Show title/ })).toBeNull();
  });

  it('Given the page is offline, Then its note follows the poster and still precedes the sections', () => {
    renderPage({ data: trending, offline: true });
    const note = screen.getByTestId('discover-offline-note');
    const follows = Node.DOCUMENT_POSITION_FOLLOWING;
    expect(
      screen.getByTestId('discover-spotlight').compareDocumentPosition(note) & follows,
    ).toBeTruthy();
    expect(
      note.compareDocumentPosition(screen.getByTestId('discover-section-trending')) & follows,
    ).toBeTruthy();
  });

  it('Given an outage, Then one calm note is pinned at the top of Discover, ahead of the poster and sections, and retries them all', () => {
    const onRetrySection = vi.fn<(sectionId: string) => void>();
    const error = {
      kind: 'provider-unavailable',
      message: 'Taking longer.',
      transient: true,
    } as const;
    renderPage({
      data: pageData([
        { id: 'trending', title: 'Trending', status: 'error', error },
        { id: 'latest', title: 'Latest', status: 'error', error },
      ]),
      onRetrySection,
    });
    const note = screen.getByTestId('discover-quiet-note');
    const spotlightSkeleton = screen.getByTestId('discover-spotlight-skeleton');
    expect(spotlightSkeleton.contains(note)).toBe(false);
    expect(
      note.compareDocumentPosition(spotlightSkeleton) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(
      note.compareDocumentPosition(screen.getByRole('heading', { name: 'Trending' })) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    fireEvent.click(within(note).getByRole('button', { name: 'Retry' }));
    expect(onRetrySection.mock.calls).toEqual([['latest'], ['trending']]);
  });

  it('Given every section failed, Then there is no poster and the page keeps its ordinary header', () => {
    renderPage({
      data: pageData([
        {
          id: 'latest',
          title: 'Latest',
          status: 'error',
          error: { kind: 'provider-unavailable', message: 'Down' },
        },
      ]),
      offline: true,
    });
    expect(screen.queryByTestId('discover-spotlight')).toBeNull();
    expect(screen.getByTestId('discover-offline-note')).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 1 })).not.toHaveClass('art-disc');
  });
});

describe('Discover page composition', () => {
  it('shows Spotlight from the Trending section and renders section items in a horizontal rail', () => {
    renderPage({
      data: pageData([
        { id: 'trending', title: 'Trending', status: 'ok', results: [MANGA] },
        { id: 'recent', title: 'Recent', status: 'ok', results: [MANGA] },
      ]),
    });
    expect(screen.getByTestId('discover-spotlight')).toHaveTextContent('Trending');
    const section = screen.getByTestId('discover-section-recent');
    expect(section).toHaveAttribute('data-discover-section-rail');
    expect(section.querySelector('[data-rail]')).not.toBeNull();
    expect(section.querySelector('[data-rail-viewport]')).toHaveClass(
      'overflow-x-auto',
      'overscroll-x-contain',
      'snap-x',
    );
    // A one-title section renders exactly one normal rail row, never extra empty rows.
    expect(section.querySelectorAll('[data-slot="rail-item"]')).toHaveLength(1);
    expect(section.querySelectorAll('[data-manga-card]')).toHaveLength(1);
    expect(section.querySelector('.cover-grid-browse-clamp')).toBeNull();
  });

  it('picks the Spotlight by the stable section id, not its localized display title', () => {
    renderPage({
      data: pageData([
        { id: 'trending', title: 'Tendencias', status: 'ok', results: [MANGA] },
        { id: 'latest', title: 'Latest', status: 'ok', results: [MANGA] },
      ]),
    });
    expect(screen.getByTestId('discover-spotlight')).toHaveTextContent('Tendencias');
  });

  it('Given a source without Trending, Then the Spotlight waits for the first section in order, then uses it', () => {
    const latest = { ...MANGA, canonicalTitle: 'From latest' };
    const loading = pageData([
      { id: 'latest', title: 'Latest', status: 'loading' },
      { id: 'popular', title: 'Popular', status: 'ok', results: [MANGA] },
    ]);
    const { unmount } = renderPage({ data: loading });
    expect(screen.queryByTestId('discover-spotlight')).toBeNull();
    expect(screen.getByTestId('discover-spotlight-skeleton')).toBeInTheDocument();
    unmount();

    renderPage({
      data: pageData([
        { id: 'latest', title: 'Latest', status: 'ok', results: [latest] },
        { id: 'popular', title: 'Popular', status: 'ok', results: [MANGA] },
      ]),
    });
    expect(screen.getByTestId('discover-spotlight')).toHaveTextContent('Latest');
    expect(screen.getByTestId('discover-spotlight')).toHaveTextContent('From latest');
    expect(screen.queryByTestId('discover-spotlight-skeleton')).toBeNull();
  });

  it('Given a source without Trending whose first section failed, Then the Spotlight uses the next loaded one', () => {
    renderPage({
      data: pageData([
        { id: 'latest', title: 'Latest', status: 'error' },
        { id: 'popular', title: 'Popular', status: 'ok', results: [MANGA] },
      ]),
    });
    expect(screen.getByTestId('discover-spotlight')).toHaveTextContent('Popular');
  });

  it('Given a source without Trending and no titles, Then neither the Spotlight nor its skeleton stays', () => {
    renderPage({
      data: pageData([
        { id: 'latest', title: 'Latest', status: 'empty' },
        { id: 'popular', title: 'Popular', status: 'empty' },
      ]),
    });
    expect(screen.queryByTestId('discover-spotlight')).toBeNull();
    expect(screen.queryByTestId('discover-spotlight-skeleton')).toBeNull();
  });

  it('names the source on the floating switcher, with a single one too', () => {
    renderPage();
    expect(screen.getByRole('button', { name: 'Shop: Provider' })).toBeInTheDocument();
  });

  it('Given a rail result, When its overflow menu opens, Then it offers quick look and the library state menu items', () => {
    const onResultAction = vi.fn<(manga: MangaIdentity, action: string) => void>();
    const entry: LibraryEntry = {
      id: toLibraryEntryId('entry-one'),
      mangaId: MANGA.id,
      favorite: false,
      categoryIds: [],
      status: 'reading',
      unreadCount: 0,
    };
    renderPage({
      data: pageData([{ id: 'latest', title: 'Latest', status: 'ok', results: [MANGA] }]),
      libraryMangaIds: new Set([MANGA.id]),
      libraryEntries: new Map([[MANGA.id, entry]]),
      onResultAction,
    });

    fireEvent.click(screen.getByRole('button', { name: 'More actions for One' }));
    expect(screen.getByRole('menuitem', { name: 'Quick look' })).toBeInTheDocument();
    expect(screen.getByRole('menuitem', { name: 'Favorite' })).toBeInTheDocument();
    expect(screen.getByRole('menuitem', { name: 'Download next unread' })).toHaveAttribute(
      'aria-disabled',
      'true',
    );
    expect(screen.getByRole('menuitem', { name: 'Remove from library' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('menuitem', { name: 'Quick look' }));
    expect(onResultAction).toHaveBeenCalledWith(MANGA, 'quick-look');
  });

  it('Given a rail result not in the library, Then the overflow menu offers Quick look and Add to library', () => {
    const onResultAction = vi.fn<(manga: MangaIdentity, action: string) => void>();
    renderPage({
      data: pageData([{ id: 'latest', title: 'Latest', status: 'ok', results: [MANGA] }]),
      libraryMangaIds: new Set(),
      onResultAction,
    });

    fireEvent.click(screen.getByRole('button', { name: 'More actions for One' }));
    expect(screen.getByRole('menuitem', { name: 'Quick look' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('menuitem', { name: 'Add to library' }));
    expect(onResultAction).toHaveBeenCalledWith(MANGA, 'add-to-library');
  });

  it('a loading section holds the real rail of cards in a loading state', () => {
    renderPage({
      data: pageData([{ id: 'recent', title: 'Recent', status: 'loading', results: [] }]),
    });
    const section = screen.getByRole('region', { name: 'Recent' });
    // One polite loading status names the provider while the section settles.
    expect(screen.getAllByTestId('discover-loading-status')).toHaveLength(1);
    expect(screen.getByTestId('discover-loading-status')).toHaveTextContent(
      'Loading Discover from Provider',
    );
    // The title is real while the cards load.
    expect(within(section).getByRole('heading', { name: 'Recent' })).toBeInTheDocument();
    expect(section.querySelector('[data-rail]')).not.toBeNull();
    expect(section.querySelector('[data-rail-viewport]')).toHaveClass(
      'overflow-x-auto',
      'overscroll-x-contain',
    );
    const rail = within(section).getByTestId('discover-grid-skeleton');
    // One cell per title the preview asks for, all hidden from assistive technology.
    const cells = rail.querySelectorAll('[data-manga-card-skeleton]');
    expect(cells).toHaveLength(DISCOVER_PREVIEW_SIZE);
    for (const cell of cells) expect(cell).toHaveAttribute('aria-hidden', 'true');
    expect(rail.querySelectorAll('[data-slot="rail-item"]')).toHaveLength(DISCOVER_PREVIEW_SIZE);
  });

  it('Given a loaded preview, Then it uses the rail template and item count its loading skeleton did', () => {
    const results = Array.from({ length: DISCOVER_PREVIEW_SIZE }, (_, index) => ({
      ...MANGA,
      id: toMangaId(`${MANGA.id}-${index}`),
      canonicalTitle: `Title ${index}`,
    }));
    const { rerender } = renderPage({
      data: pageData([{ id: 'recent', title: 'Recent', status: 'loading', results: [] }]),
    });
    const skeleton = within(screen.getByRole('region', { name: 'Recent' })).getByTestId(
      'discover-grid-skeleton',
    );
    const skeletonRail = skeleton.querySelector('[data-rail]');
    const skeletonClass = skeletonRail?.className;
    const skeletonItemClasses = Array.from(
      skeleton.querySelectorAll('[data-slot="rail-item"]'),
    ).map((item) => item.className);
    rerender(
      <DiscoverPage
        data={pageData([{ id: 'recent', title: 'Recent', status: 'ok', results }])}
        selectedProviderId="p"
        expandedSection={null}
        isLoading={false}
        onSelectProvider={() => {}}
        onOpenManga={() => {}}
        onSeeAllSection={() => {}}
        onBackFromSection={() => {}}
      />,
    );
    const loaded = screen.getByTestId('discover-section-recent');
    const loadedRail = loaded.querySelector('[data-rail]');
    const loadedItems = loaded.querySelectorAll('[data-slot="rail-item"]');
    expect(loadedRail?.className).toBe(skeletonClass);
    expect(loadedItems).toHaveLength(DISCOVER_PREVIEW_SIZE);
    expect(Array.from(loadedItems).map((item) => item.className)).toEqual(skeletonItemClasses);
  });

  it('appends rail loading skeletons while the next page loads and keeps loaded titles', () => {
    renderPage({
      data: pageData([
        {
          id: 'recent',
          title: 'Recent',
          status: 'ok',
          results: [MANGA],
          hasMore: true,
          isFetchingNextPage: true,
        },
      ]),
      onLoadMoreRailSection: () => {},
      onRetryRailSection: () => {},
    });
    const section = screen.getByTestId('discover-section-recent');
    expect(section).toHaveAttribute('aria-busy', 'true');
    expect(section.querySelectorAll('[data-slot="rail-item"]')).toHaveLength(
      1 + DISCOVER_RAIL_NEXT_PAGE_SKELETON_COUNT,
    );
    expect(section.querySelectorAll('[data-manga-card]')).toHaveLength(1);
    const skeletons = Array.from(section.querySelectorAll('[data-manga-card-skeleton]'));
    expect(skeletons).toHaveLength(DISCOVER_RAIL_NEXT_PAGE_SKELETON_COUNT);
    for (const skeleton of skeletons) expect(skeleton).toHaveAttribute('aria-hidden', 'true');
  });

  it('prefetches the next rail page near the end of horizontal scroll, not while far from it', () => {
    const onLoadMoreRailSection = vi.fn<(sectionId: string) => void>();
    renderPage({
      data: pageData([
        {
          id: 'recent',
          title: 'Recent',
          status: 'ok',
          results: [MANGA],
          hasMore: true,
        },
      ]),
      onLoadMoreRailSection,
    });
    const section = screen.getByTestId('discover-section-recent');
    const viewport = section.querySelector<HTMLElement>('[data-rail-viewport]');
    if (viewport === null) throw new Error('rail viewport missing');
    Object.defineProperty(viewport, 'scrollWidth', { configurable: true, value: 1200 });
    Object.defineProperty(viewport, 'clientWidth', { configurable: true, value: 400 });
    viewport.scrollLeft = 0;
    act(() => {
      viewport.dispatchEvent(new Event('scroll'));
    });
    expect(onLoadMoreRailSection).not.toHaveBeenCalled();

    viewport.scrollLeft = 600;
    act(() => {
      viewport.dispatchEvent(new Event('scroll'));
    });
    expect(onLoadMoreRailSection).toHaveBeenCalledWith('recent');
  });

  it('keeps loaded rail titles and offers Retry when the next rail page fails', () => {
    const onRetryRailSection = vi.fn<(sectionId: string) => void>();
    renderPage({
      data: pageData([
        {
          id: 'recent',
          title: 'Recent',
          status: 'ok',
          results: [MANGA],
          hasMore: true,
          nextPageError: {
            kind: 'provider-unavailable',
            message: 'The next page did not load.',
          },
        },
      ]),
      onRetryRailSection,
      renderCheckConnection: (providerId, providerName) => (
        <span>{`check ${providerId} ${providerName}`}</span>
      ),
    });
    const section = screen.getByTestId('discover-section-recent');
    expect(within(section).getByText('One')).toBeInTheDocument();
    expect(within(section).getByTestId('discover-section-load-more-error')).toHaveTextContent(
      'Couldn’t load more',
    );
    expect(within(section).getByText('check p Provider')).toBeInTheDocument();
    fireEvent.click(within(section).getByRole('button', { name: 'Retry' }));
    expect(onRetryRailSection).toHaveBeenCalledWith('recent');
  });

  it('Given the feed is loading, Then the first frame keeps every section’s shape and one polite status names the provider', () => {
    const { container } = renderPage({ data: undefined, isLoading: true });
    const loading = container.querySelector('[data-discover-loading]');
    // The news, chart, genres and wall in their own shapes, then the three rails.
    expect(loading?.querySelectorAll('[data-testid="discover-grid-skeleton"]')).toHaveLength(7);
    const rails = Array.from(
      loading?.querySelectorAll('[data-testid="discover-grid-skeleton"] [data-rail]') ?? [],
    );
    expect(rails).toHaveLength(3);
    for (const rail of rails) {
      const items = rail.querySelectorAll('[data-slot="rail-item"]');
      expect(items).toHaveLength(DISCOVER_PREVIEW_SIZE);
      expect(rail.querySelector('[data-rail-viewport]')).toHaveClass(
        'overflow-x-auto',
        'overscroll-x-contain',
      );
    }
    expect(loading?.querySelectorAll('output')).toHaveLength(1);
    expect(screen.getByTestId('discover-loading-status')).toHaveTextContent('Loading Discover');
    // Placeholders are decorative: nothing inside the skeleton sections is focusable or named.
    expect(
      loading?.querySelectorAll('[aria-hidden="true"] button, [aria-hidden="true"] a'),
    ).toHaveLength(0);
  });

  it('Given an expanded section loading its first page, Then the grid skeleton holds one page', () => {
    const { container } = renderPage({
      expandedSection: { providerId: 'p', sectionId: 'latest' },
      expandedSectionState: {
        title: 'Latest',
        results: [],
        isLoading: true,
        isFetchingNextPage: false,
        hasNextPage: false,
      },
    });
    // One cover cell per title of the first page.
    expect(container.querySelectorAll('.texture-cover')).toHaveLength(DISCOVER_SECTION_PAGE_SIZE);
  });
});

describe('DiscoverPage failure surfaces', () => {
  it('keeps every placeholder with one calm note when transient failures outlive their retries', () => {
    const onRetrySection = vi.fn<(sectionId: string) => void>();
    const error = { kind: 'rate-limited', message: 'Taking longer.', transient: true } as const;
    renderPage({
      data: pageData([
        { id: 'trending', title: 'Trending', status: 'error', error },
        { id: 'latest', title: 'Latest', status: 'error', error },
        { id: 'popular', title: 'Popular', status: 'ok', results: [MANGA] },
      ]),
      onRetrySection,
    });

    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getAllByTestId('discover-grid-skeleton')).toHaveLength(2);
    expect(screen.getByText('One')).toBeInTheDocument();
    const note = screen.getByTestId('discover-quiet-note');
    expect(note).toHaveTextContent('Taking longer.');
    expect(screen.getByRole('region', { name: 'New chapters' }).contains(note)).toBe(false);
    expect(screen.getByRole('region', { name: 'Trending' }).contains(note)).toBe(false);
    fireEvent.click(within(note).getByRole('button', { name: 'Retry' }));
    expect(onRetrySection.mock.calls).toEqual([['latest'], ['trending']]);
  });

  it('pins the calm note to the top of Discover across partial section recovery until every transient failure clears (#795)', () => {
    const onRetrySection = vi.fn<(sectionId: string) => void>();
    const error = { kind: 'rate-limited', message: 'Taking longer.', transient: true } as const;
    const client = new QueryClient();
    const makeProps = (
      sections: Parameters<typeof pageData>[0],
    ): Parameters<typeof DiscoverPage>[0] => ({
      data: pageData(sections),
      selectedProviderId: 'p',
      expandedSection: null,
      isLoading: false,
      onSelectProvider: () => {},
      onOpenManga: () => {},
      onSeeAllSection: () => {},
      onBackFromSection: () => {},
      onRetrySection,
    });

    const { rerender } = render(
      <QueryClientProvider client={client}>
        <DiscoverPage
          {...makeProps([
            { id: 'trending', title: 'Trending', status: 'error', error },
            { id: 'latest', title: 'Latest', status: 'error', error },
            { id: 'popular', title: 'Popular', status: 'error', error },
          ])}
        />
      </QueryClientProvider>,
    );

    const initialNote = screen.getByTestId('discover-quiet-note');
    const initialParent = initialNote.parentElement;
    expect(screen.getAllByTestId('discover-quiet-note')).toHaveLength(1);
    expect(screen.getByTestId('discover-spotlight-skeleton').contains(initialNote)).toBe(false);
    expect(screen.getByRole('region', { name: 'New chapters' }).contains(initialNote)).toBe(false);
    expect(screen.getByRole('region', { name: 'Most read' }).contains(initialNote)).toBe(false);

    // Trending (spotlight) recovers while Latest and Popular still fail transiently.
    rerender(
      <QueryClientProvider client={client}>
        <DiscoverPage
          {...makeProps([
            { id: 'trending', title: 'Trending', status: 'ok', results: [MANGA] },
            { id: 'latest', title: 'Latest', status: 'error', error },
            { id: 'popular', title: 'Popular', status: 'error', error },
          ])}
        />
      </QueryClientProvider>,
    );

    const afterTrendingNote = screen.getByTestId('discover-quiet-note');
    expect(afterTrendingNote).toBe(initialNote);
    expect(afterTrendingNote.parentElement).toBe(initialParent);
    expect(
      afterTrendingNote.compareDocumentPosition(screen.getByTestId('discover-spotlight')) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    fireEvent.click(within(afterTrendingNote).getByRole('button', { name: 'Retry' }));
    expect(onRetrySection.mock.calls).toEqual([['latest'], ['popular']]);

    // Latest recovers while Popular still fails transiently: same pinned DOM element stays put.
    onRetrySection.mockClear();
    rerender(
      <QueryClientProvider client={client}>
        <DiscoverPage
          {...makeProps([
            { id: 'trending', title: 'Trending', status: 'ok', results: [MANGA] },
            { id: 'latest', title: 'Latest', status: 'ok', results: [MANGA] },
            { id: 'popular', title: 'Popular', status: 'error', error },
          ])}
        />
      </QueryClientProvider>,
    );

    const afterLatestNote = screen.getByTestId('discover-quiet-note');
    expect(afterLatestNote).toBe(initialNote);
    expect(afterLatestNote.parentElement).toBe(initialParent);
    expect(afterLatestNote).toHaveAttribute('data-placement', 'banner');
    expect(screen.getByRole('region', { name: 'Most read' }).contains(afterLatestNote)).toBe(false);
    fireEvent.click(within(afterLatestNote).getByRole('button', { name: 'Retry' }));
    expect(onRetrySection.mock.calls).toEqual([['popular']]);

    // Popular recovers: the calm note clears.
    rerender(
      <QueryClientProvider client={client}>
        <DiscoverPage
          {...makeProps([
            { id: 'trending', title: 'Trending', status: 'ok', results: [MANGA] },
            { id: 'latest', title: 'Latest', status: 'ok', results: [MANGA] },
            { id: 'popular', title: 'Popular', status: 'ok', results: [MANGA] },
          ])}
        />
      </QueryClientProvider>,
    );

    expect(screen.queryByTestId('discover-quiet-note')).toBeNull();
  });

  it('renders the calm note in-flow above the first section when no Spotlight leads, never overlapping section headings or See all (#795)', () => {
    const onRetrySection = vi.fn<(sectionId: string) => void>();
    const error = { kind: 'rate-limited', message: 'Taking longer.', transient: true } as const;
    const client = new QueryClient();
    const makeProps = (
      sections: Parameters<typeof pageData>[0],
    ): Parameters<typeof DiscoverPage>[0] => ({
      data: pageData(sections),
      selectedProviderId: 'p',
      expandedSection: null,
      isLoading: false,
      onSelectProvider: () => {},
      onOpenManga: () => {},
      onSeeAllSection: () => {},
      onBackFromSection: () => {},
      onRetrySection,
    });

    // Trending is empty (no Spotlight leads), Latest loaded with "See all", Popular failed transiently.
    const { rerender } = render(
      <QueryClientProvider client={client}>
        <DiscoverPage
          {...makeProps([
            { id: 'trending', title: 'Trending', status: 'empty', results: [] },
            { id: 'latest', title: 'Latest', status: 'ok', results: [MANGA] },
            { id: 'popular', title: 'Popular', status: 'error', error },
          ])}
        />
      </QueryClientProvider>,
    );

    expect(screen.queryByTestId('discover-spotlight')).toBeNull();
    expect(screen.queryByTestId('discover-spotlight-skeleton')).toBeNull();
    const note = screen.getByTestId('discover-quiet-note');
    expect(note).toHaveAttribute('data-placement', 'inline');
    expect(note.parentElement).not.toHaveClass('absolute');
    expect(note.parentElement).not.toHaveClass('discover-quiet-banner');
    const firstHeading = screen.getByRole('heading', { name: 'New chapters' });
    const seeAll = screen.getByTestId('discover-section-latest-see-all');
    expect(
      note.compareDocumentPosition(firstHeading) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(note.compareDocumentPosition(seeAll) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    fireEvent.click(within(note).getByRole('button', { name: 'Retry' }));
    expect(onRetrySection.mock.calls).toEqual([['popular']]);

    // Shop without Trending at all where both sections failed transiently: still inline and stable.
    onRetrySection.mockClear();
    rerender(
      <QueryClientProvider client={client}>
        <DiscoverPage
          {...makeProps([
            { id: 'latest', title: 'Latest', status: 'error', error },
            { id: 'popular', title: 'Popular', status: 'error', error },
          ])}
        />
      </QueryClientProvider>,
    );

    const noTrendingNote = screen.getByTestId('discover-quiet-note');
    expect(noTrendingNote).toBe(note);
    expect(noTrendingNote).toHaveAttribute('data-placement', 'inline');
    expect(noTrendingNote.parentElement).not.toHaveClass('absolute');
    fireEvent.click(within(noTrendingNote).getByRole('button', { name: 'Retry' }));
    expect(onRetrySection.mock.calls).toEqual([['latest'], ['popular']]);
  });

  it('waits for every section to settle before placing the calm note', () => {
    renderPage({
      data: pageData([
        { id: 'trending', title: 'Trending', status: 'loading' },
        {
          id: 'latest',
          title: 'Latest',
          status: 'error',
          error: { kind: 'rate-limited', message: 'Taking longer.', transient: true },
        },
      ]),
    });
    expect(screen.queryByTestId('discover-quiet-note')).toBeNull();
    expect(screen.getAllByTestId('discover-grid-skeleton')).toHaveLength(2);
  });

  it('offers a transient next-page retry inside the rail, below no extra row', () => {
    const onRetryRailSection = vi.fn<(sectionId: string) => void>();
    renderPage({
      data: pageData([
        {
          id: 'recent',
          title: 'Recent',
          status: 'ok',
          results: [MANGA],
          nextPageError: { kind: 'rate-limited', message: 'Taking longer.', transient: true },
        },
      ]),
      onRetryRailSection,
    });
    expect(screen.queryByTestId('discover-section-load-more-error')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Retry loading more titles' }));
    expect(onRetryRailSection).toHaveBeenCalledWith('recent');
  });

  it('keeps the grid placeholder and Back for a transient failure of an expanded section', () => {
    const { container } = renderPage({
      expandedSection: { providerId: 'p', sectionId: 'latest' },
      expandedSectionState: {
        title: 'Latest',
        results: [],
        isLoading: false,
        isFetchingNextPage: false,
        hasNextPage: false,
        error: { kind: 'rate-limited', message: 'Taking longer.', transient: true },
      },
    });
    expect(screen.queryByRole('alert')).toBeNull();
    expect(container.querySelectorAll('.texture-cover')).toHaveLength(DISCOVER_SECTION_PAGE_SIZE);
    expect(screen.getByTestId('discover-quiet-note')).toHaveTextContent('Taking longer.');
    expect(screen.getByRole('button', { name: 'Back to discover' })).toBeInTheDocument();
  });

  it('shows one page-level error with Retry all when every active provider section fails', () => {
    const onRetrySection = vi.fn<(sectionId: string) => void>();
    renderPage({
      data: pageData([
        {
          id: 'latest',
          title: 'Latest',
          status: 'error',
          error: { kind: 'offline', message: 'Offline.' },
        },
        {
          id: 'trending',
          title: 'Trending',
          status: 'error',
          error: { kind: 'offline', message: 'Offline.' },
        },
        {
          id: 'popular',
          title: 'Popular',
          status: 'error',
          error: { kind: 'offline', message: 'Offline.' },
        },
      ]),
      onRetrySection,
    });

    const pageError = screen.getByTestId('discover-all-sections-error');
    expect(pageError).toHaveTextContent('Offline.');
    expect(screen.queryByTestId('discover-section-latest-error')).toBeNull();
    fireEvent.click(within(pageError).getByRole('button', { name: 'Retry' }));
    expect(onRetrySection.mock.calls).toEqual([['latest'], ['trending'], ['popular']]);
  });

  it('Given one section fails, Then its row keeps a Retry while the healthy section still renders', () => {
    const onRetrySection = vi.fn<(sectionId: string) => void>();
    renderPage({
      data: pageData([
        { id: 'latest', title: 'Latest', status: 'ok', results: [MANGA] },
        {
          id: 'popular',
          title: 'Popular',
          status: 'error',
          error: { kind: 'provider-unavailable', message: 'Popular is unavailable.' },
        },
      ]),
      onRetrySection,
    });

    expect(
      within(screen.getByTestId('discover-section-latest')).getByText('One'),
    ).toBeInTheDocument();
    expect(screen.getByTestId('discover-section-popular-error')).toHaveTextContent(
      'Popular couldn’t load',
    );
    fireEvent.click(
      within(screen.getByTestId('discover-section-popular-error')).getByRole('button', {
        name: 'Retry',
      }),
    );
    expect(onRetrySection).toHaveBeenCalledWith('popular');
  });

  it('Given a section fails with a network cause, Then it shows the copy and copies a redacted line', async () => {
    const onCopyDetails = vi.fn<(text: string) => Promise<boolean>>().mockResolvedValue(true);
    renderPage({
      data: pageData([
        { id: 'trending', title: 'Trending', status: 'ok', results: [MANGA] },
        { id: 'latest', title: 'Latest', status: 'ok', results: [MANGA] },
        {
          id: 'popular',
          title: 'Popular',
          status: 'error',
          error: {
            kind: 'provider-unavailable',
            message: 'The source had a problem.',
            networkCause: 'server',
            details: 'Cause: server error · Code: provider-unavailable · Status: 503',
          },
        },
      ]),
      onCopyDetails,
    });

    const alert = screen.getByTestId('discover-section-popular-error');
    expect(alert).toHaveTextContent('The source had a problem.');
    expect(alert).not.toHaveTextContent('503');
    fireEvent.click(within(alert).getByRole('button', { name: 'Copy details' }));
    expect(onCopyDetails).toHaveBeenCalledWith(
      'Cause: server error · Code: provider-unavailable · Status: 503',
    );
    expect(await screen.findByText('Copied')).toBeInTheDocument();
  });

  it('Given a section fails, Then it offers the active provider’s Check connection slot', () => {
    renderPage({
      data: pageData([
        { id: 'trending', title: 'Trending', status: 'ok', results: [MANGA] },
        { id: 'latest', title: 'Latest', status: 'ok', results: [MANGA] },
        {
          id: 'popular',
          title: 'Popular',
          status: 'error',
          error: { kind: 'provider-unavailable', message: 'Popular is unavailable.' },
        },
      ]),
      renderCheckConnection: (providerId, providerName) => (
        <span>{`check ${providerId} ${providerName}`}</span>
      ),
    });

    const alert = screen.getByTestId('discover-section-popular-error');
    expect(within(alert).getByText('check p Provider')).toBeInTheDocument();
  });

  it('Given one section is empty, Then it leaves no heading and the others stay', () => {
    renderPage({
      data: pageData([
        { id: 'latest', title: 'Latest', status: 'empty' },
        { id: 'popular', title: 'Popular', status: 'ok', results: [MANGA] },
      ]),
    });

    expect(screen.queryByRole('heading', { name: 'New chapters' })).toBeNull();
    expect(screen.getByRole('heading', { name: 'Most read' })).toBeInTheDocument();
    expect(screen.queryByText('Nothing here yet.')).toBeNull();
  });

  it('Given every section is empty, Then the page says so once instead of staying blank', () => {
    renderPage({
      data: pageData([
        { id: 'latest', title: 'Latest', status: 'empty' },
        { id: 'popular', title: 'Popular', status: 'empty' },
      ]),
    });

    expect(screen.queryByRole('heading', { name: 'New chapters' })).toBeNull();
    expect(screen.getAllByText('Nothing here yet.')).toHaveLength(1);
  });

  it('Given settings fail, Then content still renders with a settings Retry', () => {
    const onRetrySettings = vi.fn<() => void>();
    renderPage({
      settingsFailure: {
        kind: 'settings',
        title: 'Settings could not be read',
        message: 'Discover is showing safe content only.',
      },
      onRetrySettings,
    });

    expect(
      within(screen.getByTestId('discover-section-latest')).getByText('One'),
    ).toBeInTheDocument();
    expect(screen.getByTestId('discover-settings-error')).toHaveTextContent(
      'Settings could not be read',
    );
    fireEvent.click(
      within(screen.getByTestId('discover-settings-error')).getByRole('button', { name: 'Retry' }),
    );
    expect(onRetrySettings).toHaveBeenCalledTimes(1);
  });

  it('Given the library fails inside a section, Then the copy names the library and offers Back', () => {
    renderPage({
      expandedSection: { providerId: 'p', sectionId: 'latest' },
      failure: {
        kind: 'database',
        title: 'Could not open your library',
        message: 'The local library could not be opened.',
      },
      onRetry: () => {},
    });

    expect(screen.getByText('Could not open your library')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Go Back' })).toBeInTheDocument();
  });

  it('Given no providers and no failure, Then the provider hint renders', () => {
    renderPage({
      data: { providers: [] },
      selectedProviderId: null,
      showProviderHint: true,
      onBrowseProviders: vi.fn<() => void>(),
    });

    // EmptyState fades in with GSAP; jsdom keeps it invisible until the animation runs.
    expect(screen.getByText('Open the store').closest('button')).not.toBeNull();
  });

  it('Given a failed first expanded page, Then Back and Retry stay visible', () => {
    const onRetry = vi.fn<() => void>();
    renderPage({
      expandedSection: { providerId: 'p', sectionId: 'latest' },
      expandedSectionState: {
        title: 'Latest',
        results: [],
        isLoading: false,
        isFetchingNextPage: false,
        hasNextPage: false,
        error: { kind: 'provider-unavailable', message: 'Latest is unavailable.' },
      },
      onRetryExpandedSection: onRetry,
    });

    expect(screen.getByRole('button', { name: 'Back to discover' })).toBeInTheDocument();
    expect(screen.getByText('Latest couldn’t load')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it('Given an expanded section, Then the round chevron back sits beside the section title and the parent Discover heading is removed (#902)', () => {
    const onBack = vi.fn<() => void>();
    renderPage({
      expandedSection: { providerId: 'p', sectionId: 'latest' },
      expandedSectionState: {
        title: 'Latest',
        results: [MANGA],
        isLoading: false,
        isFetchingNextPage: false,
        hasNextPage: false,
      },
      onBackFromSection: onBack,
    });

    const heading = screen.getByRole('heading', { level: 1, name: 'Latest' });
    const back = screen.getByRole('button', { name: 'Back to discover' });
    expect(back).toHaveAttribute('data-page-back');
    expect(back).toHaveClass('size-11', 'rounded-full');
    expect(back.parentElement).toContainElement(heading);
    expect(screen.queryByRole('heading', { name: 'Discover' })).toBeNull();
    expect(
      screen.queryByText('Browse trending, popular, latest and more from your enabled shops.'),
    ).toBeNull();

    fireEvent.click(back);
    expect(onBack).toHaveBeenCalledTimes(1);
  });

  it('Given an expanded section while providers are still loading, Then the section title and back button render without flashing the parent Discover heading', () => {
    const onBack = vi.fn<() => void>();
    renderPage({
      data: undefined,
      selectedProviderId: null,
      isLoading: true,
      expandedSection: { providerId: 'p', sectionId: 'latest' },
      expandedSectionState: {
        title: 'Latest',
        results: [],
        isLoading: true,
        isFetchingNextPage: false,
        hasNextPage: false,
      },
      onBackFromSection: onBack,
    });

    expect(screen.getByRole('heading', { level: 1, name: 'Latest' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Back to discover' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Discover' })).toBeNull();
    expect(screen.queryByTestId('discover-loading-status')).toBeNull();
  });

  it('Given two or more providers, Then the source pill offers a house toggle left of each source to set home (#903)', () => {
    const onSetHomeProvider = vi.fn<(providerId: string) => void>();
    const onSelectProvider = vi.fn<(providerId: string) => void>();
    renderPage({
      data: {
        providers: [
          {
            providerId: 'mangadex',
            providerName: 'MangaDex',
            sections: [
              {
                id: 'latest',
                title: 'Latest',
                capability: 'discovery.latest',
                status: 'ok',
                results: [MANGA],
              },
            ],
          },
          {
            providerId: 'asura',
            providerName: 'Asura Scans',
            sections: [
              {
                id: 'latest',
                title: 'Latest',
                capability: 'discovery.latest',
                status: 'ok',
                results: [MANGA],
              },
            ],
          },
        ],
      },
      selectedProviderId: 'mangadex',
      homeProviderId: 'mangadex',
      onSelectProvider,
      onSetHomeProvider,
    });

    fireEvent.click(screen.getByRole('button', { name: 'Shop: MangaDex' }));
    const dialog = within(screen.getByRole('dialog', { name: 'Shop' }));
    const home = dialog.getByRole('button', { name: 'MangaDex is your home shop' });
    const setAsura = dialog.getByRole('button', { name: 'Set Asura Scans as home shop' });
    expect(home).toHaveAttribute('aria-pressed', 'true');
    expect(setAsura).toHaveAttribute('aria-pressed', 'false');

    fireEvent.click(setAsura);
    expect(onSetHomeProvider).toHaveBeenCalledExactlyOnceWith('asura');
    expect(onSelectProvider).not.toHaveBeenCalled();
  });

  it('Given a failed next page, Then loaded results stay and load-more Retry is offered', () => {
    const onRetry = vi.fn<() => void>();
    renderPage({
      expandedSection: { providerId: 'p', sectionId: 'latest' },
      expandedSectionState: {
        title: 'Latest',
        results: [MANGA],
        isLoading: false,
        isFetchingNextPage: false,
        hasNextPage: true,
        nextPageError: { kind: 'provider-unavailable', message: 'The next page did not load.' },
      },
      onRetryExpandedSection: onRetry,
    });

    expect(screen.getByText('One')).toBeInTheDocument();
    expect(screen.getByTestId('discover-section-load-more-error')).toHaveTextContent(
      'Couldn’t load more',
    );
    fireEvent.click(
      within(screen.getByTestId('discover-section-load-more-error')).getByRole('button', {
        name: 'Retry',
      }),
    );
    expect(onRetry).toHaveBeenCalledTimes(1);
  });
});

describe('DiscoverPage session surfaces', () => {
  it('Given a signed-out session, Then one compact prompt replaces the provider browser', () => {
    const onSignIn = vi.fn<() => void>();
    renderPage({
      data: pageData([
        {
          id: 'latest',
          title: 'Latest',
          status: 'error',
          error: { kind: 'offline', message: 'x' },
        },
      ]),
      sessionPrompt: 'signed-out',
      onSignIn,
    });

    const prompt = screen.getByTestId('provider-sign-in-prompt');
    expect(prompt).toHaveTextContent('Sign in to browse shops');
    expect(screen.queryByTestId('discover-section-latest-error')).toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.queryByRole('button', { name: /^Shop: / })).toBeNull();

    fireEvent.click(within(prompt).getByRole('button', { name: 'Sign in' }));
    expect(onSignIn).toHaveBeenCalledTimes(1);
  });

  it('Given an expired session, Then the prompt says so instead of a network error', () => {
    renderPage({ sessionPrompt: 'expired', onSignIn: () => {} });

    expect(screen.getByTestId('provider-sign-in-prompt')).toHaveTextContent('Your session ended');
    expect(screen.queryByText(/network/i)).toBeNull();
  });

  it('Given a settling account read, Then only the skeleton paints, never provider content', () => {
    renderPage({
      data: pageData([
        {
          id: 'latest',
          title: 'Latest',
          status: 'error',
          error: { kind: 'provider-unavailable', message: 'Latest is unavailable.' },
        },
      ]),
      sessionPending: true,
    });

    expect(screen.queryByTestId('discover-section-latest-error')).toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();
    // The provider strip and its sections are held back until the account answers.
    expect(screen.queryByRole('button', { name: /^Shop: / })).toBeNull();
    expect(screen.queryByRole('heading', { name: 'Latest' })).toBeNull();
    expect(document.querySelector('[data-discover-loading]')).not.toBeNull();
  });
});

describe('DiscoverPage branch coverage', () => {
  it('hides section failure actions when no callbacks exist and reports copy failure', async () => {
    const { unmount } = renderPage({
      data: pageData([
        { id: 'trending', title: 'Trending', status: 'ok', results: [MANGA] },
        { id: 'latest', title: 'Latest', status: 'ok', results: [MANGA] },
        {
          id: 'popular',
          title: 'Popular',
          status: 'error',
          error: { kind: 'provider-unavailable', message: 'Popular unavailable.' },
        },
      ]),
    });
    const alert = screen.getByTestId('discover-section-popular-error');
    expect(within(alert).queryByRole('button')).toBeNull();
    unmount();

    const onCopyDetails = vi.fn<(text: string) => Promise<boolean>>().mockResolvedValue(false);
    renderPage({
      data: pageData([
        { id: 'trending', title: 'Trending', status: 'ok', results: [MANGA] },
        { id: 'latest', title: 'Latest', status: 'ok', results: [MANGA] },
        {
          id: 'popular',
          title: 'Popular',
          status: 'error',
          error: {
            kind: 'provider-unavailable',
            message: 'Popular unavailable.',
            details: 'Cause: server error · Code: unavailable',
          },
        },
      ]),
      onCopyDetails,
    });
    const copyAlert = screen.getByTestId('discover-section-popular-error');
    fireEvent.click(within(copyAlert).getByRole('button', { name: 'Copy details' }));
    expect(await screen.findByText('Couldn’t copy')).toBeInTheDocument();
  });

  it('renders all-fail fallbacks, network causes, copy details, checks and no retry', async () => {
    const onCopyDetails = vi.fn<(text: string) => Promise<boolean>>().mockResolvedValue(true);
    const renderCheckConnection = vi.fn<(id: string, name: string) => ReactNode>((id, name) => (
      <span>{`check ${id} ${name}`}</span>
    ));
    const { unmount } = renderPage({
      data: pageData([
        {
          id: 'latest',
          title: 'Latest',
          status: 'error',
          error: { kind: 'offline', message: 'Offline.' },
        },
        {
          id: 'trending',
          title: 'Trending',
          status: 'error',
          error: { kind: 'offline', message: 'Different.' },
        },
      ]),
      onCopyDetails,
      renderCheckConnection,
    });
    const error = screen.getByTestId('discover-all-sections-error');
    expect(error).toHaveTextContent('Every section from this shop failed to load. Try again.');
    expect(within(error).getByText('check p Provider')).toBeInTheDocument();
    expect(within(error).queryByRole('button', { name: 'Retry' })).toBeNull();
    unmount();

    renderPage({
      data: pageData([
        {
          id: 'latest',
          title: 'Latest',
          status: 'error',
          error: {
            kind: 'provider-unavailable',
            message: 'Same failure.',
            networkCause: 'server',
            details: 'Cause: server error',
          },
        },
        {
          id: 'trending',
          title: 'Trending',
          status: 'error',
          error: {
            kind: 'provider-unavailable',
            message: 'Same failure.',
            networkCause: 'server',
            details: 'Cause: server error',
          },
        },
      ]),
      onCopyDetails,
    });
    const netError = screen.getByTestId('discover-all-sections-error');
    expect(netError).toHaveTextContent('Same failure. · Network: server');
    fireEvent.click(within(netError).getByRole('button', { name: 'Copy details' }));
    expect(await screen.findByText('Copied')).toBeInTheDocument();
  });

  it('renders expanded copy/check details, loading and empty states and load-more checks', async () => {
    const onCopyDetails = vi.fn<(text: string) => Promise<boolean>>().mockResolvedValue(true);
    const renderCheckConnection = vi.fn<(id: string, name: string) => ReactNode>((id) => (
      <span key={id}>check {id}</span>
    ));
    const { unmount } = renderPage({
      expandedSection: { providerId: 'p', sectionId: 'latest' },
      expandedSectionState: {
        title: 'Latest',
        results: [],
        isLoading: false,
        isFetchingNextPage: false,
        hasNextPage: false,
        error: {
          kind: 'provider-unavailable',
          message: undefined as never,
          details: 'expanded details',
        },
      },
      onRetryExpandedSection: () => {},
      onCopyDetails,
      renderCheckConnection,
    });
    expect(
      screen.getByText('This section could not load. Try again in a moment.'),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Copy details' }));
    expect(await screen.findByText('Copied')).toBeInTheDocument();
    expect(screen.getByText('check p')).toBeInTheDocument();
    unmount();

    const { unmount: unmount2, rerender } = renderPage({
      expandedSection: { providerId: 'p', sectionId: 'latest' },
      expandedSectionState: {
        title: 'Latest',
        results: [],
        isLoading: true,
        isFetchingNextPage: false,
        hasNextPage: false,
      },
    });
    expect(document.querySelector('[data-testid="discover-spotlight"]')).toBeNull();
    rerender(
      <DiscoverPage
        data={pageData([{ id: 'latest', title: 'Latest', status: 'ok' }])}
        selectedProviderId="p"
        expandedSection={{ providerId: 'p', sectionId: 'latest' }}
        expandedSectionState={{
          title: 'Latest',
          results: [],
          isLoading: false,
          isFetchingNextPage: false,
          hasNextPage: false,
        }}
        isLoading={false}
        onSelectProvider={() => {}}
        onOpenManga={() => {}}
        onSeeAllSection={() => {}}
        onBackFromSection={() => {}}
      />,
    );
    expect(screen.queryByTestId('discover-section-load-more-error')).toBeNull();
    unmount2();

    renderPage({
      expandedSection: { providerId: 'p', sectionId: 'latest' },
      expandedSectionState: {
        title: 'Latest',
        results: [MANGA],
        isLoading: false,
        isFetchingNextPage: true,
        hasNextPage: true,
        nextPageError: { kind: 'provider-unavailable', message: 'Next failed' },
      },
      onRetryExpandedSection: () => {},
      renderCheckConnection,
    });
    const loadMore = screen.getByTestId('discover-section-load-more-error');
    expect(within(loadMore).getByText('check p')).toBeInTheDocument();
  });

  it('renders settings failure without retry, hint without action, and switches the source', () => {
    const onSelectProvider = vi.fn<(id: string) => void>();
    const { unmount } = renderPage({
      settingsFailure: {
        kind: 'settings',
        title: 'Settings could not be read',
        message: 'Safe content only.',
      },
    });
    const settings = screen.getByTestId('discover-settings-error');
    expect(settings).toHaveTextContent('Safe content only.');
    expect(within(settings).queryByRole('button', { name: 'Retry' })).toBeNull();
    unmount();

    const { unmount: unmount2 } = renderPage({
      data: { providers: [] },
      selectedProviderId: null,
      showProviderHint: true,
    });
    expect(screen.queryByRole('button', { name: 'Open the store' })).toBeNull();
    unmount2();

    renderPage({
      data: {
        providers: [
          ...pageData([{ id: 'latest', title: 'Latest', status: 'ok', results: [MANGA] }])
            .providers,
          {
            providerId: 'p2',
            providerName: 'Provider Two',
            sections: [
              {
                id: 'latest',
                title: 'Latest',
                capability: 'discovery.latest',
                results: [],
                status: 'ok',
              },
            ],
          },
        ],
      },
      onSelectProvider,
    });
    fireEvent.click(screen.getByRole('button', { name: 'Shop: Provider' }));
    fireEvent.click(screen.getByRole('button', { name: 'Provider Two' }));
    expect(onSelectProvider).toHaveBeenCalledWith('p2');
  });

  it('Given offline with a loading section, Then one polite note names the need and offers the Library, without an alert', () => {
    const onOpenLibrary = vi.fn<() => void>();
    renderPage({
      offline: true,
      onOpenLibrary,
      data: pageData([
        { id: 'trending', title: 'Trending', status: 'ok', results: [MANGA] },
        { id: 'latest', title: 'Latest', status: 'loading', results: [] },
      ]),
    });
    const note = screen.getByTestId('discover-offline-note');
    expect(screen.getByRole('status', { name: '' })).toBe(note);
    expect(note).toHaveTextContent('Discover needs a connection');
    // Cached content stays visible next to the note.
    expect(screen.getByTestId('discover-section-trending')).toBeInTheDocument();
    fireEvent.click(within(note).getByRole('button', { name: 'Open library' }));
    expect(onOpenLibrary).toHaveBeenCalledTimes(1);
    expect(screen.getAllByTestId('discover-offline-note')).toHaveLength(1);
  });

  it('Given offline and every section failed, Then the offline note replaces the page-level error', () => {
    renderPage({
      offline: true,
      data: pageData([
        { id: 'trending', title: 'Trending', status: 'error', results: [] },
        { id: 'latest', title: 'Latest', status: 'error', results: [] },
      ]),
    });
    expect(screen.getByTestId('discover-offline-note')).toBeInTheDocument();
    expect(screen.queryByTestId('discover-all-sections-error')).toBeNull();
    expect(screen.queryByTestId('discover-section-latest-error')).toBeNull();
  });

  it('Given online and every section failed, Then exactly one page-level ErrorState shows in a crafted status scene with Check connection', () => {
    renderPage({
      data: pageData([
        { id: 'trending', title: 'Trending', status: 'error', results: [] },
        { id: 'latest', title: 'Latest', status: 'error', results: [] },
      ]),
      renderCheckConnection: (_id, name) => <button type="button">Check {name}</button>,
    });
    const wrapper = screen.getByTestId('discover-all-sections-error');
    const statusPage = wrapper.querySelector('[data-slot="status-page"]');
    expect(statusPage).not.toBeNull();
    expect(statusPage).toHaveAttribute('role', 'alert');
    expect(within(wrapper).getByRole('button', { name: 'Check Provider' })).toBeInTheDocument();
    expect(screen.queryByTestId('discover-section-latest-error')).toBeNull();
    expect(screen.queryByTestId('discover-offline-note')).toBeNull();
  });

  it('Given Most read chart items, Then each item exposes a working library heart button', () => {
    const onResultAction = vi.fn<(manga: MangaIdentity, action: string) => void>();
    const title: MangaIdentity = {
      ...MANGA,
      id: toMangaId('most-read-1'),
      canonicalTitle: 'Top Chart Title',
    };
    renderPage({
      onResultAction,
      data: pageData([{ id: 'popular', title: 'Popular', status: 'ok', results: [title] }]),
    });
    const chart = screen.getByRole('list', { name: 'Most read' });
    const heart = within(chart).getByRole('button', { name: 'Save to library: Top Chart Title' });
    fireEvent.click(heart);
    expect(onResultAction).toHaveBeenCalledWith(title, 'add-to-library');
  });
});

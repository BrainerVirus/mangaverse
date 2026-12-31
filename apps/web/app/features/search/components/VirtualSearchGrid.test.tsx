/**
 * @vitest-environment jsdom
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import type React from 'react';
import type * as DesignSystem from '@app/design-system';
import type {
  MangaId,
  MangaIdentity,
  ProviderId,
  ProviderMappingId,
  ProviderMangaId,
} from '@app/shared';
import { VirtualSearchGrid } from './VirtualSearchGrid.js';

vi.mock('@app/design-system', async (importOriginal) => {
  const actual = await importOriginal<typeof DesignSystem>();
  return {
    ...actual,
    BROWSE_GRID_CLASSES: 'grid gap-4 cover-grid-browse',
    getBrowseGridColumnCount: (width: number, tabletOrDesktop: boolean) => {
      const minCoverWidth = tabletOrDesktop ? 168 : 148;
      return Math.max(1, Math.min(8, Math.floor((width + 16) / (minCoverWidth + 16))));
    },
    cn: (...classes: Array<string | false | null | undefined>) => classes.filter(Boolean).join(' '),
    // The real hook: roving tests exercise actual tab-stop and activation behaviour.
    useRovingGrid: actual.useRovingGrid,
    notify: {
      success: vi.fn<(...args: unknown[]) => void>(),
      failure: vi.fn<(...args: unknown[]) => void>(),
      message: vi.fn<(...args: unknown[]) => void>(),
    },
    Card: ({ children, className }: { children?: React.ReactNode; className?: string }) => (
      <div className={className}>{children}</div>
    ),
    Button: ({ children, ...props }: React.ButtonHTMLAttributes<HTMLButtonElement>) => (
      <button {...props}>{children}</button>
    ),
    Badge: ({ children }: { children?: React.ReactNode }) => <span>{children}</span>,
    Progress: () => null,
    ActionMenu: () => null,
  };
});
vi.mock('@/providers/local-db-provider.js', () => ({
  useLocalDb: () => null,
  useLocalDbStatus: () => 'idle',
}));
vi.mock('@/queries/library-mutation-options.js', () => ({
  createAddToLibraryMutationOptions: vi.fn<(...args: unknown[]) => unknown>(),
}));
vi.mock('./ResultCard.js', () => ({
  ResultCard: ({
    manga,
    onOpen,
    sourceLabel,
    pressButtonProps,
  }: {
    manga: { canonicalTitle: string };
    onOpen: () => void;
    sourceLabel?: string;
    pressButtonProps?: {
      tabIndex?: number;
      'data-roving-index'?: number;
      onFocus?: () => void;
      onKeyDown?: (event: React.KeyboardEvent<HTMLElement>) => void;
    };
  }) => (
    <>
      <button
        type="button"
        onClick={onOpen}
        {...(pressButtonProps?.tabIndex !== undefined
          ? { tabIndex: pressButtonProps.tabIndex }
          : {})}
        {...(pressButtonProps?.['data-roving-index'] !== undefined
          ? { 'data-roving-index': pressButtonProps['data-roving-index'] }
          : {})}
        {...(pressButtonProps?.onFocus !== undefined ? { onFocus: pressButtonProps.onFocus } : {})}
        {...(pressButtonProps?.onKeyDown !== undefined
          ? { onKeyDown: pressButtonProps.onKeyDown }
          : {})}
      >
        {manga.canonicalTitle}
      </button>
      {sourceLabel !== undefined ? <p>{sourceLabel}</p> : null}
    </>
  ),
}));

const createManga = (id: string, title: string): MangaIdentity => ({
  id: id as MangaId,
  canonicalTitle: title,
  alternativeTitles: [],
  authors: [],
  artists: [],
  tags: [],
  status: 'ongoing',
  contentRating: 'safe',
  providerMappings: [
    {
      id: `map-${id}` as ProviderMappingId,
      providerId: 'test-provider' as ProviderId,
      providerMangaId: `external-${id}` as ProviderMangaId,
      providerUrl: 'https://example.com',
    },
  ],
  defaultProviderMappingId: `map-${id}` as ProviderMappingId,
  merged: false,
});

const VIEWPORT_HEIGHT = 240;
const ROW_HEIGHT = 240;
/** One visible row, one partly visible row, and the virtualizer's overscan of 3 either side. */
const MAX_WINDOW_ROWS = 8;
/** The default fixture screen class is desktop; 1200px content yields six 168px tracks. */
const COLUMNS = 6;

const createResults = (count: number): MangaIdentity[] =>
  Array.from({ length: count }, (_, index) => createManga(String(index + 1), `Title ${index + 1}`));

const mountedTitles = () =>
  screen.queryAllByRole('button', { name: /^Title \d+$/ }).map((card) => card.textContent);

describe('VirtualSearchGrid', () => {
  beforeEach(() => {
    // jsdom has no layout: give the real virtualizer a viewport and measured rows.
    // The core measures the scroll element's viewport through `clientHeight` and each
    // virtualized row through `offsetHeight`, so both need the jsdom layout stand-in.
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(function (
      this: HTMLElement,
    ) {
      return this.dataset['index'] === undefined ? VIEWPORT_HEIGHT : ROW_HEIGHT;
    });
    vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockImplementation(function (
      this: HTMLElement,
    ) {
      return this.dataset['index'] === undefined ? VIEWPORT_HEIGHT : ROW_HEIGHT;
    });
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('Given 120 results and an unmeasured container, Then the first commit mounts at most 48 cards', () => {
    let firstCommitCards: number | undefined;
    let firstCommitGrid: HTMLElement | undefined;

    render(
      <div style={{ width: 1200, height: VIEWPORT_HEIGHT, overflow: 'auto' }}>
        <VirtualSearchGrid
          results={createResults(120)}
          onOpenManga={vi.fn<(mangaId: string) => void>()}
        />
        {/* Refs attach in the commit, before the grid's measured state re-renders it. */}
        <span
          ref={(node) => {
            if (node === null) return;
            firstCommitCards ??= mountedTitles().length;
            firstCommitGrid ??= screen.getByTestId('search-results-grid');
          }}
        />
      </div>,
    );

    expect(firstCommitCards).toBe(48);
    // The measuring hooks stay bound to this node; replacing it would strand them on a
    // detached element that reports a width of 0, so the grid would never virtualize.
    expect(screen.getByTestId('search-results-grid')).toBe(firstCommitGrid);
  });

  it('Given 120 measured results, When scrolled to the end, Then every result is reachable inside a bounded window', () => {
    render(
      <div
        data-testid="scroller"
        style={{ width: 1200, height: VIEWPORT_HEIGHT, overflow: 'auto' }}
      >
        <VirtualSearchGrid
          results={createResults(120)}
          onOpenManga={vi.fn<(mangaId: string) => void>()}
        />
      </div>,
    );
    const scroller = screen.getByTestId('scroller');
    // The grid moves up as the parent scrolls, which keeps its scroll margin constant.
    vi.spyOn(screen.getByTestId('search-results-grid'), 'getBoundingClientRect').mockImplementation(
      () => ({ top: -scroller.scrollTop }) as DOMRect,
    );
    const seen = new Set(mountedTitles());

    expect(seen.has('Title 1')).toBe(true);
    expect(seen.has('Title 120')).toBe(false);

    const rowCount = 120 / COLUMNS;
    for (let row = 1; row < rowCount; row += 1) {
      // jsdom's scrollTop setter discards the value.
      Object.defineProperty(scroller, 'scrollTop', {
        configurable: true,
        value: row * (ROW_HEIGHT + 16),
      });
      fireEvent.scroll(scroller);
      const mounted = mountedTitles();
      expect(mounted.length).toBeLessThanOrEqual(MAX_WINDOW_ROWS * COLUMNS);
      for (const title of mounted) seen.add(title);
    }

    expect(seen.size).toBe(120);
    expect(mountedTitles()).toContain('Title 120');
  });

  it('Given a grid below the page header, Then its first row starts at the top of the grid', () => {
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (
      this: HTMLElement,
    ) {
      return { top: this.dataset['testid'] === 'search-results-grid' ? 300 : 0 } as DOMRect;
    });

    render(
      <div style={{ width: 1200, height: VIEWPORT_HEIGHT, overflow: 'auto' }}>
        <VirtualSearchGrid
          results={createResults(120)}
          onOpenManga={vi.fn<(mangaId: string) => void>()}
        />
      </div>,
    );

    const firstRow = screen.getByTestId('search-results-grid').querySelector('[data-index="0"]');
    expect(firstRow).toHaveStyle({ transform: 'translateY(0px)' });
  });

  it('renders a non-virtual fallback grid before layout metrics are ready', () => {
    render(
      <VirtualSearchGrid
        results={[createManga('1', 'Title 1'), createManga('2', 'Title 2')]}
        onOpenManga={vi.fn<(mangaId: string) => void>()}
      />,
    );

    expect(screen.getByRole('region', { name: 'Search results' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Title 1' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Title 2' })).toBeInTheDocument();
  });

  it('Given registered provider names, Then cards show the display name and never the raw id', () => {
    render(
      <VirtualSearchGrid
        results={[createManga('1', 'Title 1')]}
        onOpenManga={vi.fn<(mangaId: string) => void>()}
        sourceLabels={{ 'test-provider': 'Exact Display Name' }}
      />,
    );

    expect(screen.getByText('Exact Display Name')).toBeInTheDocument();
    expect(screen.queryByText('Test Provider')).toBeNull();
    expect(screen.queryByText('test-provider')).toBeNull();
  });

  it('renders static grid inside a scroll container for typical result sizes', () => {
    render(
      <div style={{ width: 1200, height: 240, overflow: 'auto' }}>
        <VirtualSearchGrid
          results={Array.from({ length: 24 }, (_, index) =>
            createManga(String(index + 1), `Title ${index + 1}`),
          )}
          onOpenManga={vi.fn<(mangaId: string) => void>()}
        />
      </div>,
    );

    expect(screen.getByTestId('search-results-grid')).toHaveClass('cover-grid-browse');
    expect(screen.getAllByRole('button', { name: /Title \d+/ }).length).toBe(24);
  });

  it('renders only virtual rows for large result sets once scroll metrics are available', () => {
    render(
      <div style={{ width: 1200, height: 240, overflow: 'auto' }}>
        <VirtualSearchGrid
          results={Array.from({ length: 120 }, (_, index) =>
            createManga(String(index + 1), `Title ${index + 1}`),
          )}
          onOpenManga={vi.fn<(mangaId: string) => void>()}
        />
      </div>,
    );

    const renderedTitles = screen.getAllByRole('button');

    expect(renderedTitles.length).toBeGreaterThan(0);
    expect(renderedTitles.length).toBeLessThan(120);
  });

  it('calls onOpenManga when a visible card is clicked', () => {
    const onOpenManga = vi.fn<(mangaId: string) => void>();

    render(
      <div style={{ width: 1200, height: 600, overflow: 'auto' }}>
        <VirtualSearchGrid results={[createManga('1', 'Title 1')]} onOpenManga={onOpenManga} />
      </div>,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Title 1' }));
    expect(onOpenManga).toHaveBeenCalledWith('1');
  });

  it('Given roving, Then only the first card is a tab stop and every card carries its roving index', () => {
    render(
      <div style={{ width: 1200, height: 600, overflow: 'auto' }}>
        <VirtualSearchGrid
          results={createResults(3)}
          onOpenManga={vi.fn<(mangaId: string) => void>()}
          roving
        />
      </div>,
    );

    const cards = screen.getAllByRole('button', { name: /^Title \d+$/ });
    expect(cards.map((card) => card.getAttribute('data-roving-index'))).toEqual(['0', '1', '2']);
    expect(cards.map((card) => card.tabIndex)).toEqual([0, -1, -1]);
  });

  it('Given roving over 120 results, When a focused card scrolls out of the window, Then its row stays mounted holding the only tab stop', () => {
    render(
      <div
        data-testid="scroller"
        style={{ width: 1200, height: VIEWPORT_HEIGHT, overflow: 'auto' }}
      >
        <VirtualSearchGrid
          results={createResults(120)}
          onOpenManga={vi.fn<(mangaId: string) => void>()}
          roving
        />
      </div>,
    );
    const scroller = screen.getByTestId('scroller');
    vi.spyOn(screen.getByTestId('search-results-grid'), 'getBoundingClientRect').mockImplementation(
      () => ({ top: -scroller.scrollTop }) as DOMRect,
    );

    // Activate a card in the second row (index 7 at six columns), then manually
    // scroll the window to the last row: without a rangeExtractor the active row
    // unmounts, focus drops to the body and the grid loses its only tab stop.
    const active = screen.getByRole('button', { name: 'Title 8' });
    active.focus();
    expect(document.activeElement).toBe(active);

    const rowCount = 120 / COLUMNS;
    Object.defineProperty(scroller, 'scrollTop', {
      configurable: true,
      value: (rowCount - 1) * (ROW_HEIGHT + 16),
    });
    fireEvent.scroll(scroller);

    const stillMounted = screen.getByRole('button', { name: 'Title 8' });
    expect(stillMounted).toBeInTheDocument();
    expect(document.activeElement).toBe(stillMounted);
    const tabStops = screen
      .getAllByRole('button', { name: /^Title \d+$/ })
      .filter((card) => card.tabIndex === 0);
    expect(tabStops.map((card) => card.textContent)).toEqual(['Title 8']);
    // The window itself mounted: the last row is reachable in the same commit.
    expect(screen.getByRole('button', { name: 'Title 120' })).toBeInTheDocument();
  });

  it('Given no roving, Then cards keep their plain tab stops', () => {
    render(
      <div style={{ width: 1200, height: 600, overflow: 'auto' }}>
        <VirtualSearchGrid
          results={createResults(2)}
          onOpenManga={vi.fn<(mangaId: string) => void>()}
        />
      </div>,
    );

    const cards = screen.getAllByRole('button', { name: /^Title \d+$/ });
    expect(cards.map((card) => card.getAttribute('data-roving-index'))).toEqual([null, null]);
    expect(cards.map((card) => card.tabIndex)).toEqual([0, 0]);
  });

  it('Given a virtualized grid whose column count changes, Then rows use fresh estimates instead of retaining stale tall row heights', () => {
    let measuredWidth = 140;
    let measuredRowHeight = 561;
    const resizeCallbacks: ResizeObserverCallback[] = [];
    const originalResizeObserver = globalThis.ResizeObserver;
    class MockResizeObserver {
      constructor(cb: ResizeObserverCallback) {
        resizeCallbacks.push(cb);
      }
      observe() {}
      unobserve() {}
      disconnect() {}
    }
    globalThis.ResizeObserver = MockResizeObserver as unknown as typeof ResizeObserver;
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(() => measuredWidth);
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(function (
      this: HTMLElement,
    ) {
      return this.dataset['index'] === undefined ? 844 : measuredRowHeight;
    });
    vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockImplementation(function (
      this: HTMLElement,
    ) {
      return this.dataset['index'] === undefined ? 844 : measuredRowHeight;
    });

    try {
      render(
        <div data-testid="scroller" style={{ width: 390, height: 844, overflow: 'auto' }}>
          <VirtualSearchGrid
            results={createResults(120)}
            onOpenManga={vi.fn<(mangaId: string) => void>()}
          />
        </div>,
      );

      // Widen from 1 column (140px) to 2 columns (374px) where rows are shorter.
      measuredWidth = 374;
      measuredRowHeight = 275;
      act(() => {
        for (const callback of resizeCallbacks) {
          callback([], {} as ResizeObserver);
        }
      });

      const grid = screen.getByTestId('search-results-grid');
      const totalContainer = grid.firstElementChild as HTMLElement | null;
      expect(totalContainer).not.toBeNull();
      // 60 two-column rows * 275px + 59 gaps (16px on desktop default) = 17444px,
      // never inflated by stale 561px 1-column measurements.
      const totalHeight = Number.parseFloat(totalContainer?.style.height ?? '0');
      expect(totalHeight).toBeLessThan(18_000);
    } finally {
      globalThis.ResizeObserver = originalResizeObserver;
    }
  });

  it('Given a focused card in a roving virtualized grid, When containerWidth resizes and changes estimateRowSize, Then the card keeps its DOM node and focus', () => {
    let measuredWidth = 1200;
    const resizeCallbacks: ResizeObserverCallback[] = [];
    const originalResizeObserver = globalThis.ResizeObserver;
    class MockResizeObserver {
      constructor(cb: ResizeObserverCallback) {
        resizeCallbacks.push(cb);
      }
      observe() {}
      unobserve() {}
      disconnect() {}
    }
    globalThis.ResizeObserver = MockResizeObserver as unknown as typeof ResizeObserver;
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(() => measuredWidth);

    try {
      render(
        <div
          data-testid="scroller"
          style={{ width: 1200, height: VIEWPORT_HEIGHT, overflow: 'auto' }}
        >
          <VirtualSearchGrid
            results={createResults(120)}
            onOpenManga={vi.fn<(mangaId: string) => void>()}
            roving
          />
        </div>,
      );

      const focusedCard = screen.getByRole('button', { name: 'Title 2' });
      focusedCard.focus();
      expect(document.activeElement).toBe(focusedCard);

      // Narrow the container (e.g., opening the 360px Quick Look pane), changing estimateRowSize
      // while keeping Title 2 in row 0.
      measuredWidth = 1040;
      act(() => {
        for (const callback of resizeCallbacks) {
          callback([], {} as ResizeObserver);
        }
      });

      const cardAfterResize = screen.getByRole('button', { name: 'Title 2' });
      expect(cardAfterResize).toBe(focusedCard);
      expect(document.activeElement).toBe(focusedCard);
    } finally {
      globalThis.ResizeObserver = originalResizeObserver;
    }
  });

  it('Given a scrolled container, When results cross 48 items or a second virtualized grid mounts, Then scrollTo is never reset to 0', () => {
    const onOpenManga = vi.fn<(mangaId: string) => void>();
    const scrollTo = vi.fn<(options?: ScrollToOptions | number, y?: number) => void>();
    const { rerender } = render(
      <div
        data-testid="scroller"
        style={{ width: 1200, height: VIEWPORT_HEIGHT, overflow: 'auto' }}
      >
        <VirtualSearchGrid results={createResults(24)} onOpenManga={onOpenManga} />
      </div>,
    );

    const scroller = screen.getByTestId('scroller');
    Object.defineProperty(scroller, 'scrollTop', { configurable: true, value: 1800 });
    scroller.scrollTo = scrollTo as never;

    // 1. First grid crosses 48 items while already scrolled to 1800px.
    rerender(
      <div
        data-testid="scroller"
        style={{ width: 1200, height: VIEWPORT_HEIGHT, overflow: 'auto' }}
      >
        <VirtualSearchGrid results={createResults(60)} onOpenManga={onOpenManga} />
      </div>,
    );

    // 2. A secondary virtualized grid ("More from shop") mounts while scrolled to 1800px.
    rerender(
      <div
        data-testid="scroller"
        style={{ width: 1200, height: VIEWPORT_HEIGHT, overflow: 'auto' }}
      >
        <VirtualSearchGrid results={createResults(60)} onOpenManga={onOpenManga} />
        <VirtualSearchGrid results={createResults(60)} onOpenManga={onOpenManga} />
      </div>,
    );

    for (const [arg] of scrollTo.mock.calls) {
      const top = typeof arg === 'number' ? arg : arg?.top;
      expect(top).not.toBe(0);
    }
  });
});

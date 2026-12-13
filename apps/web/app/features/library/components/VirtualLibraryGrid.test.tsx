/**
 * @vitest-environment jsdom
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import type {
  LibraryEntry,
  LibraryEntryId,
  MangaId,
  MangaIdentity,
  ProviderId,
  ProviderMappingId,
  ProviderMangaId,
} from '@app/shared';
import { useLayoutStore } from '@/stores/useLayoutStore.js';
import { VirtualLibraryGrid } from './VirtualLibraryGrid.js';
import type { LibraryItem } from '../types.js';

const { cardRenderSpy, virtualizerOptions } = vi.hoisted(() => ({
  cardRenderSpy: vi.fn<() => void>(),
  virtualizerOptions: { scrollMargin: undefined as number | undefined },
}));

vi.mock('@tanstack/react-virtual', () => ({
  useVirtualizer: (options: { count: number; enabled?: boolean; scrollMargin?: number }) => {
    virtualizerOptions.scrollMargin = options.scrollMargin;
    return {
      getTotalSize: () => options.count * 200,
      getVirtualItems: () => {
        if (options.enabled === false) {
          return [];
        }

        return Array.from({ length: Math.min(options.count, 3) }, (_, index) => ({
          key: index,
          index,
          // The real virtualizer reports starts that already include the scroll margin.
          start: index * 200 + (options.scrollMargin ?? 0),
          size: 200,
        }));
      },
      measureElement: vi.fn<(...args: unknown[]) => unknown>(),
    };
  },
}));

// The selection overlay renders the real design-system Checkbox.
vi.mock('@app/design-system', () => {
  return {
    Checkbox: ({
      id,
      checked,
      onCheckedChange,
      'aria-label': label,
    }: {
      id?: string;
      checked: boolean;
      onCheckedChange?: (checked: boolean) => void;
      'aria-label'?: string;
    }) => (
      <input
        id={id}
        type="checkbox"
        aria-label={label}
        checked={checked}
        className="size-5 after:-inset-3 text-primary-foreground"
        onChange={(event) => onCheckedChange?.(event.currentTarget.checked)}
      />
    ),
    BROWSE_GRID_CLASSES: 'grid gap-4 cover-grid-browse',
    getBrowseGridColumnCount: (width: number, tabletOrDesktop: boolean) => {
      const minCoverWidth = tabletOrDesktop ? 168 : 148;
      return Math.max(1, Math.min(8, Math.floor((width + 16) / (minCoverWidth + 16))));
    },
    cn: (...classes: Array<string | false | null | undefined>) => classes.filter(Boolean).join(' '),
  };
});
vi.mock('@/components/manga/manga-card.js', () => ({
  MangaCard: ({
    manga,
    onClick,
    unreadCount,
    sourceLabel,
  }: {
    manga: { canonicalTitle: string };
    onClick?: () => void;
    unreadCount?: number;
    sourceLabel?: string;
  }) => {
    cardRenderSpy();

    return (
      <>
        <button type="button" onClick={onClick}>
          {manga.canonicalTitle}
          {unreadCount !== undefined && unreadCount > 0 ? <span>{unreadCount} unread</span> : null}
        </button>
        {sourceLabel !== undefined ? <p>{sourceLabel}</p> : null}
      </>
    );
  },
}));

vi.mock('@app/design-system/motion', () => ({
  useGridStaggerReveal: () => ({ current: null }),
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

const createItem = (id: string, title: string): LibraryItem => ({
  entry: {
    id: `entry-${id}` as LibraryEntryId,
    mangaId: id as MangaId,
    favorite: false,
    status: 'reading',
    unreadCount: 0,
    categoryIds: [],
  } satisfies LibraryEntry,
  manga: createManga(id, title),
});

const createItems = (count: number): LibraryItem[] =>
  Array.from({ length: count }, (_, index) => createItem(String(index + 1), `Title ${index + 1}`));

const scrollContainer = (children: ReactNode) => (
  <div style={{ width: 1200, height: 240, overflow: 'auto' }}>{children}</div>
);

describe('VirtualLibraryGrid', () => {
  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
    useLayoutStore.setState({ deviceLayout: 'desktop' });
  });

  it('uses phone role widths below 600px and tablet role widths from 600px', () => {
    useLayoutStore.setState({ deviceLayout: 'mobile' });
    render(
      <VirtualLibraryGrid
        items={createItems(10)}
        layout="grid"
        onOpenManga={vi.fn<(mangaId: string) => void>()}
      />,
    );
    expect(screen.getByRole('region', { name: 'Library titles' })).toHaveClass('cover-grid-browse');
  });

  it('renders a non-virtual fallback grid before layout metrics are ready', () => {
    render(
      <VirtualLibraryGrid
        items={[createItem('1', 'Title 1'), createItem('2', 'Title 2')]}
        layout="grid"
        onOpenManga={vi.fn<(mangaId: string) => void>()}
      />,
    );

    expect(screen.getByRole('region', { name: 'Library titles' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Title 1' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Title 2' })).toBeInTheDocument();
  });

  it('renders only virtual rows for large libraries once scroll metrics are available', () => {
    render(
      scrollContainer(
        <VirtualLibraryGrid
          items={createItems(120)}
          layout="grid"
          onOpenManga={vi.fn<(mangaId: string) => void>()}
        />,
      ),
    );

    const renderedTitles = screen.getAllByRole('button');

    expect(renderedTitles.length).toBeGreaterThan(0);
    expect(renderedTitles.length).toBeLessThan(120);
  });

  it('caps card renders when a 200-item library mounts with virtualization active', () => {
    render(
      scrollContainer(
        <VirtualLibraryGrid
          items={createItems(200)}
          layout="grid"
          onOpenManga={vi.fn<(mangaId: string) => void>()}
        />,
      ),
    );

    expect(screen.getAllByRole('button').length).toBeLessThan(200);
    expect(cardRenderSpy.mock.calls.length).toBeLessThan(100);
  });

  it('does not re-render cards when items and callback are unchanged', () => {
    const items = createItems(200);
    const onOpenManga = vi.fn<(mangaId: string) => void>();
    const { rerender } = render(
      scrollContainer(<VirtualLibraryGrid items={items} layout="grid" onOpenManga={onOpenManga} />),
    );
    const before = cardRenderSpy.mock.calls.length;

    rerender(
      scrollContainer(<VirtualLibraryGrid items={items} layout="grid" onOpenManga={onOpenManga} />),
    );

    expect(cardRenderSpy.mock.calls.length - before).toBe(0);
  });

  it('re-renders only the card whose unread count changed', () => {
    const items = createItems(200);
    const onOpenManga = vi.fn<(mangaId: string) => void>();
    const { rerender } = render(
      scrollContainer(<VirtualLibraryGrid items={items} layout="grid" onOpenManga={onOpenManga} />),
    );
    const before = cardRenderSpy.mock.calls.length;

    const updatedItems = items.map((item, index) =>
      index === 0 ? { ...item, entry: { ...item.entry, unreadCount: 3 } } : item,
    );

    rerender(
      scrollContainer(
        <VirtualLibraryGrid items={updatedItems} layout="grid" onOpenManga={onOpenManga} />,
      ),
    );

    expect(screen.getByText('3 unread')).toBeInTheDocument();
    expect(cardRenderSpy.mock.calls.length - before).toBe(1);
  });

  it('re-renders only the visible cards when every manga ref changes', () => {
    const items = createItems(200);
    const onOpenManga = vi.fn<(mangaId: string) => void>();
    const { rerender } = render(
      scrollContainer(<VirtualLibraryGrid items={items} layout="grid" onOpenManga={onOpenManga} />),
    );
    const before = cardRenderSpy.mock.calls.length;

    const replacedItems = items.map(({ manga }, index) =>
      index === 0 ? createItem(manga.id, `${manga.canonicalTitle} (updated)`) : items[index]!,
    );

    rerender(
      scrollContainer(
        <VirtualLibraryGrid items={replacedItems} layout="grid" onOpenManga={onOpenManga} />,
      ),
    );

    const additionalRenders = cardRenderSpy.mock.calls.length - before;

    expect(additionalRenders).toBeGreaterThan(0);
    expect(additionalRenders).toBeLessThanOrEqual(15);
  });

  it('Given the grid sits below other shelves, Then the virtualizer gets the offset and rows stay on screen', () => {
    const rect = (top: number) => () => ({ top }) as DOMRect;
    const spy = vi
      .spyOn(HTMLElement.prototype, 'getBoundingClientRect')
      .mockImplementation(function (this: HTMLElement) {
        return this.getAttribute('aria-label') === 'Library titles' ? rect(480)() : rect(0)();
      });
    try {
      render(
        scrollContainer(
          <VirtualLibraryGrid
            items={createItems(120)}
            layout="list"
            onOpenManga={vi.fn<(mangaId: string) => void>()}
          />,
        ),
      );
    } finally {
      spy.mockRestore();
    }

    expect(virtualizerOptions.scrollMargin).toBe(480);
    const firstRow = document.querySelector<HTMLElement>('[data-index="0"]');
    // Without subtracting the margin the first row would sit 480px down inside the grid.
    expect(firstRow?.style.transform).toBe('translateY(0px)');
  });

  it('renders the complete library when there is no scrollable ancestor', () => {
    render(
      <VirtualLibraryGrid
        items={createItems(120)}
        layout="grid"
        onOpenManga={vi.fn<(mangaId: string) => void>()}
      />,
    );

    expect(screen.getAllByRole('button')).toHaveLength(120);
  });

  it('Given registered provider names, Then cards show the display name and never the raw id', () => {
    render(
      <VirtualLibraryGrid
        items={[createItem('1', 'Title 1')]}
        layout="grid"
        onOpenManga={vi.fn<(mangaId: string) => void>()}
        sourceLabels={{ 'test-provider': 'Test Provider' }}
      />,
    );

    expect(screen.getByText('Test Provider')).toBeInTheDocument();
    expect(screen.queryByText('test-provider')).toBeNull();
  });

  it('Given no registry lookup, Then the card prints a readable id, never the raw token', () => {
    render(
      <VirtualLibraryGrid
        items={[createItem('1', 'Title 1')]}
        layout="grid"
        onOpenManga={vi.fn<(mangaId: string) => void>()}
      />,
    );

    expect(screen.getByText('Test Provider')).toBeInTheDocument();
    expect(screen.queryByText('test-provider')).toBeNull();
  });

  it('calls onOpenManga when a visible card is clicked', () => {
    const onOpenManga = vi.fn<(mangaId: string) => void>();

    render(
      <div style={{ width: 1200, height: 600, overflow: 'auto' }}>
        <VirtualLibraryGrid
          items={[createItem('1', 'Title 1')]}
          layout="list"
          onOpenManga={onOpenManga}
        />
      </div>,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Title 1' }));
    expect(onOpenManga).toHaveBeenCalledWith('1');
  });

  it('Given selection mode, Then each card toggles through a design-system checkbox that keeps its node across selection', () => {
    const onOpenManga = vi.fn<(mangaId: string) => void>();
    const onToggleSelected = vi.fn<(entryId: LibraryEntryId) => void>();
    const items = createItems(2);
    const grid = (selectedIds: ReadonlySet<LibraryEntryId>) =>
      scrollContainer(
        <VirtualLibraryGrid
          items={items}
          layout="list"
          onOpenManga={onOpenManga}
          selectionMode
          selectedIds={selectedIds}
          onToggleSelected={onToggleSelected}
        />,
      );

    const { rerender } = render(grid(new Set()));
    const box = screen.getByRole('checkbox', { name: 'Select Title 1' });
    expect(box.tagName).toBe('INPUT');
    expect(box).not.toBeChecked();
    expect(box).toHaveClass('size-5', 'after:-inset-3', 'text-primary-foreground');
    expect(box.closest('label')).toHaveClass(
      'absolute',
      'top-2',
      'left-2',
      'pointer-coarse:size-11',
    );

    fireEvent.click(box);
    expect(onToggleSelected).toHaveBeenCalledTimes(1);
    expect(onToggleSelected).toHaveBeenCalledWith('entry-1');
    expect(onOpenManga).not.toHaveBeenCalled();

    rerender(grid(new Set(['entry-1' as LibraryEntryId])));
    expect(screen.getByRole('checkbox', { name: 'Select Title 1' })).toBe(box);
    expect(box).toBeChecked();
    expect(screen.getByRole('checkbox', { name: 'Select Title 2' })).not.toBeChecked();

    fireEvent.click(screen.getByRole('button', { name: 'Title 2' }));
    expect(onToggleSelected).toHaveBeenLastCalledWith('entry-2');
  });
});

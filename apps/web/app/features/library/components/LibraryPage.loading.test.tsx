/**
 * @vitest-environment jsdom
 */
import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import {
  toLibraryEntryId,
  toMangaId,
  toProviderMappingId,
  type LibraryEntry,
  type MangaIdentity,
} from '@app/shared';
import { LibraryPage, type LibraryPageProps } from './LibraryPage.js';
import { DEFAULT_LIBRARY_VIEW_STATE } from '../view-state.js';
import type { LibraryItem } from '../types.js';

const updates = {
  status: 'idle',
  report: undefined,
  onCheck: vi.fn<() => void>(),
  onCancel: vi.fn<() => void>(),
  onRetry: vi.fn<(entryIds: readonly string[]) => void>(),
  onClearReport: vi.fn<() => void>(),
} as const satisfies NonNullable<LibraryPageProps['updates']>;

function item(id: string, title: string): LibraryItem {
  const manga: MangaIdentity = {
    id: toMangaId(id),
    canonicalTitle: title,
    alternativeTitles: [],
    authors: [],
    artists: [],
    tags: [],
    status: 'ongoing',
    contentRating: 'safe',
    providerMappings: [],
    defaultProviderMappingId: toProviderMappingId(`map-${id}`),
    merged: false,
  };
  const entry: LibraryEntry = {
    id: toLibraryEntryId(`entry-${id}`),
    mangaId: toMangaId(id),
    favorite: false,
    categoryIds: [],
    status: 'reading',
    unreadCount: 0,
  };
  return { entry, manga };
}

function renderLibrary(overrides: Partial<LibraryPageProps> = {}) {
  return render(
    <LibraryPage
      data={undefined}
      isLoading
      isError={false}
      viewState={DEFAULT_LIBRARY_VIEW_STATE}
      onViewStateChange={() => {}}
      onOpenManga={() => {}}
      updates={updates}
      {...overrides}
    />,
  );
}

describe('LibraryPage while the library loads', () => {
  it('keeps the title, Search and Filters on screen and names no shelf before it is known', () => {
    renderLibrary();

    expect(screen.getByRole('heading', { level: 1, name: 'Library' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Search library' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^Filters/ })).toBeInTheDocument();
    expect(screen.queryAllByRole('heading', { level: 2 })).toEqual([]);
  });

  it('never shows an empty-library message before the rows have loaded', () => {
    renderLibrary();

    expect(screen.queryByText('Browse providers')).not.toBeInTheDocument();
    expect(screen.queryByText('Clear filters')).not.toBeInTheDocument();
  });

  it('marks only the rows as a placeholder region, with two full rows of 2:3 posters', () => {
    const { container } = renderLibrary();

    const region = container.querySelector('[data-library-loading]');
    expect(region).toHaveAttribute('aria-busy', 'true');
    const covers = region?.querySelectorAll('[data-manga-card-skeleton]') ?? [];
    // Two rows at the widest window's 14 columns; CSS hides what a narrower one has no room for.
    expect(covers).toHaveLength(28);
    // The loaded poster has nothing under it, so a caption line here would shift the page.
    expect(region?.querySelector('.mt-1')).toBeNull();
  });

  it('lays the placeholder out in the loaded grid’s own columns', () => {
    const { container } = renderLibrary();
    const cover = container.querySelector('[data-manga-card-skeleton]');
    expect(cover?.closest('.cover-grid-wall')).not.toBeNull();
  });

  it('keeps the grid placeholder in step with the chosen layout', () => {
    const { container } = renderLibrary({
      viewState: { ...DEFAULT_LIBRARY_VIEW_STATE, layout: 'list' },
    });

    const region = container.querySelector('[data-library-loading]');
    expect(region?.querySelector('[data-manga-card-skeleton]')).toBeNull();
    // A list row is the card's own box (gap-4, p-3) with its status line beneath.
    // Six, so a wide window's two or three columns end level.
    expect(region?.querySelectorAll('.gap-4.p-3')).toHaveLength(6);
  });

  it('holds the rows back until the shelves load too, so nothing is pushed down afterwards', () => {
    const data = {
      items: [item('a', 'Alpha'), item('b', 'Beta')],
      total: 2,
      categories: [],
      viewState: DEFAULT_LIBRARY_VIEW_STATE,
    };
    const { container, rerender } = renderLibrary({
      data,
      isLoading: false,
      isOverviewLoading: true,
    });

    expect(container.querySelector('[data-library-loading]')).not.toBeNull();
    expect(screen.queryByRole('region', { name: 'Library titles' })).not.toBeInTheDocument();

    rerender(
      <LibraryPage
        data={data}
        isLoading={false}
        isError={false}
        isOverviewLoading={false}
        overview={{ continueReading: [], recentlyUpdated: [] }}
        viewState={DEFAULT_LIBRARY_VIEW_STATE}
        onViewStateChange={() => {}}
        onOpenManga={() => {}}
        updates={updates}
      />,
    );

    expect(container.querySelector('[data-library-loading]')).toBeNull();
    expect(screen.getByRole('region', { name: 'Library titles' })).toBeInTheDocument();
  });
});

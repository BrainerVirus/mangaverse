/**
 * @vitest-environment jsdom
 */
import { describe, expect, it, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ChapterId, LibraryEntry, LibraryEntryId, MangaId, MangaIdentity } from '@app/shared';
import {
  toCategoryId,
  toChapterId,
  toLibraryEntryId,
  toMangaId,
  toProviderId,
  toProviderMappingId,
} from '@app/shared';
import { LibraryPage } from './LibraryPage.js';
import { DEFAULT_LIBRARY_VIEW_STATE } from '../view-state.js';
import type { LibraryMigrationSelection } from '../migration-selection.js';
import type { LibraryItem } from '../types.js';
import type { LibraryOverviewItem } from '../fetch-library-overview.js';
import type { LibraryUpdateReport } from '../update-queue.js';

function createItem(
  id: string,
  title: string,
  entryOverrides: Partial<LibraryEntry> = {},
): LibraryItem {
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
    ...entryOverrides,
  };
  return { entry, manga };
}

function overviewItem(
  item: LibraryItem,
  overrides: Partial<LibraryOverviewItem> = {},
): LibraryOverviewItem {
  return {
    item,
    chapterCount: 2,
    unreadCount: 0,
    latestChapter: {
      id: toChapterId('ch-2'),
      providerMappingId: toProviderMappingId('map-one'),
      title: 'Chapter 2',
      index: 2,
    },
    ...overrides,
  };
}

function failedReport(entryId: string): LibraryUpdateReport {
  return {
    status: 'done',
    startedAt: '2026-01-01T00:00:00.000Z',
    finishedAt: '2026-01-01T00:00:01.000Z',
    items: [
      {
        entryId: toLibraryEntryId(entryId),
        mangaId: toMangaId('manga-one'),
        title: 'Title 1',
        providerId: toProviderId('prov-a'),
        status: 'failed',
        newChapterCount: 0,
        updatedChapterCount: 0,
        unreadCount: 0,
        reason: 'Feed unavailable',
      },
      {
        entryId: toLibraryEntryId('entry-other'),
        mangaId: toMangaId('manga-other'),
        title: 'Other',
        providerId: toProviderId('prov-a'),
        status: 'done',
        newChapterCount: 2,
        updatedChapterCount: 0,
        unreadCount: 2,
      },
    ],
  };
}

if (typeof Element.prototype.scrollIntoView !== 'function') {
  Element.prototype.scrollIntoView = () => {};
}

/** Selection, Updates and Activity live at the end of the filter sheet. */
async function pressInFilters(user: ReturnType<typeof userEvent.setup>, name: string) {
  await user.click(screen.getByRole('button', { name: /^Filters/ }));
  await user.click(await screen.findByRole('button', { name }));
}

describe('LibraryPage', () => {
  it('fills the shell main instead of rendering a second main landmark', () => {
    const { container } = render(
      <LibraryPage
        data={{ items: [], total: 0, categories: [], viewState: DEFAULT_LIBRARY_VIEW_STATE }}
        isLoading={false}
        isError={false}
        viewState={DEFAULT_LIBRARY_VIEW_STATE}
        onViewStateChange={() => {}}
        onOpenManga={() => {}}
      />,
    );

    expect(container.querySelector('main')).toBeNull();
    expect(screen.getByRole('region', { name: 'Library' })).toBeInTheDocument();
  });

  it('Given the Activity action callback, When it is clicked, Then it opens Library → Activity', async () => {
    const user = userEvent.setup();
    const onOpenActivity = vi.fn<() => void>();
    render(
      <LibraryPage
        data={{
          items: [createItem('one', 'Title 1')],
          total: 1,
          categories: [],
          viewState: DEFAULT_LIBRARY_VIEW_STATE,
        }}
        isLoading={false}
        isError={false}
        viewState={DEFAULT_LIBRARY_VIEW_STATE}
        onViewStateChange={() => {}}
        onOpenManga={() => {}}
        onOpenActivity={onOpenActivity}
      />,
    );

    await pressInFilters(user, 'Activity');
    expect(onOpenActivity).toHaveBeenCalledTimes(1);
  });

  it('Given the History action callback, When it is clicked, Then it opens Library → History', async () => {
    const user = userEvent.setup();
    const onOpenHistory = vi.fn<() => void>();
    render(
      <LibraryPage
        data={{
          items: [createItem('one', 'Title 1')],
          total: 1,
          categories: [],
          viewState: DEFAULT_LIBRARY_VIEW_STATE,
        }}
        isLoading={false}
        isError={false}
        viewState={DEFAULT_LIBRARY_VIEW_STATE}
        onViewStateChange={() => {}}
        onOpenManga={() => {}}
        onOpenHistory={onOpenHistory}
      />,
    );

    await pressInFilters(user, 'History');
    expect(onOpenHistory).toHaveBeenCalledTimes(1);
  });

  it('Given the Updates action callback, When it is clicked, Then it opens Library → Updates', async () => {
    const user = userEvent.setup();
    const onOpenUpdates = vi.fn<() => void>();
    render(
      <LibraryPage
        data={{
          items: [createItem('one', 'Title 1')],
          total: 1,
          categories: [],
          viewState: DEFAULT_LIBRARY_VIEW_STATE,
        }}
        isLoading={false}
        isError={false}
        viewState={DEFAULT_LIBRARY_VIEW_STATE}
        onViewStateChange={() => {}}
        onOpenManga={() => {}}
        onOpenUpdates={onOpenUpdates}
      />,
    );

    await pressInFilters(user, 'Updates');
    expect(onOpenUpdates).toHaveBeenCalledTimes(1);
  });

  it('Given an empty library with no filters, Then only the empty state shows, with no toolbar', () => {
    render(
      <LibraryPage
        data={{ items: [], total: 0, categories: [], viewState: DEFAULT_LIBRARY_VIEW_STATE }}
        isLoading={false}
        isError={false}
        viewState={DEFAULT_LIBRARY_VIEW_STATE}
        onViewStateChange={() => {}}
        onOpenManga={() => {}}
      />,
    );

    expect(screen.getByRole('heading', { name: 'Library' })).toBeInTheDocument();
    expect(screen.queryByLabelText('Search library')).toBeNull();
    expect(screen.queryByRole('button', { name: /^Filters/ })).toBeNull();
    expect(screen.queryByRole('radiogroup', { name: 'Library layout' })).toBeNull();
  });

  it('Given an empty result with filters active, Then the toolbar stays so they can be cleared', () => {
    const viewState = { ...DEFAULT_LIBRARY_VIEW_STATE, filter: { favoritesOnly: true } };
    render(
      <LibraryPage
        data={{ items: [], total: 0, categories: [], viewState }}
        isLoading={false}
        isError={false}
        viewState={viewState}
        onViewStateChange={() => {}}
        onOpenManga={() => {}}
      />,
    );

    expect(screen.getByRole('button', { name: 'Search library' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Filters, 1 active' })).toBeInTheDocument();
  });

  it('Given selected titles, When a filter changes, Then the selection is cleared', async () => {
    const user = userEvent.setup();
    const onViewStateChange = vi.fn<(next: typeof DEFAULT_LIBRARY_VIEW_STATE) => void>();

    render(
      <LibraryPage
        data={{
          items: [createItem('one', 'Title 1'), createItem('two', 'Title 2')],
          categories: [],
          total: 2,
          viewState: DEFAULT_LIBRARY_VIEW_STATE,
        }}
        isLoading={false}
        isError={false}
        viewState={DEFAULT_LIBRARY_VIEW_STATE}
        onViewStateChange={onViewStateChange}
        onOpenManga={() => {}}
      />,
    );

    await pressInFilters(user, 'Select titles');
    await user.click(screen.getByLabelText('Select Title 1'));
    expect(screen.getByText('1 selected')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /^Filters/ }));
    await user.click(screen.getByRole('button', { name: 'Favorites' }));

    expect(onViewStateChange).toHaveBeenCalledWith({
      ...DEFAULT_LIBRARY_VIEW_STATE,
      filter: { favoritesOnly: true },
    });
    await user.keyboard('{Escape}');
    expect(screen.getByText('0 selected')).toBeInTheDocument();
    // Toolbar buttons keep focusability with aria-disabled instead of the disabled attribute.
    expect(screen.getByRole('button', { name: 'Favorite selected' })).toHaveAttribute(
      'aria-disabled',
      'true',
    );
  });

  it('Given selection mode, When Escape is pressed in the page, Then selection mode exits', async () => {
    const user = userEvent.setup();

    render(
      <LibraryPage
        data={{
          items: [createItem('one', 'Title 1'), createItem('two', 'Title 2')],
          categories: [],
          total: 2,
          viewState: DEFAULT_LIBRARY_VIEW_STATE,
        }}
        isLoading={false}
        isError={false}
        viewState={DEFAULT_LIBRARY_VIEW_STATE}
        onViewStateChange={() => {}}
        onOpenManga={() => {}}
      />,
    );

    await pressInFilters(user, 'Select titles');
    expect(screen.getByRole('region', { name: 'Bulk edit' })).toBeInTheDocument();

    await user.keyboard('{Escape}');

    expect(screen.queryByRole('region', { name: 'Bulk edit' })).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Select Title 1')).toBeNull();
  });

  it('Given selection mode, Then each card carries a solid select target with a 44px coarse-pointer floor', async () => {
    const user = userEvent.setup();

    render(
      <LibraryPage
        data={{
          items: [createItem('one', 'Title 1')],
          categories: [],
          total: 1,
          viewState: DEFAULT_LIBRARY_VIEW_STATE,
        }}
        isLoading={false}
        isError={false}
        viewState={DEFAULT_LIBRARY_VIEW_STATE}
        onViewStateChange={() => {}}
        onOpenManga={() => {}}
      />,
    );

    await pressInFilters(user, 'Select titles');
    const target = screen.getByLabelText('Select Title 1').closest('label');

    expect(target).toHaveClass('size-7', 'pointer-coarse:size-11', 'bg-background');
    expect(target?.className).not.toContain('bg-background/');
  });

  it('Given no reading progress, Then no empty shelf shows, only the saved titles', () => {
    render(
      <LibraryPage
        data={{
          items: [createItem('one', 'Title 1')],
          categories: [],
          total: 1,
          viewState: DEFAULT_LIBRARY_VIEW_STATE,
        }}
        isLoading={false}
        isError={false}
        viewState={DEFAULT_LIBRARY_VIEW_STATE}
        onViewStateChange={() => {}}
        onOpenManga={() => {}}
        overview={{ continueReading: [], recentlyUpdated: [] }}
      />,
    );

    for (const name of ['Continue reading', 'Start reading', 'New chapters']) {
      expect(screen.queryByRole('region', { name })).toBeNull();
    }
    expect(screen.getByRole('heading', { level: 2, name: 'All saved' })).toBeInTheDocument();
  });

  it('Given reading progress, Then continue reading resumes the chapter and updates list the backlog', async () => {
    const user = userEvent.setup();
    const onOpenChapter = vi.fn<(chapterId: ChapterId) => void>();
    const onOpenManga = vi.fn<(mangaId: MangaId) => void>();
    const alpha = createItem('one', 'Title 1', { progressPercent: 42 });
    const beta = createItem('two', 'Title 2');

    render(
      <LibraryPage
        data={{
          items: [alpha, beta],
          categories: [],
          total: 2,
          viewState: DEFAULT_LIBRARY_VIEW_STATE,
        }}
        isLoading={false}
        isError={false}
        viewState={DEFAULT_LIBRARY_VIEW_STATE}
        onViewStateChange={() => {}}
        onOpenManga={onOpenManga}
        onOpenChapter={onOpenChapter}
        overview={{
          continueReading: [
            overviewItem(alpha, {
              lastReadChapter: {
                id: toChapterId('ch-1'),
                providerMappingId: toProviderMappingId('map-one'),
                title: 'Chapter 1',
                index: 1,
              },
            }),
          ],
          recentlyUpdated: [
            overviewItem(beta, {
              unreadCount: 2,
              latestChapter: {
                id: toChapterId('ch-3'),
                providerMappingId: toProviderMappingId('map-two'),
                title: 'Chapter 3',
                index: 3,
                addedAt: '2026-02-01T00:00:00.000Z',
              },
            }),
          ],
        }}
      />,
    );

    // The same title is also in the collection grid with its own progress bar (the DS
    // `Progress`), so the continue card's bar is asserted inside its own region.
    const inProgress = screen.getByRole('region', { name: 'Continue reading' });
    const progress = within(inProgress).getByRole('progressbar', {
      name: 'Title 1 reading progress',
    });
    expect(progress).toHaveAttribute('aria-valuenow', '42');
    expect(progress).toHaveAttribute('aria-valuemax', '100');

    await user.click(screen.getByRole('button', { name: 'Continue reading Title 1' }));
    expect(onOpenChapter).toHaveBeenCalledWith(toChapterId('ch-1'));

    const recent = screen.getByRole('region', { name: 'New chapters' });
    expect(recent).toHaveTextContent('2 unread');
    await user.click(within(recent).getByRole('button', { name: /Title 2/ }));
    expect(onOpenManga).toHaveBeenCalledWith(beta.manga.id);
  });

  it('Given a missing last chapter, Then the continue card keeps its resume action disabled', () => {
    const alpha = createItem('one', 'Title 1');

    render(
      <LibraryPage
        data={{ items: [alpha], total: 1, categories: [], viewState: DEFAULT_LIBRARY_VIEW_STATE }}
        isLoading={false}
        isError={false}
        viewState={DEFAULT_LIBRARY_VIEW_STATE}
        onViewStateChange={() => {}}
        onOpenManga={() => {}}
        onOpenChapter={() => {}}
        overview={{
          continueReading: [overviewItem(alpha)],
          recentlyUpdated: [],
        }}
      />,
    );

    expect(screen.getByText('Chapter no longer available')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Continue reading Title 1' })).toBeDisabled();
  });

  it('Given a failed update report, Then its review retries that title and cancels a running check', async () => {
    const user = userEvent.setup();
    const onCheck = vi.fn<() => void>();
    const onRetry = vi.fn<(entryIds: readonly LibraryEntryId[]) => void>();
    const onCancel = vi.fn<() => void>();
    const onClearReport = vi.fn<() => void>();
    const item = createItem('one', 'Title 1');

    const { rerender } = render(
      <LibraryPage
        data={{ items: [item], total: 1, categories: [], viewState: DEFAULT_LIBRARY_VIEW_STATE }}
        isLoading={false}
        isError={false}
        viewState={DEFAULT_LIBRARY_VIEW_STATE}
        onViewStateChange={() => {}}
        onOpenManga={() => {}}
        updates={{
          status: 'idle',
          report: failedReport('entry-one'),
          onCheck,
          onCancel,
          onRetry,
          onClearReport,
        }}
      />,
    );

    await pressInFilters(user, '1 failed. Review');
    const sheet = await screen.findByRole('dialog', { name: 'Updates' });
    expect(sheet).toHaveTextContent('1 checked');
    expect(sheet).toHaveTextContent('1 failed');
    await user.click(screen.getByRole('button', { name: /^Retry$/ }));
    expect(onRetry).toHaveBeenCalledWith([toLibraryEntryId('entry-one')]);
    await user.click(screen.getByRole('button', { name: 'Clear report' }));
    expect(onClearReport).toHaveBeenCalledTimes(1);

    rerender(
      <LibraryPage
        data={{ items: [item], total: 1, categories: [], viewState: DEFAULT_LIBRARY_VIEW_STATE }}
        isLoading={false}
        isError={false}
        viewState={DEFAULT_LIBRARY_VIEW_STATE}
        onViewStateChange={() => {}}
        onOpenManga={() => {}}
        updates={{
          status: 'running',
          report: failedReport('entry-one'),
          onCheck,
          onCancel,
          onRetry,
          onClearReport: () => {},
        }}
      />,
    );

    await user.click(screen.getByRole('button', { name: 'Cancel updates' }));
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it('Given a selection above the migration batch limit, Then migrate is blocked with a split instruction', async () => {
    const user = userEvent.setup();
    const onMigrate = vi.fn<(selection: LibraryMigrationSelection) => void>();

    render(
      <LibraryPage
        data={{
          items: [createItem('one', 'Title 1'), createItem('two', 'Title 2')],
          categories: [],
          total: 2,
          viewState: DEFAULT_LIBRARY_VIEW_STATE,
        }}
        isLoading={false}
        isError={false}
        viewState={DEFAULT_LIBRARY_VIEW_STATE}
        onViewStateChange={() => {}}
        onOpenManga={() => {}}
        onMigrate={onMigrate}
        migrationBatchLimit={1}
      />,
    );

    await pressInFilters(user, 'Select titles');
    await user.click(screen.getByLabelText('Select Title 1'));
    await user.click(screen.getByLabelText('Select Title 2'));
    await user.click(await screen.findByRole('button', { name: 'More selection actions' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Migrate selected' }));

    expect(screen.getByRole('alert')).toHaveTextContent(
      'Select at most 1 title per migration batch; 2 are selected.',
    );
    expect(onMigrate).not.toHaveBeenCalled();
  });

  it('Given a bounded page, Then the paginator shows the loaded count and asks for more once', async () => {
    const user = userEvent.setup();
    let finish: (() => void) | undefined;
    const onLoadMore = vi.fn<() => Promise<void>>(
      () =>
        new Promise<void>((resolve) => {
          finish = resolve;
        }),
    );

    render(
      <LibraryPage
        data={{
          items: [createItem('one', 'Title 1')],
          total: 450,
          categories: [],
          viewState: DEFAULT_LIBRARY_VIEW_STATE,
        }}
        isLoading={false}
        isError={false}
        viewState={DEFAULT_LIBRARY_VIEW_STATE}
        onViewStateChange={() => {}}
        onOpenManga={() => {}}
        onLoadMore={onLoadMore}
      />,
    );

    expect(screen.getByRole('status')).toHaveTextContent('Showing 1 of 450 titles');
    const button = screen.getByRole('button', { name: 'Load more titles' });
    await user.click(button);
    expect(onLoadMore).toHaveBeenCalledTimes(1);
    expect(button).toBeDisabled();
    finish?.();
  });

  it('Given every matching title is loaded, Then there is no load-more control', () => {
    render(
      <LibraryPage
        data={{
          items: [createItem('one', 'Title 1')],
          total: 1,
          categories: [],
          viewState: DEFAULT_LIBRARY_VIEW_STATE,
        }}
        isLoading={false}
        isError={false}
        viewState={DEFAULT_LIBRARY_VIEW_STATE}
        onViewStateChange={() => {}}
        onOpenManga={() => {}}
        onLoadMore={() => Promise.resolve()}
      />,
    );

    expect(screen.queryByRole('button', { name: 'Load more titles' })).toBeNull();
  });
});

describe('LibraryPage title actions', () => {
  function renderPage(props: Partial<Parameters<typeof LibraryPage>[0]> = {}) {
    const items = [createItem('one', 'Title 1'), createItem('two', 'Title 2')];
    return render(
      <LibraryPage
        data={{ items, total: 2, categories: [], viewState: DEFAULT_LIBRARY_VIEW_STATE }}
        isLoading={false}
        isError={false}
        viewState={DEFAULT_LIBRARY_VIEW_STATE}
        onViewStateChange={() => {}}
        onOpenManga={() => {}}
        {...props}
      />,
    );
  }

  it('keeps search behind its icon and focuses it when it opens', async () => {
    const user = userEvent.setup({ delay: null });
    renderPage();
    expect(screen.queryByRole('searchbox')).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Search library' }));
    expect(screen.getByRole('searchbox', { name: 'Search library' })).toHaveFocus();
  });

  it('never hides a query that is narrowing the list, and closing search clears it', async () => {
    const user = userEvent.setup({ delay: null });
    const onViewStateChange = vi.fn<(next: typeof DEFAULT_LIBRARY_VIEW_STATE) => void>();
    const viewState = {
      ...DEFAULT_LIBRARY_VIEW_STATE,
      filter: { query: 'title', favoritesOnly: true },
    };
    renderPage({ viewState, onViewStateChange });
    expect(screen.getByRole('searchbox')).toHaveValue('title');
    await user.click(screen.getByRole('button', { name: 'Search library' }));
    expect(onViewStateChange).toHaveBeenCalledWith({
      ...viewState,
      filter: { favoritesOnly: true },
    });
  });

  it('moves order and layout into the filter sheet and names the active filter count', async () => {
    const user = userEvent.setup({ delay: null });
    const viewState = { ...DEFAULT_LIBRARY_VIEW_STATE, filter: { favoritesOnly: true } };
    renderPage({ viewState });
    await user.click(screen.getByRole('button', { name: 'Filters, 1 active' }));
    const sheet = await screen.findByRole('dialog', { name: 'Filters' });
    expect(within(sheet).getByRole('radio', { name: 'List' })).toBeInTheDocument();
    expect(within(sheet).getByLabelText('Sort library')).toBeInTheDocument();
  });

  it('shows a lone unread title once, with titles to try instead of a Saved grid', () => {
    const only = createItem('one', 'Title 1');
    const data = { items: [only], total: 1, categories: [], viewState: DEFAULT_LIBRARY_VIEW_STATE };
    renderPage({
      data,
      overview: {
        continueReading: [],
        startReading: [overviewItem(only, { unreadCount: 63 })],
        recentlyUpdated: [],
      },
      similar: [createItem('two', 'Title 2').manga],
    });
    expect(screen.getByRole('button', { name: 'Start reading Title 1' })).toBeInTheDocument();
    expect(screen.getAllByText('Title 1')).toHaveLength(1);
    expect(screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent)).toEqual([
      'You might like',
    ]);
  });

  it('leaves an empty library its menu but no search, filters or update check', () => {
    renderPage({
      data: { items: [], total: 0, categories: [], viewState: DEFAULT_LIBRARY_VIEW_STATE },
      onOpenActivity: () => {},
    });
    expect(screen.getByRole('button', { name: 'More library actions' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Search library' })).toBeNull();
    expect(screen.queryByRole('button', { name: /^Filters/ })).toBeNull();
  });
});

describe('LibraryPage branch coverage', () => {
  it('renders error states with and without retry', async () => {
    const user = userEvent.setup({ delay: null });
    const onRetry = vi.fn<(...args: any[]) => any>();
    const { rerender } = render(
      <LibraryPage
        data={undefined}
        isLoading={false}
        isError
        viewState={DEFAULT_LIBRARY_VIEW_STATE}
        onViewStateChange={() => {}}
        onOpenManga={() => {}}
        onRetry={onRetry}
      />,
    );
    expect(screen.getByText('Could not load library')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Retry' }));
    expect(onRetry).toHaveBeenCalled();

    rerender(
      <LibraryPage
        data={undefined}
        isLoading={false}
        isError
        viewState={DEFAULT_LIBRARY_VIEW_STATE}
        onViewStateChange={() => {}}
        onOpenManga={() => {}}
      />,
    );
    expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull();
  });

  it('handles empty library actions and filter clearing', async () => {
    const user = userEvent.setup({ delay: null });
    const onGoDiscover = vi.fn<(...args: any[]) => any>();
    const onRestoreBackup = vi.fn<(...args: any[]) => any>();
    const onViewStateChange = vi.fn<(...args: any[]) => any>();
    const { unmount } = render(
      <LibraryPage
        data={{ items: [], total: 0, categories: [], viewState: DEFAULT_LIBRARY_VIEW_STATE }}
        isLoading={false}
        isError={false}
        viewState={DEFAULT_LIBRARY_VIEW_STATE}
        onViewStateChange={onViewStateChange}
        onOpenManga={() => {}}
        onGoDiscover={onGoDiscover}
        onRestoreBackup={onRestoreBackup}
      />,
    );
    // The book's two outward actions: Go to Discover (primary with its compass) and Restore a backup.
    expect(screen.queryByRole('button', { name: 'Browse providers' })).toBeNull();
    const discover = await screen.findByRole('button', { name: 'Go to Discover' });
    expect(discover.querySelector('svg')).not.toBeNull();
    await user.click(discover);
    expect(onGoDiscover).toHaveBeenCalled();
    await user.click(await screen.findByRole('button', { name: 'Restore a backup' }));
    expect(onRestoreBackup).toHaveBeenCalled();
    unmount();

    const viewState = { ...DEFAULT_LIBRARY_VIEW_STATE, filter: { favoritesOnly: true } };
    render(
      <LibraryPage
        data={{ items: [], total: 0, categories: [], viewState }}
        isLoading={false}
        isError={false}
        viewState={viewState}
        onViewStateChange={onViewStateChange}
        onOpenManga={() => {}}
      />,
    );
    await user.click(await screen.findByRole('button', { name: 'Clear filters' }));
    expect(onViewStateChange).toHaveBeenCalledWith({ ...viewState, filter: {} });
  });

  it('shows the update check only with titles to check', () => {
    const baseItem = createItem('one', 'Title 1');
    const item: LibraryItem = {
      ...baseItem,
      manga: {
        ...baseItem.manga,
        providerMappings: [
          {
            id: toProviderMappingId('map-one'),
            providerId: toProviderId('prov-b'),
            providerMangaId: 'remote-b' as never,
          },
          {
            id: toProviderMappingId('map-two'),
            providerId: toProviderId('prov-a'),
            providerMangaId: 'remote-a' as never,
          },
        ],
      },
    };
    const { rerender } = render(
      <LibraryPage
        data={{ items: [], total: 0, categories: [], viewState: DEFAULT_LIBRARY_VIEW_STATE }}
        isLoading={false}
        isError={false}
        viewState={DEFAULT_LIBRARY_VIEW_STATE}
        onViewStateChange={() => {}}
        onOpenManga={() => {}}
        updates={{
          status: 'idle',
          report: undefined,
          onCheck: () => {},
          onCancel: () => {},
          onRetry: () => {},
          onClearReport: () => {},
        }}
      />,
    );
    expect(screen.getByRole('heading', { name: /Library/ })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Check for updates/ })).toBeNull();

    rerender(
      <LibraryPage
        data={{
          items: [item, createItem('two', 'Title 2')],
          total: 2,
          categories: [],
          providers: [toProviderId('prov-z'), toProviderId('prov-a')],
          viewState: DEFAULT_LIBRARY_VIEW_STATE,
        }}
        isLoading={false}
        isError={false}
        viewState={DEFAULT_LIBRARY_VIEW_STATE}
        onViewStateChange={() => {}}
        onOpenManga={() => {}}
        sourceLabels={{ 'prov-a': 'Provider A' }}
        updates={{
          status: 'idle',
          report: failedReport('entry-one'),
          onCheck: () => {},
          onCancel: () => {},
          onRetry: () => {},
          onClearReport: () => {},
        }}
      />,
    );
    expect(screen.getByRole('button', { name: /^Check for updates/ })).toBeInTheDocument();
  });

  it('migrates a valid selection and ignores prevented Escape events', async () => {
    const user = userEvent.setup({ delay: null });
    const onMigrate = vi.fn<(selection: LibraryMigrationSelection) => void>();
    render(
      <LibraryPage
        data={{
          items: [createItem('one', 'Title 1')],
          categories: [],
          total: 1,
          viewState: DEFAULT_LIBRARY_VIEW_STATE,
        }}
        isLoading={false}
        isError={false}
        viewState={DEFAULT_LIBRARY_VIEW_STATE}
        onViewStateChange={() => {}}
        onOpenManga={() => {}}
        onMigrate={onMigrate}
        migrationBatchLimit={3}
        overview={{
          continueReading: [],
          recentlyUpdated: [withoutLatestChapter(overviewItem(createItem('two', 'Title 2')))],
        }}
        updates={{
          status: 'idle',
          report: failedReport('entry-one'),
          onCheck: () => {},
          onCancel: () => {},
          onRetry: () => {},
          onClearReport: () => {},
        }}
      />,
    );

    await pressInFilters(user, 'Select titles');
    await user.click(screen.getByLabelText('Select Title 1'));
    await user.click(await screen.findByRole('button', { name: 'More selection actions' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Migrate selected' }));
    expect(onMigrate).toHaveBeenCalledWith(
      expect.objectContaining({ mangaIds: [itemMangaId('one')] }),
    );

    const prevented = new KeyboardEvent('keydown', { key: 'Escape', cancelable: true });
    prevented.preventDefault();
    window.dispatchEvent(prevented);
    expect(screen.getByRole('region', { name: 'Bulk edit' })).toBeInTheDocument();
  });

  it('lets card shift-click enter selection mode and selects all loaded titles', async () => {
    const user = userEvent.setup({ delay: null });
    render(
      <LibraryPage
        data={{
          items: [createItem('one', 'Title 1'), createItem('two', 'Title 2')],
          categories: [],
          total: 2,
          viewState: DEFAULT_LIBRARY_VIEW_STATE,
        }}
        isLoading={false}
        isError={false}
        viewState={DEFAULT_LIBRARY_VIEW_STATE}
        onViewStateChange={() => {}}
        onOpenManga={() => {}}
      />,
    );
    const card = screen.getAllByRole('button', { name: /Title 1/ })[0]!;
    await user.keyboard('{Shift>}');
    await user.click(card);
    await user.keyboard('{/Shift}');
    expect(screen.getByRole('region', { name: 'Bulk edit' })).toBeInTheDocument();
  });

  it('Given a library card, When its overflow menu opens, Then it lists the card quick actions and forwards the entry to onCardAction', async () => {
    const user = userEvent.setup({ delay: null });
    const item = createItem('one', 'Title 1', {
      favorite: true,
      status: 'completed',
      unreadCount: 2,
      categoryIds: [toCategoryId('cat-1')],
    });
    const onCardAction = vi.fn<(...args: unknown[]) => void>();
    const onOpenManga = vi.fn<(...args: unknown[]) => void>();
    render(
      <LibraryPage
        data={{
          items: [item],
          categories: [{ id: toCategoryId('cat-1'), name: 'Drama' }],
          total: 1,
          viewState: DEFAULT_LIBRARY_VIEW_STATE,
        }}
        isLoading={false}
        isError={false}
        viewState={DEFAULT_LIBRARY_VIEW_STATE}
        onViewStateChange={() => {}}
        onOpenManga={onOpenManga}
        onCardAction={onCardAction}
      />,
    );

    await user.click(screen.getByRole('button', { name: 'More actions for Title 1' }));
    expect(screen.getByRole('menuitem', { name: 'Quick look' })).toBeInTheDocument();
    expect(screen.getByRole('menuitem', { name: 'Remove favorite' })).toBeInTheDocument();
    expect(
      screen.getByRole('menuitemradio', { name: 'Status: Completed (current)' }),
    ).toBeInTheDocument();
    expect(screen.getByRole('menuitem', { name: 'Categories' })).toBeInTheDocument();
    expect(screen.getByRole('menuitem', { name: 'Download next unread' })).toBeEnabled();
    expect(screen.getByRole('menuitem', { name: 'Remove from library' })).toBeInTheDocument();

    await user.click(screen.getByRole('menuitem', { name: 'Quick look' }));
    expect(onCardAction).toHaveBeenCalledWith(item.manga, 'quick-look', item.entry);
    expect(onOpenManga).not.toHaveBeenCalled();
  });

  it('Given a selection-mode card, Then the overflow menu is hidden and no quick actions appear', async () => {
    const user = userEvent.setup({ delay: null });
    render(
      <LibraryPage
        data={{
          items: [createItem('one', 'Title 1')],
          categories: [],
          total: 1,
          viewState: DEFAULT_LIBRARY_VIEW_STATE,
        }}
        isLoading={false}
        isError={false}
        viewState={DEFAULT_LIBRARY_VIEW_STATE}
        onViewStateChange={() => {}}
        onOpenManga={() => {}}
      />,
    );
    await pressInFilters(user, 'Select titles');
    expect(screen.queryByRole('button', { name: 'More actions for Title 1' })).toBeNull();
  });
});

function itemMangaId(id: string): MangaId {
  return toMangaId(id);
}

function withoutLatestChapter(item: LibraryOverviewItem): LibraryOverviewItem {
  const { latestChapter: _latestChapter, ...rest } = item;
  return rest as LibraryOverviewItem;
}

describe('LibraryPage offline map', () => {
  it('Given offline summaries, Then grid and list cards show the offline badge from the map', () => {
    const item = createItem('m-offline', 'Offline Title');
    const data = {
      items: [item],
      total: 1,
      categories: [],
      viewState: DEFAULT_LIBRARY_VIEW_STATE,
    };
    const offlineByManga = new Map([
      [
        item.manga.id,
        { state: 'partial' as const, offlineChapters: 3, totalChapters: 12, failedChapters: 1 },
      ],
    ]);
    const { rerender } = render(
      <LibraryPage
        data={data}
        isLoading={false}
        isError={false}
        viewState={DEFAULT_LIBRARY_VIEW_STATE}
        offlineByManga={offlineByManga}
        onViewStateChange={() => {}}
        onOpenManga={() => {}}
      />,
    );

    expect(screen.getByLabelText('3 of 12 chapters offline')).toHaveTextContent('3/12 offline');

    const listViewState = { ...DEFAULT_LIBRARY_VIEW_STATE, layout: 'list' as const };
    rerender(
      <LibraryPage
        data={{ ...data, viewState: listViewState }}
        isLoading={false}
        isError={false}
        viewState={listViewState}
        offlineByManga={offlineByManga}
        onViewStateChange={() => {}}
        onOpenManga={() => {}}
      />,
    );
    expect(screen.getByLabelText('3 of 12 chapters offline')).toHaveTextContent('3/12 offline');
  });

  it('Given no offline map, Then cards render without an offline badge', () => {
    const item = createItem('m-plain', 'Plain Title');
    render(
      <LibraryPage
        data={{ items: [item], total: 1, categories: [], viewState: DEFAULT_LIBRARY_VIEW_STATE }}
        isLoading={false}
        isError={false}
        viewState={DEFAULT_LIBRARY_VIEW_STATE}
        onViewStateChange={() => {}}
        onOpenManga={() => {}}
      />,
    );

    expect(screen.queryByLabelText(/chapters offline/)).toBeNull();
  });
});

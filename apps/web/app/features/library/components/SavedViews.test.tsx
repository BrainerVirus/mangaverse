/**
 * @vitest-environment jsdom
 */
import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {
  libraryFilterToShelfPredicate,
  toCategoryId,
  toLibraryViewId,
  toProviderId,
  type LibraryFilter,
  type LibrarySavedView,
  type LibraryShelfPredicate,
  type LibraryViewId,
  type LibraryViewState,
} from '@app/shared';
import { LibraryPage } from './LibraryPage.js';
import { ToolbarHarness } from './toolbar-harness.test-support.js';
import { DEFAULT_LIBRARY_VIEW_STATE, libraryFiltersEqual } from '../view-state.js';
import type { LibraryOrganizationAction } from '../types.js';

function savedView(
  id: string,
  name: string,
  filter: LibraryFilter,
  position: number,
): LibrarySavedView {
  return savedPredicateView(id, name, libraryFilterToShelfPredicate(filter), position);
}

function savedPredicateView(
  id: string,
  name: string,
  predicate: LibraryShelfPredicate,
  position: number,
): LibrarySavedView {
  return {
    id: toLibraryViewId(id),
    name,
    predicate,
    position,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  };
}

type CreateHandler = (input: { name: string; filter: LibraryFilter }) => Promise<void>;
type RenameHandler = (id: LibraryViewId, name: string) => Promise<void>;
type DeleteHandler = (id: LibraryViewId) => Promise<void>;

function renderToolbar(overrides: Partial<Parameters<typeof ToolbarHarness>[0]> = {}) {
  const props = {
    viewState: DEFAULT_LIBRARY_VIEW_STATE,
    categories: [],
    providers: [],
    onViewStateChange: vi.fn<(next: LibraryViewState) => void>(),
    onFilterChange: vi.fn<(filter: LibraryFilter) => void>(),
    onOrganize: vi.fn<(action: LibraryOrganizationAction) => Promise<void>>(async () => {}),
    savedViews: [] as readonly LibrarySavedView[],
    onCreateSavedView: vi.fn<CreateHandler>(async () => {}),
    onRenameSavedView: vi.fn<RenameHandler>(async () => {}),
    onDeleteSavedView: vi.fn<DeleteHandler>(async () => {}),
    ...overrides,
  };
  render(<ToolbarHarness {...props} />);
  return props;
}

if (typeof Element.prototype.scrollIntoView !== 'function') {
  Element.prototype.scrollIntoView = () => {};
}

async function openFilters(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole('button', { name: 'Filters' }));
  return screen.findByRole('dialog', { name: 'Filters' });
}

describe('library saved views', () => {
  it('shows Save view disabled without active filters and enabled with them', async () => {
    const user = userEvent.setup();
    const { unmount } = render(
      <ToolbarHarness
        {...{
          viewState: DEFAULT_LIBRARY_VIEW_STATE,
          categories: [],
          providers: [],
          onViewStateChange: vi.fn<(next: LibraryViewState) => void>(),
          onFilterChange: vi.fn<(filter: LibraryFilter) => void>(),
          onCreateSavedView: vi.fn<CreateHandler>(async () => {}),
        }}
      />,
    );
    await openFilters(user);
    expect(screen.getByRole('button', { name: 'Save view' })).toBeDisabled();
    unmount();

    renderToolbar({
      viewState: { ...DEFAULT_LIBRARY_VIEW_STATE, filter: { query: 'kur' } },
    });
    await openFilters(user);
    expect(screen.getByRole('button', { name: 'Save view' })).toBeEnabled();
  });

  it('hides the save affordance when no create handler is wired', async () => {
    render(
      <ToolbarHarness
        viewState={DEFAULT_LIBRARY_VIEW_STATE}
        categories={[]}
        providers={[]}
        onViewStateChange={vi.fn<(next: LibraryViewState) => void>()}
        onFilterChange={vi.fn<(filter: LibraryFilter) => void>()}
      />,
    );
    await openFilters(userEvent.setup());
    expect(screen.queryByRole('button', { name: 'Save view' })).toBeNull();
    expect(screen.queryByRole('radiogroup', { name: 'Saved views' })).toBeNull();
  });

  it('opens the name dialog, validates an empty name and saves the current filter', async () => {
    const user = userEvent.setup();
    const props = renderToolbar({
      viewState: {
        ...DEFAULT_LIBRARY_VIEW_STATE,
        filter: {
          query: 'kur',
          categoryIds: [toCategoryId('cat-1')],
          statuses: ['reading'],
          favoritesOnly: true,
          providerIds: [toProviderId('prov-a')],
        },
      },
    });

    await openFilters(user);
    await user.click(screen.getByRole('button', { name: 'Save view' }));
    const dialog = await screen.findByRole('dialog', { name: 'Save this view' });
    expect(within(dialog).getByLabelText('View name')).toHaveFocus();

    await user.click(within(dialog).getByRole('button', { name: 'Save view' }));
    expect(within(dialog).getByRole('alert')).toHaveTextContent('View name cannot be empty.');
    expect(props.onCreateSavedView).not.toHaveBeenCalled();

    await user.type(within(dialog).getByLabelText('View name'), '  Reading faves  ');
    await user.click(within(dialog).getByRole('button', { name: 'Save view' }));

    expect(props.onCreateSavedView).toHaveBeenCalledWith({
      name: 'Reading faves',
      filter: {
        query: 'kur',
        categoryIds: [toCategoryId('cat-1')],
        statuses: ['reading'],
        favoritesOnly: true,
        providerIds: [toProviderId('prov-a')],
      },
    });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('submits on Enter, keeps the dialog open on failure with a user-facing message, and cancels', async () => {
    const user = userEvent.setup();
    const onCreateSavedView = vi
      .fn<
        (input: { name: string; filter: typeof DEFAULT_LIBRARY_VIEW_STATE.filter }) => Promise<void>
      >()
      .mockRejectedValueOnce({
        code: 'db.library.view_name_duplicate',
        message: 'That name exists.',
      });
    renderToolbar({
      viewState: { ...DEFAULT_LIBRARY_VIEW_STATE, filter: { favoritesOnly: true } },
      onCreateSavedView,
    });

    await openFilters(user);
    await user.click(screen.getByRole('button', { name: 'Save view' }));
    const dialog = await screen.findByRole('dialog', { name: 'Save this view' });
    await user.type(within(dialog).getByLabelText('View name'), 'Taken{Enter}');

    expect(await within(dialog).findByRole('alert')).toHaveTextContent('That name exists.');
    expect(screen.getByRole('dialog', { name: 'Save this view' })).toBeInTheDocument();

    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

    // Reopening starts with a clean field and no stale error.
    await openFilters(user);
    await user.click(screen.getByRole('button', { name: 'Save view' }));
    const reopened = await screen.findByRole('dialog', { name: 'Save this view' });
    expect(within(reopened).getByLabelText('View name')).toHaveValue('');
    expect(within(reopened).queryByRole('alert')).toBeNull();
  });

  it('renders saved-view chips in their own group, even with no categories, and applies a stored filter', async () => {
    const user = userEvent.setup();
    const views = [
      savedView('view-reading', 'Reading', { statuses: ['reading'] }, 0),
      savedView('view-missing', 'Missing category', { categoryIds: [toCategoryId('deleted')] }, 1),
    ];
    const props = renderToolbar({
      viewState: { ...DEFAULT_LIBRARY_VIEW_STATE, filter: { statuses: ['reading'] } },
      categories: [],
      savedViews: views,
    });

    const group = screen.getByRole('radiogroup', { name: 'Saved views' });
    expect(within(group).getByRole('radio', { name: 'Reading' })).toHaveAttribute(
      'aria-checked',
      'true',
    );
    const missing = within(group).getByRole('radio', { name: 'Missing category' });
    expect(missing).toHaveAttribute('aria-checked', 'false');
    expect(screen.getByRole('button', { name: 'Manage saved views' })).toBeInTheDocument();

    await user.click(missing);
    expect(props.onFilterChange).toHaveBeenCalledWith({
      categoryIds: [toCategoryId('deleted')],
    });
    // The applied filter is a fresh array, not the stored reference.
    const applied = vi.mocked(props.onFilterChange).mock.calls[0]?.[0];
    const storedRule = views[1]?.predicate.rules.find((rule) => rule.field === 'category');
    expect(applied?.categoryIds).not.toBe(
      storedRule?.field === 'category' ? storedRule.values : undefined,
    );
  });

  it('activates a live smart shelf by id, so manual search filters within it and clear calls the handler', async () => {
    const user = userEvent.setup();
    const smart = savedPredicateView(
      'view-unread',
      'Unread faves',
      {
        version: 2,
        match: 'all',
        rules: [
          { field: 'favorite', op: 'is', value: true },
          { field: 'unreadCount', op: 'gte', value: 1 },
        ],
      },
      0,
    );
    const other = savedPredicateView(
      'view-all',
      'All titles',
      { version: 2, match: 'all', rules: [] },
      1,
    );
    const props = renderToolbar({
      savedViews: [smart, other],
      activeShelfId: toLibraryViewId('view-unread'),
      onSelectShelf: vi.fn<(view: LibrarySavedView) => void>(),
      onClearShelf: vi.fn<() => void>(),
    });
    const group = screen.getByRole('radiogroup', { name: 'Saved views' });
    expect(within(group).getByRole('radio', { name: 'Unread faves' })).toHaveAttribute(
      'aria-checked',
      'true',
    );
    await user.click(screen.getAllByRole('button', { name: 'Clear shelf' })[0]!);
    expect(props.onClearShelf).toHaveBeenCalledTimes(1);

    // Selecting a different shelf routes through the shelf handler, not filter copying.
    await user.click(within(group).getByRole('radio', { name: 'All titles' }));
    expect(props.onSelectShelf).toHaveBeenCalledWith(other);
    expect(props.onFilterChange).not.toHaveBeenCalled();
  });

  it('names the shelf and offers Clear shelf when the active shelf matches nothing', async () => {
    const smart = savedPredicateView(
      'view-empty',
      'Nothing here',
      { version: 2, match: 'all', rules: [{ field: 'unreadCount', op: 'gte', value: 10 }] },
      0,
    );
    const onClearShelf = vi.fn<() => void>();
    render(
      <LibraryPage
        data={{ items: [], total: 0, categories: [], viewState: DEFAULT_LIBRARY_VIEW_STATE }}
        isLoading={false}
        isError={false}
        viewState={DEFAULT_LIBRARY_VIEW_STATE}
        onViewStateChange={vi.fn<(next: LibraryViewState) => void>()}
        onOpenManga={() => {}}
        savedViews={[smart]}
        activeShelfId={smart.id}
        onClearShelf={onClearShelf}
      />,
    );
    expect(screen.getByText('No titles match “Nothing here”')).toBeInTheDocument();
    await userEvent.setup().click(screen.getAllByRole('button', { name: 'Clear shelf' })[0]!);
    expect(onClearShelf).toHaveBeenCalledTimes(1);
  });

  it('renames and deletes saved views from the manager with destructive confirmation', async () => {
    const user = userEvent.setup();
    const views = [
      savedView('view-reading', 'Reading', { statuses: ['reading'] }, 0),
      savedView('view-favs', 'Favorites', { favoritesOnly: true }, 1),
    ];
    const props = renderToolbar({ savedViews: views });

    await user.click(screen.getByRole('button', { name: 'Manage saved views' }));
    const manager = screen.getByRole('dialog', { name: 'Manage saved views' });
    expect(within(manager).getByText('Reading')).toBeInTheDocument();

    // Empty rename is blocked locally.
    await user.click(within(manager).getByRole('button', { name: 'Rename Reading' }));
    const input = within(manager).getByRole('textbox', { name: 'Rename Reading' });
    await user.clear(input);
    await user.click(within(manager).getByRole('button', { name: 'Save' }));
    expect(within(manager).getByRole('alert')).toHaveTextContent('View name cannot be empty.');
    expect(props.onRenameSavedView).not.toHaveBeenCalled();

    await user.type(input, 'Drama{Enter}');
    expect(props.onRenameSavedView).toHaveBeenCalledWith(toLibraryViewId('view-reading'), 'Drama');

    // Delete asks in an alertdialog and only calls the handler on confirm.
    await user.click(within(manager).getByRole('button', { name: 'Delete Favorites' }));
    const confirm = screen.getByRole('alertdialog', { name: 'Delete “Favorites”?' });
    await user.click(within(confirm).getByRole('button', { name: 'Cancel' }));
    expect(props.onDeleteSavedView).not.toHaveBeenCalled();

    await user.click(within(manager).getByRole('button', { name: 'Delete Favorites' }));
    const confirmed = screen.getByRole('alertdialog', { name: 'Delete “Favorites”?' });
    await user.click(within(confirmed).getByRole('button', { name: 'Delete view' }));
    expect(props.onDeleteSavedView).toHaveBeenCalledWith(toLibraryViewId('view-favs'));
  });

  it('surfaces delete and rename failures without closing the manager', async () => {
    const user = userEvent.setup();
    renderToolbar({
      savedViews: [savedView('view-reading', 'Reading', { statuses: ['reading'] }, 0)],
      onRenameSavedView: vi.fn<RenameHandler>(async () => {
        throw new Error('internal rename text');
      }),
      onDeleteSavedView: vi.fn<DeleteHandler>(async () => {
        throw new Error('internal delete text');
      }),
    });

    await user.click(screen.getByRole('button', { name: 'Manage saved views' }));
    const manager = screen.getByRole('dialog', { name: 'Manage saved views' });

    await user.click(within(manager).getByRole('button', { name: 'Rename Reading' }));
    fireEvent.change(within(manager).getByRole('textbox', { name: 'Rename Reading' }), {
      target: { value: 'Drama' },
    });
    await user.click(within(manager).getByRole('button', { name: 'Save' }));
    expect(await within(manager).findByRole('alert')).toHaveTextContent(
      'Could not rename the view.',
    );
    expect(manager).not.toHaveTextContent('internal rename text');

    // Exit edit mode, then trigger a delete failure.
    await user.click(within(manager).getByRole('button', { name: 'Cancel' }));
    await user.click(within(manager).getByRole('button', { name: 'Delete Reading' }));
    await user.click(
      within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Delete view' }),
    );
    expect(await within(manager).findByRole('alert')).toHaveTextContent(
      'Could not delete the view.',
    );
    expect(manager).not.toHaveTextContent('internal delete text');
  });

  it('applies a saved view whose category no longer exists and shows the empty state gracefully', async () => {
    const user = userEvent.setup();
    const onViewStateChange = vi.fn<(next: typeof DEFAULT_LIBRARY_VIEW_STATE) => void>();
    const views = [
      savedView('view-gone', 'Deleted shelf', { categoryIds: [toCategoryId('gone')] }, 0),
    ];
    const initialViewState = {
      ...DEFAULT_LIBRARY_VIEW_STATE,
      filter: { query: 'other' },
    };
    const appliedViewState = {
      ...DEFAULT_LIBRARY_VIEW_STATE,
      filter: { categoryIds: [toCategoryId('gone')] },
    };
    const { rerender } = render(
      <LibraryPage
        data={{ items: [], total: 0, categories: [], viewState: initialViewState }}
        isLoading={false}
        isError={false}
        viewState={initialViewState}
        onViewStateChange={onViewStateChange}
        onOpenManga={() => {}}
        savedViews={views}
      />,
    );

    await user.click(
      await within(await screen.findByRole('radiogroup', { name: 'Saved views' })).findByRole(
        'radio',
        { name: 'Deleted shelf' },
      ),
    );
    expect(onViewStateChange).toHaveBeenCalledWith(appliedViewState);

    // After the host applies that missing-category filter, the page shows the normal
    // empty state with Clear filters and keeps the chip row available.
    rerender(
      <LibraryPage
        data={{ items: [], total: 0, categories: [], viewState: appliedViewState }}
        isLoading={false}
        isError={false}
        viewState={appliedViewState}
        onViewStateChange={onViewStateChange}
        onOpenManga={() => {}}
        savedViews={views}
      />,
    );
    expect(await screen.findByText('No results found')).toBeInTheDocument();
    expect(await screen.findByRole('button', { name: 'Clear filters' })).toBeInTheDocument();
  });

  it('compares filters canonically for active chip state', () => {
    expect(
      libraryFiltersEqual(
        {
          query: '  kur ',
          categoryIds: [toCategoryId('b'), toCategoryId('a')],
          favoritesOnly: true,
        },
        {
          query: 'kur',
          categoryIds: [toCategoryId('a'), toCategoryId('b')],
          favoritesOnly: true,
        },
      ),
    ).toBe(true);
    expect(libraryFiltersEqual({ statuses: ['reading'] }, { statuses: ['completed'] })).toBe(false);
    expect(libraryFiltersEqual({}, { favoritesOnly: true })).toBe(false);
  });
});

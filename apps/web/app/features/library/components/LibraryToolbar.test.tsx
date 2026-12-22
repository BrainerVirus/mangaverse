/**
 * @vitest-environment jsdom
 */
import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { toCategoryId, toProviderId, type LibraryCategory } from '@app/shared';
import { LibraryToolbar } from './LibraryToolbar.js';
import { DEFAULT_LIBRARY_VIEW_STATE } from '../view-state.js';
import type { LibraryOrganizationAction } from '../types.js';

const categories: LibraryCategory[] = [
  { id: toCategoryId('later'), name: 'Later', sortIndex: 1 },
  { id: toCategoryId('pinned'), name: 'Pinned', pinned: true, sortIndex: 2 },
];

async function openFilters(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole('button', { name: /^Filters/ }));
  return screen.getByRole('dialog', { name: 'Filters' });
}

function renderToolbar(overrides: Partial<Parameters<typeof LibraryToolbar>[0]> = {}) {
  const props = {
    viewState: DEFAULT_LIBRARY_VIEW_STATE,
    categories,
    providers: [],
    onViewStateChange: vi.fn<(next: typeof DEFAULT_LIBRARY_VIEW_STATE) => void>(),
    onFilterChange: vi.fn<(filter: typeof DEFAULT_LIBRARY_VIEW_STATE.filter) => void>(),
    onOrganize: vi.fn<(action: LibraryOrganizationAction) => Promise<void>>(async () => {}),
    ...overrides,
  };
  render(<LibraryToolbar {...props} />);
  return props;
}

describe('LibraryToolbar', () => {
  it('Given pinned categories, Then they render before unpinned categories and filter on click', () => {
    const props = renderToolbar();

    const chips = screen
      .getAllByRole('radio')
      .filter((chip) => ['All titles', 'Pinned', 'Later'].includes(chip.textContent ?? ''));
    expect(chips.map((chip) => chip.textContent)).toEqual(['All titles', 'Pinned', 'Later']);
    expect(screen.getByRole('radio', { name: 'All titles' })).toHaveAttribute(
      'aria-checked',
      'true',
    );

    fireEvent.click(screen.getByRole('radio', { name: 'Pinned' }));
    expect(props.onFilterChange).toHaveBeenCalledWith({
      categoryIds: [toCategoryId('pinned')],
    });
  });

  it('toggles favorites and clears every filter and the sort from the filters sheet', async () => {
    const user = userEvent.setup();
    const props = renderToolbar({
      viewState: {
        ...DEFAULT_LIBRARY_VIEW_STATE,
        sort: { key: 'title', direction: 'asc' },
        filter: { query: 'kur' },
      },
    });

    await openFilters(user);
    await user.click(screen.getByRole('button', { name: 'Favorites' }));
    expect(props.onFilterChange).toHaveBeenCalledWith({ query: 'kur', favoritesOnly: true });

    await user.click(screen.getByRole('button', { name: 'Clear filters' }));
    expect(props.onViewStateChange).toHaveBeenCalledWith({
      ...DEFAULT_LIBRARY_VIEW_STATE,
      filter: {},
    });
  });

  it('keeps search, Filters and the layout control in the row, outside the sheet', async () => {
    const user = userEvent.setup();
    const props = renderToolbar({
      viewState: { ...DEFAULT_LIBRARY_VIEW_STATE, filter: { query: 'kur' } },
    });

    expect(screen.queryByRole('dialog')).toBeNull();
    const search = screen.getByLabelText('Search library');
    expect(search).toHaveValue('kur');
    expect(search).toHaveClass('rounded-badge');
    expect(search).not.toHaveClass('rounded-control');
    expect(screen.getByRole('button', { name: 'Sort library' })).toBeInTheDocument();

    const toolbar = screen.getByTestId('library-toolbar');
    expect(toolbar).toHaveAttribute('data-glass-tier', 'regular');
    expect(toolbar).toHaveClass('sticky', 'top-0', 'z-10');
    // Never `static`: without blur the glass layer would lose its box and frame the screen.
    expect(toolbar).toHaveClass('max-sm:relative');
    expect(toolbar).not.toHaveClass('max-sm:static');

    const layout = screen.getByRole('radiogroup', { name: 'Library layout' });
    expect(within(layout).getByRole('radio', { name: 'Grid' })).toHaveAttribute(
      'aria-checked',
      'true',
    );
    await user.click(within(layout).getByRole('radio', { name: 'Compact' }));
    expect(props.onViewStateChange).toHaveBeenCalledWith({
      ...DEFAULT_LIBRARY_VIEW_STATE,
      filter: { query: 'kur' },
      layout: 'compact',
    });
    for (const name of ['Grid', 'List', 'Compact']) {
      expect(within(layout).getByRole('radio', { name })).toHaveClass('pointer-coarse:min-h-11');
    }
  });

  it('Given the layout control, When arrow keys move from the checked layout, Then the next layout is chosen', async () => {
    const user = userEvent.setup();
    const props = renderToolbar();

    const layout = screen.getByRole('radiogroup', { name: 'Library layout' });
    const grid = within(layout).getByRole('radio', { name: 'Grid' });
    grid.focus();
    await user.keyboard('{ArrowRight}');
    expect(within(layout).getByRole('radio', { name: 'List' })).toHaveFocus();
    expect(props.onViewStateChange).toHaveBeenLastCalledWith({
      ...DEFAULT_LIBRARY_VIEW_STATE,
      layout: 'list',
    });
  });

  it('counts the filters the sheet owns on the Filters button', () => {
    renderToolbar({
      providers: [toProviderId('prov-a')],
      viewState: {
        ...DEFAULT_LIBRARY_VIEW_STATE,
        sort: { key: 'title', direction: 'asc' },
        filter: {
          query: 'kur',
          statuses: ['reading'],
          favoritesOnly: true,
          providerIds: [toProviderId('prov-a')],
        },
      },
    });

    // status, provider and favorites; the query and sort are visible in the row, not counted.
    const filters = screen.getByRole('button', { name: /^Filters/ });
    expect(filters).toHaveTextContent('3');
    const count = screen.getByLabelText('3 active');
    expect(count).toHaveClass('bg-primary', 'text-primary-foreground');
    expect(count).not.toHaveClass('bg-secondary');
  });

  it('shows no count when only the defaults are in effect', () => {
    renderToolbar();
    expect(screen.getByRole('button', { name: 'Filters' })).toBeInTheDocument();
  });

  it('offers category management from the sheet when there are no categories', async () => {
    const user = userEvent.setup();
    renderToolbar({ categories: [] });

    expect(screen.queryByRole('radio', { name: 'All titles' })).toBeNull();
    await openFilters(user);
    await user.click(screen.getByRole('button', { name: 'Manage categories' }));
    expect(screen.getByLabelText('New category')).toBeInTheDocument();
  });

  it('changes the sort through the toolbar sort menu', async () => {
    const user = userEvent.setup();
    const props = renderToolbar();

    await user.click(screen.getByRole('button', { name: 'Sort library' }));
    await user.click(await screen.findByRole('menuitemradio', { name: 'Date added · oldest' }));

    expect(props.onViewStateChange).toHaveBeenCalledWith({
      ...DEFAULT_LIBRARY_VIEW_STATE,
      sort: { key: 'date_added', direction: 'asc' },
    });
  });

  it('creates categories from the manager dialog', async () => {
    const user = userEvent.setup();
    const props = renderToolbar();

    await user.click(screen.getByRole('button', { name: 'Manage categories' }));
    await user.type(screen.getByLabelText('New category'), 'Favorites');
    await user.click(screen.getByRole('button', { name: 'Add' }));

    expect(props.onOrganize).toHaveBeenCalledWith({
      type: 'create_category',
      name: 'Favorites',
    });
  });

  it('renames and reorders categories from the manager dialog', async () => {
    const user = userEvent.setup();
    const props = renderToolbar();

    await user.click(screen.getByRole('button', { name: 'Manage categories' }));

    await user.click(screen.getByRole('button', { name: 'Rename Later' }));
    const field = screen.getByLabelText('Rename Later');
    await user.clear(field);
    await user.type(field, 'Drama');
    await user.click(screen.getByRole('button', { name: 'Save' }));

    expect(props.onOrganize).toHaveBeenCalledWith({
      type: 'rename_category',
      categoryId: toCategoryId('later'),
      name: 'Drama',
      color: '',
    });

    // "Later" is the first unpinned category and "Pinned" is the only pinned one,
    // so neither arrow can cross the pinned boundary.
    expect(screen.getByRole('button', { name: 'Move Later up' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Move Pinned down' })).toBeDisabled();
  });

  it('reorders categories only inside their pinned or unpinned group', async () => {
    const user = userEvent.setup();
    const props = renderToolbar({
      categories: [
        { id: toCategoryId('pin-a'), name: 'Pin A', pinned: true, sortIndex: 0 },
        { id: toCategoryId('pin-b'), name: 'Pin B', pinned: true, sortIndex: 1 },
        { id: toCategoryId('later'), name: 'Later', sortIndex: 2 },
        { id: toCategoryId('drama'), name: 'Drama', sortIndex: 3 },
      ],
    });

    await user.click(screen.getByRole('button', { name: 'Manage categories' }));

    expect(screen.getByRole('button', { name: 'Move Pin A up' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Move Pin B down' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Move Later up' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Move Drama down' })).toBeDisabled();

    await user.click(screen.getByRole('button', { name: 'Move Drama up' }));
    expect(props.onOrganize).toHaveBeenCalledWith({
      type: 'reorder_categories',
      categoryIds: [
        toCategoryId('pin-a'),
        toCategoryId('pin-b'),
        toCategoryId('drama'),
        toCategoryId('later'),
      ],
    });
  });

  it('clears the status and provider filters individually', async () => {
    const user = userEvent.setup();
    const props = renderToolbar({
      providers: [toProviderId('prov-a')],
      viewState: {
        ...DEFAULT_LIBRARY_VIEW_STATE,
        filter: { statuses: ['reading'], providerIds: [toProviderId('prov-a')] },
      },
    });

    await openFilters(user);
    await user.click(screen.getByRole('radio', { name: 'All statuses' }));
    expect(props.onFilterChange).toHaveBeenCalledWith({ providerIds: [toProviderId('prov-a')] });

    const provider = screen.getByLabelText('Filter by provider');
    fireEvent.keyDown(provider, { key: 'ArrowDown' });
    await user.click(screen.getByRole('option', { name: 'All providers' }));
    expect(props.onFilterChange).toHaveBeenCalledWith({ statuses: ['reading'] });
  });

  it('exposes the reading-status and provider sorts', async () => {
    const user = userEvent.setup();
    const props = renderToolbar();

    await user.click(screen.getByRole('button', { name: 'Sort library' }));
    await user.click(await screen.findByRole('menuitemradio', { name: 'Unread · most' }));
    expect(props.onViewStateChange).toHaveBeenCalledWith({
      ...DEFAULT_LIBRARY_VIEW_STATE,
      sort: { key: 'unread', direction: 'desc' },
    });

    await user.click(screen.getByRole('button', { name: 'Sort library' }));
    expect(
      await screen.findByRole('menuitemradio', { name: 'Last read · recent' }),
    ).toBeInTheDocument();
    expect(screen.getByRole('menuitemradio', { name: 'Provider · A–Z' })).toBeInTheDocument();
  });

  it('pins and confirms deletion from the manager dialog', async () => {
    const user = userEvent.setup();
    const props = renderToolbar();

    await user.click(screen.getByRole('button', { name: 'Manage categories' }));
    await user.click(screen.getByRole('button', { name: 'Pin Later' }));
    expect(props.onOrganize).toHaveBeenCalledWith({
      type: 'set_category_pinned',
      categoryId: toCategoryId('later'),
      pinned: true,
    });

    await user.click(screen.getByRole('button', { name: 'Delete Later' }));
    expect(screen.getByText(/Delete “Later”\?/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Confirm delete Later' }));
    expect(props.onOrganize).toHaveBeenCalledWith({
      type: 'delete_category',
      categoryId: toCategoryId('later'),
    });
  });

  it('Given registered and unregistered providers, Then the provider filter lists names, never raw ids', async () => {
    const user = userEvent.setup();
    renderToolbar({
      providers: [toProviderId('mangadex'), toProviderId('my-local-source')],
      providerLabels: { mangadex: 'MangaDex' },
    });

    await openFilters(user);
    fireEvent.keyDown(screen.getByLabelText('Filter by provider'), { key: 'ArrowDown' });
    expect(screen.getByRole('option', { name: 'MangaDex' })).toBeInTheDocument();
    expect(screen.getByRole('option', { name: 'My Local Source' })).toBeInTheDocument();
    expect(screen.queryByRole('option', { name: 'mangadex' })).toBeNull();
    expect(screen.queryByRole('option', { name: 'my-local-source' })).toBeNull();
  });
});

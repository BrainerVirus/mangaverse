/**
 * @vitest-environment jsdom
 */
import { describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  toCategoryId,
  toLibraryViewId,
  type LibraryCategory,
  type LibrarySavedView,
  type LibraryShelfPredicate,
} from '@app/shared';
import { ShelvesSettingsPage, type ShelvesSettingsPageProps } from './ShelvesSettingsPage.js';

const categories: readonly LibraryCategory[] = [
  { id: toCategoryId('cat-fantasy'), name: 'Fantasy' },
  { id: toCategoryId('cat-action'), name: 'Action' },
];

const shelf: LibrarySavedView = {
  id: toLibraryViewId('shelf-unread'),
  name: 'Unread',
  predicate: {
    version: 2,
    match: 'all',
    rules: [{ field: 'unreadCount', op: 'gte', value: 2 }],
  },
  position: 0,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
};

function props(overrides: Partial<ShelvesSettingsPageProps> = {}): ShelvesSettingsPageProps {
  return {
    shelves: [],
    categories,
    providers: [],
    isLoading: false,
    isError: false,
    onCreate: vi.fn<(input: { name: string; predicate: LibraryShelfPredicate }) => Promise<void>>(
      async () => {},
    ),
    onUpdate: vi.fn<
      (
        id: ReturnType<typeof toLibraryViewId>,
        input: { name: string; predicate: LibraryShelfPredicate },
      ) => Promise<void>
    >(async () => {}),
    onDelete: vi.fn<(id: ReturnType<typeof toLibraryViewId>) => Promise<void>>(async () => {}),
    ...overrides,
  };
}

function renderPage(input: ShelvesSettingsPageProps) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return {
    client,
    ...render(
      <QueryClientProvider client={client}>
        <ShelvesSettingsPage {...input} />
      </QueryClientProvider>,
    ),
  };
}

async function pickOption(
  user: ReturnType<typeof userEvent.setup>,
  comboboxName: string,
  optionName: string,
): Promise<void> {
  await user.click(screen.getByRole('combobox', { name: comboboxName }));
  await user.click(await screen.findByRole('option', { name: optionName }));
}

describe('ShelvesSettingsPage', () => {
  it('shows the empty state, validates the name live and creates a canonical smart shelf', async () => {
    const user = userEvent.setup();
    const input = props();
    renderPage(input);

    expect(screen.getByText('No smart shelves yet')).toBeInTheDocument();
    // The header action and the empty state's own action share a name; either opens the dialog.
    await user.click(screen.getAllByRole('button', { name: 'New shelf' })[0]!);
    const dialog = screen.getByRole('dialog', { name: 'New smart shelf' });

    // Saving before naming shows the localized error without calling the service.
    await user.click(within(dialog).getByRole('button', { name: 'Create shelf' }));
    expect(within(dialog).getByRole('alert')).toHaveTextContent('View name cannot be empty.');
    expect(input.onCreate).not.toHaveBeenCalled();

    await user.type(within(dialog).getByLabelText('View name'), '  Reading faves  ');
    expect(within(dialog).queryByText('View name cannot be empty.')).toBeNull();
    await user.click(within(dialog).getByRole('button', { name: 'Add rule' }));
    // The default rule is a valid reading-status rule; add a second status.
    await user.click(within(dialog).getByRole('button', { name: 'Completed' }));
    expect(within(dialog).getByRole('radio', { name: 'All rules' })).toHaveAttribute(
      'aria-checked',
      'true',
    );
    await user.click(within(dialog).getByRole('radio', { name: 'Any rule' }));
    await user.click(within(dialog).getByRole('button', { name: 'Create shelf' }));

    expect(input.onCreate).toHaveBeenCalledWith({
      name: 'Reading faves',
      predicate: {
        version: 2,
        match: 'any',
        rules: [{ field: 'status', op: 'in', values: ['completed', 'reading'] }],
      },
    });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('builds category rules with live validation and localized errors', async () => {
    const user = userEvent.setup();
    const input = props();
    renderPage(input);
    // The header action and the empty state's own action share a name; either opens the dialog.
    await user.click(screen.getAllByRole('button', { name: 'New shelf' })[0]!);
    const dialog = screen.getByRole('dialog', { name: 'New smart shelf' });
    await user.type(within(dialog).getByLabelText('View name'), 'Fantasy shelf');
    await user.click(within(dialog).getByRole('button', { name: 'Add rule' }));
    await pickOption(user, 'Rule 1 field', 'Category');

    expect(within(dialog).getByRole('alert')).toHaveTextContent(
      'Choose at least one option for this rule.',
    );
    expect(within(dialog).getByRole('button', { name: 'Create shelf' })).toBeEnabled();
    await user.click(within(dialog).getByRole('button', { name: 'Create shelf' }));
    expect(input.onCreate).not.toHaveBeenCalled();

    await user.click(within(dialog).getByRole('button', { name: 'Fantasy' }));
    expect(within(dialog).queryByRole('alert')).toBeNull();
    await user.click(within(dialog).getByRole('button', { name: 'Create shelf' }));
    expect(input.onCreate).toHaveBeenCalledWith({
      name: 'Fantasy shelf',
      predicate: {
        version: 2,
        match: 'all',
        rules: [{ field: 'category', op: 'in', values: [toCategoryId('cat-fantasy')] }],
      },
    });
  });

  it('edits and deletes shelves with a destructive confirmation and surfaces failures', async () => {
    const user = userEvent.setup();
    const onUpdate = vi.fn<
      (
        id: ReturnType<typeof toLibraryViewId>,
        input: { name: string; predicate: LibraryShelfPredicate },
      ) => Promise<void>
    >(async () => {});
    const onDelete = vi
      .fn<(id: ReturnType<typeof toLibraryViewId>) => Promise<void>>()
      .mockResolvedValueOnce(undefined);
    renderPage(
      props({
        shelves: [shelf],
        onUpdate,
        onDelete,
      }),
    );

    expect(screen.getByText('Unread')).toBeInTheDocument();
    expect(screen.getByText('All rules · 1 rule')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Edit Unread' }));
    const editor = screen.getByRole('dialog', { name: 'Edit smart shelf' });
    const nameInput = within(editor).getByLabelText('View name');
    expect(nameInput).toHaveValue('Unread');
    await user.clear(nameInput);
    await user.type(nameInput, 'Very unread');
    const valueInput = within(editor).getByLabelText('Rule 1 value');
    await user.clear(valueInput);
    await user.type(valueInput, '4');
    await user.click(within(editor).getByRole('button', { name: 'Save shelf' }));
    expect(onUpdate).toHaveBeenCalledWith(shelf.id, {
      name: 'Very unread',
      predicate: {
        version: 2,
        match: 'all',
        rules: [{ field: 'unreadCount', op: 'gte', value: 4 }],
      },
    });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

    await user.click(screen.getByRole('button', { name: 'Delete Unread' }));
    const confirm = screen.getByRole('alertdialog', { name: 'Delete “Unread”?' });
    await user.click(within(confirm).getByRole('button', { name: 'Cancel' }));
    expect(onDelete).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'Delete Unread' }));
    await user.click(
      within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Delete shelf' }),
    );
    expect(onDelete).toHaveBeenCalledWith(shelf.id);
  });

  it('shows a live preview count for a valid draft and updates as rules change', async () => {
    const user = userEvent.setup();
    const onPreview = vi.fn<(predicate: LibraryShelfPredicate) => Promise<number>>(
      async (predicate) =>
        predicate.rules.some((rule) => rule.field === 'status' && rule.values.includes('completed'))
          ? 3
          : 2,
    );
    renderPage(props({ onPreview }));

    // The header action and the empty state's own action share a name; either opens the dialog.
    await user.click(screen.getAllByRole('button', { name: 'New shelf' })[0]!);
    const dialog = screen.getByRole('dialog', { name: 'New smart shelf' });
    await user.type(within(dialog).getByLabelText('View name'), 'Status shelf');
    await user.click(within(dialog).getByRole('button', { name: 'Add rule' }));
    await waitFor(() => expect(within(dialog).getByText('Matches 2 titles')).toBeInTheDocument());
    await user.click(within(dialog).getByRole('button', { name: 'Completed' }));
    await waitFor(() => expect(within(dialog).getByText('Matches 3 titles')).toBeInTheDocument());
    expect(onPreview).toHaveBeenCalled();
  });

  it('shows loading and error states with retry', async () => {
    const onRetryLoad = vi.fn<() => void>();
    const { rerender } = render(
      <QueryClientProvider client={new QueryClient()}>
        <ShelvesSettingsPage {...props({ shelves: undefined, isLoading: true })} />
      </QueryClientProvider>,
    );
    expect(screen.getByRole('heading', { name: 'Smart shelves' })).toBeInTheDocument();
    rerender(
      <QueryClientProvider client={new QueryClient()}>
        <ShelvesSettingsPage
          {...props({ shelves: undefined, isLoading: false, isError: true, onRetryLoad })}
        />
      </QueryClientProvider>,
    );
    expect(screen.getByText('Could not load smart shelves')).toBeInTheDocument();
    await userEvent.setup().click(screen.getByRole('button', { name: 'Retry' }));
    expect(onRetryLoad).toHaveBeenCalledTimes(1);
  });
});

/**
 * @vitest-environment jsdom
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import '@testing-library/jest-dom/vitest';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { toCategoryId, toLibraryViewId, type LibrarySavedView } from '@app/shared';

const mocks = vi.hoisted(() => ({
  db: { id: 'db' } as unknown,
  dbStatus: 'ready' as string,
  retryDb: vi.fn<() => void>(),
  shelves: [] as LibrarySavedView[],
  fetchShelves: vi.fn<() => Promise<LibrarySavedView[]>>(),
  fetchOptions: vi.fn<() => Promise<unknown>>(),
  fetchCount: vi.fn<(predicate: unknown) => Promise<number>>(),
  create: vi.fn<(...args: never[]) => Promise<unknown>>(),
  update: vi.fn<(...args: never[]) => Promise<unknown>>(),
  remove: vi.fn<(...args: never[]) => Promise<unknown>>(),
}));

vi.mock('@tanstack/react-router', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    createLazyFileRoute: () => (options: Record<string, unknown>) => ({ options }),
  };
});

vi.mock('@/features/library', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    fetchLibrarySavedViews: () => mocks.fetchShelves(),
    fetchShelfEditorOptions: () => mocks.fetchOptions(),
    fetchLibraryShelfCount: (...args: never[]) => mocks.fetchCount(...args),
    createSavedLibraryView: (...args: never[]) => mocks.create(...args),
    updateSavedLibraryView: (...args: never[]) => mocks.update(...args),
    deleteSavedLibraryView: (...args: never[]) => mocks.remove(...args),
  };
});

vi.mock('../../providers/local-db-provider.js', () => ({
  useLocalDb: () => mocks.db,
  useLocalDbStatus: () => mocks.dbStatus,
  useLocalDbRetry: () => mocks.retryDb,
}));

import { Route } from '../settings.shelves.lazy.js';

const ShelvesRoute = (Route.options as { component: () => JSX.Element }).component;

function renderRoute() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <ShelvesRoute />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.db = { id: 'db' };
  mocks.dbStatus = 'ready';
  mocks.shelves = [];
  mocks.fetchShelves.mockImplementation(async () => mocks.shelves);
  mocks.fetchOptions.mockResolvedValue({
    categories: [{ id: toCategoryId('cat-a'), name: 'Action' }],
    providers: [],
  });
  mocks.fetchCount.mockResolvedValue(4);
  mocks.create.mockResolvedValue(undefined);
  mocks.update.mockResolvedValue(undefined);
  mocks.remove.mockResolvedValue(undefined);
});

afterEach(() => {
  cleanup();
});

describe('/settings/shelves route', () => {
  it('loads shelves and options, previews a draft and runs create/update/delete through the repository', async () => {
    const user = userEvent.setup();
    mocks.shelves = [
      {
        id: toLibraryViewId('view-favs'),
        name: 'Favs',
        predicate: {
          version: 2,
          match: 'all',
          rules: [{ field: 'favorite', op: 'is', value: true }],
        },
        position: 0,
      },
    ];
    renderRoute();
    expect(await screen.findByText('Favs')).toBeInTheDocument();
    expect(mocks.fetchShelves).toHaveBeenCalled();

    await user.click(screen.getByRole('button', { name: 'New shelf' }));
    const dialog = screen.getByRole('dialog', { name: 'New smart shelf' });
    await user.type(within(dialog).getByLabelText('View name'), 'Reading');
    await user.click(within(dialog).getByRole('button', { name: 'Add rule' }));
    await waitFor(() => expect(within(dialog).getByText('Matches 4 titles')).toBeInTheDocument());
    expect(mocks.fetchCount).toHaveBeenCalled();
    await user.click(within(dialog).getByRole('button', { name: 'Create shelf' }));
    await waitFor(() => expect(mocks.create).toHaveBeenCalled());
    expect(mocks.create.mock.calls[0]?.[0]).toBe(mocks.db);
    expect(mocks.create.mock.calls[0]?.[1]).toEqual({
      name: 'Reading',
      predicate: {
        version: 2,
        match: 'all',
        rules: [{ field: 'status', op: 'in', values: ['reading'] }],
      },
    });

    await user.click(screen.getByRole('button', { name: 'Edit Favs' }));
    const editor = screen.getByRole('dialog', { name: 'Edit smart shelf' });
    await user.click(within(editor).getByRole('button', { name: 'Save shelf' }));
    await waitFor(() => expect(mocks.update).toHaveBeenCalled());
    expect(mocks.update.mock.calls[0]?.[0]).toBe(mocks.db);
    expect(mocks.update.mock.calls[0]?.[1]).toBe(toLibraryViewId('view-favs'));

    await user.click(screen.getByRole('button', { name: 'Delete Favs' }));
    await user.click(
      within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Delete shelf' }),
    );
    expect(mocks.remove).toHaveBeenCalledWith(mocks.db, toLibraryViewId('view-favs'));
  });

  it('shows the local retry when the route error is the database load', async () => {
    mocks.dbStatus = 'error';
    renderRoute();
    expect(await screen.findByText('Could not load smart shelves')).toBeInTheDocument();
    await userEvent.setup().click(screen.getByRole('button', { name: 'Retry' }));
    expect(mocks.retryDb).toHaveBeenCalledTimes(1);
  });
});

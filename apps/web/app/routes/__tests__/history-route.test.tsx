/**
 * @vitest-environment jsdom
 */
import '@testing-library/jest-dom/vitest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { toChapterId, toMangaId, toProviderId, type ReadingHistoryClearPeriod } from '@app/shared';
import type {
  ClearReadingHistoryInput,
  DeleteReadingHistoryResult,
  ReadingHistoryEntry,
  ReadingHistoryListItem,
  ReadingHistoryQuery,
  ReadingHistoryQueryResult,
} from '@/data/library-repository';
import type * as DesignSystem from '@app/design-system';
import type { NotifyUndoableInput } from '@app/design-system';
import { useIncognitoStore } from '@/stores/useIncognitoStore';

const mocks = vi.hoisted(() => ({
  db: { id: 'db' } as unknown,
  dbStatus: 'ready' as string,
  retryDb: vi.fn<() => void>(),
  search: {} as Record<string, unknown>,
  navigate: vi.fn<(options: Record<string, unknown>) => Promise<void>>(),
  queryReadingHistory:
    vi.fn<(db: unknown, input?: ReadingHistoryQuery) => Promise<ReadingHistoryQueryResult>>(),
  deleteReadingHistoryEntries:
    vi.fn<(db: unknown, ids: readonly string[]) => Promise<DeleteReadingHistoryResult>>(),
  clearReadingHistory:
    vi.fn<(db: unknown, input: ClearReadingHistoryInput) => Promise<DeleteReadingHistoryResult>>(),
  restoreReadingHistoryEntries:
    vi.fn<(db: unknown, rows: readonly ReadingHistoryEntry[]) => Promise<{ restored: number }>>(),
  undoable: vi.fn<(input: NotifyUndoableInput) => void>(),
  dismissUndoable: vi.fn<(key: string) => void>(),
}));

vi.mock('@tanstack/react-router', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    createLazyFileRoute: () => (options: Record<string, unknown>) => ({
      options,
      useSearch: () => mocks.search,
    }),
    useNavigate: () => mocks.navigate,
  };
});

vi.mock('@/data/library-repository', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    queryReadingHistory: (db: unknown, input?: ReadingHistoryQuery) =>
      mocks.queryReadingHistory(db, input),
    deleteReadingHistoryEntries: (db: unknown, ids: readonly string[]) =>
      mocks.deleteReadingHistoryEntries(db, ids),
    clearReadingHistory: (db: unknown, input: ClearReadingHistoryInput) =>
      mocks.clearReadingHistory(db, input),
    restoreReadingHistoryEntries: (db: unknown, rows: readonly ReadingHistoryEntry[]) =>
      mocks.restoreReadingHistoryEntries(db, rows),
  };
});

vi.mock('@app/design-system', async (importOriginal) => {
  const actual = await importOriginal<typeof DesignSystem>();
  return {
    ...actual,
    notify: {
      ...actual.notify,
      undoable: mocks.undoable,
      dismissUndoable: mocks.dismissUndoable,
    },
  };
});

vi.mock('../../providers/local-db-provider.js', () => ({
  useLocalDb: () => mocks.db,
  useLocalDbStatus: () => mocks.dbStatus,
  useLocalDbRetry: () => mocks.retryDb,
}));

import { Route } from '../library_.history.lazy.js';

const HistoryRoute = (Route.options as { component: () => JSX.Element }).component;

const SAMPLE_ITEMS: readonly ReadingHistoryListItem[] = [
  {
    id: 'row-1',
    rowIds: ['row-1', 'row-1b'],
    mangaId: toMangaId('manga-1'),
    mangaTitle: 'Chainsaw Man',
    providerId: toProviderId('prov-a'),
    chapterId: toChapterId('ch-1'),
    chapterTitle: 'Chapter 1',
    chapterIndex: 1,
    readAt: '2026-12-26T14:00:00.000Z',
  },
  {
    id: 'row-2',
    rowIds: ['row-2'],
    mangaId: toMangaId('manga-2'),
    mangaTitle: 'Dandadan',
    providerId: toProviderId('prov-a'),
    chapterId: toChapterId('ch-2'),
    chapterTitle: 'Chapter 5',
    chapterIndex: 5,
    readAt: '2026-12-25T14:00:00.000Z',
  },
];

let storedItems: ReadingHistoryListItem[] = [];

const rowsOf = ({ rowIds, mangaId, chapterId, readAt }: ReadingHistoryListItem) =>
  rowIds.map((id): ReadingHistoryEntry => ({ id, mangaId, chapterId, readAt }));

beforeEach(() => {
  vi.clearAllMocks();
  mocks.db = { id: 'db' };
  mocks.dbStatus = 'ready';
  mocks.retryDb = vi.fn<() => void>();
  mocks.search = {};
  mocks.navigate.mockResolvedValue(undefined);
  useIncognitoStore.getState().setEnabled(false);
  storedItems = [...SAMPLE_ITEMS];
  mocks.queryReadingHistory.mockImplementation(async (_db, input) => {
    const q = (input?.query ?? '').trim().toLowerCase();
    const filtered =
      q.length === 0
        ? storedItems
        : storedItems.filter((item) => item.mangaTitle.toLowerCase().includes(q));
    return { items: filtered, total: filtered.length, hasMore: false };
  });
  mocks.deleteReadingHistoryEntries.mockImplementation(async (_db, ids) => {
    const idSet = new Set(ids);
    const gone = storedItems.filter((item) => item.rowIds.some((id) => idSet.has(id)));
    storedItems = storedItems.filter((item) => !gone.includes(item));
    return { deleted: gone.length, rows: gone.flatMap(rowsOf) };
  });
  mocks.clearReadingHistory.mockImplementation(async (_db, input) => {
    const before = storedItems.length;
    if (input.period === 'all') {
      storedItems = [];
    } else if (input.period === 'today') {
      storedItems = storedItems.filter((item) => item.id !== 'row-1');
    }
    return { deleted: before - storedItems.length, rows: [] };
  });
});

afterEach(() => {
  cleanup();
});

function renderRoute() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  const buildTree = () => (
    <QueryClientProvider client={client}>
      <HistoryRoute />
    </QueryClientProvider>
  );
  const view = render(buildTree());
  return { ...view, client, rerenderRoute: () => view.rerender(buildTree()) };
}

describe('/library/history route', () => {
  it('loads reading history, resumes chapters, deletes entries, clears periods, and toggles Incognito store', async () => {
    const user = userEvent.setup();
    renderRoute();

    await waitFor(() => expect(screen.getByText('Chainsaw Man')).toBeVisible());
    expect(screen.getByText('Dandadan')).toBeVisible();

    // Resume opens the reader route with reader session state.
    await user.click(screen.getByRole('button', { name: /^Chainsaw Man/ }));
    expect(mocks.navigate).toHaveBeenCalledWith(
      expect.objectContaining({
        to: '/reader/$chapterId',
        params: { chapterId: 'ch-1' },
      }),
    );

    // Incognito writes to the shared Zustand store.
    await user.click(screen.getByRole('button', { name: 'Incognito mode' }));
    expect(useIncognitoStore.getState().enabled).toBe(true);

    // Deleting takes the row away at once and offers it back.
    await user.click(screen.getByRole('button', { name: 'Delete Chainsaw Man from history' }));
    await waitFor(() => expect(screen.queryByText('Chainsaw Man')).toBeNull());
    expect(mocks.deleteReadingHistoryEntries).toHaveBeenCalledWith(mocks.db, ['row-1', 'row-1b']);
    expect(screen.getByText('Dandadan')).toBeVisible();

    // Clear all confirms through alertdialog and invokes clearReadingHistory('all').
    await user.click(screen.getByRole('button', { name: 'More history actions' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Clear all history…' }));
    const dialog = await screen.findByRole('alertdialog', { name: 'Clear all reading history?' });
    await user.click(within(dialog).getByRole('button', { name: 'Clear all history' }));

    await waitFor(() =>
      expect(mocks.clearReadingHistory).toHaveBeenCalledWith(
        mocks.db,
        expect.objectContaining({ period: 'all' satisfies ReadingHistoryClearPeriod }),
      ),
    );
    await waitFor(() => expect(screen.getByText('No reading history yet')).toBeVisible());
    // An older Undo would bring one row back into the emptied list.
    expect(mocks.dismissUndoable).toHaveBeenCalledWith(mocks.undoable.mock.calls[0]![0].key);
  });

  it('brings a deleted entry back from Undo, whole', async () => {
    const user = userEvent.setup();
    const [first] = SAMPLE_ITEMS;
    mocks.restoreReadingHistoryEntries.mockImplementation(async (_db, rows) => {
      storedItems = [...SAMPLE_ITEMS];
      return { restored: rows.length };
    });
    renderRoute();

    await user.click(
      await screen.findByRole('button', { name: 'Delete Chainsaw Man from history' }),
    );
    await waitFor(() => expect(mocks.undoable).toHaveBeenCalledTimes(1));
    expect(screen.queryByText('Chainsaw Man')).toBeNull();
    const [toast] = mocks.undoable.mock.calls[0]!;
    // Two saved rows stand behind it, and the reader saw one chapter.
    expect(toast).toMatchObject({ message: 'Removed 1 history entry.', undoLabel: 'Undo' });

    toast.onUndo();
    await waitFor(() => expect(screen.getByText('Chainsaw Man')).toBeVisible());
    expect(mocks.restoreReadingHistoryEntries).toHaveBeenCalledWith(mocks.db, rowsOf(first!));
  });

  it('puts the row back when the delete fails, with nothing to undo', async () => {
    const user = userEvent.setup();
    mocks.deleteReadingHistoryEntries.mockRejectedValue(new Error('disk full'));
    renderRoute();

    await user.click(
      await screen.findByRole('button', { name: 'Delete Chainsaw Man from history' }),
    );
    await waitFor(() => expect(mocks.deleteReadingHistoryEntries).toHaveBeenCalled());
    await waitFor(() => expect(screen.getByText('Chainsaw Man')).toBeVisible());
    expect(mocks.undoable).not.toHaveBeenCalled();
  });

  it('opens Activity and updates the URL search query', async () => {
    const user = userEvent.setup();
    renderRoute();

    await waitFor(() => expect(screen.getByText('Chainsaw Man')).toBeVisible());

    await user.click(screen.getByRole('button', { name: 'Filter reading history by title' }));
    await user.type(screen.getByRole('searchbox'), 'Dan');
    expect(mocks.navigate).toHaveBeenLastCalledWith({
      to: '/library/history',
      search: { q: 'Dan' },
      replace: true,
      resetScroll: false,
    });

    await user.click(screen.getByRole('button', { name: 'More history actions' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Activity' }));
    expect(mocks.navigate).toHaveBeenCalledWith({ to: '/library/activity' });
  });

  it('shows loading skeleton while db loads and retries on db error', async () => {
    const user = userEvent.setup();
    mocks.dbStatus = 'loading';
    const { unmount } = renderRoute();
    expect(document.querySelectorAll('.animate-pulse').length).toBeGreaterThan(0);
    expect(mocks.queryReadingHistory).not.toHaveBeenCalled();
    unmount();

    mocks.dbStatus = 'error';
    renderRoute();
    await waitFor(() => expect(screen.getByText('Could not load reading history')).toBeVisible());
    await user.click(screen.getByRole('button', { name: 'Retry' }));
    expect(mocks.retryDb).toHaveBeenCalledTimes(1);
  });
});

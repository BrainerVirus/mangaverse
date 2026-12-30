/**
 * @vitest-environment jsdom
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import '@testing-library/jest-dom/vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  getDefaultAppSettings,
  ok,
  type AppResult,
  type AppSettings,
  type ReadingRecapPeriod,
  type ReadingRecapStats,
} from '@app/shared';

const mocks = vi.hoisted(() => ({
  db: { id: 'db' } as unknown,
  dbStatus: 'ready' as string,
  retryDb: vi.fn<() => void>(),
  search: {} as Record<string, unknown>,
  navigate: vi.fn<(options: Record<string, unknown>) => Promise<void>>(),
  getAppSettings: vi.fn<() => Promise<AppSettings>>(),
  upsertAppSettings: vi.fn<(db: unknown, settings: AppSettings) => Promise<AppResult<void>>>(),
  getReadingRecap:
    vi.fn<
      (
        db: unknown,
        input: { period: ReadingRecapPeriod; timeZone: string },
      ) => Promise<ReadingRecapStats>
    >(),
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

vi.mock('@/data/settings-repository', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    getAppSettings: () => mocks.getAppSettings(),
    upsertAppSettings: (db: unknown, settings: AppSettings) =>
      mocks.upsertAppSettings(db, settings),
  };
});

vi.mock('@/data/library-repository', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    getReadingRecap: (db: unknown, input: { period: ReadingRecapPeriod; timeZone: string }) =>
      mocks.getReadingRecap(db, input),
  };
});

vi.mock('../../providers/local-db-provider.js', () => ({
  useLocalDb: () => mocks.db,
  useLocalDbStatus: () => mocks.dbStatus,
  useLocalDbRetry: () => mocks.retryDb,
}));

import { Route } from '../library_.activity.lazy.js';

const ActivityRoute = (Route.options as { component: () => JSX.Element }).component;

const WEEK_STATS: ReadingRecapStats = {
  period: 'week',
  timeZone: 'UTC',
  start: '2026-12-14T00:00:00.000Z',
  end: '2026-12-21T00:00:00.000Z',
  chaptersRead: 3,
  seriesRead: 2,
  newTitles: 1,
};

const MONTH_STATS: ReadingRecapStats = {
  period: 'month',
  timeZone: 'UTC',
  start: '2026-12-01T00:00:00.000Z',
  end: '2027-01-01T00:00:00.000Z',
  chaptersRead: 8,
  seriesRead: 4,
  newTitles: 2,
};

let settingsStore: AppSettings = getDefaultAppSettings();

beforeEach(() => {
  vi.clearAllMocks();
  mocks.db = { id: 'db' };
  mocks.dbStatus = 'ready';
  mocks.retryDb = vi.fn<() => void>();
  mocks.search = {};
  mocks.navigate.mockResolvedValue(undefined);
  settingsStore = getDefaultAppSettings();
  mocks.getAppSettings.mockImplementation(async () => settingsStore);
  mocks.upsertAppSettings.mockImplementation(async (_db, next) => {
    settingsStore = next;
    return ok(undefined);
  });
  mocks.getReadingRecap.mockImplementation(async (_db, input) =>
    input.period === 'month' ? MONTH_STATS : WEEK_STATS,
  );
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
      <ActivityRoute />
    </QueryClientProvider>
  );
  const view = render(buildTree());
  return {
    ...view,
    client,
    rerenderRoute: () => view.rerender(buildTree()),
  };
}

describe('/library/activity route', () => {
  it('does not query stats before opt-in, enables and persists, then turns off without refetching', async () => {
    const user = userEvent.setup();
    renderRoute();

    await waitFor(() =>
      expect(screen.getByRole('heading', { name: 'Turn on your reading recap' })).toBeVisible(),
    );
    expect(mocks.getAppSettings).toHaveBeenCalledTimes(1);
    expect(mocks.getReadingRecap).not.toHaveBeenCalled();
    expect(screen.queryByText('Chapters read')).toBeNull();

    await user.click(screen.getByRole('button', { name: 'Enable recap' }));
    await waitFor(() =>
      expect(mocks.upsertAppSettings).toHaveBeenCalledWith(
        mocks.db,
        expect.objectContaining({ readingRecapEnabled: true }),
      ),
    );
    await waitFor(() =>
      expect(mocks.getReadingRecap).toHaveBeenCalledWith(
        mocks.db,
        expect.objectContaining({ period: 'week', timeZone: expect.any(String) }),
      ),
    );
    await waitFor(() =>
      expect(screen.getByRole('heading', { name: 'This week in reading' })).toBeVisible(),
    );
    expect(screen.getByText('Chapters read')).toBeInTheDocument();
    expect(screen.getByText('Series read')).toBeInTheDocument();
    expect(screen.getByText('New titles')).toBeInTheDocument();
    expect(screen.getByText('3', { selector: '.sr-only' })).toBeInTheDocument();
    expect(settingsStore.readingRecapEnabled).toBe(true);
    const callsAfterEnable = mocks.getReadingRecap.mock.calls.length;

    await user.click(screen.getByRole('button', { name: 'Turn off recap' }));
    await waitFor(() =>
      expect(mocks.upsertAppSettings).toHaveBeenLastCalledWith(
        mocks.db,
        expect.objectContaining({ readingRecapEnabled: false }),
      ),
    );
    await waitFor(() =>
      expect(screen.getByRole('heading', { name: 'Turn on your reading recap' })).toBeVisible(),
    );
    expect(settingsStore.readingRecapEnabled).toBe(false);
    expect(screen.queryByText('Chapters read')).toBeNull();
    expect(mocks.getReadingRecap).toHaveBeenCalledTimes(callsAfterEnable);
  });

  it('keeps week/month in the URL search and refetches the chosen period', async () => {
    const user = userEvent.setup();
    settingsStore = { ...getDefaultAppSettings(), readingRecapEnabled: true };
    const { rerenderRoute } = renderRoute();

    await waitFor(() =>
      expect(screen.getByRole('heading', { name: 'This week in reading' })).toBeVisible(),
    );
    expect(mocks.getReadingRecap).toHaveBeenLastCalledWith(
      mocks.db,
      expect.objectContaining({ period: 'week' }),
    );

    await user.click(screen.getByRole('radio', { name: 'This month' }));
    expect(mocks.navigate).toHaveBeenCalledWith({
      to: '/library/activity',
      search: { period: 'month' },
      replace: true,
      resetScroll: false,
    });

    mocks.search = { period: 'month' };
    rerenderRoute();
    await waitFor(() =>
      expect(screen.getByRole('heading', { name: 'This month in reading' })).toBeVisible(),
    );
    expect(mocks.getReadingRecap).toHaveBeenLastCalledWith(
      mocks.db,
      expect.objectContaining({ period: 'month' }),
    );
    expect(await screen.findByText('8', { selector: '.sr-only' })).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'History' }));
    expect(mocks.navigate).toHaveBeenCalledWith({ to: '/library/history' });

    await user.click(screen.getByRole('button', { name: 'Library' }));
    expect(mocks.navigate).toHaveBeenCalledWith({ to: '/library' });
  });

  it('shows the settings loading skeleton without querying local data while the db is loading', () => {
    mocks.dbStatus = 'loading';
    renderRoute();

    expect(screen.getByRole('heading', { level: 1, name: 'Activity' })).toBeInTheDocument();
    expect(document.querySelectorAll('.animate-pulse').length).toBeGreaterThan(0);
    expect(mocks.getAppSettings).not.toHaveBeenCalled();
    expect(mocks.getReadingRecap).not.toHaveBeenCalled();
  });

  it('retries a failed settings load and a db error through the route retry', async () => {
    const user = userEvent.setup();
    settingsStore = { ...getDefaultAppSettings(), readingRecapEnabled: true };
    mocks.getAppSettings.mockRejectedValueOnce(new Error('settings failed'));
    const { unmount } = renderRoute();

    await waitFor(() => expect(screen.getByText('Could not load Activity settings')).toBeVisible());
    expect(mocks.getReadingRecap).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'Retry' }));
    await waitFor(() =>
      expect(screen.getByRole('heading', { name: 'This week in reading' })).toBeVisible(),
    );
    expect(mocks.getAppSettings).toHaveBeenCalledTimes(2);
    unmount();

    mocks.dbStatus = 'error';
    renderRoute();
    await waitFor(() => expect(screen.getByText('Could not load Activity settings')).toBeVisible());
    await user.click(screen.getByRole('button', { name: 'Retry' }));
    expect(mocks.retryDb).toHaveBeenCalledTimes(1);
  });

  it('retries a failed stats query', async () => {
    const user = userEvent.setup();
    settingsStore = { ...getDefaultAppSettings(), readingRecapEnabled: true };
    mocks.getReadingRecap.mockRejectedValueOnce(new Error('stats failed'));
    renderRoute();

    await waitFor(() => expect(screen.getByText('Could not load your activity')).toBeVisible());
    await user.click(screen.getByRole('button', { name: 'Retry' }));
    await waitFor(() =>
      expect(screen.getByRole('heading', { name: 'This week in reading' })).toBeVisible(),
    );
    expect(mocks.getReadingRecap).toHaveBeenCalledTimes(2);
  });
});

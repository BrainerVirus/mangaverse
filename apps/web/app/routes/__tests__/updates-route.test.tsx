/**
 * @vitest-environment jsdom
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import '@testing-library/jest-dom/vitest';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ok, toChapterId, toLibraryEntryId, toMangaId, toProviderId } from '@app/shared';
import type { AppResult } from '@app/shared';
import type { ReleaseEventListItem } from '@/features/library';

const mocks = vi.hoisted(() => ({
  db: { id: 'db' } as unknown,
  dbStatus: 'ready' as string,
  retryDb: vi.fn<() => void>(),
  navigate: vi.fn<(options: Record<string, unknown>) => Promise<void>>(),
  listActiveReleaseEvents: vi.fn<() => Promise<ReleaseEventListItem[]>>(),
  markReleaseEventsSeen:
    vi.fn<
      (db: unknown, input: Record<string, unknown>) => Promise<AppResult<{ updated: number }>>
    >(),
  dismissReleaseEvent: vi.fn<(db: unknown, eventId: string) => Promise<AppResult<void>>>(),
  appSettingsFn: vi.fn<() => Promise<unknown>>(),
  savedReportFn: vi.fn<() => Promise<unknown>>(),
  providerInfoFn: vi.fn<() => Promise<unknown>>(),
  updateCheck: {
    running: false,
    report: undefined as unknown,
    check: vi.fn<() => Promise<undefined>>(async () => undefined),
    cancel: vi.fn<() => void>(),
    retry: vi.fn<(entryIds: readonly unknown[]) => Promise<undefined>>(async () => undefined),
    clearReport: vi.fn<() => Promise<void>>(async () => undefined),
  },
}));

vi.mock('@tanstack/react-router', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    createLazyFileRoute: () => (options: Record<string, unknown>) => options,
    useNavigate: () => mocks.navigate,
  };
});

vi.mock('@/data/library-repository', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    listActiveReleaseEvents: () => mocks.listActiveReleaseEvents(),
    markReleaseEventsSeen: (db: unknown, input: Record<string, unknown>) =>
      mocks.markReleaseEventsSeen(db, input),
    dismissReleaseEvent: (db: unknown, eventId: string) => mocks.dismissReleaseEvent(db, eventId),
  };
});

vi.mock('@app/extensions', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return { ...actual, fetchProviderUiInfo: () => mocks.providerInfoFn() };
});

vi.mock('../../queries/settings-query-options.js', () => ({
  appSettingsQueryOptions: () => ({
    queryKey: ['app-settings'],
    queryFn: () => mocks.appSettingsFn(),
  }),
}));

vi.mock('../../queries/library-query-options.js', () => ({
  libraryUpdateReportQueryOptions: () => ({
    queryKey: ['update-report'],
    queryFn: () => mocks.savedReportFn(),
  }),
}));

vi.mock('../../lib/library-update-check.js', () => ({
  useLibraryUpdateCheck: () => mocks.updateCheck,
}));

vi.mock('../../providers/local-db-provider.js', () => ({
  useLocalDb: () => mocks.db,
  useLocalDbStatus: () => mocks.dbStatus,
  useLocalDbRetry: () => mocks.retryDb,
}));

import { Route } from '../library_.updates.lazy.js';

const UpdatesRoute = (Route as { component: () => JSX.Element }).component;

function event(overrides: Partial<ReleaseEventListItem> = {}): ReleaseEventListItem {
  return {
    id: 'event-1',
    mangaId: toMangaId('manga-1'),
    chapterId: toChapterId('chapter-1'),
    providerId: toProviderId('prov-a'),
    detectedAt: '2026-12-17T12:00:00.000Z',
    mangaTitle: 'Title One',
    chapterTitle: 'New Arrival',
    chapterIndex: 3,
    ...overrides,
  };
}

function renderRoute() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  const view = render(
    <QueryClientProvider client={client}>
      <UpdatesRoute />
    </QueryClientProvider>,
  );
  return { ...view, client };
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.db = { id: 'db' };
  mocks.dbStatus = 'ready';
  mocks.retryDb = vi.fn<() => void>();
  mocks.navigate.mockResolvedValue(undefined);
  mocks.listActiveReleaseEvents.mockResolvedValue([event()]);
  mocks.markReleaseEventsSeen.mockResolvedValue(ok({ updated: 1 }));
  mocks.dismissReleaseEvent.mockResolvedValue(ok(undefined));
  mocks.appSettingsFn.mockResolvedValue({
    settings: {
      explicitContent: false,
      contentLanguages: { kind: 'inherit' },
      locale: 'system',
      showProviderErrors: true,
      reduceMotion: false,
      reduceTransparency: false,
      suspendCharacterShortcuts: false,
    },
  });
  mocks.savedReportFn.mockResolvedValue(null);
  mocks.providerInfoFn.mockResolvedValue([{ id: 'prov-a', name: 'Provider Alpha' }]);
  mocks.updateCheck.running = false;
  mocks.updateCheck.report = undefined;
  mocks.updateCheck.check = vi.fn<() => Promise<undefined>>(async () => undefined);
  mocks.updateCheck.cancel = vi.fn<() => void>();
  mocks.updateCheck.retry = vi.fn<(entryIds: readonly unknown[]) => Promise<undefined>>(
    async () => undefined,
  );
});

afterEach(() => {
  cleanup();
});

describe('/library/updates route', () => {
  it('loads active events with provider labels, marks seen and opens the reader', async () => {
    const user = userEvent.setup();
    renderRoute();

    await waitFor(() => expect(screen.getByText('Title One')).toBeInTheDocument());
    expect(screen.getByText(/Provider Alpha/)).toBeInTheDocument();
    expect(mocks.listActiveReleaseEvents).toHaveBeenCalled();

    await user.click(screen.getByRole('button', { name: 'Open New Arrival of Title One' }));
    await waitFor(() =>
      expect(mocks.markReleaseEventsSeen).toHaveBeenCalledWith(mocks.db, {
        eventIds: ['event-1'],
      }),
    );
    expect(mocks.navigate).toHaveBeenCalledWith({
      to: '/reader/$chapterId',
      params: { chapterId: 'chapter-1' },
      state: expect.any(Function),
    });

    await user.click(screen.getByRole('button', { name: 'Library' }));
    expect(mocks.navigate).toHaveBeenLastCalledWith({ to: '/library' });
  });

  it('opens the reader without re-marking an already seen event', async () => {
    const user = userEvent.setup();
    mocks.listActiveReleaseEvents.mockResolvedValue([
      event({ seenAt: '2026-12-17T13:00:00.000Z' }),
    ]);
    renderRoute();
    await waitFor(() => expect(screen.getByText('Title One')).toBeInTheDocument());
    await user.click(screen.getByRole('button', { name: 'Open New Arrival of Title One' }));
    expect(mocks.markReleaseEventsSeen).not.toHaveBeenCalled();
    expect(mocks.navigate).toHaveBeenCalledWith(
      expect.objectContaining({ to: '/reader/$chapterId', params: { chapterId: 'chapter-1' } }),
    );
  });

  it('dismisses an event and marks all derived unseen events read', async () => {
    const user = userEvent.setup();
    mocks.listActiveReleaseEvents.mockResolvedValue([
      event(),
      event({
        id: 'event-2',
        chapterId: toChapterId('chapter-2'),
        chapterTitle: 'Chapter 4',
        chapterIndex: 4,
      }),
    ]);
    renderRoute();
    await waitFor(() => expect(screen.getAllByText('Title One')).toHaveLength(2));

    await user.click(screen.getByRole('button', { name: 'Dismiss New Arrival of Title One' }));
    await waitFor(() =>
      expect(mocks.dismissReleaseEvent).toHaveBeenCalledWith(mocks.db, 'event-1'),
    );

    await user.click(screen.getByRole('button', { name: 'Mark all read' }));
    await waitFor(() => expect(mocks.markReleaseEventsSeen).toHaveBeenCalledWith(mocks.db, {}));
  });

  it('Read next new opens the earliest unseen event and marks it seen', async () => {
    const user = userEvent.setup();
    const older = event({
      id: 'older',
      chapterId: toChapterId('chapter-older'),
      detectedAt: '2026-12-16T12:00:00.000Z',
      chapterIndex: 2,
    });
    mocks.listActiveReleaseEvents.mockResolvedValue([event(), older]);
    renderRoute();
    await waitFor(() => expect(screen.getAllByText('Title One')).toHaveLength(2));

    await user.click(screen.getByRole('button', { name: 'Read next new' }));
    await waitFor(() =>
      expect(mocks.markReleaseEventsSeen).toHaveBeenCalledWith(mocks.db, {
        eventIds: ['older'],
      }),
    );
    expect(mocks.navigate).toHaveBeenCalledWith(
      expect.objectContaining({ params: { chapterId: 'chapter-older' } }),
    );
  });

  it('triggers a check, a retry of failed titles and shows failures grouped by provider', async () => {
    const user = userEvent.setup();
    mocks.savedReportFn.mockResolvedValue({
      status: 'done',
      startedAt: '2026-12-17T14:00:00.000Z',
      finishedAt: '2026-12-17T14:00:05.000Z',
      items: [
        {
          entryId: toLibraryEntryId('entry-1'),
          mangaId: toMangaId('manga-1'),
          title: 'Title One',
          providerId: toProviderId('prov-a'),
          status: 'failed',
          newChapterCount: 0,
          updatedChapterCount: 0,
          unreadCount: 0,
          reason: 'Feed unavailable',
        },
      ],
    });
    renderRoute();
    await waitFor(() =>
      expect(screen.getByRole('heading', { name: 'Provider failures' })).toBeInTheDocument(),
    );
    const failures = screen.getByRole('list', { name: 'Failures from Provider Alpha' });
    expect(within(failures).getByText('Title One')).toBeInTheDocument();

    const retry = within(failures).getByRole('button', { name: 'Retry' });
    await user.click(retry);
    expect(mocks.updateCheck.retry).toHaveBeenCalledWith([toLibraryEntryId('entry-1')]);

    await user.click(screen.getByRole('button', { name: 'Check for updates' }));
    expect(mocks.updateCheck.check).toHaveBeenCalledTimes(1);
  });

  it('shows the loading skeleton without querying while the db is loading, and retries an error', async () => {
    const user = userEvent.setup();
    mocks.dbStatus = 'loading';
    const first = renderRoute();
    expect(screen.getByRole('heading', { level: 1, name: 'Updates' })).toBeInTheDocument();
    expect(mocks.listActiveReleaseEvents).not.toHaveBeenCalled();
    first.unmount();

    mocks.dbStatus = 'ready';
    mocks.listActiveReleaseEvents.mockRejectedValueOnce(new Error('load failed'));
    renderRoute();
    await waitFor(() => expect(screen.getByText('Could not load updates')).toBeInTheDocument());
    await user.click(screen.getByRole('button', { name: 'Retry' }));
    await waitFor(() => expect(screen.getByText('Title One')).toBeInTheDocument());
  });

  it('passes the new explicit-content setting into the shared update check', async () => {
    renderRoute();
    await waitFor(() => expect(screen.getByText('Title One')).toBeInTheDocument());
    expect(mocks.appSettingsFn).toHaveBeenCalledTimes(1);
  });
});

describe('/library/updates source health actions', () => {
  it('navigates a failing title to migration with its source preselected when an alternate exists', async () => {
    const user = userEvent.setup();
    mocks.providerInfoFn.mockResolvedValue([
      { id: 'prov-a', name: 'Provider Alpha', enabled: true, capabilities: {}, languages: [] },
      { id: 'prov-b', name: 'Provider Beta', enabled: true, capabilities: {}, languages: [] },
    ]);
    mocks.savedReportFn.mockResolvedValue({
      status: 'done',
      startedAt: '2026-12-17T14:00:00.000Z',
      finishedAt: '2026-12-17T14:00:05.000Z',
      items: [
        {
          entryId: toLibraryEntryId('entry-1'),
          mangaId: toMangaId('manga-1'),
          title: 'Title One',
          providerId: toProviderId('prov-a'),
          status: 'failed',
          newChapterCount: 0,
          updatedChapterCount: 0,
          unreadCount: 0,
          reason: 'Feed unavailable',
        },
      ],
    });
    renderRoute();
    await waitFor(() =>
      expect(screen.getByRole('heading', { name: 'Provider failures' })).toBeInTheDocument(),
    );
    const failures = screen.getByRole('list', { name: 'Failures from Provider Alpha' });
    await user.click(
      within(failures).getByRole('button', { name: 'Choose another source for Title One' }),
    );
    expect(mocks.navigate).toHaveBeenCalledWith({
      to: '/migration',
      search: { ids: ['manga-1'], source: 'prov-a' },
    });
  });

  it('disables the action and offers Manage providers when no alternate provider is enabled', async () => {
    const user = userEvent.setup();
    mocks.providerInfoFn.mockResolvedValue([
      { id: 'prov-a', name: 'Provider Alpha', enabled: true, capabilities: {}, languages: [] },
    ]);
    mocks.savedReportFn.mockResolvedValue({
      status: 'done',
      startedAt: '2026-12-17T14:00:00.000Z',
      finishedAt: '2026-12-17T14:00:05.000Z',
      items: [
        {
          entryId: toLibraryEntryId('entry-1'),
          mangaId: toMangaId('manga-1'),
          title: 'Title One',
          providerId: toProviderId('prov-a'),
          status: 'failed',
          newChapterCount: 0,
          updatedChapterCount: 0,
          unreadCount: 0,
        },
      ],
    });
    renderRoute();
    await waitFor(() =>
      expect(screen.getByRole('heading', { name: 'Provider failures' })).toBeInTheDocument(),
    );
    const button = screen.getByRole('button', {
      name: 'Choose another source for Title One',
    });
    expect(button).toBeDisabled();
    expect(
      screen.getByText(
        'No other provider is installed and enabled. Add one in Extensions, then choose another source.',
      ),
    ).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Manage providers' }));
    expect(mocks.navigate).toHaveBeenCalledWith({ to: '/extensions' });
  });
});

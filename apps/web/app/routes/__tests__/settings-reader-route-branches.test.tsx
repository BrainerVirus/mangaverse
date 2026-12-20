/**
 * @vitest-environment jsdom
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import '@testing-library/jest-dom/vitest';
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type * as SettingsModule from '@/features/settings';

const mocks = vi.hoisted(() => ({
  db: { id: 'db' } as unknown,
  dbStatus: 'ready' as string,
  retryDb: vi.fn<(...args: any[]) => any>(),
  search: {} as Record<string, unknown>,
  history: { canGoBack: () => true } as unknown,
  captured: null as Record<string, unknown> | null,
  data: {
    settings: { readingMode: 'rtl' },
    global: { readingMode: 'ltr' },
    overrides: { readingMode: 'rtl' },
  } as unknown,
  fetchReaderSettings: vi.fn<(...args: never[]) => Promise<unknown>>(),
  getTitleReaderSettingsLayers: vi.fn<(...args: never[]) => Promise<unknown>>(),
  writeReaderSettings: vi.fn<(...args: never[]) => Promise<void>>(),
  saveReaderSettingsLayout: vi.fn<() => Promise<void>>(),
  getChapter: vi.fn<() => Promise<unknown>>(),
  listMangaTagLabels: vi.fn<() => Promise<unknown>>(),
  mapChapterToReaderChapter: vi.fn<(stored: unknown) => unknown>(),
  goBackIfMarked: vi.fn<(...args: never[]) => boolean>(),
  schedule: vi.fn<(entry: unknown, merge: unknown) => void>(),
  flush: vi.fn<(...args: any[]) => any>(),
  cancel: vi.fn<(...args: any[]) => any>(),
  writeCalls: [] as {
    entry: { revision: number; input: Record<string, unknown> };
    write: (entry: unknown) => void;
    merge: (previous: unknown, incoming: unknown) => unknown;
  }[],
}));

vi.mock('@tanstack/react-router', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    createLazyFileRoute: () => (options: Record<string, unknown>) => ({
      options,
      useSearch: () => mocks.search,
    }),
    useRouter: () => ({ history: mocks.history }),
    Link: (props: Record<string, unknown>) => {
      const { children, onClick, ...rest } = props;
      return (
        // oxlint-disable-next-line jsx-a11y/anchor-is-valid -- test stand-in for the router Link
        <a
          href="/reader/chapter"
          onClick={onClick as never}
          data-to={String(rest.to)}
          data-replace={String(rest.replace)}
        >
          {children as never}
        </a>
      );
    },
  };
});

vi.mock('@/features/settings/components/ReaderSettingsPage.js', () => ({
  ReaderSettingsPage: (props: Record<string, unknown>) => {
    mocks.captured = props;
    return <div data-testid="reader-settings-page">{props.returnLink as never}</div>;
  },
}));

vi.mock('@/features/settings', async (importOriginal) => {
  const actual = await importOriginal<typeof SettingsModule>();
  return {
    ...actual,
    fetchReaderSettings: (...args: unknown[]) => mocks.fetchReaderSettings(...(args as never[])),
    writeReaderSettings: (...args: unknown[]) => mocks.writeReaderSettings(...(args as never[])),
    READER_SETTINGS_MUTATION_SCOPE: 'reader-settings',
    settingsQueryKeys: {
      reader: () => ['settings', 'reader'],
      readerChapter: (title?: string, chapter?: string) => [
        'settings',
        'reader-chapter',
        title,
        chapter,
      ],
    },
  };
});

vi.mock('@/data/reader-repository', () => ({
  getChapter: () => mocks.getChapter(),
  listMangaTagLabels: () => mocks.listMangaTagLabels(),
}));

vi.mock('@/data/settings-repository', () => ({
  getTitleReaderSettingsLayers: (...args: unknown[]) =>
    mocks.getTitleReaderSettingsLayers(...(args as never[])),
}));

vi.mock('@app/reader/core', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    mapChapterToReaderChapter: (stored: unknown) => mocks.mapChapterToReaderChapter(stored),
  };
});

vi.mock('../../providers/local-db-provider.js', () => ({
  useLocalDb: () => mocks.db,
  useLocalDbStatus: () => mocks.dbStatus,
  useLocalDbRetry: () => mocks.retryDb,
}));

vi.mock('../../lib/feedback.js', () => ({
  saveFeedback: (message: string) => ({ feedback: { surface: 'toast', message } }),
}));

vi.mock('../../lib/navigation-history.js', () => ({
  goBackIfMarked: (...args: unknown[]) => mocks.goBackIfMarked(...(args as never[])),
}));

vi.mock('../../queries/query-timing.js', () => ({ QUERY_GC_TIMES: { settings: 1000 } }));

vi.mock('../../lib/use-coalesced-settings-write.js', () => ({
  useCoalescedSettingsWrite: (write: (entry: unknown) => void) => ({
    schedule: (
      entry: { revision: number; input: Record<string, unknown> },
      merge: (previous: unknown, incoming: unknown) => unknown,
    ) => {
      mocks.schedule(entry, merge);
      mocks.writeCalls.push({ entry, write, merge });
    },
    flush: () => mocks.flush(),
    cancel: () => mocks.cancel(),
  }),
}));

import { Route } from '../settings.reader.lazy.js';

const SettingsReaderRoute = (Route.options as { component: () => JSX.Element }).component;

function renderRoute(client = new QueryClient({ defaultOptions: { queries: { retry: false } } })) {
  const invalidate = vi.spyOn(client, 'invalidateQueries').mockResolvedValue(undefined);
  const cancelQueries = vi.spyOn(client, 'cancelQueries').mockResolvedValue(undefined);
  const setQueryData = vi.spyOn(client, 'setQueryData');
  const utils = render(
    <QueryClientProvider client={client}>
      <SettingsReaderRoute />
    </QueryClientProvider>,
  );
  return { ...utils, client, invalidate, cancelQueries, setQueryData };
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.db = { id: 'db' };
  mocks.dbStatus = 'ready';
  mocks.retryDb = vi.fn<(...args: any[]) => any>();
  mocks.search = {};
  mocks.captured = null;
  mocks.data = {
    settings: { readingMode: 'rtl' },
    global: { readingMode: 'ltr' },
    overrides: { readingMode: 'rtl' },
  };
  mocks.fetchReaderSettings.mockImplementation(async () => mocks.data);
  mocks.getTitleReaderSettingsLayers.mockImplementation(async () => mocks.data);
  mocks.writeReaderSettings.mockResolvedValue(undefined);
  mocks.getChapter.mockResolvedValue({
    id: 'ch-1',
    mangaId: 'manga-1',
    title: 'Chapter 1',
    pages: [],
  });
  mocks.listMangaTagLabels.mockResolvedValue(['Action']);
  mocks.mapChapterToReaderChapter.mockReturnValue({ pages: [{ index: 0 }] });
  mocks.goBackIfMarked.mockReturnValue(false);
  mocks.writeCalls = [];
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1200 });
  Object.defineProperty(window, 'innerHeight', { configurable: true, value: 800 });
});

afterEach(() => {
  cleanup();
});

describe('/settings/reader route branches', () => {
  it('uses global query and reset props for the plain page, and title props for a title', async () => {
    const { unmount } = renderRoute();
    await waitFor(() => expect(mocks.captured?.settings).toEqual(mocks.data.settings));
    expect(mocks.fetchReaderSettings).toHaveBeenCalledWith(mocks.db);
    expect(mocks.captured).toMatchObject({
      settings: mocks.data.settings,
      isLoading: false,
      isError: false,
      onResetGlobal: expect.any(Function),
      isResettingGlobal: false,
    });
    expect(mocks.captured?.titleScope).toBeUndefined();
    expect(mocks.captured?.chapterContext).toBeUndefined();
    await act(async () => {
      (mocks.captured!.onResetGlobal as () => void)();
    });
    await waitFor(() =>
      expect(mocks.writeReaderSettings).toHaveBeenCalledWith(mocks.db, {
        scope: 'global',
        patch: null,
      }),
    );
    unmount();

    vi.clearAllMocks();
    mocks.search = { title: 'manga-1' };
    renderRoute();
    await waitFor(() => expect(mocks.captured?.settings).toEqual(mocks.data.settings));
    expect(mocks.getTitleReaderSettingsLayers).toHaveBeenCalledWith(mocks.db, 'manga-1');
    expect(mocks.captured?.titleScope).toMatchObject({
      overrides: mocks.data.overrides,
      onReset: expect.any(Function),
      isResetting: false,
    });
    expect(mocks.captured?.onResetGlobal).toBeUndefined();
  });

  it('reports loading, error and retry behavior for db and query failures', async () => {
    mocks.dbStatus = 'loading';
    mocks.db = null;
    const { unmount } = renderRoute();
    await waitFor(() => expect(mocks.captured).not.toBeNull());
    expect(mocks.captured?.isLoading).toBe(true);
    expect(mocks.captured?.isError).toBe(false);
    expect(mocks.captured?.onRetryLoad).toBeTypeOf('function');
    unmount();

    mocks.db = { id: 'db' };
    mocks.dbStatus = 'error';
    renderRoute();
    await waitFor(() => expect(mocks.captured).not.toBeNull());
    expect(mocks.captured?.isError).toBe(true);
    (mocks.captured!.onRetryLoad as () => void)();
    expect(mocks.retryDb).toHaveBeenCalled();
    cleanup();

    mocks.dbStatus = 'ready';
    mocks.fetchReaderSettings.mockRejectedValue(new Error('read failed'));
    const { invalidate } = renderRoute();
    await waitFor(() => expect(mocks.captured?.isError).toBe(true));
    (mocks.captured!.onRetryLoad as () => void)();
    expect(invalidate).toHaveBeenCalled();
  });

  it('builds chapter context, orientation and return link, responding to viewport resize', async () => {
    mocks.search = { title: 'manga-1', chapter: 'ch-1' };
    const add = vi.spyOn(window, 'addEventListener');
    const remove = vi.spyOn(window, 'removeEventListener');
    const { unmount } = renderRoute();
    await waitFor(() => expect(mocks.captured?.chapterContext).toBeDefined());
    expect(mocks.captured?.chapterContext).toEqual({
      pages: [{ index: 0 }],
      tags: ['Action'],
      viewport: { orientation: 'landscape' },
    });
    expect(mocks.captured?.returnLink).toBeDefined();
    expect(add).toHaveBeenCalledWith('resize', expect.any(Function));

    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 600 });
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: 900 });
    await act(async () => {
      window.dispatchEvent(new Event('resize'));
    });
    await waitFor(() =>
      expect(mocks.captured?.chapterContext).toMatchObject({
        viewport: { orientation: 'portrait' },
      }),
    );
    unmount();
    expect(remove).toHaveBeenCalledWith('resize', expect.any(Function));
  });

  it('omits chapter context when chapter is missing, stale or db is unavailable', async () => {
    mocks.search = { title: 'manga-1', chapter: 'ch-1' };
    mocks.getChapter.mockResolvedValue(undefined);
    const { unmount } = renderRoute();
    await waitFor(() => expect(mocks.captured).not.toBeNull());
    expect(mocks.captured?.chapterContext).toBeUndefined();
    unmount();

    vi.clearAllMocks();
    mocks.getChapter.mockResolvedValue({ id: 'ch-1', mangaId: 'other-manga', pages: [] });
    renderRoute();
    await waitFor(() => expect(mocks.getChapter).toHaveBeenCalled());
    expect(mocks.captured?.chapterContext).toBeUndefined();
    cleanup();

    vi.clearAllMocks();
    mocks.search = { chapter: 'ch-1' };
    renderRoute();
    await waitFor(() => expect(mocks.captured).not.toBeNull());
    expect(mocks.getChapter).not.toHaveBeenCalled();
    expect(mocks.captured?.chapterContext).toBeUndefined();
  });

  it('wires the return link click modifiers, navigation mark and flush', async () => {
    mocks.search = { title: 'manga-1', chapter: 'ch-1' };
    const { getByText } = renderRoute();
    await waitFor(() => expect(mocks.captured?.returnLink).toBeDefined());
    const link = getByText('Back to chapter');
    fireEvent.click(link);
    expect(mocks.flush).toHaveBeenCalled();
    expect(mocks.goBackIfMarked).toHaveBeenCalledWith(mocks.history, 'reader-settings');

    for (const init of [
      { metaKey: true },
      { ctrlKey: true },
      { altKey: true },
      { shiftKey: true },
    ]) {
      mocks.flush.mockClear();
      fireEvent(link, new MouseEvent('click', { bubbles: true, cancelable: true, ...init }));
      expect(mocks.flush).toHaveBeenCalledTimes(1);
    }

    mocks.goBackIfMarked.mockReturnValue(true);
    mocks.flush.mockClear();
    const event = new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 });
    fireEvent(link, event);
    expect(event.defaultPrevented).toBe(true);
  });

  it('merges optimistic editor changes and schedules coalesced writes for global and title scopes', async () => {
    mocks.search = { title: 'manga-1' };
    const { client, cancelQueries, setQueryData } = renderRoute();
    await waitFor(() => expect(mocks.captured?.settings).toEqual(mocks.data.settings));
    const pageQueryKey = ['settings', 'reader', 'title', 'manga-1'];
    client.setQueryData(pageQueryKey, mocks.data);

    (mocks.captured!.onChange as (patch: unknown) => void)({ readingMode: 'vertical' });
    expect(cancelQueries).toHaveBeenCalledWith({ queryKey: pageQueryKey });
    expect(setQueryData).toHaveBeenCalledWith(
      pageQueryKey,
      expect.objectContaining({
        settings: { readingMode: 'vertical' },
        overrides: { readingMode: 'vertical' },
      }),
    );
    expect(mocks.writeCalls[0]?.entry).toEqual({
      revision: 1,
      input: { scope: 'title', mangaId: 'manga-1', patch: { readingMode: 'vertical' } },
    });
    const merged = mocks.writeCalls[0]!.merge(
      { input: { patch: { keepScreenOn: false } }, revision: 1 },
      { input: { patch: { readingMode: 'vertical' } }, revision: 2 },
    ) as { input: { patch: unknown } };
    expect(merged.input.patch).toEqual({ keepScreenOn: false, readingMode: 'vertical' });

    // With no cached page, changes are ignored.
    mocks.writeCalls = [];
    client.removeQueries({ queryKey: pageQueryKey });
    (mocks.captured!.onChange as (patch: unknown) => void)({ keepScreenOn: true });
    expect(mocks.writeCalls).toHaveLength(0);

    (mocks.captured!.onInteractionEnd as () => void)();
    expect(mocks.flush).toHaveBeenCalled();
    cleanup();

    vi.clearAllMocks();
    mocks.search = {};
    mocks.writeCalls = [];
    const global = renderRoute();
    await waitFor(() => expect(mocks.captured?.settings).toEqual(mocks.data.settings));
    global.client.setQueryData(['settings', 'reader'], mocks.data);
    (mocks.captured!.onChange as (patch: unknown) => void)({ readingMode: 'ltr' });
    expect(mocks.writeCalls[0]?.entry).toEqual({
      revision: 1,
      input: { scope: 'global', patch: { readingMode: 'ltr' } },
    });
  });

  it('resets settings, cancels pending coalesced writes and invalidates only current revisions', async () => {
    mocks.data = {
      settings: { readingMode: 'rtl' },
      global: { readingMode: 'ltr' },
      overrides: {},
    };
    mocks.search = { title: 'manga-1' };
    let resolveWrite!: () => void;
    mocks.writeReaderSettings.mockImplementation(
      () => new Promise<void>((resolve) => (resolveWrite = resolve)),
    );
    const { client, invalidate, cancelQueries } = renderRoute();
    await waitFor(() => expect(mocks.captured?.settings).toEqual(mocks.data.settings));
    client.setQueryData(['settings', 'reader', 'title', 'manga-1'], mocks.data);
    const reset = mocks.captured?.titleScope as { onReset: () => void };
    await act(async () => {
      reset.onReset();
    });
    expect(mocks.cancel).toHaveBeenCalled();
    expect(cancelQueries).toHaveBeenCalled();
    expect(mocks.writeReaderSettings).toHaveBeenCalledWith(mocks.db, {
      scope: 'title',
      mangaId: 'manga-1',
      patch: null,
    });
    await waitFor(() => expect(mocks.captured?.titleScope).toMatchObject({ isResetting: true }));
    const invalidationsBefore = invalidate.mock.calls.length;
    await act(async () => {
      resolveWrite();
    });
    await waitFor(() => expect(mocks.captured?.titleScope).toMatchObject({ isResetting: false }));
    expect(invalidate.mock.calls.length).toBeGreaterThan(invalidationsBefore);

    // Stale revision must not invalidate after a newer edit lands.
    const resolvers: (() => void)[] = [];
    mocks.writeReaderSettings.mockImplementation(
      () => new Promise<void>((resolve) => resolvers.push(resolve)),
    );
    const titleScope = mocks.captured?.titleScope as { onReset: () => void };
    await act(async () => {
      titleScope.onReset();
    });
    await waitFor(() => expect(resolvers).toHaveLength(1));
    const staleCount = invalidate.mock.calls.length;
    (mocks.captured!.onChange as (patch: unknown) => void)({ keepScreenOn: false });
    await act(async () => {
      resolvers[0]!();
    });
    await waitFor(() => expect(mocks.writeCalls.length).toBeGreaterThan(0));
    expect(invalidate.mock.calls.length).toBe(staleCount);
  });

  it('throws in the write mutation when the database is unavailable', async () => {
    mocks.search = {};
    mocks.db = null;
    renderRoute();
    await waitFor(() => expect(mocks.captured).not.toBeNull());
    await act(async () => {
      (mocks.captured!.onResetGlobal as () => void)();
    });
    await waitFor(() => expect(mocks.writeReaderSettings).not.toHaveBeenCalled());
  });

  it('handles title writes without overrides in page data', async () => {
    mocks.data = { settings: { readingMode: 'rtl' }, global: { readingMode: 'ltr' } };
    mocks.search = { title: 'manga-1' };
    renderRoute();
    await waitFor(() => expect(mocks.captured?.settings).toEqual(mocks.data.settings));
    expect(mocks.captured?.titleScope).toMatchObject({
      onReset: expect.any(Function),
      isResetting: false,
    });
    expect((mocks.captured!.titleScope as { overrides?: unknown }).overrides).toBeUndefined();
  });
});

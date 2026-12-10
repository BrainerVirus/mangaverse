// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { toReaderEngineSettings, type ReaderPageData } from '@app/reader/core';
import type { ReaderScreenProps } from '@app/reader/react';
import { getDefaultReaderSettings, toChapterId, toChapterPageId, toMangaId } from '@app/shared';
import type * as RouterModule from '@tanstack/react-router';

const {
  persistReaderProgress,
  writeReaderSettings,
  fetchReaderPage,
  setChapterCompleted,
  markPreviousChaptersCompleted,
} = vi.hoisted(() => ({
  persistReaderProgress: vi.fn<(...args: unknown[]) => Promise<void>>(async () => {}),
  writeReaderSettings: vi.fn<(...args: unknown[]) => Promise<void>>(async () => {}),
  fetchReaderPage: vi.fn<(...args: unknown[]) => Promise<ReaderPageData>>(),
  setChapterCompleted: vi.fn<(...args: unknown[]) => Promise<unknown>>(async () => ({ ok: true })),
  markPreviousChaptersCompleted: vi.fn<(...args: unknown[]) => Promise<unknown>>(async () => ({
    ok: true,
    value: { updated: 0 },
  })),
}));

const reported: string[] = [];
vi.mock('@tanstack/react-router', async (importOriginal) => ({
  ...(await importOriginal<typeof RouterModule>()),
  useNavigate: () => vi.fn<() => Promise<void>>(async () => {}),
}));
vi.mock('../../providers/local-db-provider.js', () => ({
  useLocalDb: () => ({ id: 'fake-db' }),
  useLocalDbStatus: () => 'ready',
  useLocalDbRetry: () => () => {},
  useReportPersistenceError: () => (message: string) => reported.push(message),
}));
vi.mock('../../queries/provider-query-options.js', () => ({
  ensureProviderChapterPages: vi.fn<() => Promise<void>>(async () => {}),
}));
let screenProps: ReaderScreenProps | undefined;
vi.mock('@app/reader/react', () => ({
  ReaderScreen: (props: ReaderScreenProps) => {
    screenProps = props;
    return null;
  },
}));
vi.mock('@/features/reader/data/fetch-reader-page.js', () => ({ fetchReaderPage }));
vi.mock('@/features/reader/data/persist-reader-progress.js', () => ({ persistReaderProgress }));
vi.mock('@/features/settings', () => ({
  READER_SETTINGS_MUTATION_SCOPE: 'reader-settings',
  writeReaderSettings,
  settingsQueryKeys: { reader: () => ['settings', 'reader'] },
}));
vi.mock('@app/db', () => ({ setChapterCompleted, markPreviousChaptersCompleted }));

import { Route } from '@/routes/reader.$chapterId.lazy.js';
import { Route as ReaderRouteConfig } from '@/routes/reader.$chapterId.js';
import { useLayoutStore } from '@/stores/useLayoutStore.js';

const chapterId = toChapterId('dev-md-ch-1');
const mangaId = toMangaId('dev-md-manga-1');
const globalSettings = getDefaultReaderSettings();
const titleOverrides = { readingMode: 'rtl' } as const;
const settings = { ...globalSettings, ...titleOverrides };
const baseData: ReaderPageData = {
  mangaId,
  chapterId,
  settings,
  globalSettings,
  titleOverrides,
  engineSettings: toReaderEngineSettings(settings, { globalSettings, titleOverrides }),
  providerId: 'mangadex',
  initialPageIndex: 0,
  chapter: {
    id: chapterId,
    mangaId,
    title: 'Ch. 1',
    pages: [
      { id: toChapterPageId('page-0'), index: 0, image: { url: 'https://example.test/0.jpg' } },
    ],
    pageCount: 1,
  },
};

function reader() {
  if (!screenProps) throw new Error('The reader screen did not render.');
  return screenProps;
}

async function renderRoute() {
  vi.spyOn(Route, 'useParams' as never).mockReturnValue({ chapterId } as never);
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <Route.options.component />
    </QueryClientProvider>,
  );
  await waitFor(() => expect(reader().data).toBeDefined());
}

async function enterReader(preload: boolean): Promise<void> {
  const beforeLoad: unknown = ReaderRouteConfig.options.beforeLoad;
  if (typeof beforeLoad !== 'function') throw new Error('The reader route has no beforeLoad.');
  await (beforeLoad as (context: { preload: boolean }) => unknown)({ preload });
}

describe('/reader/$chapterId persistence reporting', () => {
  beforeEach(() => {
    screenProps = undefined;
    reported.length = 0;
    vi.clearAllMocks();
    fetchReaderPage.mockResolvedValue(baseData);
  });

  it('sends chapter read state to the repository without leaving the reader', async () => {
    await renderRoute();
    await act(async () => {
      await reader().onMarkRead?.(false);
      await reader().onMarkPreviousRead?.();
    });
    expect(setChapterCompleted).toHaveBeenCalledWith(expect.anything(), chapterId, false);
    expect(markPreviousChaptersCompleted).toHaveBeenCalledWith(expect.anything(), chapterId);
  });

  it('Given two title edits in one quiet window, then one scoped command carries both fields', async () => {
    await renderRoute();
    act(() => {
      reader().onChangeSettings?.({ fitMode: 'width' }, 'title');
      reader().onChangeSettings?.({ keepScreenOn: false }, 'title');
    });
    await waitFor(() => expect(writeReaderSettings).toHaveBeenCalledTimes(1));
    expect(writeReaderSettings).toHaveBeenCalledExactlyOnceWith(expect.anything(), {
      scope: 'title',
      mangaId,
      patch: { fitMode: 'width', keepScreenOn: false },
    });
  });

  it('Given quick edits in both scopes, then the host gets two distinct commands and the title still wins', async () => {
    await renderRoute();
    act(() => {
      reader().onChangeSettings?.({ fitMode: 'width' }, 'title');
      reader().onChangeSettings?.({ readingMode: 'vertical', fitMode: 'height' }, 'global');
    });
    await waitFor(() =>
      expect(reader().data?.globalSettings).toMatchObject({
        readingMode: 'vertical',
        fitMode: 'height',
      }),
    );
    expect(reader().data?.engineSettings).toMatchObject({ readingMode: 'rtl', fitMode: 'width' });
    await waitFor(() => expect(writeReaderSettings).toHaveBeenCalledTimes(2));
    expect(writeReaderSettings).toHaveBeenNthCalledWith(1, expect.anything(), {
      scope: 'title',
      mangaId,
      patch: { fitMode: 'width' },
    });
    expect(writeReaderSettings).toHaveBeenNthCalledWith(2, expect.anything(), {
      scope: 'global',
      patch: { readingMode: 'vertical', fitMode: 'height' },
    });
  });

  it('Given the route is preloaded, chrome stays as-is; opening it hides chrome', async () => {
    useLayoutStore.getState().setReaderChrome(true);
    await enterReader(true);
    expect(useLayoutStore.getState().readerChromeVisible).toBe(true);
    await enterReader(false);
    expect(useLayoutStore.getState().readerChromeVisible).toBe(false);
  });

  it('Given a rejected progress write, then the failure reaches the report sink', async () => {
    persistReaderProgress.mockRejectedValueOnce(new Error('progress write rejected'));
    await renderRoute();
    // Initial progress is enough to exercise the write; the repository is the boundary here.
    reader().onPersistProgress?.({
      chapterId,
      mangaId,
      pageIndex: 0,
      readPercent: 100,
      completed: true,
      timestamp: '2026-12-05T00:00:00Z',
    });
    await waitFor(() => expect(reported.join(' ')).toContain('could not be saved'));
  });

  it('Given a rejected settings patch, then the failure is reported and the durable value returns', async () => {
    writeReaderSettings.mockRejectedValueOnce(new Error('settings rejected'));
    await renderRoute();
    await act(async () => {
      reader().onChangeSettings?.({ readingMode: 'ltr' }, 'title');
    });
    await waitFor(() => expect(reader().data?.settings.readingMode).toBe('ltr'));
    await waitFor(() => expect(reported.join(' ')).toContain('could not be saved'));
    await waitFor(() => expect(reader().data?.settings.readingMode).toBe('rtl'));
  });
});

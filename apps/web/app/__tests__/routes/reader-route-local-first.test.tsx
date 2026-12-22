// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createRoot, type Root } from 'react-dom/client';
import { act } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { getDefaultReaderSettings, toChapterPageId } from '@app/shared';

const { fetchReaderPage, ensureProviderChapterPages } = vi.hoisted(() => ({
  fetchReaderPage: vi.fn<(...args: unknown[]) => Promise<unknown>>(),
  ensureProviderChapterPages: vi.fn<(...args: unknown[]) => Promise<void>>(),
}));

const DEV_CHAPTER = 'dev-md-ch-c7649b69-6d7a-466c-a428-ab9b086ebe35';
const DEV_MANGA = 'dev-md-dc332d04-d3b0-413c-a767-70f5e451b031';

let screenProps: Record<string, unknown> = {};

vi.mock('../../providers/local-db-provider.js', () => ({
  useLocalDb: () => ({ id: 'fake-db' }),
  useLocalDbStatus: () => 'ready',
  useLocalDbRetry: () => () => {},
  useReportPersistenceError: () => () => {},
}));
vi.mock('../../components/PersistenceErrorBanner.js', () => ({
  PersistenceErrorBanner: () => null,
}));
vi.mock('../../queries/provider-query-options.js', () => ({
  ensureProviderChapterPages,
}));
vi.mock('@app/reader/core', () => ({
  applyPageShapeDecision: (data: unknown) => data,
  isUsableMeasurement: () => false,
  pageHasSize: () => false,
  resolveAutoStripSwitch: () => undefined,
  readerQueryKeys: {
    chapter: (id: string) => ['reader', 'chapter', id],
    chapterHydration: (id: string) => ['reader', 'chapter-hydration', id],
  },
}));
vi.mock('@app/reader/react', () => ({
  ReaderScreen: (props: Record<string, unknown>) => {
    screenProps = props;
    return null;
  },
}));
vi.mock('@/features/reader/data/fetch-reader-page.js', () => ({ fetchReaderPage }));
vi.mock('@/features/settings', () => ({
  READER_SETTINGS_MUTATION_SCOPE: 'reader-settings',
  writeReaderSettings: vi.fn<() => Promise<void>>(async () => {}),
  settingsQueryKeys: { reader: () => ['settings', 'reader'] },
}));

import { Route } from '@/routes/reader.$chapterId.lazy.js';

function readerData(pageCount: number, chapterId = DEV_CHAPTER) {
  const settings = getDefaultReaderSettings();
  const pages = Array.from({ length: pageCount }, (_value, index) => ({
    id: toChapterPageId(`page-${index}`),
    index,
    image: { url: `https://example.com/${index}.jpg` },
  }));
  return {
    chapter: {
      id: chapterId,
      mangaId: DEV_MANGA,
      title: 'Ch. 1 - The Summoner',
      pages,
      pageCount: pages.length,
    },
    mangaId: DEV_MANGA,
    chapterId,
    providerId: 'mangadex',
    initialPageIndex: 0,
    settings,
    engineSettings: settings,
  };
}

function deferred(): { promise: Promise<void>; resolve: () => void } {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

async function renderRoute(
  chapterId = DEV_CHAPTER,
): Promise<{ root: Root; container: HTMLElement; client: QueryClient }> {
  vi.spyOn(Route, 'useParams' as never).mockReturnValue({ chapterId } as never);

  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => {
    root.render(
      <QueryClientProvider client={client}>
        <Route.options.component />
      </QueryClientProvider>,
    );
  });
  return { root, container, client };
}

async function waitForReader(predicate: () => boolean): Promise<void> {
  await act(async () => {
    await vi.waitFor(() => expect(predicate()).toBe(true), { timeout: 2_000 });
  });
}

async function settle(): Promise<void> {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 10));
  });
}

describe('/reader/$chapterId local-first hydration', () => {
  beforeEach(() => {
    screenProps = {};
    fetchReaderPage.mockReset();
    ensureProviderChapterPages.mockReset();
  });

  it('Given a chapter with local pages, When the reader mounts, Then it never calls the provider', async () => {
    fetchReaderPage.mockResolvedValue(readerData(2));
    const { root, container } = await renderRoute();

    await waitForReader(() => screenProps.data !== undefined);
    await settle();

    expect(ensureProviderChapterPages).not.toHaveBeenCalled();
    expect(screenProps.isHydrating).toBe(false);
    expect(screenProps.isHydrationError).toBe(false);

    act(() => root.unmount());
    container.remove();
  });

  it('Given a locally empty chapter, When mounting, Then local metadata and hydrating render before the provider pages arrive', async () => {
    const hydration = deferred();
    fetchReaderPage.mockResolvedValueOnce(readerData(0)).mockResolvedValue(readerData(1));
    ensureProviderChapterPages.mockReturnValue(hydration.promise);

    const { root, container } = await renderRoute();

    await waitForReader(() => ensureProviderChapterPages.mock.calls.length === 1);
    const data = screenProps.data as { chapter: { title: string; pageCount: number } };
    expect(data.chapter.pageCount).toBe(0);
    expect(data.chapter.title).toBe('Ch. 1 - The Summoner');
    expect(screenProps.isHydrating).toBe(true);
    expect(screenProps.isHydrationError).toBe(false);

    await act(async () => {
      hydration.resolve();
      await hydration.promise;
    });
    await waitForReader(() => {
      const next = screenProps.data as { chapter: { pageCount: number } };
      return next.chapter.pageCount === 1;
    });

    expect(screenProps.isHydrating).toBe(false);
    expect(ensureProviderChapterPages).toHaveBeenCalledTimes(1);

    act(() => root.unmount());
    container.remove();
  });

  it('Given provider hydration fails, When rendered, Then local metadata stays and Retry re-runs hydration', async () => {
    fetchReaderPage.mockResolvedValue(readerData(0));
    ensureProviderChapterPages.mockRejectedValueOnce(new Error('provider unavailable'));

    const { root, container } = await renderRoute();

    await waitForReader(() => screenProps.isHydrationError === true);
    const data = screenProps.data as { chapter: { title: string; pageCount: number } };
    expect(data.chapter.title).toBe('Ch. 1 - The Summoner');
    expect(data.chapter.pageCount).toBe(0);
    expect(screenProps.isHydrating).toBe(false);

    fetchReaderPage.mockResolvedValue(readerData(1));
    ensureProviderChapterPages.mockResolvedValueOnce(undefined);
    await act(async () => {
      (screenProps.onRetry as () => void)();
    });
    await waitForReader(() => {
      const next = screenProps.data as { chapter: { pageCount: number } };
      return next.chapter.pageCount === 1;
    });

    expect(ensureProviderChapterPages).toHaveBeenCalledTimes(2);

    act(() => root.unmount());
    container.remove();
  });

  it('Given hydration is in flight, When the local chapter read refreshes, Then the provider is not fetched twice', async () => {
    const hydration = deferred();
    fetchReaderPage.mockResolvedValue(readerData(0));
    ensureProviderChapterPages.mockReturnValue(hydration.promise);

    const { root, container, client } = await renderRoute();

    await waitForReader(() => ensureProviderChapterPages.mock.calls.length === 1);
    await act(async () => {
      await client.invalidateQueries({ queryKey: ['reader', 'chapter', DEV_CHAPTER] });
    });

    expect(ensureProviderChapterPages).toHaveBeenCalledTimes(1);

    await act(async () => {
      hydration.resolve();
      await hydration.promise;
    });
    expect(ensureProviderChapterPages).toHaveBeenCalledTimes(1);

    act(() => root.unmount());
    container.remove();
  });

  it('Given a chapter that is not on this device, When the reader mounts, Then it is missing, not retryable', async () => {
    fetchReaderPage.mockResolvedValue(null);
    const { root, container } = await renderRoute('missing-chapter');

    await waitForReader(() => screenProps.isChapterMissing === true);
    expect(screenProps.isError).toBe(false);
    expect(ensureProviderChapterPages).not.toHaveBeenCalled();

    act(() => root.unmount());
    container.remove();
  });

  it('Given a chapter no provider binding owns, When it has no pages, Then the provider is never called', async () => {
    fetchReaderPage.mockResolvedValue(readerData(0, 'other-ch-1'));
    const { root, container } = await renderRoute('other-ch-1');

    await waitForReader(() => screenProps.data !== undefined);
    await settle();

    expect(ensureProviderChapterPages).not.toHaveBeenCalled();
    expect(screenProps.isHydrating).toBe(false);
    expect(screenProps.isHydrationError).toBe(false);

    act(() => root.unmount());
    container.remove();
  });

  it('Given a warmed next chapter, When it is reopened after reading on, Then no stale page is cached', async () => {
    const next = 'dev-md-ch-next';
    let savedPage = 0;
    fetchReaderPage.mockImplementation(async (_db, id) => ({
      ...readerData(20, String(id)),
      initialPageIndex: id === next ? savedPage : 0,
    }));
    const current = await renderRoute();
    const { client } = current;
    await waitForReader(() => screenProps.data !== undefined);
    await act(async () => {
      (screenProps.onWarmNextChapter as (id: string) => void)(next);
    });
    await settle();
    expect(fetchReaderPage).toHaveBeenCalledWith(expect.anything(), next);
    expect(client.getQueryCache().find({ queryKey: ['reader', 'chapter', next] })).toBeUndefined();
    act(() => current.root.unmount());

    vi.spyOn(Route, 'useParams' as never).mockReturnValue({ chapterId: next } as never);
    const open = async () => {
      screenProps = {};
      const root = createRoot(current.container);
      await act(async () => {
        root.render(
          <QueryClientProvider client={client}>
            <Route.options.component />
          </QueryClientProvider>,
        );
      });
      await waitForReader(() => screenProps.data !== undefined);
      return root;
    };
    const first = await open();
    savedPage = 10;
    act(() => first.unmount());
    await settle();
    expect(client.getQueryData(['reader', 'chapter', next])).toBeUndefined();

    const second = await open();
    expect((screenProps.data as { initialPageIndex: number }).initialPageIndex).toBe(10);
    act(() => second.unmount());
    current.container.remove();
  });
});

/**
 * @vitest-environment jsdom
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import '@testing-library/jest-dom/vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const mocks = vi.hoisted(() => ({
  db: { id: 'fake-db' } as unknown,
  dbStatus: 'loading' as string,
  adapter: { id: 'fake-adapter' },
  navigate: vi.fn<(...args: never[]) => unknown>(),
  createDownloadEngine: vi.fn<(...args: never[]) => unknown>(),
  readDownloadChapter: vi.fn<(...args: never[]) => Promise<unknown>>(),
  loadDownloadChapter: vi.fn<(...args: never[]) => Promise<unknown>>(),
  notifyStorageFull: vi.fn<(...args: never[]) => void>(),
}));

vi.mock('../../../providers/local-db-provider.js', () => ({
  useLocalDb: () => mocks.db,
  useLocalDbStatus: () => mocks.dbStatus,
}));

vi.mock('../../diagnostics/create-app-platform-adapter.js', () => ({
  createAppPlatformAdapter: () => mocks.adapter,
}));

vi.mock('@tanstack/react-router', () => ({
  useNavigate: () => mocks.navigate,
}));

vi.mock('../download-engine.js', () => ({
  createDownloadEngine: mocks.createDownloadEngine,
}));

vi.mock('../load-chapter.js', () => ({
  readDownloadChapter: mocks.readDownloadChapter,
  loadDownloadChapter: mocks.loadDownloadChapter,
}));

vi.mock('../notices.js', () => ({
  notifyDownloadStorageFull: mocks.notifyStorageFull,
}));

import {
  DownloadsProvider,
  useDownloadEngine,
  useDownloadProgress,
} from '../downloads-provider.js';

interface FakeEngine {
  snapshot: { revision: number; active: unknown };
  listeners: Set<() => void>;
  subscribe: ReturnType<typeof vi.fn<(...args: never[]) => () => void>>;
  getSnapshot: ReturnType<typeof vi.fn<() => unknown>>;
  emit(active: unknown): void;
  engine: Record<string, unknown>;
}

function makeEngine(): FakeEngine {
  const listeners = new Set<() => void>();
  const fake: FakeEngine = {
    snapshot: { revision: 0, active: null },
    listeners,
    subscribe: vi.fn<(listener: () => void) => unknown>((listener: () => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    }) as never,
    getSnapshot: vi.fn<() => unknown>(() => fake.snapshot) as never,
    emit(active: unknown) {
      fake.snapshot = { revision: fake.snapshot.revision + 1, active };
      for (const listener of [...listeners]) listener();
    },
    engine: {},
  };
  fake.engine = {
    subscribe: fake.subscribe,
    getSnapshot: fake.getSnapshot,
    start: vi.fn<(...args: never[]) => unknown>(),
    enqueue: vi.fn<() => Promise<unknown>>(async () => undefined),
    cancel: vi.fn<() => Promise<unknown>>(async () => undefined),
    retry: vi.fn<() => Promise<unknown>>(async () => undefined),
    remove: vi.fn<() => Promise<unknown>>(async () => ({ removedPages: 0, removedBytes: 0 })),
  };
  return fake;
}

function Probe() {
  const engine = useDownloadEngine();
  const progress = useDownloadProgress();
  return (
    <output
      data-testid="probe"
      data-engine={engine === null ? 'none' : 'ready'}
      data-progress={
        progress === null
          ? 'none'
          : `${progress.chapterId}:${progress.completedPages}/${progress.pageCount}`
      }
    />
  );
}

function renderProvider(client = new QueryClient()) {
  const invalidate = vi.spyOn(client, 'invalidateQueries');
  const utils = render(
    <QueryClientProvider client={client}>
      <DownloadsProvider>
        <Probe />
      </DownloadsProvider>
    </QueryClientProvider>,
  );
  return { ...utils, client, invalidate };
}

const probe = () => screen.getByTestId('probe');

let fake: FakeEngine;

beforeEach(() => {
  mocks.db = { id: 'fake-db' };
  mocks.dbStatus = 'loading';
  mocks.navigate.mockReset();
  mocks.createDownloadEngine.mockReset();
  mocks.readDownloadChapter.mockReset();
  mocks.loadDownloadChapter.mockReset();
  mocks.notifyStorageFull.mockReset();
  fake = makeEngine();
  mocks.createDownloadEngine.mockReturnValue(fake.engine);
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('DownloadsProvider engine lifecycle', () => {
  it('Given the db is not ready, Then no engine is created and consumers see null', async () => {
    renderProvider();
    await waitFor(() => expect(probe()).toHaveAttribute('data-engine', 'none'));
    expect(mocks.createDownloadEngine).not.toHaveBeenCalled();
    expect(probe()).toHaveAttribute('data-progress', 'none');
  });

  it('Given a ready db, Then the engine is created once with wired callbacks and exposed to consumers', async () => {
    mocks.dbStatus = 'ready';
    renderProvider();

    await waitFor(() => expect(probe()).toHaveAttribute('data-engine', 'ready'));
    expect(mocks.createDownloadEngine).toHaveBeenCalledTimes(1);
    const deps = mocks.createDownloadEngine.mock.calls[0]?.[0] as {
      db: unknown;
      adapter: unknown;
      readChapter: (id: string) => Promise<unknown>;
      loadChapter: (id: string, signal?: unknown) => Promise<unknown>;
      onChanged: () => void;
      onStorageFull: (download: unknown, title?: string) => void;
    };
    expect(deps.db).toEqual({ id: 'fake-db' });
    expect(deps.adapter).toBe(mocks.adapter);

    // The chapter loaders delegate to the load-chapter runtime with this db.
    const signal = new AbortController().signal;
    mocks.readDownloadChapter.mockResolvedValue('read-source');
    mocks.loadDownloadChapter.mockResolvedValue('load-source');
    await expect(deps.readChapter('ch-1')).resolves.toBe('read-source');
    await expect(deps.loadChapter('ch-1', signal)).resolves.toBe('load-source');
    expect(mocks.readDownloadChapter).toHaveBeenCalledWith({ id: 'fake-db' }, 'ch-1');
    expect(mocks.loadDownloadChapter).toHaveBeenCalledWith({ id: 'fake-db' }, 'ch-1', signal);
  });

  it('engine change notifications invalidate downloads, library offline map and storage queries', async () => {
    mocks.dbStatus = 'ready';
    const client = new QueryClient();
    client.setQueryData(['library', 'offline-summaries', ['m1']], new Map());
    const { invalidate } = renderProvider(client);
    await waitFor(() => expect(probe()).toHaveAttribute('data-engine', 'ready'));
    const deps = mocks.createDownloadEngine.mock.calls[0]?.[0] as { onChanged: () => void };

    deps.onChanged();

    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['downloads'] });
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['library', 'offline-summaries'] });
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['storage', 'summary'] });
    expect(client.getQueryState(['library', 'offline-summaries', ['m1']])?.isInvalidated).toBe(
      true,
    );
  });

  it('a storage-full engine event notifies with a callback that navigates to storage', async () => {
    mocks.dbStatus = 'ready';
    renderProvider();
    await waitFor(() => expect(probe()).toHaveAttribute('data-engine', 'ready'));
    const deps = mocks.createDownloadEngine.mock.calls[0]?.[0] as {
      onStorageFull: (download: unknown, title?: string) => void;
    };
    const download = { chapterId: 'ch-1', status: 'failed' };

    deps.onStorageFull(download, 'Chapter 1');

    expect(mocks.notifyStorageFull).toHaveBeenCalledWith(
      download,
      'Chapter 1',
      expect.any(Function),
    );
    const navigateCallback = mocks.notifyStorageFull.mock.calls[0]?.[2] as () => void;
    navigateCallback();
    expect(mocks.navigate).toHaveBeenCalledWith({ to: '/storage' });
  });

  it('Given the provider unmounts before the runtime loads, Then the cancelled load never subscribes a consumer', async () => {
    mocks.dbStatus = 'ready';
    const { unmount } = renderProvider();
    unmount();
    await new Promise((resolve) => setTimeout(resolve, 20));

    expect(screen.queryByTestId('probe')).toBeNull();
    expect(fake.subscribe).not.toHaveBeenCalled();
  });
});

describe('useDownloadProgress', () => {
  it('reflects live engine progress and clears when the download finishes', async () => {
    mocks.dbStatus = 'ready';
    renderProvider();
    await waitFor(() => expect(probe()).toHaveAttribute('data-engine', 'ready'));
    // The subscription attaches in an effect, which can flush after the probe commits.
    await waitFor(() => expect(fake.listeners.size).toBeGreaterThan(0));

    fake.emit({ chapterId: 'ch-1', status: 'downloading', completedPages: 3, pageCount: 12 });
    await waitFor(() => expect(probe()).toHaveAttribute('data-progress', 'ch-1:3/12'));

    fake.emit({ chapterId: 'ch-1', status: 'downloading', completedPages: 12, pageCount: 12 });
    await waitFor(() => expect(probe()).toHaveAttribute('data-progress', 'ch-1:12/12'));

    fake.emit(null);
    await waitFor(() => expect(probe()).toHaveAttribute('data-progress', 'none'));
  });

  it('unsubscribing on unmount detaches from the engine', async () => {
    mocks.dbStatus = 'ready';
    const { unmount } = renderProvider();
    await waitFor(() => expect(probe()).toHaveAttribute('data-engine', 'ready'));
    // useSyncExternalStore attaches/detaches in effects, which can flush after
    // the DOM paint committed the probe under CPU contention.
    await waitFor(() => expect(fake.listeners.size).toBeGreaterThan(0));

    unmount();
    await waitFor(() => expect(fake.listeners.size).toBe(0));
  });
});

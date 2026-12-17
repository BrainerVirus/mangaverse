/**
 * @vitest-environment jsdom
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import '@testing-library/jest-dom/vitest';
import { act, cleanup, render, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { err, ok } from '@app/shared';
import { activateLocale } from '@/i18n/runtime';
import type * as StorageModule from '@/features/storage/index.js';
import type * as DownloadsModule from '@/features/downloads/index.js';

const mocks = vi.hoisted(() => ({
  db: { id: 'db' } as unknown,
  dbStatus: 'ready' as string,
  capabilities: { persistentStorage: true } as unknown,
  adapter: { marker: 'adapter' } as unknown,
  captured: null as Record<string, unknown> | null,
  summary: { totalBytes: 10 } as unknown,
  summaryError: null as Error | null,
  summaryDeferred: null as { resolve: (v: unknown) => void; reject: (e: unknown) => void } | null,
  clearStorageData: vi.fn<(...args: never[]) => Promise<unknown>>(),
  fetchStorageSummary: vi.fn<(...args: never[]) => Promise<unknown>>(),
  requestPersistentStorage: vi.fn<(...args: never[]) => Promise<unknown>>(),
  downloadEngine: null as null | Record<string, ReturnType<typeof vi.fn>>,
  retryEngine: null as null | Record<string, ReturnType<typeof vi.fn>>,
  removeEngine: null as null | Record<string, ReturnType<typeof vi.fn>>,
  failureMessage: vi.fn<(error: unknown, fallback: string) => string>(),
}));

vi.mock('@tanstack/react-router', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    createLazyFileRoute: () => (options: Record<string, unknown>) => ({ options }),
  };
});

vi.mock('@/features/storage/index.js', async (importOriginal) => {
  const actual = await importOriginal<typeof StorageModule>();
  return {
    ...actual,
    StoragePage: (props: Record<string, unknown>) => {
      mocks.captured = props;
      return <div data-testid="storage-page" />;
    },
    clearStorageData: mocks.clearStorageData,
    fetchStorageSummary: mocks.fetchStorageSummary,
    requestPersistentStorage: mocks.requestPersistentStorage,
  };
});

vi.mock('@/features/downloads/index.js', async (importOriginal) => {
  const actual = await importOriginal<typeof DownloadsModule>();
  return {
    ...actual,
    useDownloadEngine: () => mocks.downloadEngine,
  };
});

vi.mock('@/features/diagnostics/index.js', () => ({
  createAppPlatformAdapter: () => mocks.adapter,
}));

vi.mock('../../providers/local-db-provider.js', () => ({
  useLocalDb: () => mocks.db,
  useLocalDbStatus: () => mocks.dbStatus,
}));

vi.mock('../../providers/platform-provider.js', () => ({
  usePlatform: () => ({ capabilities: mocks.capabilities }),
}));

vi.mock('../../lib/app-feedback.js', () => ({
  failureMessage: (error: unknown, fallback: string) => mocks.failureMessage(error, fallback),
}));

vi.mock('../../lib/feedback.js', () => ({ saveFeedback: () => ({}) }));

import { Route } from '../storage.lazy.js';

const StorageRoute = (Route.options as { component: () => JSX.Element }).component;

function renderRoute() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  const invalidate = vi.spyOn(client, 'invalidateQueries').mockResolvedValue(undefined);
  const utils = render(
    <QueryClientProvider client={client}>
      <StorageRoute />
    </QueryClientProvider>,
  );
  return { ...utils, client, invalidate };
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.db = { id: 'db' };
  mocks.dbStatus = 'ready';
  mocks.capabilities = { persistentStorage: true };
  mocks.adapter = { marker: 'adapter' };
  mocks.captured = null;
  mocks.summary = { totalBytes: 10 };
  mocks.summaryError = null;
  mocks.summaryDeferred = null;
  mocks.fetchStorageSummary.mockImplementation(async () => {
    if (mocks.summaryDeferred !== null) {
      return new Promise((resolve, reject) => {
        const deferred = mocks.summaryDeferred;
        if (deferred === null) return;
        deferred.resolve = resolve;
        deferred.reject = reject;
      });
    }
    if (mocks.summaryError !== null) throw mocks.summaryError;
    return mocks.summary;
  });
  mocks.clearStorageData.mockResolvedValue({
    target: 'provider_cache',
    clearedCount: 3,
    failedCount: 0,
    reclaimedBlobs: 0,
  });
  mocks.requestPersistentStorage.mockResolvedValue(ok(true));
  mocks.downloadEngine = null;
  mocks.failureMessage.mockImplementation((error: unknown, fallback: string) =>
    error instanceof Error ? error.message : fallback,
  );
});

afterEach(() => {
  cleanup();
});

describe('/storage route', () => {
  it('loads summary and passes ready props', async () => {
    renderRoute();
    await waitFor(() => expect(mocks.captured?.summary).toEqual(mocks.summary));
    expect(mocks.fetchStorageSummary).toHaveBeenCalledWith({
      db: mocks.db,
      adapter: mocks.adapter,
      capabilities: mocks.capabilities,
    });
    expect(mocks.captured).toMatchObject({
      isLoading: false,
      isError: false,
      capabilities: mocks.capabilities,
      lastActionMessage: null,
      lastActionError: null,
      isDownloadActionPending: false,
    });
  });

  it('reports loading, refreshing and error states', async () => {
    mocks.dbStatus = 'loading';
    const { unmount } = renderRoute();
    await waitFor(() => expect(mocks.captured?.isLoading).toBe(true));
    expect(mocks.captured?.isRefreshing).toBe(false);
    unmount();

    mocks.dbStatus = 'ready';
    mocks.summaryError = new Error('summary failed');
    renderRoute();
    await waitFor(() => expect(mocks.captured?.isError).toBe(true));
    expect(mocks.captured?.summary).toBeNull();
    expect(mocks.fetchStorageSummary).toHaveBeenCalled();
  });

  it('handles clear success with and without failures and reclaimed blobs', async () => {
    const { invalidate } = renderRoute();
    await waitFor(() => expect(mocks.captured?.summary).toEqual(mocks.summary));

    await act(async () => {
      (mocks.captured!.onClear as (target: string) => void)('provider_cache');
    });
    await waitFor(() => expect(mocks.captured?.lastActionMessage).toBe('Cleared 3 cache entries.'));
    expect(mocks.captured?.lastActionError).toBeNull();

    mocks.clearStorageData.mockResolvedValueOnce({
      target: 'search_history',
      clearedCount: 2,
      failedCount: 0,
      reclaimedBlobs: 4,
    });
    await act(async () => {
      (mocks.captured!.onClear as (target: string) => void)('search_history');
    });
    await waitFor(() =>
      expect(mocks.captured?.lastActionMessage).toBe(
        'Cleared 2 search history entries. Reclaimed 4 orphaned cached images.',
      ),
    );

    mocks.clearStorageData.mockResolvedValueOnce({
      target: 'provider_cache',
      clearedCount: 1,
      failedCount: 2,
      reclaimedBlobs: 0,
    });
    await act(async () => {
      (mocks.captured!.onClear as (target: string) => void)('provider_cache');
    });
    await waitFor(() =>
      expect(mocks.captured?.lastActionError).toBe(
        'Cleared 1 cache entries, but 2 could not be cleared because their cached images could not be deleted. They were kept so you can retry.',
      ),
    );
    expect(mocks.captured?.lastActionMessage).toBeNull();

    mocks.clearStorageData.mockRejectedValueOnce(new Error('clear failed'));
    await act(async () => {
      (mocks.captured!.onClear as (target: string) => void)('provider_cache');
    });
    await waitFor(() => expect(mocks.captured?.lastActionError).toBe('clear failed'));
    expect(invalidate).toHaveBeenCalled();
  });

  it('requests persistent storage for granted, denied and failure outcomes', async () => {
    renderRoute();
    await waitFor(() => expect(mocks.captured?.summary).toEqual(mocks.summary));

    mocks.requestPersistentStorage.mockResolvedValueOnce(ok(true));
    await act(async () => {
      (mocks.captured!.onRequestPersistentStorage as () => void)();
    });
    await waitFor(() =>
      expect(mocks.captured?.lastActionMessage).toBe('Persistent storage granted.'),
    );

    mocks.requestPersistentStorage.mockResolvedValueOnce(ok(false));
    await act(async () => {
      (mocks.captured!.onRequestPersistentStorage as () => void)();
    });
    await waitFor(() =>
      expect(mocks.captured?.lastActionMessage).toBe('Persistent storage was not granted.'),
    );

    mocks.requestPersistentStorage.mockResolvedValueOnce(err(new Error('denied')));
    await act(async () => {
      (mocks.captured!.onRequestPersistentStorage as () => void)();
    });
    await waitFor(() => expect(mocks.captured?.lastActionMessage).toBeNull());
  });

  it('removes downloads with singular, plural and failure messages', async () => {
    mocks.removeEngine = {
      remove: vi.fn<(...args: any[]) => any>(async () => ({ removedPages: 1 })),
    };
    mocks.downloadEngine = mocks.removeEngine;
    const { invalidate } = renderRoute();
    await waitFor(() => expect(mocks.captured?.summary).toEqual(mocks.summary));

    await act(async () => {
      (mocks.captured!.onRemoveDownload as (id: string) => void)('chapter-1');
    });
    await waitFor(() =>
      expect(mocks.captured?.lastActionMessage).toBe('Removed the download: 1 page freed.'),
    );
    expect(mocks.removeEngine.remove).toHaveBeenCalledWith('chapter-1');

    mocks.removeEngine.remove.mockResolvedValueOnce({ removedPages: 2 });
    await act(async () => {
      (mocks.captured!.onRemoveDownload as (id: string) => void)('chapter-2');
    });
    await waitFor(() =>
      expect(mocks.captured?.lastActionMessage).toBe('Removed the download: 2 pages freed.'),
    );

    mocks.removeEngine.remove.mockRejectedValueOnce(new Error('remove failed'));
    await act(async () => {
      (mocks.captured!.onRemoveDownload as (id: string) => void)('chapter-3');
    });
    await waitFor(() => expect(mocks.captured?.lastActionError).toBe('remove failed'));
    expect(invalidate).toHaveBeenCalledWith({ queryKey: expect.anything() });
  });

  it('rejects download removal when the engine is not ready', async () => {
    mocks.downloadEngine = null;
    renderRoute();
    await waitFor(() => expect(mocks.captured?.summary).toEqual(mocks.summary));
    await act(async () => {
      (mocks.captured!.onRemoveDownload as (id: string) => void)('chapter-1');
    });
    await waitFor(() => expect(mocks.captured?.lastActionError).toBe('Downloads are not ready.'));
  });

  it('retries downloads with success, failure and missing engine', async () => {
    mocks.retryEngine = { retry: vi.fn<(...args: any[]) => any>(async () => undefined) };
    mocks.downloadEngine = mocks.retryEngine;
    const { invalidate } = renderRoute();
    await waitFor(() => expect(mocks.captured?.summary).toEqual(mocks.summary));

    await act(async () => {
      (mocks.captured!.onRetryDownload as (id: string) => void)('chapter-1');
    });
    await waitFor(() => expect(mocks.captured?.lastActionMessage).toBe('Resuming the download.'));
    expect(mocks.retryEngine.retry).toHaveBeenCalledWith('chapter-1');

    mocks.retryEngine.retry.mockRejectedValueOnce(new Error('retry failed'));
    await act(async () => {
      (mocks.captured!.onRetryDownload as (id: string) => void)('chapter-2');
    });
    await waitFor(() => expect(mocks.captured?.lastActionError).toBe('retry failed'));
    expect(mocks.captured?.lastActionMessage).toBeNull();

    mocks.downloadEngine = null;
    await act(async () => {
      (mocks.captured!.onRetryDownload as (id: string) => void)('chapter-3');
    });
    expect(invalidate).toHaveBeenCalled();
  });

  it('retries missing pages for every failed chapter with pending state and engine errors', async () => {
    let releaseRetry!: () => void;
    const pendingRetry = new Promise<void>((resolve) => {
      releaseRetry = resolve;
    });
    mocks.retryEngine = { retry: vi.fn<(...args: any[]) => any>(() => pendingRetry) };
    mocks.downloadEngine = mocks.retryEngine;
    const { invalidate, unmount } = renderRoute();
    await waitFor(() => expect(mocks.captured?.summary).toEqual(mocks.summary));

    await act(async () => {
      (mocks.captured!.onRetryMissingPages as (ids: string[]) => void)(['chapter-1', 'chapter-3']);
    });
    await waitFor(() => expect(mocks.captured?.isRetryMissingPending).toBe(true));
    expect(mocks.retryEngine.retry).toHaveBeenCalledWith('chapter-1');
    expect(mocks.retryEngine.retry).toHaveBeenCalledWith('chapter-3');
    await act(async () => {
      releaseRetry();
    });
    await waitFor(() => expect(mocks.captured?.isRetryMissingPending).toBe(false));
    expect(mocks.captured?.lastActionMessage).toBe('Retrying missing pages.');
    expect(mocks.captured?.lastActionError).toBeNull();
    expect(invalidate).toHaveBeenCalledWith({ queryKey: expect.anything() });

    mocks.retryEngine.retry.mockRejectedValueOnce(new Error('missing retry failed'));
    await act(async () => {
      (mocks.captured!.onRetryMissingPages as (ids: string[]) => void)(['chapter-2']);
    });
    await waitFor(() => expect(mocks.captured?.lastActionError).toBe('missing retry failed'));

    unmount();
    mocks.captured = null;
    mocks.downloadEngine = null;
    renderRoute();
    await waitFor(() => expect(mocks.captured?.summary).toEqual(mocks.summary));
    await act(async () => {
      (mocks.captured!.onRetryMissingPages as (ids: string[]) => void)(['chapter-2']);
    });
    await waitFor(() => expect(mocks.captured?.lastActionError).toBe('Downloads are not ready.'));
  });

  it('localizes clear, persist and download action statuses in Spanish', async () => {
    await activateLocale('es');
    try {
      mocks.removeEngine = {
        remove: vi.fn<(...args: any[]) => any>(async () => ({ removedPages: 1 })),
      };
      mocks.downloadEngine = mocks.removeEngine;
      renderRoute();
      await waitFor(() => expect(mocks.captured?.summary).toEqual(mocks.summary));

      await act(async () => {
        (mocks.captured!.onClear as (target: string) => void)('provider_cache');
      });
      await waitFor(() =>
        expect(mocks.captured?.lastActionMessage).toBe('Se borraron 3 entradas de caché.'),
      );

      mocks.clearStorageData.mockResolvedValueOnce({
        target: 'provider_cache',
        clearedCount: 1,
        failedCount: 2,
        reclaimedBlobs: 0,
      });
      await act(async () => {
        (mocks.captured!.onClear as (target: string) => void)('provider_cache');
      });
      await waitFor(() =>
        expect(mocks.captured?.lastActionError).toBe(
          'Se borró 1 entrada de caché, pero 2 no se pudieron borrar porque no se pudieron eliminar sus imágenes en caché. Se conservaron para que puedas reintentar.',
        ),
      );

      await act(async () => {
        (mocks.captured!.onRequestPersistentStorage as () => void)();
      });
      await waitFor(() =>
        expect(mocks.captured?.lastActionMessage).toBe('Almacenamiento persistente concedido.'),
      );

      await act(async () => {
        (mocks.captured!.onRemoveDownload as (id: string) => void)('chapter-1');
      });
      await waitFor(() =>
        expect(mocks.captured?.lastActionMessage).toBe('Se quitó la descarga: se liberó 1 página.'),
      );
    } finally {
      await activateLocale('en');
    }
  });

  it('dismisses action status and refreshes the summary', async () => {
    renderRoute();
    await waitFor(() => expect(mocks.captured?.summary).toEqual(mocks.summary));
    await act(async () => {
      (mocks.captured!.onClear as (target: string) => void)('provider_cache');
    });
    await waitFor(() => expect(mocks.captured?.lastActionMessage).toBeDefined());
    await act(async () => {
      (mocks.captured!.onDismissActionStatus as () => void)();
    });
    expect(mocks.captured?.lastActionMessage).toBeNull();
    expect(mocks.captured?.lastActionError).toBeNull();

    const calls = mocks.fetchStorageSummary.mock.calls.length;
    await act(async () => {
      (mocks.captured!.onRefresh as () => void)();
    });
    await waitFor(() => expect(mocks.fetchStorageSummary.mock.calls.length).toBeGreaterThan(calls));
  });
});

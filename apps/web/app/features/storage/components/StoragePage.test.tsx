/**
 * @vitest-environment jsdom
 */
import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';

import { StoragePage } from './StoragePage.js';
import type { StorageSummary } from '../types.js';

const capabilities = {
  runtime: 'web',
  storageEstimate: true,
  clipboardRead: false,
  clipboardWrite: false,
  nativeFileOpen: false,
  nativeFileSave: false,
  nativeFullscreen: false,
  protocolInstallHandoff: false,
  installPrompt: false,
  externalLinks: true,
  secureStorage: false,
  persistentStorage: false,
  diagnostics: false,
  localService: false,
  sqliteRuntime: false,
} as const;

const summary: StorageSummary = {
  generatedAt: '2026-01-01T00:00:00.000Z',
  platformEstimate: null,
  cacheEntryCount: 4,
  cacheTotalBytes: 40,
  cacheEvictableBytes: 10,
  cacheByProvider: [{ providerId: 'mangadex', count: 4, bytes: 40 }],
  downloads: {
    count: 2,
    pageCount: 30,
    bytes: 30,
    excludedBySelectionCount: 0,
    items: [
      {
        chapterId: 'chapter-1',
        mangaId: 'manga-1',
        providerId: 'mangadex',
        status: 'complete',
        pageCount: 20,
        completedPages: 20,
        failedPages: 0,
        bytes: 20,
        title: 'Chapter 1',
        chapterIndex: 1,
        mangaTitle: 'A Title',
        outsideSelection: false,
      },
      {
        chapterId: 'chapter-2',
        mangaId: 'manga-1',
        providerId: 'mangadex',
        status: 'partial',
        pageCount: 10,
        completedPages: 8,
        failedPages: 2,
        bytes: 10,
        title: 'Chapter 2',
        chapterIndex: 2,
        outsideSelection: false,
      },
    ],
  },
  offline: {
    readyTitles: 14,
    partialTitles: 2,
    failedPages: 2,
    retryChapterIds: ['chapter-2'],
  },
  searchHistoryCount: 0,
  savedSearchCount: 0,
};

function renderPage(overrides: Partial<Parameters<typeof StoragePage>[0]> = {}) {
  const handlers = {
    onRefresh: vi.fn<() => void>(),
    onClear: vi.fn<() => void>(),
    onRequestPersistentStorage: vi.fn<() => void>(),
    onRetryDownload: vi.fn<() => void>(),
    onRemoveDownload: vi.fn<() => void>(),
    onRetryMissingPages: vi.fn<(chapterIds: readonly string[]) => void>(),
    onDismissActionStatus: vi.fn<() => void>(),
  };
  render(
    <StoragePage
      isLoading={false}
      isError={false}
      summary={summary}
      capabilities={capabilities}
      {...handlers}
      {...overrides}
    />,
  );
  return handlers;
}

describe('StoragePage downloads', () => {
  it('lists downloads separately from the cache with size and status', () => {
    renderPage();

    expect(screen.getByText('Protected downloads')).toBeInTheDocument();
    expect(screen.getByText('Reclaimable cache')).toBeInTheDocument();
    expect(screen.getByText('Chapter 1')).toBeInTheDocument();
    expect(screen.getByText('A Title · Downloaded · 20 B')).toBeInTheDocument();
    expect(screen.getByText('Chapter 2')).toBeInTheDocument();
    expect(screen.getByText('Partial 8/10 · 10 B')).toBeInTheDocument();
    expect(screen.getByText('Downloaded chapters')).toBeInTheDocument();
  });

  it('retries a failed download and removes a complete one', () => {
    const handlers = renderPage();

    fireEvent.click(screen.getByRole('button', { name: 'Retry download: Chapter 2' }));
    expect(handlers.onRetryDownload).toHaveBeenCalledWith('chapter-2');

    fireEvent.click(screen.getByRole('button', { name: 'Remove download: Chapter 1' }));
    expect(handlers.onRemoveDownload).toHaveBeenCalledWith('chapter-1');
    // A complete download has no retry control.
    expect(
      screen.queryByRole('button', { name: 'Retry download: Chapter 1' }),
    ).not.toBeInTheDocument();
  });

  it('summarizes offline titles and retries missing pages with pending feedback', () => {
    const handlers = renderPage();

    const row = screen.getByTestId('storage-ready-offline');
    expect(row).toHaveTextContent('Ready offline');
    expect(row).toHaveTextContent('14 titles · 2 partial');
    const retry = screen.getByRole('button', { name: 'Retry missing pages' });
    fireEvent.click(retry);
    expect(handlers.onRetryMissingPages).toHaveBeenCalledWith(['chapter-2']);

    const pending = renderPage({ isRetryMissingPending: true });
    expect(pending.onRetryMissingPages).toBeDefined();
    const buttons = screen.getAllByRole('button', { name: 'Retrying…' });
    expect(buttons[buttons.length - 1]).toBeDisabled();
  });

  it('handles zero downloads, singular titles and no retry action', () => {
    renderPage({
      summary: {
        ...summary,
        downloads: { ...summary.downloads, count: 0, items: [] },
        offline: { readyTitles: 0, partialTitles: 0, failedPages: 0, retryChapterIds: [] },
      },
    });
    expect(screen.getByTestId('storage-ready-offline')).toHaveTextContent('0 titles');
    expect(screen.getByTestId('storage-ready-offline')).not.toHaveTextContent('partial');
    expect(screen.queryByRole('button', { name: 'Retry missing pages' })).toBeNull();

    renderPage({
      summary: {
        ...summary,
        offline: { readyTitles: 1, partialTitles: 0, failedPages: 0, retryChapterIds: [] },
      },
    });
    const rows = screen.getAllByTestId('storage-ready-offline');
    expect(rows[rows.length - 1]).toHaveTextContent('1 title');
  });

  it('says downloads are kept when the cache is cleared', () => {
    renderPage();

    fireEvent.click(screen.getByRole('button', { name: 'Clear provider cache' }));
    expect(screen.getByText(/Downloads are kept, along with your library/)).toBeInTheDocument();
  });

  it('confirms a clear in an alertdialog that names the action and opens on Cancel', async () => {
    const handlers = renderPage();

    fireEvent.click(screen.getByRole('button', { name: 'Clear provider cache' }));
    const dialog = screen.getByRole('alertdialog', { name: 'Clear provider cache' });
    expect(within(dialog).queryByRole('button', { name: 'Close' })).not.toBeInTheDocument();
    await waitFor(() =>
      expect(within(dialog).getByRole('button', { name: 'Cancel' })).toHaveFocus(),
    );

    fireEvent.click(within(dialog).getByRole('button', { name: 'Clear provider cache' }));
    expect(handlers.onClear).toHaveBeenCalledWith('provider_cache');
  });

  it('keeps the clear confirmation open, with Cancel disabled, while a clear runs', () => {
    const props = {
      isLoading: false,
      isError: false,
      summary,
      capabilities,
      onRefresh: vi.fn<() => void>(),
      onClear: vi.fn<() => void>(),
      onRequestPersistentStorage: vi.fn<() => void>(),
      onRetryDownload: vi.fn<() => void>(),
      onRemoveDownload: vi.fn<() => void>(),
      onDismissActionStatus: vi.fn<() => void>(),
    };
    const { rerender } = render(<StoragePage {...props} />);
    fireEvent.click(screen.getByRole('button', { name: 'Clear provider cache' }));
    rerender(<StoragePage {...props} isClearing />);

    const dialog = screen.getByRole('alertdialog', { name: 'Clear provider cache' });
    expect(within(dialog).getByRole('button', { name: 'Cancel' })).toBeDisabled();
    fireEvent.keyDown(dialog, { key: 'Escape' });
    expect(screen.getByRole('alertdialog', { name: 'Clear provider cache' })).toBeInTheDocument();
  });
});

describe('StoragePage states and branches', () => {
  it('renders loading, load errors and missing summaries', () => {
    const { rerender } = render(
      <StoragePage
        isLoading
        isError={false}
        summary={null}
        capabilities={capabilities}
        onRefresh={() => {}}
        onClear={() => {}}
        onRequestPersistentStorage={() => {}}
        onRetryDownload={() => {}}
        onRemoveDownload={() => {}}
        onDismissActionStatus={() => {}}
      />,
    );
    expect(screen.getByRole('heading', { name: 'Storage' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Refresh storage' })).toBeDisabled();

    rerender(
      <StoragePage
        isLoading={false}
        isError
        summary={null}
        capabilities={capabilities}
        onRefresh={() => {}}
        onClear={() => {}}
        onRequestPersistentStorage={() => {}}
        onRetryDownload={() => {}}
        onRemoveDownload={() => {}}
        onDismissActionStatus={() => {}}
      />,
    );
    expect(screen.getByText('Could not load storage details')).toBeInTheDocument();

    rerender(
      <StoragePage
        isLoading={false}
        isError={false}
        summary={null}
        capabilities={capabilities}
        onRefresh={() => {}}
        onClear={() => {}}
        onRequestPersistentStorage={() => {}}
        onRetryDownload={() => {}}
        onRemoveDownload={() => {}}
        onDismissActionStatus={() => {}}
      />,
    );
    expect(screen.getByText('Storage unavailable')).toBeInTheDocument();
  });

  it('renders action status dismissal, refreshing and request persist states', () => {
    const handlers = renderPage({
      lastActionMessage: 'Cleared 2 entries.',
      lastActionError: 'Could not clear.',
      isRefreshing: true,
      isRequestingPersist: true,
      summary: { ...summary, platformEstimate: { quota: 1024, usage: 512, persisted: true } },
    });
    expect(screen.getByRole('button', { name: 'Refreshing…' })).toBeDisabled();
    expect(screen.getByText('Cleared 2 entries.')).toBeInTheDocument();
    expect(screen.getByText('Could not clear.')).toBeInTheDocument();
    for (const dismiss of screen.getAllByRole('button', { name: 'Dismiss' })) {
      fireEvent.click(dismiss);
    }
    expect(handlers.onDismissActionStatus).toHaveBeenCalledTimes(2);
    expect(screen.getByRole('button', { name: 'Requesting…' })).toBeDisabled();
    expect(screen.getByText('yes')).toBeInTheDocument();
  });

  it('handles empty estimates, hidden persist action and download status variants', () => {
    const { mangaTitle: _mangaTitle, ...itemWithoutMangaTitle } = summary.downloads.items[0]!;
    const variantSummary: StorageSummary = {
      ...summary,
      platformEstimate: { quota: 1024, usage: 0, persisted: false },
      downloads: {
        ...summary.downloads,
        excludedBySelectionCount: 2,
        items: [
          {
            ...itemWithoutMangaTitle,
            chapterId: 'failed-1',
            status: 'failed',
            failedPages: 1,
            title: 'Failed one',
          },
          {
            ...summary.downloads.items[0]!,
            chapterId: 'failed-2',
            status: 'failed',
            failedPages: 3,
            title: 'Failed three',
          },
          {
            ...summary.downloads.items[0]!,
            chapterId: 'quick',
            status: 'queued',
            title: 'Queued chapter',
          },
          {
            ...summary.downloads.items[0]!,
            chapterId: 'paused',
            status: 'cancelled',
            title: 'Paused chapter',
          },
        ],
      },
      searchHistoryCount: 2,
      savedSearchCount: 1,
    };
    const handlers = renderPage({
      summary: variantSummary,
      capabilities: { ...capabilities, storageEstimate: false },
    });
    expect(screen.getByText('no')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Request persistent storage' })).toBeNull();
    expect(screen.getByTestId('download-selection-notice')).toHaveTextContent(
      '2 stored downloads are outside your current content languages',
    );
    expect(screen.getByText(/Failed · 1 page missing/)).toBeInTheDocument();
    expect(screen.getByText(/Failed · 3 pages missing/)).toBeInTheDocument();
    expect(screen.getByText('Queued chapter')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Retry download: Paused chapter' }));
    expect(handlers.onRetryDownload).toHaveBeenCalledWith('paused');

    fireEvent.click(screen.getByRole('button', { name: 'Clear search history' }));
    const dialog = screen.getByRole('alertdialog', { name: 'Clear search history' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Clear search history' }));
    expect(handlers.onClear).toHaveBeenCalledWith('search_history');

    fireEvent.click(screen.getByRole('button', { name: 'Clear search history' }));
    const cancelDialog = screen.getByRole('alertdialog', { name: 'Clear search history' });
    fireEvent.click(within(cancelDialog).getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('alertdialog')).toBeNull();
  });

  it('disables clearing when counts are zero and shows clearing label while pending', () => {
    const { rerender } = render(
      <StoragePage
        isLoading={false}
        isError={false}
        summary={summary}
        capabilities={capabilities}
        onRefresh={() => {}}
        onClear={() => {}}
        onRequestPersistentStorage={() => {}}
        onRetryDownload={() => {}}
        onRemoveDownload={() => {}}
        onDismissActionStatus={() => {}}
      />,
    );
    expect(screen.getByRole('button', { name: 'Clear search history' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Clear provider cache' })).toBeEnabled();
    rerender(
      <StoragePage
        isLoading={false}
        isError={false}
        summary={{ ...summary, searchHistoryCount: 1 }}
        capabilities={capabilities}
        isClearing
        onRefresh={() => {}}
        onClear={() => {}}
        onRequestPersistentStorage={() => {}}
        onRetryDownload={() => {}}
        onRemoveDownload={() => {}}
        onDismissActionStatus={() => {}}
      />,
    );
    expect(screen.getByRole('button', { name: 'Clear provider cache' })).toBeDisabled();
  });
});

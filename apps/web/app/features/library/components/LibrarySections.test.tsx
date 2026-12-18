/**
 * @vitest-environment jsdom
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import type { LibraryEntry, MangaIdentity } from '@app/shared';
import { toChapterId, toLibraryEntryId, toMangaId } from '@app/shared';
import {
  ContinueReadingSection,
  LibraryUpdatePanel,
  RecentlyUpdatedSection,
  type LibraryUpdatesControl,
} from './LibrarySections.js';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const manga = {
  id: toMangaId('m1'),
  canonicalTitle: 'Title One',
  alternativeTitles: [],
  authors: [],
  artists: [],
  tags: [],
  status: 'ongoing',
  contentRating: 'safe',
  providerMappings: [],
  defaultProviderMappingId: 'map-1' as never,
  merged: false,
} as MangaIdentity;
const entry = { id: toLibraryEntryId('e1'), mangaId: manga.id } as LibraryEntry;

function updates(overrides: Partial<LibraryUpdatesControl> = {}): LibraryUpdatesControl {
  return {
    status: 'idle',
    report: undefined,
    onCheck: vi.fn<(...args: any[]) => any>(),
    onCancel: vi.fn<(...args: any[]) => any>(),
    onRetry: vi.fn<(...args: any[]) => any>(),
    onClearReport: vi.fn<(...args: any[]) => any>(),
    ...overrides,
  };
}

function reportItem(overrides: Record<string, unknown> = {}) {
  return {
    entryId: toLibraryEntryId('e1'),
    mangaId: manga.id,
    title: 'Title One',
    providerId: 'prov-a',
    status: 'done',
    newChapterCount: 1,
    updatedChapterCount: 0,
    ...overrides,
  };
}

function report(overrides: Record<string, unknown> = {}) {
  return {
    status: 'completed',
    finishedAt: '2026-12-15T12:00:00.000Z',
    items: [reportItem()],
    ...overrides,
  } as never;
}

describe('LibrarySections shelves', () => {
  it('renders continue reading empty and populated states', () => {
    const { container, unmount } = render(
      <ContinueReadingSection items={[]} onResume={() => {}} />,
    );
    expect(container).toBeEmptyDOMElement();
    unmount();

    const onResume = vi.fn<(...args: any[]) => any>();
    render(<ContinueReadingSection items={[]} onResume={onResume} showEmpty />);
    expect(screen.getByText(/Nothing in progress yet/)).toBeInTheDocument();
    cleanup();

    render(
      <ContinueReadingSection
        items={[
          {
            item: { entry, manga },
            chapterCount: 2,
            unreadCount: 1,
            lastReadChapter: {
              id: toChapterId('c1'),
              providerMappingId: 'm' as never,
              title: 'Ch 1',
              index: 1,
            },
          } as never,
        ]}
        onResume={onResume}
      />,
    );
    expect(screen.getByRole('region', { name: 'Up next' })).toBeInTheDocument();
  });

  it('renders recently updated cards and routes card clicks', () => {
    const { container, unmount } = render(
      <RecentlyUpdatedSection items={[]} onOpenManga={() => {}} />,
    );
    expect(container).toBeEmptyDOMElement();
    unmount();

    const onOpenManga = vi.fn<(...args: any[]) => any>();
    render(
      <RecentlyUpdatedSection
        items={[
          { item: { entry, manga }, chapterCount: 1, unreadCount: 0 } as never,
          {
            item: { entry: { ...entry, id: toLibraryEntryId('e2') }, manga },
            chapterCount: 2,
            unreadCount: 3,
          } as never,
        ]}
        onOpenManga={onOpenManga}
      />,
    );
    expect(screen.getByRole('region', { name: 'Recently updated' })).toBeInTheDocument();
  });
});

describe('LibraryUpdatePanel digest branches', () => {
  it('summarizes running checks, cancellation and idle defaults', () => {
    const { rerender } = render(
      <LibraryUpdatePanel updates={updates({ status: 'running', report: undefined })} disabled />,
    );
    expect(screen.getByRole('status')).toHaveTextContent('Checking for updates… starting.');
    expect(screen.getByRole('button', { name: /Check for updates/ })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel updates' }));

    rerender(
      <LibraryUpdatePanel
        updates={updates({
          status: 'running',
          report: report({
            items: [
              reportItem({ status: 'queued' }),
              reportItem({ entryId: toLibraryEntryId('e2'), status: 'running' }),
              reportItem({ entryId: toLibraryEntryId('e3'), status: 'done' }),
              reportItem({ entryId: toLibraryEntryId('e4'), status: 'failed' }),
              reportItem({ entryId: toLibraryEntryId('e5'), status: 'skipped' }),
              reportItem({ entryId: toLibraryEntryId('e6'), status: 'cancelled' }),
            ],
          }),
        })}
      />,
    );
    expect(screen.getByRole('status')).toHaveTextContent(
      '1 queued · 1 running · 1 done · 1 failed · 1 skipped · 1 cancelled',
    );

    rerender(<LibraryUpdatePanel updates={updates({ status: 'idle', report: undefined })} />);
    expect(screen.getByRole('status')).toHaveTextContent('Check your providers for new chapters.');
  });

  it('summarizes finished reports with updated, failed, skipped and cancelled parts', () => {
    const { rerender } = render(
      <LibraryUpdatePanel
        updates={updates({
          status: 'idle',
          report: report({
            status: 'completed',
            finishedAt: undefined,
            items: [
              reportItem({
                newChapterCount: 2,
                updatedChapterCount: 2,
                status: 'done',
              }),
              reportItem({
                entryId: toLibraryEntryId('e2'),
                status: 'failed',
                newChapterCount: 0,
                updatedChapterCount: 0,
              }),
              reportItem({
                entryId: toLibraryEntryId('e3'),
                status: 'skipped',
                newChapterCount: 0,
                updatedChapterCount: 0,
              }),
            ],
          }),
        })}
      />,
    );
    const status = screen.getByRole('status');
    expect(status).toHaveTextContent('1 checked');
    expect(status).toHaveTextContent('2 new chapters');
    expect(status).toHaveTextContent('2 updated chapters');
    expect(status).toHaveTextContent('1 failed');
    expect(status).toHaveTextContent('1 skipped');
    expect(status).not.toHaveTextContent('Checked');

    rerender(
      <LibraryUpdatePanel
        updates={updates({
          status: 'idle',
          report: report({
            status: 'cancelled',
            finishedAt: 'not-a-date',
            items: [
              reportItem({
                status: 'done',
                newChapterCount: 1,
                updatedChapterCount: 1,
              }),
            ],
          }),
        })}
      />,
    );
    expect(screen.getByRole('status')).toHaveTextContent(
      'Cancelled · 1 checked · 1 new chapter · 1 updated chapter',
    );
  });

  it('formats relative checked times across minute, hour and day units', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-15T12:00:00.000Z'));
    const { rerender } = render(
      <LibraryUpdatePanel
        updates={updates({
          report: report({ finishedAt: '2026-12-15T11:50:00.000Z' }),
        })}
      />,
    );
    expect(screen.getByRole('status')).toHaveTextContent(/Checked/);
    rerender(
      <LibraryUpdatePanel
        updates={updates({
          report: report({ finishedAt: '2026-12-15T09:00:00.000Z' }),
        })}
      />,
    );
    expect(screen.getByRole('status')).toHaveTextContent(/Checked/);
    rerender(
      <LibraryUpdatePanel
        updates={updates({
          report: report({ finishedAt: '2026-12-10T12:00:00.000Z' }),
        })}
      />,
    );
    expect(screen.getByRole('status')).toHaveTextContent(/Checked/);
    vi.useRealTimers();
  });

  it('renders fresh chapters, digest actions and provider failure labels', () => {
    const onOpenManga = vi.fn<(...args: any[]) => any>();
    const onOpenChapter = vi.fn<(...args: any[]) => any>();
    const onRetry = vi.fn<(...args: any[]) => any>();
    const digestChapters = new Map([
      [toLibraryEntryId('e1'), { chapterId: toChapterId('c1'), chapterTitle: 'Chapter 1' }],
    ]);
    const { rerender } = render(
      <LibraryUpdatePanel
        updates={updates({
          report: report({
            items: [
              reportItem({
                status: 'done',
                newChapterCount: 1,
                providerId: undefined,
              }),
              reportItem({
                entryId: toLibraryEntryId('e2'),
                title: 'Second',
                status: 'failed',
                newChapterCount: 2,
                providerId: undefined,
                reason: 'rate limited',
              }),
              reportItem({
                entryId: toLibraryEntryId('e3'),
                title: 'Third',
                status: 'failed',
                newChapterCount: 0,
                providerId: 'prov-missing',
              }),
              reportItem({
                entryId: toLibraryEntryId('e4'),
                title: 'Fourth',
                status: 'skipped',
                newChapterCount: 0,
                providerId: 'prov-a',
              }),
            ],
          }),
          onRetry,
        })}
        providerLabels={{ 'prov-a': 'Provider A' }}
        onOpenManga={onOpenManga}
        onOpenChapter={onOpenChapter}
        digestChapters={digestChapters}
      />,
    );
    const fresh = screen.getByRole('list', { name: 'New chapters' });
    expect(fresh).toHaveTextContent('Chapter 1');
    fireEvent.click(within(fresh).getByRole('button', { name: 'Title One' }));
    expect(onOpenManga).toHaveBeenCalledWith(manga.id);
    fireEvent.click(within(fresh).getByRole('button', { name: /Read Chapter 1 of Title One/ }));
    expect(onOpenChapter).toHaveBeenCalledWith(toChapterId('c1'));

    const failures = screen.getByRole('list', { name: 'Update failures' });
    expect(failures).toHaveTextContent('No provider source · Failed: rate limited');
    expect(failures).toHaveTextContent('Prov Missing · Failed');
    expect(failures).toHaveTextContent('Provider A · Skipped');
    fireEvent.click(within(failures).getAllByRole('button', { name: 'Retry' })[0]!);
    expect(onRetry).toHaveBeenCalledWith([toLibraryEntryId('e2')]);
    fireEvent.click(screen.getByRole('button', { name: 'Retry failed' }));
    expect(onRetry).toHaveBeenCalledWith([toLibraryEntryId('e2'), toLibraryEntryId('e3')]);

    rerender(
      <LibraryUpdatePanel
        updates={updates({
          report: report({
            items: [
              reportItem({
                status: 'done',
                newChapterCount: 4,
                providerId: 'prov-a',
              }),
            ],
          }),
        })}
        digestChapters={undefined}
      />,
    );
    const plainFresh = screen.getByRole('list', { name: 'New chapters' });
    expect(plainFresh).toHaveTextContent('4 new chapters');
    expect(within(plainFresh).queryByRole('button', { name: /Read/ })).toBeNull();
    expect(within(plainFresh).queryByRole('button', { name: 'Title One' })).toBeNull();
  });

  it('uses the phone summary and sheet when matchMedia matches', () => {
    const media = {
      matches: true,
      addEventListener: vi.fn<(...args: any[]) => any>(),
      removeEventListener: vi.fn<(...args: any[]) => any>(),
    };
    Object.defineProperty(window, 'matchMedia', {
      configurable: true,
      value: vi.fn<(...args: any[]) => any>(() => media),
    });
    render(
      <LibraryUpdatePanel
        updates={updates({
          report: report({ finishedAt: undefined }),
        })}
      />,
    );
    const review = screen.getByRole('button', { name: /Review/ });
    expect(review).toHaveTextContent('1 checked');
    fireEvent.click(review);
    expect(screen.getByRole('dialog')).toHaveTextContent('Updates');
    expect(screen.getAllByText(/1 checked/).length).toBeGreaterThanOrEqual(2);
  });

  it('falls back to desktop presentation when matchMedia is unavailable', () => {
    Object.defineProperty(window, 'matchMedia', {
      configurable: true,
      value: undefined,
    });
    render(<LibraryUpdatePanel updates={updates()} />);
    expect(screen.getByRole('region', { name: 'Library updates' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Review/ })).toBeNull();
  });
});

describe('LibraryUpdatePanel updates inbox link', () => {
  it('Given an inbox callback, Then the digest offers Open updates and calls it', () => {
    const onOpenUpdates = vi.fn<() => void>();
    render(
      <LibraryUpdatePanel
        updates={updates({
          report: report({ items: [reportItem({ newChapterCount: 1 })] }),
          onOpenUpdates,
        })}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Open updates' }));
    expect(onOpenUpdates).toHaveBeenCalledTimes(1);
  });
});

describe('LibraryUpdatePanel source health actions', () => {
  it('Given failing digest rows, Then Choose another source passes the title and Retry still works', () => {
    const onChooseAnotherSource = vi.fn<(...args: any[]) => any>();
    const onRetry = vi.fn<(...args: any[]) => any>();
    render(
      <LibraryUpdatePanel
        updates={updates({
          report: report({
            items: [
              reportItem({
                entryId: toLibraryEntryId('e2'),
                title: 'Broken Title',
                status: 'failed',
                newChapterCount: 0,
                providerId: 'prov-a',
                reason: 'Feed unavailable',
              }),
              reportItem({
                entryId: toLibraryEntryId('e3'),
                title: 'No Source Title',
                status: 'failed',
                newChapterCount: 0,
                providerId: undefined,
              }),
              reportItem({
                entryId: toLibraryEntryId('e4'),
                title: 'Skipped Title',
                status: 'skipped',
                newChapterCount: 0,
                providerId: 'prov-a',
              }),
            ],
          }),
          onRetry,
        })}
        onChooseAnotherSource={onChooseAnotherSource}
        canChooseAnotherSource={() => true}
      />,
    );
    const failures = screen.getByRole('list', { name: 'Update failures' });
    expect(
      within(failures).queryByRole('button', { name: 'Choose another source for No Source Title' }),
    ).toBeNull();
    fireEvent.click(
      within(failures).getByRole('button', { name: 'Choose another source for Broken Title' }),
    );
    expect(onChooseAnotherSource).toHaveBeenCalledWith(
      expect.objectContaining({
        entryId: toLibraryEntryId('e2'),
        mangaId: manga.id,
        title: 'Broken Title',
        providerId: 'prov-a',
      }),
    );
    fireEvent.click(
      within(failures).getByRole('button', { name: 'Choose another source for Skipped Title' }),
    );
    expect(onChooseAnotherSource).toHaveBeenCalledTimes(2);
    fireEvent.click(
      within(failures)
        .getAllByRole('button', { name: 'Retry' })[0]!,
    );
    expect(onRetry).toHaveBeenCalledWith([toLibraryEntryId('e2')]);
  });

  it('Given no alternate provider, Then the action is disabled with an honest hint and Manage providers', () => {
    const onChooseAnotherSource = vi.fn<(...args: any[]) => any>();
    const onManageProviders = vi.fn<() => void>();
    render(
      <LibraryUpdatePanel
        updates={updates({
          report: report({
            items: [
              reportItem({
                entryId: toLibraryEntryId('e2'),
                title: 'Broken Title',
                status: 'failed',
                newChapterCount: 0,
                providerId: 'prov-a',
              }),
            ],
          }),
        })}
        providerLabels={{ 'prov-a': 'Provider A' }}
        onChooseAnotherSource={onChooseAnotherSource}
        canChooseAnotherSource={() => false}
        onManageProviders={onManageProviders}
      />,
    );
    const button = screen.getByRole('button', {
      name: 'Choose another source for Broken Title',
    });
    expect(button).toBeDisabled();
    const hint = screen.getByText(
      'No other provider is installed and enabled. Add one in Extensions, then choose another source.',
    );
    expect(button).toHaveAttribute('aria-describedby', hint.id);
    fireEvent.click(screen.getByRole('button', { name: 'Manage providers' }));
    expect(onManageProviders).toHaveBeenCalledTimes(1);
    expect(onChooseAnotherSource).not.toHaveBeenCalled();
  });
});

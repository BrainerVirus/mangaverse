/**
 * @vitest-environment jsdom
 */
import '@testing-library/jest-dom/vitest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { toChapterId, toMangaId, toProviderId, type ReadingHistoryClearPeriod } from '@app/shared';
import { activateLocale } from '@/i18n/runtime';
import { ReadingHistoryPage, type ReadingHistoryPageProps } from './ReadingHistoryPage.js';
import type { ReadingHistoryListItem } from '../reading-history.js';

function makeEntry(
  id: string,
  overrides: Partial<ReadingHistoryListItem> = {},
): ReadingHistoryListItem {
  return {
    id,
    rowIds: [id],
    mangaId: toMangaId(`manga-${id}`),
    mangaTitle: `Title ${id}`,
    providerId: toProviderId('prov-a'),
    chapterId: toChapterId(`ch-${id}`),
    chapterTitle: `Chapter ${id}`,
    chapterIndex: 1,
    readAt: '2026-12-26T15:30:00.000Z',
    ...overrides,
  };
}

function setup(overrides: Partial<ReadingHistoryPageProps> = {}) {
  const props: ReadingHistoryPageProps = {
    status: 'ready',
    items: [],
    total: 0,
    query: '',
    onQueryChange: vi.fn<(q: string) => void>(),
    incognito: false,
    onIncognitoChange: vi.fn<(enabled: boolean) => void>(),
    now: '2026-12-26T18:00:00.000Z',
    timeZone: 'UTC',
    onResumeChapter: vi.fn<(item: ReadingHistoryListItem) => void>(),
    onOpenManga: vi.fn<(item: ReadingHistoryListItem) => void>(),
    onDeleteEntries: vi.fn<(rowIds: readonly string[]) => void>(),
    onClearPeriod: vi.fn<(period: ReadingHistoryClearPeriod) => void>(),
    onOpenActivity: vi.fn<() => void>(),
    onBack: vi.fn<() => void>(),
    ...overrides,
  };
  return { ...render(<ReadingHistoryPage {...props} />), props };
}

beforeEach(async () => {
  await activateLocale('en');
});

afterEach(() => {
  cleanup();
});

describe('ReadingHistoryPage', () => {
  it('renders chronological day groups, provider labels, resume links, and single-entry delete with all collapsed rowIds', async () => {
    const user = userEvent.setup();
    const todayItem = makeEntry('h1', {
      rowIds: ['h1', 'h1-dup'],
      mangaTitle: 'Chainsaw Man',
      chapterTitle: 'Chapter 12: Dog & Chainsaw',
      readAt: '2026-12-26T15:30:00.000Z',
    });
    const { chapterTitle: _omittedTitle, ...yesterdayBase } = makeEntry('h2', {
      mangaTitle: 'Vinland Saga',
      chapterIndex: 7,
      readAt: '2026-12-25T11:00:00.000Z',
    });
    const yesterdayItem: ReadingHistoryListItem = yesterdayBase;

    const { props } = setup({
      items: [todayItem, yesterdayItem],
      total: 2,
      providerLabels: { 'prov-a': 'MangaDex' },
    });

    expect(screen.getByRole('heading', { level: 1, name: 'Reading history' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 2, name: 'Today' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 2, name: 'Yesterday' })).toBeInTheDocument();
    expect(screen.getByText('Chapter 12: Dog & Chainsaw')).toBeInTheDocument();
    expect(screen.getByText('Chapter 7')).toBeInTheDocument();
    expect(screen.getAllByText(/MangaDex/).length).toBeGreaterThanOrEqual(2);

    await user.click(
      screen.getByRole('button', { name: 'Resume Chapter 12: Dog & Chainsaw of Chainsaw Man' }),
    );
    expect(props.onResumeChapter).toHaveBeenCalledWith(todayItem);

    await user.click(screen.getByRole('button', { name: 'Chainsaw Man' }));
    expect(props.onOpenManga).toHaveBeenCalledWith(todayItem);

    await user.click(
      screen.getByRole('button', {
        name: 'Remove Chapter 12: Dog & Chainsaw of Chainsaw Man from history',
      }),
    );
    expect(props.onDeleteEntries).toHaveBeenCalledWith(['h1', 'h1-dup']);

    await user.click(screen.getByRole('button', { name: 'Activity' }));
    expect(props.onOpenActivity).toHaveBeenCalledTimes(1);

    await user.click(screen.getByRole('button', { name: 'Library' }));
    expect(props.onBack).toHaveBeenCalledTimes(1);
  });

  it('toggles Incognito mode and shows active state copy', async () => {
    const user = userEvent.setup();
    const { props, rerender } = setup({ incognito: false });

    const toggle = screen.getByRole('switch', { name: 'Incognito mode' });
    expect(toggle).toHaveAttribute('aria-checked', 'false');
    await user.click(toggle);
    expect(props.onIncognitoChange).toHaveBeenCalledWith(true);

    rerender(<ReadingHistoryPage {...props} incognito={true} />);
    expect(screen.getByRole('switch', { name: 'Incognito mode' })).toHaveAttribute(
      'aria-checked',
      'true',
    );
    expect(screen.getByText('Active')).toBeInTheDocument();
    expect(
      screen.getByText(
        "Paused for this session. Chapters you open won't update reading history or progress.",
      ),
    ).toBeInTheDocument();
  });

  it('supports multi-select and deletes every collapsed rowId of selected entries', async () => {
    const user = userEvent.setup();
    const itemA = makeEntry('a', { rowIds: ['a-1', 'a-2'], mangaTitle: 'Berserk' });
    const itemB = makeEntry('b', { rowIds: ['b-1'], mangaTitle: 'Vagabond' });
    const { props } = setup({ items: [itemA, itemB], total: 2 });

    await user.click(screen.getByRole('button', { name: 'Select' }));
    const deleteSelected = await screen.findByRole('button', { name: 'Delete selected' });
    expect(deleteSelected).toHaveAttribute('aria-disabled', 'true');
    await user.click(deleteSelected);
    expect(props.onDeleteEntries).not.toHaveBeenCalled();

    await user.click(screen.getByRole('checkbox', { name: 'Select Berserk, Chapter a' }));
    expect(screen.getByText('1 selected')).toBeInTheDocument();

    await user.click(screen.getByRole('checkbox', { name: 'Select all 2 loaded history entries' }));
    expect(screen.getByText('2 selected')).toBeInTheDocument();

    await user.click(deleteSelected);
    expect(props.onDeleteEntries).toHaveBeenCalledWith(['a-1', 'a-2', 'b-1']);
  });

  it('clears by time period and requires confirmation dialog for clearing all history', async () => {
    const user = userEvent.setup();
    const item = makeEntry('a', { mangaTitle: 'Dandadan' });
    const { props } = setup({ items: [item], total: 1 });

    for (const [label, expectedPeriod] of [
      ['Clear last hour', 'hour'],
      ['Clear today', 'today'],
      ['Clear last 7 days', '7d'],
      ['Clear last 30 days', '30d'],
    ] as const) {
      await user.click(screen.getByRole('button', { name: 'Clear' }));
      await user.click(await screen.findByRole('menuitem', { name: label }));
      expect(props.onClearPeriod).toHaveBeenCalledWith(expectedPeriod);
    }

    // Clear all opens an alertdialog confirmation before calling onClearPeriod('all').
    await user.click(screen.getByRole('button', { name: 'Clear' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Clear all history…' }));

    const dialog = await screen.findByRole('alertdialog', { name: 'Clear all reading history?' });
    await user.click(within(dialog).getByRole('button', { name: 'Keep history' }));
    expect(props.onClearPeriod).not.toHaveBeenCalledWith('all');

    await user.click(screen.getByRole('button', { name: 'Clear' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Clear all history…' }));
    const confirmDialog = await screen.findByRole('alertdialog', {
      name: 'Clear all reading history?',
    });
    await user.click(within(confirmDialog).getByRole('button', { name: 'Clear all history' }));
    expect(props.onClearPeriod).toHaveBeenCalledWith('all');
  });

  it('renders empty, filtered empty, loading, error, and pagination states', async () => {
    const user = userEvent.setup();
    const onRetry = vi.fn<() => void>();
    const onLoadMore = vi.fn<() => void>();

    const { rerender, props } = setup({ status: 'loading' });
    expect(document.querySelectorAll('.animate-pulse').length).toBeGreaterThan(0);

    rerender(<ReadingHistoryPage {...props} status="error" onRetry={onRetry} />);
    expect(screen.getByText('Could not load reading history')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Retry' }));
    expect(onRetry).toHaveBeenCalledTimes(1);

    rerender(<ReadingHistoryPage {...props} status="ready" items={[]} total={0} query="" />);
    expect(screen.getByText('No reading history yet')).toBeInTheDocument();

    rerender(<ReadingHistoryPage {...props} status="ready" items={[]} total={0} query="Unknown" />);
    expect(screen.getByText('No matching history')).toBeInTheDocument();
    await user.click(screen.getAllByRole('button', { name: 'Clear filter' })[0]!);
    expect(props.onQueryChange).toHaveBeenCalledWith('');

    rerender(
      <ReadingHistoryPage
        {...props}
        status="ready"
        items={[makeEntry('p1')]}
        total={25}
        hasMore={true}
        onLoadMore={onLoadMore}
      />,
    );
    expect(screen.getByText('Showing 1 of 25')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Load more' }));
    expect(onLoadMore).toHaveBeenCalledTimes(1);
  });
});

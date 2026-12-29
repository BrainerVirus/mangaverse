/**
 * @vitest-environment jsdom
 */
import '@testing-library/jest-dom/vitest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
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
    ...overrides,
  };
  return { ...render(<ReadingHistoryPage {...props} />), props };
}

beforeEach(async () => {
  // jsdom has no layout; the menu scrolls its focused item into view.
  Element.prototype.scrollIntoView = () => undefined;
  await activateLocale('en');
});

afterEach(() => {
  cleanup();
});

/** The row's own button: it carries the title, the chapter and the time. */
const row = (name: RegExp) => screen.getByRole('button', { name });

async function openHeaderMenu(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole('button', { name: 'More history actions' }));
}

describe('ReadingHistoryPage', () => {
  it('lists a day at a time and joins chapters read one after another into one row', async () => {
    const user = userEvent.setup();
    const solo = { mangaId: toMangaId('solo'), mangaTitle: 'Solo Leveling' };
    const newest = makeEntry('s3', {
      ...solo,
      rowIds: ['s3', 's3-dup'],
      chapterTitle: 'Chapter 142: Ashes',
    });
    const { chapterTitle: _omittedTitle, ...untitled } = makeEntry('v', {
      mangaTitle: 'Vinland Saga',
      chapterIndex: 7,
      readAt: '2026-12-25T11:00:00.000Z',
    });
    const { props } = setup({
      items: [
        newest,
        makeEntry('s2', { ...solo, chapterTitle: 'Chapter 141' }),
        makeEntry('s1', { ...solo, chapterTitle: 'Chapter 140' }),
        makeEntry('c', { mangaTitle: 'Chainsaw Man', chapterTitle: 'Chapter 12: Dog & Chainsaw' }),
        untitled,
      ],
      total: 5,
    });

    expect(screen.getByRole('heading', { level: 1, name: 'History' })).toBeInTheDocument();
    const today = screen.getByRole('region', { name: 'Today' });
    expect(within(today).getAllByRole('listitem')).toHaveLength(2);
    expect(within(today).getByText('Chapters 140–142')).toBeInTheDocument();
    expect(within(today).getByText('Chapter 12 · Dog & Chainsaw')).toBeInTheDocument();
    expect(
      within(screen.getByRole('region', { name: 'Yesterday' })).getByText('Chapter 7'),
    ).toBeInTheDocument();

    await user.click(row(/^Solo Leveling/));
    expect(props.onResumeChapter).toHaveBeenCalledExactlyOnceWith(newest);

    await user.click(screen.getByRole('button', { name: 'Title page of Solo Leveling' }));
    expect(props.onOpenManga).toHaveBeenCalledExactlyOnceWith(newest);

    await user.click(screen.getByRole('button', { name: 'Delete Solo Leveling from history' }));
    expect(props.onDeleteEntries).toHaveBeenCalledExactlyOnceWith(['s3', 's3-dup', 's2', 's1']);
  });

  it('offers every row action from the right-click menu and the keyboard', async () => {
    const user = userEvent.setup();
    const entry = makeEntry('a', { mangaTitle: 'Berserk' });
    const { props } = setup({ items: [entry, makeEntry('b')], total: 2 });

    fireEvent.contextMenu(row(/^Berserk/));
    await user.click(await screen.findByRole('menuitem', { name: 'Title page' }));
    expect(props.onOpenManga).toHaveBeenCalledExactlyOnceWith(entry);

    row(/^Berserk/).focus();
    await user.keyboard('{Shift>}{F10}{/Shift}');
    await user.click(await screen.findByRole('menuitem', { name: 'Select' }));
    expect(screen.getByRole('checkbox', { name: 'Select Berserk, Chapter a' })).toBeChecked();
    expect(screen.getByText('1 selected')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Done' }));

    row(/^Berserk/).focus();
    await user.keyboard('{Delete}');
    expect(props.onDeleteEntries).toHaveBeenCalledExactlyOnceWith(['a']);
    expect(row(/^Title b/)).toHaveFocus();
  });

  it('deletes one row however long the key is held', () => {
    const { props } = setup({ items: [makeEntry('a'), makeEntry('b')], total: 2 });
    row(/^Title a/).focus();
    fireEvent.keyDown(row(/^Title a/), { key: 'Delete' });
    fireEvent.keyDown(row(/^Title b/), { key: 'Delete', repeat: true });
    expect(props.onDeleteEntries).toHaveBeenCalledExactlyOnceWith(['a']);
  });

  it('keeps the keyboard in the list after Delete selected and when two rows become one', async () => {
    const user = userEvent.setup();
    const same = { mangaId: toMangaId('same'), mangaTitle: 'Same' };
    const { props } = setup({
      items: [
        makeEntry('a', same),
        makeEntry('b', { mangaTitle: 'Between' }),
        makeEntry('c', same),
      ],
      total: 3,
    });
    row(/^Between/).focus();
    await user.keyboard('{Delete}');
    expect(props.onDeleteEntries).toHaveBeenLastCalledWith(['b']);
    expect(row(/^Same, ?Chapter a|^Same.*Chapter a/)).toHaveFocus();

    await user.click(screen.getByRole('button', { name: 'More history actions' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Select' }));
    await user.click(screen.getByRole('checkbox', { name: /^Select Same, Chapter a/ }));
    await user.click(screen.getByRole('button', { name: 'Delete selected' }));
    expect(props.onDeleteEntries).toHaveBeenLastCalledWith(['a']);
    expect(row(/^Between/)).toHaveFocus();

    await user.click(screen.getByRole('button', { name: 'More history actions' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Select' }));
    await user.click(screen.getByRole('checkbox', { name: /^Select Between/ }));
    await user.click(screen.getByRole('button', { name: 'Delete selected' }));
    expect(props.onDeleteEntries).toHaveBeenLastCalledWith(['b']);
    expect(row(/^Same.*Chapter a/)).toHaveFocus();
  });

  it('toggles Incognito mode and says it is on', async () => {
    const user = userEvent.setup();
    const { props, rerender } = setup({ incognito: false });

    const toggle = screen.getByRole('button', { name: 'Incognito mode' });
    expect(toggle).toHaveAttribute('aria-pressed', 'false');
    await user.click(toggle);
    expect(props.onIncognitoChange).toHaveBeenCalledWith(true);

    rerender(<ReadingHistoryPage {...props} incognito={true} />);
    expect(screen.getByRole('button', { name: 'Incognito mode' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expect(
      screen.getByText('Incognito is on. What you read now is not saved here.'),
    ).toBeInTheDocument();
  });

  it('opens the search field ready to type and clears the filter when it closes', async () => {
    const user = userEvent.setup();
    const { props, rerender } = setup({ items: [makeEntry('a')], total: 1 });
    expect(screen.queryByRole('searchbox')).toBeNull();

    await user.click(screen.getByRole('button', { name: 'Filter reading history by title' }));
    expect(screen.getByRole('searchbox')).toHaveFocus();
    await user.keyboard('B');
    expect(props.onQueryChange).toHaveBeenLastCalledWith('B');

    rerender(<ReadingHistoryPage {...props} query="B" />);
    await user.keyboard('{Escape}');
    expect(props.onQueryChange).toHaveBeenLastCalledWith('');
    rerender(<ReadingHistoryPage {...props} query="" />);
    expect(screen.queryByRole('searchbox')).toBeNull();
  });

  it('supports multi-select and deletes every collapsed rowId of selected entries', async () => {
    const user = userEvent.setup();
    const itemA = makeEntry('a', { rowIds: ['a-1', 'a-2'], mangaTitle: 'Berserk' });
    const itemB = makeEntry('b', { rowIds: ['b-1'], mangaTitle: 'Vagabond' });
    const { props } = setup({ items: [itemA, itemB], total: 2 });

    await openHeaderMenu(user);
    await user.click(await screen.findByRole('menuitem', { name: 'Select' }));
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
      await openHeaderMenu(user);
      await user.click(await screen.findByRole('menuitem', { name: label }));
      expect(props.onClearPeriod).toHaveBeenCalledWith(expectedPeriod);
    }

    // Clear all opens an alertdialog confirmation before calling onClearPeriod('all').
    for (const answer of ['Keep history', 'Clear all history']) {
      expect(props.onClearPeriod).not.toHaveBeenCalledWith('all');
      await openHeaderMenu(user);
      await user.click(await screen.findByRole('menuitem', { name: 'Clear all history…' }));
      const dialog = await screen.findByRole('alertdialog', { name: 'Clear all reading history?' });
      await user.click(within(dialog).getByRole('button', { name: answer }));
    }
    expect(props.onClearPeriod).toHaveBeenCalledWith('all');

    await openHeaderMenu(user);
    await user.click(await screen.findByRole('menuitem', { name: 'Activity' }));
    expect(props.onOpenActivity).toHaveBeenCalledTimes(1);
  });

  it('shows the week only when the loaded entries reach back far enough to count it', () => {
    const items = [makeEntry('a'), makeEntry('b', { readAt: '2026-12-24T10:00:00.000Z' })];
    const { props, rerender } = setup({ items, total: 2 });
    const week = screen.getByRole('complementary', { name: 'Last 7 days' });
    expect(within(week).getByText('Saturday: 1 chapter')).toBeInTheDocument();
    expect(within(week).getByText('Friday: 0 chapters')).toBeInTheDocument();
    expect(within(week).getByText('2 chapters read')).toBeInTheDocument();

    rerender(<ReadingHistoryPage {...props} hasMore total={9} />);
    expect(screen.queryByRole('complementary', { name: 'Last 7 days' })).toBeNull();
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
    await user.click(screen.getByRole('button', { name: 'Clear filter' }));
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

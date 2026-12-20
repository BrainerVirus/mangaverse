/**
 * @vitest-environment jsdom
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import '@testing-library/jest-dom/vitest';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { LocaleScope } from '@/i18n/LocaleScope';
import { activateLocale } from '@/i18n/runtime';
import {
  toChapterId,
  toLibraryEntryId,
  toMangaId,
  toProviderId,
  type LibraryEntryId,
} from '@app/shared';
import type { ReleaseEventListItem } from '../release-events.js';
import type { LibraryUpdateReport } from '../update-queue.js';
import type { LibraryUpdatesControl } from './LibrarySections.js';
import { UpdatesPage, type UpdatesPageProps } from './UpdatesPage.js';

const NOW = '2026-12-17T15:00:00.000Z';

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

function updates(overrides: Partial<LibraryUpdatesControl> = {}): LibraryUpdatesControl {
  return {
    status: 'idle',
    report: undefined,
    onCheck: vi.fn<() => void>(),
    onCancel: vi.fn<() => void>(),
    onRetry: vi.fn<(entryIds: readonly LibraryEntryId[]) => void>(),
    onClearReport: vi.fn<() => void>(),
    ...overrides,
  };
}

function report(items: LibraryUpdateReport['items']): LibraryUpdateReport {
  return {
    status: 'done',
    startedAt: '2026-12-17T14:00:00.000Z',
    finishedAt: '2026-12-17T14:00:05.000Z',
    items,
  };
}

function setup(overrides: Partial<UpdatesPageProps> = {}) {
  const props: UpdatesPageProps = {
    status: 'ready',
    events: [],
    unseenCount: 0,
    updates: updates(),
    providerLabels: { 'prov-a': 'Provider Alpha', 'prov-b': 'Provider Beta' },
    now: NOW,
    timeZone: 'UTC',
    onOpenChapter: vi.fn<(event: ReleaseEventListItem) => void>(),
    onDismiss: vi.fn<(event: ReleaseEventListItem) => void>(),
    onMarkAllRead: vi.fn<() => void>(),
    onBack: vi.fn<() => void>(),
    onRetry: vi.fn<() => void>(),
    ...overrides,
  };
  const view = render(
    <LocaleScope>
      <UpdatesPage {...props} />
    </LocaleScope>,
  );
  return { ...view, props };
}

afterEach(async () => {
  cleanup();
  await activateLocale('en');
});

describe('UpdatesPage states and inbox', () => {
  it('shows the header, loading skeleton and error state with Retry', async () => {
    const user = userEvent.setup();
    const { rerender, props } = setup({ status: 'loading' });
    expect(screen.getByRole('heading', { level: 1, name: 'Updates' })).toBeInTheDocument();
    expect(document.querySelectorAll('.animate-pulse').length).toBeGreaterThan(0);
    expect(screen.queryByRole('button', { name: 'Check for updates' })).toBeNull();

    rerender(
      <LocaleScope>
        <UpdatesPage {...props} status="error" />
      </LocaleScope>,
    );
    expect(screen.getByText('Could not load updates')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Retry' }));
    expect(props.onRetry).toHaveBeenCalledTimes(1);
  });

  it('groups active events by local day with Today/Yesterday, chapter source and actions', async () => {
    const user = userEvent.setup();
    const first = event({ id: 'event-today', detectedAt: '2026-12-17T12:00:00.000Z' });
    const second = event({
      id: 'event-yesterday',
      detectedAt: '2026-12-16T12:00:00.000Z',
      mangaTitle: 'Title Two',
      chapterTitle: 'Chapter 9',
      chapterIndex: 9,
      providerId: toProviderId('prov-b'),
    });
    const third = event({
      id: 'event-older',
      detectedAt: '2026-12-14T12:00:00.000Z',
      mangaTitle: 'Title Three',
      chapterTitle: 'Chapter 1',
      chapterIndex: 1,
      seenAt: '2026-12-15T00:00:00.000Z',
    });
    const { props } = setup({
      events: [first, second, third],
      unseenCount: 2,
      providerLabels: { 'prov-a': 'Provider Alpha', 'prov-b': 'Provider Beta' },
    });

    expect(screen.getByRole('heading', { level: 2, name: 'New chapters' })).toBeInTheDocument();
    expect(screen.getByText('2 new')).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 3, name: 'Today' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 3, name: 'Yesterday' })).toBeInTheDocument();
    const oldHeading = screen.getByRole('heading', { level: 3, name: /Dec 14, 2026/ });
    expect(oldHeading).toBeInTheDocument();

    const todayList = screen.getByRole('list', { name: 'Today' });
    expect(within(todayList).getByText('Title One')).toBeInTheDocument();
    expect(within(todayList).getByText('New Arrival')).toBeInTheDocument();
    expect(within(todayList).getByText(/Provider Alpha/)).toBeInTheDocument();
    expect(within(todayList).getByText(/Ch\. 3/)).toBeInTheDocument();
    expect(within(todayList).getByText('New')).toBeInTheDocument();

    const yesterdayList = screen.getByRole('list', { name: 'Yesterday' });
    expect(within(yesterdayList).getByText('Title Two')).toBeInTheDocument();
    expect(within(yesterdayList).getByText(/Provider Beta/)).toBeInTheDocument();

    await user.click(
      within(todayList).getByRole('button', { name: 'Open New Arrival of Title One' }),
    );
    expect(props.onOpenChapter).toHaveBeenCalledWith(first);

    await user.click(
      within(todayList).getByRole('button', { name: 'Dismiss New Arrival of Title One' }),
    );
    expect(props.onDismiss).toHaveBeenCalledWith(first);
  });

  it('Read next new picks the next unseen event and is disabled when none remain; Mark all read runs', async () => {
    const user = userEvent.setup();
    const older = event({
      id: 'older',
      detectedAt: '2026-12-16T12:00:00.000Z',
      chapterIndex: 2,
    });
    const newer = event({
      id: 'newer',
      detectedAt: '2026-12-17T12:00:00.000Z',
      chapterIndex: 1,
    });
    const { rerender, props } = setup({ events: [newer, older], unseenCount: 2 });

    await user.click(screen.getByRole('button', { name: 'Read next new' }));
    expect(props.onOpenChapter).toHaveBeenCalledWith(older);

    await user.click(screen.getByRole('button', { name: 'Mark all read' }));
    expect(props.onMarkAllRead).toHaveBeenCalledTimes(1);

    rerender(
      <LocaleScope>
        <UpdatesPage
          {...props}
          events={[event({ seenAt: '2026-12-17T14:00:00.000Z' })]}
          unseenCount={0}
        />
      </LocaleScope>,
    );
    expect(screen.getByRole('button', { name: 'Read next new' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Mark all read' })).toBeDisabled();
  });

  it('shows a friendly caught-up empty state with a check action', async () => {
    const user = userEvent.setup();
    const { props } = setup();
    expect(screen.getByText("You're all caught up")).toBeInTheDocument();
    await user.click(screen.getAllByRole('button', { name: 'Check for updates' })[0]!);
    expect(props.updates.onCheck).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('button', { name: 'Read next new' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Mark all read' })).toBeDisabled();
  });

  it('hides the failures section when there are none and groups failures per provider with Retry', async () => {
    const user = userEvent.setup();
    const cleanReport = report([
      {
        entryId: toLibraryEntryId('e1'),
        mangaId: toMangaId('m1'),
        title: 'Title One',
        providerId: toProviderId('prov-a'),
        status: 'done',
        newChapterCount: 1,
        updatedChapterCount: 0,
        unreadCount: 1,
      },
    ]);
    const { rerender, props } = setup({ updates: updates({ report: cleanReport }) });
    expect(screen.queryByRole('heading', { name: 'Provider failures' })).toBeNull();

    const failingReport = report([
      ...cleanReport.items,
      {
        entryId: toLibraryEntryId('e2'),
        mangaId: toMangaId('m2'),
        title: 'Broken Title',
        providerId: toProviderId('prov-a'),
        status: 'failed',
        newChapterCount: 0,
        updatedChapterCount: 0,
        unreadCount: 0,
        reason: 'Feed unavailable',
      },
      {
        entryId: toLibraryEntryId('e3'),
        mangaId: toMangaId('m3'),
        title: 'Second Broken',
        providerId: toProviderId('prov-a'),
        status: 'skipped',
        newChapterCount: 0,
        updatedChapterCount: 0,
        unreadCount: 0,
        reason: 'Provider disabled',
      },
      {
        entryId: toLibraryEntryId('e4'),
        mangaId: toMangaId('m4'),
        title: 'Other Provider Broken',
        providerId: toProviderId('prov-b'),
        status: 'failed',
        newChapterCount: 0,
        updatedChapterCount: 0,
        unreadCount: 0,
        reason: 'Timeout',
      },
    ]);
    const failingUpdates = updates({ report: failingReport });
    rerender(
      <LocaleScope>
        <UpdatesPage {...props} updates={failingUpdates} />
      </LocaleScope>,
    );
    expect(
      screen.getByRole('heading', { level: 2, name: 'Provider failures' }),
    ).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 3, name: 'Provider Alpha' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 3, name: 'Provider Beta' })).toBeInTheDocument();
    const alphaList = screen.getByRole('list', { name: 'Failures from Provider Alpha' });
    expect(within(alphaList).getByText('Broken Title')).toBeInTheDocument();
    expect(within(alphaList).getByText(/Feed unavailable/)).toBeInTheDocument();
    expect(within(alphaList).getByText('Second Broken')).toBeInTheDocument();
    expect(within(alphaList).getByText(/Skipped: Provider disabled/)).toBeInTheDocument();
    expect(within(alphaList).getAllByRole('button', { name: 'Retry' })).toHaveLength(1);

    const retryButtons = screen.getAllByRole('button', { name: 'Retry' });
    const failedRetry = retryButtons.find((button) =>
      button.closest('li')?.textContent?.includes('Broken Title'),
    );
    if (failedRetry === undefined) throw new Error('missing retry');
    await user.click(failedRetry);
    expect(failingUpdates.onRetry).toHaveBeenCalledWith([toLibraryEntryId('e2')]);

    await user.click(screen.getByRole('button', { name: 'Retry failed' }));
    expect(failingUpdates.onRetry).toHaveBeenLastCalledWith([
      toLibraryEntryId('e2'),
      toLibraryEntryId('e4'),
    ]);
  });

  it('shows the checking status and Cancel while an update check runs', async () => {
    const user = userEvent.setup();
    const cancel = vi.fn<() => void>();
    const { props } = setup({ updates: updates({ status: 'running', onCancel: cancel }) });
    expect(screen.getByRole('status')).toHaveTextContent('Checking for updates…');
    expect(screen.getByRole('button', { name: 'Read next new' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Mark all read' })).toBeDisabled();
    await user.click(screen.getByRole('button', { name: 'Cancel updates' }));
    expect(cancel).toHaveBeenCalledTimes(1);
    expect(props.updates.onCheck).not.toHaveBeenCalled();
  });

  it('moves focus to the next row after dismiss or the inbox heading when the list empties', async () => {
    const user = userEvent.setup();
    const first = event({ id: 'first' });
    const second = event({ id: 'second', mangaTitle: 'Title Two' });
    const dismiss = vi.fn<(item: ReleaseEventListItem) => Promise<void>>(async () => {
      await Promise.resolve();
    });
    setup({
      events: [first, second],
      unseenCount: 2,
      onDismiss: dismiss,
    });
    await user.click(screen.getByRole('button', { name: 'Dismiss New Arrival of Title One' }));
    await waitFor(() =>
      expect(
        screen.getByRole('button', { name: 'Dismiss New Arrival of Title Two' }),
      ).toHaveFocus(),
    );

    await user.click(screen.getByRole('button', { name: 'Mark all read' }));
    await waitFor(() =>
      expect(screen.getByRole('heading', { level: 2, name: 'New chapters' })).toHaveFocus(),
    );
  });

  it('renders the Spanish catalog strings for day headings and chrome', async () => {
    await activateLocale('es');
    setup({
      events: [
        event({ id: 'today', detectedAt: '2026-12-17T12:00:00.000Z' }),
        event({ id: 'yesterday', detectedAt: '2026-12-16T12:00:00.000Z' }),
      ],
      unseenCount: 2,
    });
    expect(screen.getByRole('heading', { level: 1, name: 'Novedades' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 3, name: 'Hoy' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 3, name: 'Ayer' })).toBeInTheDocument();
  });
});

describe('UpdatesPage source health actions', () => {
  it('exposes Choose another source per failing title alongside Retry and keeps Retry behavior', async () => {
    const user = userEvent.setup();
    const onChooseAnotherSource = vi.fn<(...args: any[]) => any>();
    const failingReport = report([
      {
        entryId: toLibraryEntryId('e2'),
        mangaId: toMangaId('m2'),
        title: 'Broken Title',
        providerId: toProviderId('prov-a'),
        status: 'failed',
        newChapterCount: 0,
        updatedChapterCount: 0,
        unreadCount: 0,
        reason: 'Feed unavailable',
      },
      {
        entryId: toLibraryEntryId('e3'),
        mangaId: toMangaId('m3'),
        title: 'Skipped Title',
        providerId: toProviderId('prov-a'),
        status: 'skipped',
        newChapterCount: 0,
        updatedChapterCount: 0,
        unreadCount: 0,
        reason: 'Provider disabled',
      },
    ]);
    const failingUpdates = updates({ report: failingReport });
    setup({
      updates: failingUpdates,
      onChooseAnotherSource,
      canChooseAnotherSource: () => true,
    });
    const list = screen.getByRole('list', { name: 'Failures from Provider Alpha' });
    await user.click(
      within(list).getByRole('button', { name: 'Choose another source for Broken Title' }),
    );
    expect(onChooseAnotherSource).toHaveBeenCalledWith(
      expect.objectContaining({
        entryId: toLibraryEntryId('e2'),
        mangaId: toMangaId('m2'),
        providerId: toProviderId('prov-a'),
        title: 'Broken Title',
      }),
    );
    await user.click(
      within(list).getByRole('button', { name: 'Choose another source for Skipped Title' }),
    );
    expect(onChooseAnotherSource).toHaveBeenCalledTimes(2);

    const clickableRetry = within(list)
      .getAllByRole('button', { name: 'Retry' })
      .find((button) => button.closest('li')?.textContent?.includes('Broken Title'));
    if (clickableRetry === undefined) throw new Error('missing retry');
    await user.click(clickableRetry);
    expect(failingUpdates.onRetry).toHaveBeenCalledWith([toLibraryEntryId('e2')]);
  });

  it('disables the action with an honest no-alternate hint and Manage providers when none is installed', async () => {
    const user = userEvent.setup();
    const onManageProviders = vi.fn<() => void>();
    setup({
      updates: updates({
        report: report([
          {
            entryId: toLibraryEntryId('e2'),
            mangaId: toMangaId('m2'),
            title: 'Broken Title',
            providerId: toProviderId('prov-a'),
            status: 'failed',
            newChapterCount: 0,
            updatedChapterCount: 0,
            unreadCount: 0,
          },
        ]),
      }),
      onChooseAnotherSource: vi.fn<(...args: any[]) => any>(),
      canChooseAnotherSource: () => false,
      onManageProviders,
    });
    const button = screen.getByRole('button', {
      name: 'Choose another source for Broken Title',
    });
    expect(button).toBeDisabled();
    const hint = screen.getByText(
      'No other provider is installed and enabled. Add one in Extensions, then choose another source.',
    );
    expect(button).toHaveAttribute('aria-describedby', hint.id);
    await user.click(screen.getByRole('button', { name: 'Manage providers' }));
    expect(onManageProviders).toHaveBeenCalledTimes(1);
  });
});

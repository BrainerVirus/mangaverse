/**
 * @vitest-environment jsdom
 */
import '@testing-library/jest-dom/vitest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render as renderBare, screen } from '@testing-library/react';
import type { ReactElement } from 'react';
import { notify } from '@app/design-system';
import { toLibraryEntryId, toMangaId } from '@app/shared';
import { LocaleScope } from '@/i18n/LocaleScope';
import { i18n } from '@/i18n/runtime';
import { announceUpdateResult } from '../update-labels.js';
import type { LibraryUpdateItem, LibraryUpdateReport } from '../update-queue.js';
import type { LibraryUpdatesControl } from './LibrarySections.js';
import { SheetUpdateActions, UpdateCheckButton } from './LibraryUpdates.js';

const render = (ui: ReactElement) => renderBare(ui, { wrapper: LocaleScope });

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function item(overrides: Partial<LibraryUpdateItem> = {}): LibraryUpdateItem {
  return {
    entryId: toLibraryEntryId('e1'),
    mangaId: toMangaId('m1'),
    title: 'Title One',
    status: 'done',
    newChapterCount: 0,
    updatedChapterCount: 0,
    ...overrides,
  } as LibraryUpdateItem;
}

function report(...items: LibraryUpdateItem[]): LibraryUpdateReport {
  return {
    status: 'done',
    startedAt: '2026-01-01T00:00:00.000Z',
    finishedAt: '2026-01-01T00:00:01.000Z',
    items,
  };
}

function updates(overrides: Partial<LibraryUpdatesControl> = {}): LibraryUpdatesControl {
  return {
    status: 'idle',
    report: undefined,
    onCheck: vi.fn<() => void>(),
    onCancel: vi.fn<() => void>(),
    onRetry: vi.fn<() => void>(),
    onClearReport: vi.fn<() => void>(),
    ...overrides,
  };
}

describe('UpdateCheckButton', () => {
  it('checks when idle and reviews a running check instead of starting a second one', () => {
    const idle = updates({ report: report(item()) });
    const onReview = vi.fn<() => void>();
    const { rerender } = render(
      <UpdateCheckButton updates={idle} disabled={false} onReview={onReview} />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Check for updates' }));
    expect(idle.onCheck).toHaveBeenCalledTimes(1);

    const running = updates({
      status: 'running',
      report: report(item(), item({ status: 'queued' })),
    });
    rerender(<UpdateCheckButton updates={running} disabled={false} onReview={onReview} />);
    fireEvent.click(screen.getByRole('button', { name: 'Checking 1 of 2. Review' }));
    expect(running.onCheck).not.toHaveBeenCalled();
    expect(onReview).toHaveBeenCalledTimes(1);
  });

  it('says what the last check left, still checks again, and waits for the library', () => {
    const control = updates({ report: report(item({ status: 'failed' })) });
    const onReview = vi.fn<() => void>();
    const { rerender } = render(
      <UpdateCheckButton updates={control} disabled={false} onReview={onReview} />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Check for updates. 1 failed' }));
    expect(control.onCheck).toHaveBeenCalledTimes(1);
    expect(onReview).not.toHaveBeenCalled();

    rerender(<UpdateCheckButton updates={updates()} disabled onReview={onReview} />);
    expect(screen.getByRole('button', { name: 'Check for updates' })).toHaveAttribute(
      'aria-disabled',
      'true',
    );
  });
});

describe('SheetUpdateActions', () => {
  it('offers the check without a gesture, and the review only when there is something in it', () => {
    const control = updates();
    const { rerender } = render(
      <SheetUpdateActions updates={control} disabled={false} onReview={() => {}} />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Check for updates' }));
    expect(control.onCheck).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('button', { name: /Review/ })).toBeNull();

    rerender(
      <SheetUpdateActions
        updates={updates({ report: report(item({ status: 'skipped' })) })}
        disabled={false}
        onReview={() => {}}
      />,
    );
    expect(screen.getByRole('button', { name: '1 skipped. Review' })).toBeInTheDocument();
  });
});

describe('announceUpdateResult', () => {
  it('says what a check found, leads failures to Updates and stays silent when cancelled', () => {
    const success = vi.spyOn(notify, 'success').mockImplementation(() => {});
    const failure = vi.spyOn(notify, 'failure').mockImplementation(() => {});
    const open = vi.fn<() => void>();

    announceUpdateResult({ ...report(item()), status: 'cancelled' }, i18n, open);
    announceUpdateResult(undefined, i18n, open);
    expect(success).not.toHaveBeenCalled();

    announceUpdateResult(report(item()), i18n, open);
    expect(success).toHaveBeenLastCalledWith('Up to date');
    announceUpdateResult(report(item({ newChapterCount: 2 })), i18n, open);
    expect(success).toHaveBeenLastCalledWith('1 checked · 2 new chapters');

    announceUpdateResult(report(item({ status: 'failed' })), i18n, open);
    const [input] = failure.mock.calls[0]!;
    expect(input.message).toContain('1 failed');
    input.action?.onClick();
    expect(open).toHaveBeenCalledTimes(1);
  });
});

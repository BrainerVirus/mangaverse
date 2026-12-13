/**
 * @vitest-environment jsdom
 */
import { describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { ComponentProps } from 'react';
import type { RestorePreviewReport } from '@/data/backup-repository';

import { BackupPage } from './BackupPage.js';

const preview = {
  backupOk: true,
  backupIssues: [],
  previewIssues: [],
  schemaVersion: 4,
  counts: {
    libraryEntries: 0,
    categories: 0,
    categoryMemberships: 0,
    chapters: 0,
    chapterReadStates: 0,
    readingHistory: 0,
    migrationHistory: 0,
  },
} as unknown as RestorePreviewReport;

type Props = ComponentProps<typeof BackupPage>;

function baseProps(): Props {
  return {
    isLoading: false,
    isError: false,
    preview,
    onExport: vi.fn<() => void>(),
    onSelectFile: vi.fn<(content: string) => void>(),
    onRestore: vi.fn<Props['onRestore']>(),
    onClearPreview: vi.fn<() => void>(),
    onDismissRestoreStatus: vi.fn<() => void>(),
  };
}

async function openConfirmation(): Promise<HTMLElement> {
  // The restore bar rises in through the DS motion helper, so its button only
  // enters the accessibility tree once the enter tween starts it.
  fireEvent.click(await screen.findByRole('button', { name: 'Restore 0 titles' }));
  return screen.getByRole('alertdialog', { name: 'Replace local data?' });
}

describe('BackupPage restore confirmation (DESIGN.md §7.4)', () => {
  it('Given the confirmation opens, Then it is an alertdialog that starts on Cancel with no close button', async () => {
    render(<BackupPage {...baseProps()} />);

    const dialog = await openConfirmation();
    expect(within(dialog).queryByRole('button', { name: 'Close' })).not.toBeInTheDocument();
    await waitFor(() =>
      expect(within(dialog).getByRole('button', { name: 'Cancel' })).toHaveFocus(),
    );
  });

  it('Given the restore runs, Then the dialog stays open with Cancel disabled and ignores Escape, and closes on success', async () => {
    const props = baseProps();
    const { rerender } = render(<BackupPage {...props} />);
    const opened = await openConfirmation();

    // The docked restore bar keeps its own "Restore 0 titles"; the dialog's
    // destructive button is scoped to the alertdialog.
    fireEvent.click(within(opened).getByRole('button', { name: 'Restore 0 titles' }));
    expect(props.onRestore).toHaveBeenCalledTimes(1);
    rerender(<BackupPage {...props} isRestoring />);

    const dialog = screen.getByRole('alertdialog', { name: 'Replace local data?' });
    expect(within(dialog).getByRole('button', { name: 'Cancel' })).toBeDisabled();
    expect(within(dialog).getByRole('button', { name: 'Restoring…' })).toBeDisabled();
    fireEvent.keyDown(dialog, { key: 'Escape' });
    expect(screen.getByRole('alertdialog', { name: 'Replace local data?' })).toBeInTheDocument();

    const handlers = vi.mocked(props.onRestore).mock.calls[0]?.[0];
    act(() => handlers?.onSuccess());
    rerender(<BackupPage {...props} preview={null} restoreSuccess />);
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
  });

  it('Given the restore fails, Then the dialog stays open with the reason and a Retry', async () => {
    const props = baseProps();
    const { rerender } = render(<BackupPage {...props} />);
    const opened = await openConfirmation();
    fireEvent.click(within(opened).getByRole('button', { name: 'Restore 0 titles' }));

    rerender(<BackupPage {...props} restoreError="The database is locked." />);

    const dialog = screen.getByRole('alertdialog', { name: 'Replace local data?' });
    expect(within(dialog).getByText('The database is locked.')).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Retry restore' }));
    expect(props.onRestore).toHaveBeenCalledTimes(2);
  });

  it('Given the local database failed to load, Then the error offers a working Retry', () => {
    const onRetryLoad = vi.fn<() => void>();
    render(<BackupPage {...baseProps()} isError onRetryLoad={onRetryLoad} preview={null} />);

    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(onRetryLoad).toHaveBeenCalledOnce();
  });

  it('Given creating a backup failed, Then the export section shows the reason with a Retry', () => {
    const props = baseProps();
    render(<BackupPage {...props} preview={null} exportError="The database is locked." />);

    expect(screen.getByText('The database is locked.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(props.onExport).toHaveBeenCalledOnce();
  });
});

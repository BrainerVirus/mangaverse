/**
 * @vitest-environment jsdom
 */
import { describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { ComponentProps } from 'react';
import type { RestorePreviewReport } from '@/data/backup-repository';

import { BackupPage } from './BackupPage.js';
import { activateLocale } from '@/i18n/runtime';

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
    libraryViews: 0,
    releaseEvents: 0,
    releaseBaselines: 0,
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

describe('BackupPage branch coverage', () => {
  it('shows preview issues, old-schema notes and warning counts', () => {
    const oldPreview = {
      backupOk: true,
      backupIssues: [{ code: 'backup.old', message: 'Old backup', severity: 'warning' }],
      previewIssues: [
        { code: 'conflict.a', message: 'Conflict one', severity: 'warning' },
        { code: 'note.a', message: 'Info note', severity: 'info' },
        { code: 'other.a', message: 'Other issue', severity: 'warning' },
      ],
      schemaVersion: 3,
      counts: {
        libraryEntries: 2,
        categories: 1,
        categoryMemberships: 3,
        chapters: 4,
        chapterReadStates: 5,
        readingHistory: 6,
        migrationHistory: 7,
      },
    } as unknown as RestorePreviewReport;
    render(<BackupPage {...baseProps()} preview={oldPreview} />);
    expect(screen.getByText('Restore 2 titles')).toBeInTheDocument();
    expect(
      screen.getByText(/This backup predates categories, chapter progress/),
    ).toBeInTheDocument();
    expect(screen.getByRole('list', { name: 'Restore preview issues' })).toHaveTextContent(
      'Old backup',
    );
    expect(screen.getByText('2 warnings')).toBeInTheDocument();
    expect(screen.getByText('1 notes')).toBeInTheDocument();
  });

  it('shows the ready alert when there are no preview issues and singular restore labels', async () => {
    const clean = {
      ...preview,
      schemaVersion: 4,
      counts: { ...preview.counts, libraryEntries: 1 },
    } as RestorePreviewReport;
    render(<BackupPage {...baseProps()} preview={clean} />);
    expect(screen.getAllByText('Ready to restore').length).toBeGreaterThan(0);
    expect(await screen.findByRole('button', { name: 'Restore 1 title' })).toBeInTheDocument();
  });

  it('renders restoring, export progress and success dismissal states', () => {
    const props = baseProps();
    const lastExport = {
      metadata: { createdAt: '2026-12-01T00:00:00Z' },
      library: [{}, {}],
      categories: [{}],
      chapterReadStates: [{}, {}, {}],
      sourceReferences: [{}, {}],
      settings: {},
    } as unknown as NonNullable<Props['lastExport']>;
    const { rerender } = render(
      <BackupPage
        {...props}
        preview={null}
        isExporting
        lastExport={lastExport}
        restoreSuccess
        restoreError=""
      />,
    );
    expect(screen.getByRole('button', { name: 'Creating backup…' })).toBeDisabled();
    expect(screen.getByText('Restore complete')).toBeInTheDocument();
    expect(screen.getByLabelText('Last export')).toHaveTextContent('Library entries');
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
    expect(props.onDismissRestoreStatus).toHaveBeenCalled();

    const { categories: _categories, chapterReadStates: _states, ...withoutOptional } = lastExport;
    rerender(<BackupPage {...props} preview={null} lastExport={withoutOptional as never} />);
    expect(screen.getByLabelText('Last export')).toBeInTheDocument();
  });

  it('renders loading and error without retry handler', () => {
    const { unmount } = render(<BackupPage {...baseProps()} isLoading preview={null} />);
    expect(screen.getByRole('heading', { name: 'Backup & Restore' })).toBeInTheDocument();
    unmount();

    render(<BackupPage {...baseProps()} isError preview={null} />);
    expect(screen.getByText('Could not load backup tools')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull();
  });

  it('clears the preview from the clear button and closes the confirmation on cancel', async () => {
    const props = baseProps();
    render(<BackupPage {...props} />);
    fireEvent.click(screen.getByRole('button', { name: 'Clear preview' }));
    expect(props.onClearPreview).toHaveBeenCalled();
    const dialog = await openConfirmation();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('alertdialog')).toBeNull();
  });
});

describe('BackupPage release events section', () => {
  it('Given a preview with release events, Then the New releases count row is shown', () => {
    const withEvents = {
      ...preview,
      counts: { ...preview.counts, releaseEvents: 2 },
    } as unknown as RestorePreviewReport;
    render(<BackupPage {...baseProps()} preview={withEvents} />);
    expect(screen.getAllByText('New releases').length).toBeGreaterThanOrEqual(2);
    const rows = screen
      .getAllByText('New releases')
      .filter((node) => node.tagName === 'DT')
      .map((node) => node.parentElement?.textContent ?? '');
    expect(rows.some((text) => text.includes('2'))).toBe(true);
  });
});

describe('BackupPage release events section in Spanish', () => {
  it('localizes the New releases count row', async () => {
    await activateLocale('es');
    const withEvents = {
      ...preview,
      counts: { ...preview.counts, releaseEvents: 1 },
    } as unknown as RestorePreviewReport;
    render(<BackupPage {...baseProps()} preview={withEvents} />);
    expect(screen.getAllByText('Nuevos lanzamientos').length).toBeGreaterThanOrEqual(2);
    await activateLocale('en');
  });
});

describe('BackupPage manual backup vs. account sync clarity (#1000)', () => {
  const signedInOverview = {
    configured: true,
    available: true,
    signedIn: true,
    accountId: 'acc-1',
    lastAccountId: 'acc-1',
    email: 'reader@mangaverse.moe',
    lastSyncedAt: new Date(Date.now() - 10_000).toISOString(),
    pending: 2,
    hasUnsentEdits: true,
    generationStopped: false,
    keyNeeded: false,
    keySetupNeeded: false,
    encrypted: true,
    uploadLocalData: true,
  };

  it('Given a signed-in user, When /backup renders, Then it contrasts manual snapshots with live automatic sync and links to Sync settings', () => {
    const onOpenSyncSettings = vi.fn<() => void>();
    render(
      <BackupPage
        {...baseProps()}
        preview={null}
        syncOverview={signedInOverview}
        onOpenSyncSettings={onOpenSyncSettings}
      />,
    );

    expect(screen.getByText(/Local backup files are not scheduled automatically/i)).toBeVisible();
    expect(screen.getByText(/Manual on-demand snapshot/i)).toBeVisible();
    expect(screen.getByRole('heading', { name: 'Account sync' })).toBeVisible();
    const statusList = screen.getByLabelText('Account sync status');
    expect(statusList).toHaveTextContent('Automatic');
    expect(statusList).toHaveTextContent('reader@mangaverse.moe');
    expect(statusList).toHaveTextContent('Just now');
    expect(statusList).toHaveTextContent('2 changes waiting');

    fireEvent.click(screen.getByRole('button', { name: 'Manage sync settings' }));
    expect(onOpenSyncSettings).toHaveBeenCalledOnce();
  });

  it('Given a signed-in user whose sync is paused or needs an encryption key, Then the status reflects that state', () => {
    const { rerender } = render(
      <BackupPage
        {...baseProps()}
        preview={null}
        syncOverview={{ ...signedInOverview, generationStopped: true, pending: 0 }}
      />,
    );
    expect(screen.getByLabelText('Account sync status')).toHaveTextContent(
      'Paused — sync data was deleted from another device',
    );
    expect(screen.getByLabelText('Account sync status')).toHaveTextContent('Nothing waiting');

    rerender(
      <BackupPage
        {...baseProps()}
        preview={null}
        syncOverview={{ ...signedInOverview, keyNeeded: true }}
      />,
    );
    expect(screen.getByLabelText('Account sync status')).toHaveTextContent('Encryption key needed');
  });

  it('Given a signed-out user, When /backup renders, Then it explains device-only storage and offers sign-in when sync is available', () => {
    const onOpenSyncSettings = vi.fn<() => void>();
    const { rerender } = render(
      <BackupPage
        {...baseProps()}
        preview={null}
        syncOverview={{
          ...signedInOverview,
          signedIn: false,
          email: null,
          lastSyncedAt: null,
          pending: 0,
        }}
        onOpenSyncSettings={onOpenSyncSettings}
      />,
    );

    expect(screen.getByRole('heading', { name: 'Device-only storage' })).toBeVisible();
    expect(screen.getByText(/live on this device only/i)).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Sign in to sync' }));
    expect(onOpenSyncSettings).toHaveBeenCalledOnce();

    rerender(
      <BackupPage
        {...baseProps()}
        preview={null}
        syncOverview={{
          ...signedInOverview,
          configured: false,
          available: false,
          signedIn: false,
          email: null,
        }}
        onOpenSyncSettings={onOpenSyncSettings}
      />,
    );
    expect(screen.queryByRole('button', { name: 'Sign in to sync' })).toBeNull();
  });

  it('Given Spanish locale, When /backup renders signed in, Then the sync clarity copy is localized', async () => {
    await activateLocale('es');
    render(
      <BackupPage
        {...baseProps()}
        preview={null}
        syncOverview={signedInOverview}
        onOpenSyncSettings={vi.fn<() => void>()}
      />,
    );

    expect(screen.getByRole('heading', { name: 'Sincronización de la cuenta' })).toBeVisible();
    expect(screen.getByText(/Copia manual bajo demanda/i)).toBeVisible();
    expect(screen.getByLabelText('Estado de sincronización de la cuenta')).toHaveTextContent(
      'Automática',
    );
    expect(
      screen.getByRole('button', { name: 'Gestionar ajustes de sincronización' }),
    ).toBeVisible();
    await activateLocale('en');
  });
});

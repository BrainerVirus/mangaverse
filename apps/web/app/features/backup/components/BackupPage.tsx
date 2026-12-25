import { useRef, useState } from 'react';
import type { I18n } from '@lingui/core';
import { msg, plural } from '@lingui/core/macro';
import { useLingui } from '@lingui/react/macro';
import { LocaleScope } from '@/i18n/LocaleScope';
import type { RestorePreviewReport } from '@/data/backup-repository';
import type { BackupDocumentV1 } from '@app/shared';
import {
  ActionBar,
  ActionBarButton,
  ActionBarCount,
  ActionBarGroup,
  Alert,
  AlertDescription,
  AlertTitle,
  Badge,
  Button,
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DividedList,
  DividedRow,
  Fact,
  FactList,
  LoadingState,
  SettingsSection,
  PageColumn,
  PageColumns,
  PageContainer,
  PageHeader,
  useStateReducer,
} from '@app/design-system';
import { DialogContent, FileInput } from '@/components/LocalizedChrome';
import { ErrorState } from '@/components/LocalizedStates';

import { summarizeRestorePreview } from '../summarize-restore-preview.js';
import { formatBackupTimestamp } from '../format-timestamp.js';
import { restoreIssueText, restoreSeverityLabel } from '../restore-issue-copy.js';

export interface BackupPageProps {
  readonly isLoading: boolean;
  readonly isError: boolean;
  /** Reopens the local database after a load failure (the ErrorState Retry). */
  readonly onRetryLoad?: () => void;
  readonly isExporting?: boolean;
  readonly isRestoring?: boolean;
  /** The last export failure, shown inline with a Retry (proposal §3.5 Backup). */
  readonly exportError?: string | null;
  readonly lastExport?: BackupDocumentV1 | null;
  readonly preview?: RestorePreviewReport | null;
  readonly restoreError?: string | null;
  readonly restoreSuccess?: boolean;
  onExport: () => void;
  onSelectFile: (content: string) => void;
  /**
   * Runs the restore. The confirmation stays open while it runs (DESIGN.md §7.4) and closes from
   * `onSuccess`; a failure leaves it open with the error and a Retry.
   */
  onRestore: (handlers: { readonly onSuccess: () => void }) => void;
  onClearPreview: () => void;
  onDismissRestoreStatus: () => void;
}

function PreviewIssueList({ preview }: { preview: RestorePreviewReport }) {
  const { t, i18n } = useLingui();
  const issues = [
    // A validation issue's text names the backup's own field paths; it is shown as written.
    ...preview.backupIssues.map((issue) => ({
      ...issue,
      severity: 'error' as const,
      text: issue.message,
    })),
    ...preview.previewIssues.map((issue) => ({ ...issue, text: restoreIssueText(issue, i18n) })),
  ];

  if (issues.length === 0) {
    return (
      <Alert>
        <AlertTitle>{t({ id: 'backup.ready', message: 'Ready to restore' })}</AlertTitle>
        <AlertDescription>
          {t({
            id: 'backup.noConflicts',
            message: 'No conflicts detected. You can restore this backup after confirming.',
          })}
        </AlertDescription>
      </Alert>
    );
  }

  return (
    <DividedList aria-label={t({ id: 'backup.issuesAria', message: 'Restore preview issues' })}>
      {issues.map((issue) => (
        <DividedRow key={`${issue.code}-${issue.message}`} layout="stacked">
          <div className="flex items-center gap-2">
            <Badge variant={issue.severity === 'error' ? 'destructive' : 'secondary'}>
              {restoreSeverityLabel(issue.severity, i18n)}
            </Badge>
            <span className="font-medium text-foreground">{issue.code}</span>
          </div>
          <p className="text-muted-foreground">{issue.text}</p>
        </DividedRow>
      ))}
    </DividedList>
  );
}

function RestoreStatus({
  restoreSuccess,
  restoreError,
  onDismissRestoreStatus,
}: {
  restoreSuccess: boolean;
  restoreError: string | null;
  onDismissRestoreStatus: () => void;
}) {
  const { t } = useLingui();
  return (
    <>
      {restoreSuccess ? (
        <Alert>
          <AlertTitle>
            {t({ id: 'backup.restoreComplete', message: 'Restore complete' })}
          </AlertTitle>
          <AlertDescription className="flex flex-wrap items-center justify-between gap-3">
            <span>
              {t({
                id: 'backup.restoreCompleteBody',
                message:
                  'Your local library, categories, chapter progress, migration history and the settings this backup carries were replaced. Sections missing from older backups are kept.',
              })}
            </span>
            <Button variant="outline" size="sm" onClick={onDismissRestoreStatus}>
              {t({ id: 'backup.dismiss', message: 'Dismiss' })}
            </Button>
          </AlertDescription>
        </Alert>
      ) : null}

      {restoreError !== null && restoreError !== '' ? (
        <Alert variant="destructive">
          <AlertTitle>{t({ id: 'backup.restoreFailed', message: 'Restore failed' })}</AlertTitle>
          <AlertDescription>{restoreError}</AlertDescription>
        </Alert>
      ) : null}
    </>
  );
}

/** The destructive verb plus its object (proposal §3.4): "Restore 214 titles". */
function restoreLabel(count: number, i18n: I18n): string {
  return i18n._(
    msg({
      id: 'backup.restoreTitles',
      message: plural(count, { one: 'Restore # title', other: 'Restore # titles' }),
    }),
  );
}

function RestorePreviewPanel({ preview }: { preview: RestorePreviewReport }) {
  const { t, i18n } = useLingui();
  const summary = summarizeRestorePreview(preview);
  const { counts } = preview;
  const countRows = [
    {
      key: 'libraryEntries',
      label: t({ id: 'backup.count.libraryEntries', message: 'Library entries' }),
      value: counts.libraryEntries,
    },
    {
      key: 'categories',
      label: t({ id: 'backup.count.categories', message: 'Categories' }),
      value: counts.categories,
    },
    {
      key: 'categoryMemberships',
      label: t({ id: 'backup.count.categoryLinks', message: 'Category links' }),
      value: counts.categoryMemberships,
    },
    {
      key: 'chapters',
      label: t({ id: 'backup.count.chapters', message: 'Chapters' }),
      value: counts.chapters,
    },
    {
      key: 'chapterReadStates',
      label: t({ id: 'backup.count.chapterProgress', message: 'Chapter progress' }),
      value: counts.chapterReadStates,
    },
    {
      key: 'readingHistory',
      label: t({ id: 'backup.count.readingHistory', message: 'Reading history' }),
      value: counts.readingHistory,
    },
    {
      key: 'migrationHistory',
      label: t({ id: 'backup.count.migrationHistory', message: 'Migration history' }),
      value: counts.migrationHistory,
    },
    {
      key: 'libraryViews',
      label: t({ id: 'backup.count.savedViews', message: 'Saved views' }),
      value: counts.libraryViews,
    },
    {
      key: 'releaseEvents',
      label: t({ id: 'backup.count.releaseEvents', message: 'New releases' }),
      value: counts.releaseEvents,
    },
  ];

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap gap-2">
        <Badge variant={summary.canRestore ? 'default' : 'destructive'}>
          {summary.canRestore
            ? t({ id: 'backup.valid', message: 'Valid backup' })
            : t({ id: 'backup.cannotRestore', message: 'Cannot restore' })}
        </Badge>
        {summary.warningCount > 0 ? (
          <Badge variant="secondary">
            {i18n._(
              msg({
                id: 'backup.warningCount',
                message: plural(summary.warningCount, {
                  one: '# warnings',
                  other: '# warnings',
                }),
              }),
            )}
          </Badge>
        ) : null}
        {summary.infoCount > 0 ? (
          <Badge variant="outline">
            {i18n._(
              msg({
                id: 'backup.noteCount',
                message: plural(summary.infoCount, { one: '# notes', other: '# notes' }),
              }),
            )}
          </Badge>
        ) : null}
      </div>
      <FactList
        aria-label={t({ id: 'backup.contentsAria', message: 'Backup contents' })}
        layout="grid"
      >
        {countRows.map((row) => (
          <Fact key={row.key} term={row.label}>
            {row.value}
          </Fact>
        ))}
      </FactList>
      {preview.schemaVersion !== null && preview.schemaVersion < 4 ? (
        <p className="text-sm text-muted-foreground">
          {t({
            id: 'backup.legacyNote',
            message:
              'This backup predates categories, chapter progress, reading history and migration history. Existing local records for those sections are kept.',
          })}
        </p>
      ) : null}
      <PreviewIssueList preview={preview} />
    </div>
  );
}

const INCLUDED_SECTIONS = [
  msg({ id: 'backup.count.libraryEntries', message: 'Library entries' }),
  msg({ id: 'backup.included.categories', message: 'Categories and links' }),
  msg({ id: 'backup.count.chapterProgress', message: 'Chapter progress' }),
  msg({ id: 'backup.count.readingHistory', message: 'Reading history' }),
  msg({ id: 'backup.count.migrationHistory', message: 'Migration history' }),
  msg({ id: 'backup.included.savedViews', message: 'Saved views' }),
  msg({ id: 'backup.included.releaseEvents', message: 'New releases' }),
  msg({ id: 'backup.included.providers', message: 'Providers and settings' }),
] as const;

function useBackupHeader() {
  const { t } = useLingui();
  return {
    title: t({ id: 'backup.title', message: 'Backup & Restore' }),
    description: t({
      id: 'backup.description',
      message:
        'Export your library, categories, reading progress, providers, and settings to a local file. Import a backup to replace current local data.',
    }),
  };
}

function ExportFailureAlert({
  exportError,
  isExporting,
  onExport,
}: {
  exportError: string | null;
  isExporting: boolean;
  onExport: () => void;
}) {
  const { t } = useLingui();
  if (exportError === null || exportError === '') return null;
  return (
    <Alert variant="destructive">
      <AlertTitle>{t({ id: 'backup.exportFailed', message: 'Couldn’t create backup' })}</AlertTitle>
      <AlertDescription className="flex flex-wrap items-center justify-between gap-3">
        <span>{exportError}</span>
        <Button variant="outline" size="sm" onClick={onExport} disabled={isExporting}>
          {t({ id: 'backup.retry', message: 'Retry' })}
        </Button>
      </AlertDescription>
    </Alert>
  );
}

function RestoreActionBar({
  preview,
  isRestoring,
  onRequestConfirm,
}: {
  preview: RestorePreviewReport | null;
  isRestoring: boolean;
  onRequestConfirm: () => void;
}) {
  const { t, i18n } = useLingui();
  const summary = preview === null ? null : summarizeRestorePreview(preview);
  return (
    <ActionBar
      label={t({ id: 'backup.actionsAria', message: 'Restore actions' })}
      placement="bottom-docked"
      open={preview !== null}
    >
      <ActionBarCount>
        {summary === null
          ? ''
          : summary.canRestore
            ? t({ id: 'backup.ready', message: 'Ready to restore' })
            : t({ id: 'backup.cannotRestoreThis', message: 'Cannot restore this backup' })}
      </ActionBarCount>
      <ActionBarGroup label={t({ id: 'backup.restoreGroup', message: 'Restore' })}>
        <ActionBarButton
          variant="destructive"
          disabled={summary === null || !summary.canRestore || isRestoring}
          onClick={onRequestConfirm}
        >
          {preview === null
            ? t({ id: 'backup.restoreBackup', message: 'Restore backup' })
            : restoreLabel(preview.counts.libraryEntries, i18n)}
        </ActionBarButton>
      </ActionBarGroup>
    </ActionBar>
  );
}

function restoreConfirmLabel(
  {
    isRestoring,
    restoreError,
    preview,
  }: {
    isRestoring: boolean;
    restoreError: string | null;
    preview: RestorePreviewReport | null;
  },
  i18n: I18n,
): string {
  if (isRestoring) return i18n._(msg({ id: 'backup.restoring', message: 'Restoring…' }));
  if (restoreError !== null && restoreError !== '') {
    return i18n._(msg({ id: 'backup.retryRestore', message: 'Retry restore' }));
  }
  if (preview === null)
    return i18n._(msg({ id: 'backup.confirmRestore', message: 'Confirm restore' }));
  return restoreLabel(preview.counts.libraryEntries, i18n);
}

function BackupLoadError({ onRetry }: { onRetry: (() => void) | undefined }) {
  const { t } = useLingui();
  return (
    <PageContainer variant="read">
      <section aria-label={t({ id: 'backup.aria', message: 'Backup and restore' })}>
        <ErrorState
          title={t({ id: 'backup.loadFailedTitle', message: 'Could not load backup tools' })}
          message={t({
            id: 'backup.loadFailed',
            message: 'Local database is unavailable. Try reloading the page.',
          })}
          {...(onRetry !== undefined ? { onRetry } : {})}
        />
      </section>
    </PageContainer>
  );
}

export function BackupPage(props: BackupPageProps) {
  return (
    <LocaleScope>
      <LocalizedBackupPage {...props} />
    </LocaleScope>
  );
}

function LocalizedBackupPage({
  isLoading,
  isError,
  onRetryLoad,
  isExporting = false,
  isRestoring = false,
  exportError = null,
  lastExport = null,
  preview = null,
  restoreError = null,
  restoreSuccess = false,
  onExport,
  onSelectFile,
  onRestore,
  onClearPreview,
  onDismissRestoreStatus,
}: BackupPageProps) {
  const { t, i18n } = useLingui();
  const header = useBackupHeader();
  const pageLabel = t({ id: 'backup.aria', message: 'Backup and restore' });
  const [confirmOpen, setConfirmOpen] = useState(false);
  // The chosen backup file, shown by the dropzone with its size and a Remove
  // control. Removing it (or Clear preview) also drops the route's preview.
  const [chosenFiles, setChosenFiles] = useStateReducer(
    (_previous: File[], next: File[]) => next,
    [] as File[],
  );
  // Generation guard for the async file read: removing or replacing the file
  // (or clearing the preview) while `text()` is in flight must not let the
  // stale bytes preview a file the user already dropped.
  const readGenerationRef = useRef(0);
  const clearPreview = () => {
    readGenerationRef.current += 1;
    setChosenFiles([]);
    onClearPreview();
  };

  if (isLoading) {
    return (
      <PageContainer variant="read" columns={2}>
        <section aria-label={pageLabel} className="flex flex-col gap-6">
          <PageHeader {...header} />
          <LoadingState type="sections" count={2} />
        </section>
      </PageContainer>
    );
  }

  if (isError) {
    return <BackupLoadError onRetry={onRetryLoad} />;
  }

  return (
    <PageContainer variant="read" columns={2}>
      <section
        aria-label={pageLabel}
        className={preview !== null ? 'flex flex-col gap-6 pb-24' : 'flex flex-col gap-6'}
      >
        <PageHeader {...header} />

        <RestoreStatus
          restoreSuccess={restoreSuccess}
          restoreError={restoreError}
          onDismissRestoreStatus={onDismissRestoreStatus}
        />

        <PageColumns gap="loose">
          <PageColumn>
            <SettingsSection
              title={t({ id: 'backup.export.title', message: 'Export backup' })}
              description={t({
                id: 'backup.export.description',
                message:
                  'Download a JSON snapshot of library entries, categories, chapter progress, reading history, migration history, manga identities, installed providers, and settings.',
              })}
            >
              <div className="flex flex-col gap-4">
                <div className="flex flex-wrap items-center gap-3">
                  <Button onClick={onExport} disabled={isExporting}>
                    {isExporting
                      ? t({ id: 'backup.export.creating', message: 'Creating backup…' })
                      : t({ id: 'backup.export.create', message: 'Create backup' })}
                  </Button>
                </div>
                <ExportFailureAlert
                  exportError={exportError}
                  isExporting={isExporting}
                  onExport={onExport}
                />
                <FactList
                  aria-label={t({ id: 'backup.included.aria', message: "What's included" })}
                  layout="grid"
                >
                  {INCLUDED_SECTIONS.map((section) => (
                    <Fact key={section.id} term={i18n._(section)}>
                      {t({ id: 'backup.included.value', message: 'Included' })}
                    </Fact>
                  ))}
                </FactList>
                {lastExport !== null ? (
                  <FactList aria-label={t({ id: 'backup.lastExport', message: 'Last export' })}>
                    <Fact term={t({ id: 'backup.lastExport', message: 'Last export' })}>
                      {formatBackupTimestamp(lastExport.metadata.createdAt)}
                    </Fact>
                    <Fact
                      term={t({ id: 'backup.count.libraryEntries', message: 'Library entries' })}
                    >
                      {lastExport.library.length}
                    </Fact>
                    <Fact term={t({ id: 'backup.count.categories', message: 'Categories' })}>
                      {lastExport.categories?.length ?? 0}
                    </Fact>
                    <Fact
                      term={t({ id: 'backup.count.chapterProgress', message: 'Chapter progress' })}
                    >
                      {lastExport.chapterReadStates?.length ?? 0}
                    </Fact>
                    <Fact term={t({ id: 'backup.providers', message: 'Providers' })}>
                      {lastExport.sourceReferences.length}
                    </Fact>
                  </FactList>
                ) : null}
              </div>
            </SettingsSection>
          </PageColumn>
          <PageColumn>
            <SettingsSection
              title={t({ id: 'backup.import.title', message: 'Import backup' })}
              description={t({
                id: 'backup.import.description',
                message:
                  'Select a MangaVerse backup file. The app validates format, shows what the backup carries, and previews conflicts before replacing data.',
              })}
            >
              <div className="flex flex-col gap-4">
                <FileInput
                  accept="application/json,.json"
                  triggerLabel={t({ id: 'backup.import.choose', message: 'Choose backup file' })}
                  hint={t({
                    id: 'backup.import.hint',
                    message: 'Drop a MangaVerse backup file here, or choose one',
                  })}
                  listLabel={t({ id: 'backup.import.chosen', message: 'Chosen backup file' })}
                  value={chosenFiles}
                  disabled={isRestoring}
                  onValueChange={(files) => {
                    const generation = ++readGenerationRef.current;
                    setChosenFiles(files);
                    const first = files[0];
                    if (first === undefined) {
                      onClearPreview();
                      return;
                    }
                    void first.text().then((content) => {
                      if (readGenerationRef.current === generation) onSelectFile(content);
                    });
                  }}
                />
                {preview !== null ? (
                  <Button
                    variant="ghost"
                    className="self-start"
                    onClick={clearPreview}
                    disabled={isRestoring}
                  >
                    {t({ id: 'backup.clearPreview', message: 'Clear preview' })}
                  </Button>
                ) : null}

                {preview !== null ? <RestorePreviewPanel preview={preview} /> : null}
              </div>
            </SettingsSection>
          </PageColumn>
        </PageColumns>
        <RestoreActionBar
          preview={preview}
          isRestoring={isRestoring}
          onRequestConfirm={() => setConfirmOpen(true)}
        />

        <Dialog
          open={confirmOpen}
          onOpenChange={(next) => {
            if (!next && isRestoring) return;
            setConfirmOpen(next);
          }}
        >
          <DialogContent role="alertdialog" size="sm">
            <DialogHeader>
              <DialogTitle>
                {t({ id: 'backup.confirm.title', message: 'Replace local data?' })}
              </DialogTitle>
              <DialogDescription>
                {t({
                  id: 'backup.confirm.description',
                  message:
                    'This will replace your current library, categories and category links, chapter progress, reading history, migration history, installed provider records, and backup-covered settings. Older backups that do not carry the newer sections keep their local records. This action cannot be undone automatically.',
                })}{' '}
                {t({
                  id: 'backup.confirm.savedViews',
                  message:
                    'Saved views are replaced when the backup includes them; older backups keep local saved views.',
                })}{' '}
                {t({
                  id: 'backup.confirm.releaseEvents',
                  message:
                    'Release events are replaced when the backup includes them; older backups keep local release events for surviving chapters.',
                })}
              </DialogDescription>
            </DialogHeader>
            {restoreError !== null && restoreError !== '' && !isRestoring ? (
              <Alert variant="destructive">
                <AlertTitle>
                  {t({ id: 'backup.restoreFailed', message: 'Restore failed' })}
                </AlertTitle>
                <AlertDescription>{restoreError}</AlertDescription>
              </Alert>
            ) : null}
            <DialogFooter>
              <Button
                variant="outline"
                onClick={() => setConfirmOpen(false)}
                disabled={isRestoring}
              >
                {t({ id: 'backup.cancel', message: 'Cancel' })}
              </Button>
              <Button
                variant="destructive"
                disabled={isRestoring}
                onClick={() => onRestore({ onSuccess: () => setConfirmOpen(false) })}
              >
                {restoreConfirmLabel({ isRestoring, restoreError, preview }, i18n)}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      </section>
    </PageContainer>
  );
}

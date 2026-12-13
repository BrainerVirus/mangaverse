import { useRef, useState } from 'react';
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
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  ErrorState,
  DividedList,
  DividedRow,
  Fact,
  FactList,
  FileInput,
  LoadingState,
  SettingsSection,
  PageContainer,
  PageHeader,
  useStateReducer,
} from '@app/design-system';

import { summarizeRestorePreview } from '../summarize-restore-preview.js';
import { formatBackupTimestamp } from '../format-timestamp.js';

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
  const issues = [
    ...preview.backupIssues.map((issue) => ({ ...issue, severity: 'error' as const })),
    ...preview.previewIssues,
  ];

  if (issues.length === 0) {
    return (
      <Alert>
        <AlertTitle>Ready to restore</AlertTitle>
        <AlertDescription>
          No conflicts detected. You can restore this backup after confirming.
        </AlertDescription>
      </Alert>
    );
  }

  return (
    <DividedList aria-label="Restore preview issues">
      {issues.map((issue) => (
        <DividedRow key={`${issue.code}-${issue.message}`} layout="stacked">
          <div className="flex items-center gap-2">
            <Badge variant={issue.severity === 'error' ? 'destructive' : 'secondary'}>
              {issue.severity}
            </Badge>
            <span className="font-medium text-foreground">{issue.code}</span>
          </div>
          <p className="text-muted-foreground">{issue.message}</p>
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
  return (
    <>
      {restoreSuccess ? (
        <Alert>
          <AlertTitle>Restore complete</AlertTitle>
          <AlertDescription className="flex flex-wrap items-center justify-between gap-3">
            <span>
              Your local library, categories, chapter progress, migration history and the settings
              this backup carries were replaced. Sections missing from older backups are kept.
            </span>
            <Button variant="outline" size="sm" onClick={onDismissRestoreStatus}>
              Dismiss
            </Button>
          </AlertDescription>
        </Alert>
      ) : null}

      {restoreError !== null && restoreError !== '' ? (
        <Alert variant="destructive">
          <AlertTitle>Restore failed</AlertTitle>
          <AlertDescription>{restoreError}</AlertDescription>
        </Alert>
      ) : null}
    </>
  );
}

/** The destructive verb plus its object (proposal §3.4): "Restore 214 titles". */
function restoreLabel(count: number): string {
  return `Restore ${count} ${count === 1 ? 'title' : 'titles'}`;
}

function RestorePreviewPanel({ preview }: { preview: RestorePreviewReport }) {
  const summary = summarizeRestorePreview(preview);
  const { counts } = preview;
  const countRows = [
    { label: 'Library entries', value: counts.libraryEntries },
    { label: 'Categories', value: counts.categories },
    { label: 'Category links', value: counts.categoryMemberships },
    { label: 'Chapters', value: counts.chapters },
    { label: 'Chapter progress', value: counts.chapterReadStates },
    { label: 'Reading history', value: counts.readingHistory },
    { label: 'Migration history', value: counts.migrationHistory },
  ];

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap gap-2">
        <Badge variant={summary.canRestore ? 'default' : 'destructive'}>
          {summary.canRestore ? 'Valid backup' : 'Cannot restore'}
        </Badge>
        {summary.warningCount > 0 ? (
          <Badge variant="secondary">{summary.warningCount} warnings</Badge>
        ) : null}
        {summary.infoCount > 0 ? <Badge variant="outline">{summary.infoCount} notes</Badge> : null}
      </div>
      <FactList aria-label="Backup contents" layout="grid">
        {countRows.map((row) => (
          <Fact key={row.label} term={row.label}>
            {row.value}
          </Fact>
        ))}
      </FactList>
      {preview.schemaVersion !== null && preview.schemaVersion < 4 ? (
        <p className="text-sm text-muted-foreground">
          This backup predates categories, chapter progress, reading history and migration history.
          Existing local records for those sections are kept.
        </p>
      ) : null}
      <PreviewIssueList preview={preview} />
    </div>
  );
}

const INCLUDED_SECTIONS = [
  'Library entries',
  'Categories and links',
  'Chapter progress',
  'Reading history',
  'Migration history',
  'Providers and settings',
] as const;

const BACKUP_HEADER = {
  title: 'Backup & Restore',
  description:
    'Export your library, categories, reading progress, providers, and settings to a local file. Import a backup to replace current local data.',
} as const;

function ExportFailureAlert({
  exportError,
  isExporting,
  onExport,
}: {
  exportError: string | null;
  isExporting: boolean;
  onExport: () => void;
}) {
  if (exportError === null || exportError === '') return null;
  return (
    <Alert variant="destructive">
      <AlertTitle>Couldn’t create backup</AlertTitle>
      <AlertDescription className="flex flex-wrap items-center justify-between gap-3">
        <span>{exportError}</span>
        <Button variant="outline" size="sm" onClick={onExport} disabled={isExporting}>
          Retry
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
  const summary = preview === null ? null : summarizeRestorePreview(preview);
  return (
    <ActionBar label="Restore actions" placement="bottom-docked" open={preview !== null}>
      <ActionBarCount>
        {summary === null
          ? ''
          : summary.canRestore
            ? 'Ready to restore'
            : 'Cannot restore this backup'}
      </ActionBarCount>
      <ActionBarGroup label="Restore">
        <ActionBarButton
          variant="destructive"
          disabled={summary === null || !summary.canRestore || isRestoring}
          onClick={onRequestConfirm}
        >
          {preview === null ? 'Restore backup' : restoreLabel(preview.counts.libraryEntries)}
        </ActionBarButton>
      </ActionBarGroup>
    </ActionBar>
  );
}

function restoreConfirmLabel({
  isRestoring,
  restoreError,
  preview,
}: {
  isRestoring: boolean;
  restoreError: string | null;
  preview: RestorePreviewReport | null;
}): string {
  if (isRestoring) return 'Restoring…';
  if (restoreError !== null && restoreError !== '') return 'Retry restore';
  if (preview === null) return 'Confirm restore';
  return restoreLabel(preview.counts.libraryEntries);
}

function BackupLoadError({ onRetry }: { onRetry: (() => void) | undefined }) {
  return (
    <PageContainer variant="read">
      <section aria-label="Backup and restore">
        <ErrorState
          title="Could not load backup tools"
          message="Local database is unavailable. Try reloading the page."
          {...(onRetry !== undefined ? { onRetry } : {})}
        />
      </section>
    </PageContainer>
  );
}

export function BackupPage({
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
      <PageContainer variant="read">
        <section aria-label="Backup and restore" className="flex flex-col gap-6">
          <PageHeader {...BACKUP_HEADER} />
          <LoadingState type="sections" count={2} />
        </section>
      </PageContainer>
    );
  }

  if (isError) {
    return <BackupLoadError onRetry={onRetryLoad} />;
  }

  return (
    <PageContainer variant="read">
      <section
        aria-label="Backup and restore"
        className={preview !== null ? 'flex flex-col gap-6 pb-24' : 'flex flex-col gap-6'}
      >
        <PageHeader {...BACKUP_HEADER} />

        <RestoreStatus
          restoreSuccess={restoreSuccess}
          restoreError={restoreError}
          onDismissRestoreStatus={onDismissRestoreStatus}
        />

        <SettingsSection
          title="Export backup"
          description="Download a JSON snapshot of library entries, categories, chapter progress, reading history, migration history, manga identities, installed providers, and settings."
        >
          <div className="flex flex-col gap-4">
            <div className="flex flex-wrap items-center gap-3">
              <Button onClick={onExport} disabled={isExporting}>
                {isExporting ? 'Creating backup…' : 'Create backup'}
              </Button>
            </div>
            <ExportFailureAlert
              exportError={exportError}
              isExporting={isExporting}
              onExport={onExport}
            />
            <FactList aria-label="What's included" layout="grid">
              {INCLUDED_SECTIONS.map((section) => (
                <Fact key={section} term={section}>
                  Included
                </Fact>
              ))}
            </FactList>
            {lastExport !== null ? (
              <FactList aria-label="Last export">
                <Fact term="Last export">
                  {formatBackupTimestamp(lastExport.metadata.createdAt)}
                </Fact>
                <Fact term="Library entries">{lastExport.library.length}</Fact>
                <Fact term="Categories">{lastExport.categories?.length ?? 0}</Fact>
                <Fact term="Chapter progress">{lastExport.chapterReadStates?.length ?? 0}</Fact>
                <Fact term="Providers">{lastExport.installedExtensions.length}</Fact>
              </FactList>
            ) : null}
          </div>
        </SettingsSection>

        <SettingsSection
          title="Import backup"
          description="Select a MangaVerse backup file. The app validates format, shows what the backup carries, and previews conflicts before replacing data."
        >
          <div className="flex flex-col gap-4">
            <FileInput
              accept="application/json,.json"
              triggerLabel="Choose backup file"
              hint="Drop a MangaVerse backup file here, or choose one"
              listLabel="Chosen backup file"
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
                Clear preview
              </Button>
            ) : null}

            {preview !== null ? <RestorePreviewPanel preview={preview} /> : null}
          </div>
        </SettingsSection>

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
              <DialogTitle>Replace local data?</DialogTitle>
              <DialogDescription>
                This will replace your current library, categories and category links, chapter
                progress, reading history, migration history, installed provider records, and
                backup-covered settings. Older backups that do not carry the newer sections keep
                their local records. This action cannot be undone automatically.
              </DialogDescription>
            </DialogHeader>
            {restoreError !== null && restoreError !== '' && !isRestoring ? (
              <Alert variant="destructive">
                <AlertTitle>Restore failed</AlertTitle>
                <AlertDescription>{restoreError}</AlertDescription>
              </Alert>
            ) : null}
            <DialogFooter>
              <Button
                variant="outline"
                onClick={() => setConfirmOpen(false)}
                disabled={isRestoring}
              >
                Cancel
              </Button>
              <Button
                variant="destructive"
                disabled={isRestoring}
                onClick={() => onRestore({ onSuccess: () => setConfirmOpen(false) })}
              >
                {restoreConfirmLabel({ isRestoring, restoreError, preview })}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      </section>
    </PageContainer>
  );
}

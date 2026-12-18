import { useLingui } from '@lingui/react/macro';
import { msg } from '@lingui/core/macro';
import type {
  MigrationVerifyMode,
  MigrationVerifyReport,
  MigrationVerifyStatus,
} from '@/data/migration-repository';
import {
  Alert,
  AlertDescription,
  AlertTitle,
  Badge,
  Button,
  DividedList,
  DividedRow,
  SettingsSection,
} from '@app/design-system';

import type { MigrationApplyReportView, MigrationUndoResultView } from '../types.js';
import {
  verificationItemLines,
  verificationLineStatusLabel,
  verificationStatusLabel,
  type VerificationLineStatus,
} from '../verify-copy.js';

function statusVariant(status: MigrationVerifyStatus) {
  if (status === 'failed') return 'destructive' as const;
  if (status === 'warning') return 'outline' as const;
  return 'secondary' as const;
}

function StatusBadge({ status }: { readonly status: MigrationVerifyStatus }) {
  const { i18n } = useLingui();
  return <Badge variant={statusVariant(status)}>{verificationStatusLabel(status, i18n)}</Badge>;
}

function lineClass(status: VerificationLineStatus): string {
  if (status === 'error') return 'text-destructive';
  return 'text-muted-foreground';
}

function VerificationItemsList({
  report,
  mode,
  ariaLabel,
}: {
  readonly report: MigrationVerifyReport;
  readonly mode: MigrationVerifyMode;
  readonly ariaLabel: string;
}) {
  const { i18n } = useLingui();
  return (
    <DividedList aria-label={ariaLabel}>
      {report.items.map((item) => (
        <DividedRow key={item.historyId} layout="stacked">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-medium text-foreground">{item.canonicalTitle}</span>
            <StatusBadge status={item.status} />
          </div>
          <p className="text-xs text-muted-foreground">
            {item.sourceProviderMangaId} → {item.targetProviderMangaId}
          </p>
          <ul className="mt-1 flex flex-col gap-1">
            {verificationItemLines(item, mode, i18n).map((line) => (
              <li key={line.key} className={`text-xs ${lineClass(line.status)}`}>
                <span className="font-medium">
                  {verificationLineStatusLabel(line.status, i18n)}:{' '}
                </span>
                {line.text}
              </li>
            ))}
          </ul>
        </DividedRow>
      ))}
    </DividedList>
  );
}

function VerifySummaryAlert({
  report,
  mode,
}: {
  readonly report: MigrationVerifyReport;
  readonly mode: MigrationVerifyMode;
}) {
  const { t } = useLingui();
  const checked = report.items.length;
  const passed = report.passedCount;
  const warnings = report.warningCount;
  const failed = report.failedCount;
  const title =
    mode === 'applied'
      ? report.status === 'failed'
        ? t({
            id: 'migration.verify.summary.failed',
            message: 'Migration verification found problems',
          })
        : report.status === 'warning'
          ? t({
              id: 'migration.verify.summary.warning',
              message: 'Migration applied with warnings',
            })
          : t({ id: 'migration.verify.summary.passed', message: 'Migration verified' })
      : report.status === 'failed'
        ? t({
            id: 'migration.undo.verifyFailed',
            message: 'Undo verification found problems',
          })
        : report.status === 'warning'
          ? t({
              id: 'migration.undo.verifyWarning',
              message: 'Undo verified with warnings',
            })
          : t({ id: 'migration.undo.verified', message: 'Undo verified' });
  return (
    <Alert variant={report.status === 'failed' ? 'destructive' : 'default'}>
      <AlertTitle>{title}</AlertTitle>
      <AlertDescription>
        {t({
          id: 'migration.verify.summaryCounts',
          message: `Checked ${checked} title(s): ${passed} passed, ${warnings} warnings, ${failed} failed.`,
        })}
      </AlertDescription>
    </Alert>
  );
}

function UndoSummary({ undo }: { readonly undo: MigrationUndoResultView }) {
  const { t, i18n } = useLingui();
  const summary = undo.summary;
  if (summary === null) return null;
  return (
    <Alert>
      <AlertTitle>{t({ id: 'migration.undone.title', message: 'Migration undone' })}</AlertTitle>
      <AlertDescription>
        {i18n._(
          msg({
            id: 'migration.undone.restored',
            message: `${summary.restoredCount} title(s) restored.`,
          }),
        )}
        {summary.alreadyRestoredCount > 0
          ? i18n._(
              msg({
                id: 'migration.undone.alreadyRestored',
                message: ` ${summary.alreadyRestoredCount} already matched the previous state.`,
              }),
            )
          : ''}
        {summary.skippedCount > 0
          ? i18n._(
              msg({
                id: 'migration.undone.skipped',
                message: ` ${summary.skippedCount} could not be restored.`,
              }),
            )
          : ''}
      </AlertDescription>
      {summary.skipped.length > 0 ? (
        <ul className="mt-2 flex flex-col gap-1 text-sm">
          {summary.skipped.map((item) => (
            <li key={item.mangaId}>
              {item.title}: {item.reason}
            </li>
          ))}
        </ul>
      ) : null}
    </Alert>
  );
}

export function MigrationUndoOutcome({
  undo,
  onDismiss,
}: {
  readonly undo: MigrationUndoResultView;
  readonly onDismiss?: (() => void) | undefined;
}) {
  const { t } = useLingui();
  return (
    <section aria-label={t({ id: 'migration.undo.resultAria', message: 'Undo result' })}>
      <div className="flex flex-col gap-3">
        {undo.error !== null ? (
          <Alert variant="destructive">
            <AlertTitle>
              {t({ id: 'migration.undo.unavailable', message: 'Undo unavailable' })}
            </AlertTitle>
            <AlertDescription>{undo.error}</AlertDescription>
          </Alert>
        ) : (
          <UndoSummary undo={undo} />
        )}
        {undo.summary !== null && undo.verifyError !== null ? (
          <Alert variant="destructive">
            <AlertTitle>
              {t({
                id: 'migration.undo.verifyErrorTitle',
                message: 'Undo verification could not run',
              })}
            </AlertTitle>
            <AlertDescription>
              <p>
                {t({
                  id: 'migration.undo.verifyErrorBody',
                  message: 'The undo was applied, but verification could not run.',
                })}
              </p>
              <p className="mt-1">{undo.verifyError}</p>
            </AlertDescription>
          </Alert>
        ) : null}
        {undo.verifyReport !== null ? (
          <>
            <VerifySummaryAlert report={undo.verifyReport} mode="rolled_back" />
            <VerificationItemsList
              report={undo.verifyReport}
              mode="rolled_back"
              ariaLabel={t({
                id: 'migration.undo.verifyAria',
                message: 'Undo verification results',
              })}
            />
          </>
        ) : null}
        {onDismiss !== undefined ? (
          <div>
            <Button variant="ghost" size="sm" onClick={onDismiss}>
              {t({ id: 'migration.dismiss', message: 'Dismiss' })}
            </Button>
          </div>
        ) : null}
      </div>
    </section>
  );
}

export interface MigrationVerificationProps {
  readonly batchId: string | null;
  readonly applyReport: MigrationApplyReportView | null;
  readonly verifyReport: MigrationVerifyReport | null;
  readonly verifyError: string | null;
  readonly isVerifying: boolean;
  readonly undo: MigrationUndoResultView | null;
  readonly undoneBatchIds: readonly string[];
  readonly undoPendingBatchId: string | null;
  readonly canRollback: boolean;
  readonly isRollingBack: boolean;
  readonly onRetryVerify: () => void;
  readonly onRequestUndo: (batchId: string) => void;
  readonly onDismissUndo?: (() => void) | undefined;
  readonly onDone: () => void;
}

function ApplyReportSection({ applyReport }: { readonly applyReport: MigrationApplyReportView }) {
  const { t } = useLingui();
  return (
    <section aria-label={t({ id: 'migration.report.aria', message: 'Migration report' })}>
      <div className="flex flex-col gap-3">
        <Alert>
          <AlertTitle>
            {t({ id: 'migration.report.title', message: 'Migration applied' })}
          </AlertTitle>
          <AlertDescription>
            {t({
              id: 'migration.report.summary',
              message: `${applyReport.appliedCount} title(s) migrated. ${applyReport.skippedCount} skipped.`,
            })}
          </AlertDescription>
        </Alert>
        {applyReport.items.length > 0 ? (
          <DividedList
            aria-label={t({ id: 'migration.report.itemsAria', message: 'Migration report items' })}
          >
            {applyReport.items.map((item) => (
              <DividedRow key={`${item.mangaId}-${item.status}`} layout="stacked">
                <div className="flex flex-wrap items-center gap-2">
                  <Badge variant={item.status === 'applied' ? 'secondary' : 'destructive'}>
                    {item.status === 'applied'
                      ? t({ id: 'migration.status.applied', message: 'applied' })
                      : t({ id: 'migration.status.skipped', message: 'skipped' })}
                  </Badge>
                  <span className="font-medium text-foreground">{item.title}</span>
                </div>
                {item.reason !== undefined ? (
                  <p className="text-xs text-muted-foreground">{item.reason}</p>
                ) : null}
              </DividedRow>
            ))}
          </DividedList>
        ) : null}
      </div>
    </section>
  );
}

function VerifyErrorAlert({
  verifyError,
  isVerifying,
  onRetryVerify,
}: {
  readonly verifyError: string;
  readonly isVerifying: boolean;
  readonly onRetryVerify: () => void;
}) {
  const { t } = useLingui();
  return (
    <Alert variant="destructive">
      <AlertTitle>
        {t({ id: 'migration.verify.couldNotRunTitle', message: 'Verification could not run' })}
      </AlertTitle>
      <AlertDescription>
        <p>
          {t({
            id: 'migration.verify.couldNotRunBody',
            message: 'The migration was applied, but the local verification could not run.',
          })}
        </p>
        <p className="mt-1">{verifyError}</p>
        <Button
          className="mt-2"
          variant="outline"
          size="sm"
          onClick={onRetryVerify}
          disabled={isVerifying}
        >
          {t({ id: 'migration.verify.retry', message: 'Retry verification' })}
        </Button>
      </AlertDescription>
    </Alert>
  );
}

function AppliedVerificationReport({ report }: { readonly report: MigrationVerifyReport }) {
  const { t } = useLingui();
  return (
    <section aria-label={t({ id: 'migration.verify.title', message: 'Verification' })}>
      <h3 className="type-label mb-2 text-foreground">
        {t({ id: 'migration.verify.title', message: 'Verification' })}
      </h3>
      <div className="flex flex-col gap-3">
        <VerifySummaryAlert report={report} mode="applied" />
        <VerificationItemsList
          report={report}
          mode="applied"
          ariaLabel={t({ id: 'migration.verify.aria', message: 'Verification results' })}
        />
      </div>
    </section>
  );
}

function AppliedVerification({
  verifyReport,
  verifyError,
  isVerifying,
  onRetryVerify,
}: {
  readonly verifyReport: MigrationVerifyReport | null;
  readonly verifyError: string | null;
  readonly isVerifying: boolean;
  readonly onRetryVerify: () => void;
}) {
  if (verifyReport !== null) return <AppliedVerificationReport report={verifyReport} />;
  if (verifyError !== null) {
    return (
      <VerifyErrorAlert
        verifyError={verifyError}
        isVerifying={isVerifying}
        onRetryVerify={onRetryVerify}
      />
    );
  }
  return null;
}

function ResultActions({
  batchId,
  undoneBatchIds,
  undoPendingBatchId,
  canRollback,
  isRollingBack,
  undo,
  onRequestUndo,
  onDone,
}: {
  readonly batchId: string | null;
  readonly undoneBatchIds: readonly string[];
  readonly undoPendingBatchId: string | null;
  readonly canRollback: boolean;
  readonly isRollingBack: boolean;
  readonly undo: MigrationUndoResultView | null;
  readonly onRequestUndo: (batchId: string) => void;
  readonly onDone: () => void;
}) {
  const { t } = useLingui();
  const appliedUndone = batchId !== null && undoneBatchIds.includes(batchId);
  const undoPending = undoPendingBatchId !== null || isRollingBack;
  const showUndo = batchId !== null && !appliedUndone;
  const showWindowHint = batchId !== null && !canRollback && undo === null && !appliedUndone;
  return (
    <div className="flex flex-wrap items-center gap-3">
      {showUndo ? (
        <Button
          variant="outline"
          onClick={() => onRequestUndo(batchId)}
          disabled={!canRollback || undoPending}
        >
          {undoPendingBatchId === batchId
            ? t({ id: 'migration.undo.undoing', message: 'Undoing…' })
            : t({ id: 'migration.undo.action', message: 'Undo this migration' })}
        </Button>
      ) : null}
      {appliedUndone ? (
        <Badge variant="secondary">
          {t({ id: 'migration.history.undone', message: 'Undone' })}
        </Badge>
      ) : null}
      {showWindowHint ? (
        <p className="text-xs text-muted-foreground">
          {t({
            id: 'migration.undo.window',
            message: 'Undo is only available until these mappings change again.',
          })}
        </p>
      ) : null}
      <Button className="ml-auto" onClick={onDone}>
        {t({ id: 'migration.result.done', message: 'Done' })}
      </Button>
    </div>
  );
}

export function MigrationVerification({
  batchId,
  applyReport,
  verifyReport,
  verifyError,
  isVerifying,
  undo,
  undoneBatchIds,
  undoPendingBatchId,
  canRollback,
  isRollingBack,
  onRetryVerify,
  onRequestUndo,
  onDismissUndo,
  onDone,
}: MigrationVerificationProps) {
  const { t } = useLingui();
  const appliedUndone = batchId !== null && undoneBatchIds.includes(batchId);
  return (
    <SettingsSection
      title={t({ id: 'migration.step.result.title', message: 'Migration result' })}
      description={t({
        id: 'migration.step.result.description',
        message: 'What changed and what the local library check found.',
      })}
    >
      <div className="flex flex-col gap-4">
        {applyReport !== null ? <ApplyReportSection applyReport={applyReport} /> : null}
        {!appliedUndone ? (
          <AppliedVerification
            verifyReport={verifyReport}
            verifyError={verifyError}
            isVerifying={isVerifying}
            onRetryVerify={onRetryVerify}
          />
        ) : null}
        {undo !== null ? <MigrationUndoOutcome undo={undo} onDismiss={onDismissUndo} /> : null}
        <ResultActions
          batchId={batchId}
          undoneBatchIds={undoneBatchIds}
          undoPendingBatchId={undoPendingBatchId}
          canRollback={canRollback}
          isRollingBack={isRollingBack}
          undo={undo}
          onRequestUndo={onRequestUndo}
          onDone={onDone}
        />
      </div>
    </SettingsSection>
  );
}

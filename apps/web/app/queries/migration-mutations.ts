import { msg } from '@lingui/core/macro';
import { useMutation, type QueryClient } from '@tanstack/react-query';
import type { Dispatch } from 'react';
import type { AppDrizzleDb, MigrationPreviewReport } from '@app/db';
import {
  applyMigration,
  buildMigrationExpectations,
  migrationQueryKeys,
  previewMigration,
  rollbackMigration,
  runVerification,
  summarizeMigrationRollback,
  type MigrationWizardEvent,
} from '@/features/migration/index.js';
import type { AppliedMigrationBatch } from '@/features/migration/wizard-state.js';
import type { MigrationVerificationExpectation } from '@/data/migration-repository';
import { libraryQueryKeys } from '@/features/library';

import { i18n } from '@/i18n/runtime';
import { failureMessage } from '../lib/app-feedback.js';

type FlowDispatch = Dispatch<MigrationWizardEvent>;

function invalidateMigrationQueries(queryClient: QueryClient): void {
  void queryClient.invalidateQueries({ queryKey: migrationQueryKeys.all });
  void queryClient.invalidateQueries({ queryKey: libraryQueryKeys.all });
}

function verifyErrorFallback(): string {
  return i18n._(msg({ id: 'migration.verify.error', message: 'Could not verify migration.' }));
}

export function useMigrationVerifyMutation(input: {
  readonly db: AppDrizzleDb | null;
  readonly queryClient: QueryClient;
  readonly dispatchFlow: FlowDispatch;
}) {
  const { db, queryClient, dispatchFlow } = input;
  return useMutation({
    mutationFn: (variables: {
      readonly batchId: string;
      readonly mode?: 'applied' | 'rolled_back';
      readonly expectations?: readonly MigrationVerificationExpectation[];
    }) => runVerification(db!, variables, verifyErrorFallback()),
    onMutate: () => {
      dispatchFlow({ type: 'verify_started' });
    },
    onSuccess: (outcome) => {
      dispatchFlow({
        type: 'verify_completed',
        report: outcome.report,
        error: outcome.error,
        errorCode: outcome.errorCode,
      });
      invalidateMigrationQueries(queryClient);
    },
    onError: (error) => {
      dispatchFlow({
        type: 'verify_completed',
        report: null,
        error: failureMessage(error, verifyErrorFallback()),
        errorCode: null,
      });
    },
  });
}

export function useMigrationPreviewMutation(input: {
  readonly db: AppDrizzleDb | null;
  readonly activeSourceProviderId: string | null;
  readonly targetProviderId: string | null;
  readonly selections: Readonly<Record<string, string>>;
  readonly targetTitleFor: (mangaId: string, targetProviderMangaId: string) => string | undefined;
  readonly onPreviewed: (report: MigrationPreviewReport) => void;
  readonly onPreviewFailed: (error: string) => void;
  readonly onAdvance: () => void;
}) {
  const {
    db,
    activeSourceProviderId,
    targetProviderId,
    selections,
    targetTitleFor,
    onPreviewed,
    onPreviewFailed,
    onAdvance,
  } = input;
  return useMutation({
    mutationFn: async () => {
      if (activeSourceProviderId === null || targetProviderId === null) {
        throw new Error('Select source and target providers.');
      }
      const draftSelections = Object.entries(selections).flatMap(
        ([mangaId, targetProviderMangaId]) => {
          const targetId = targetProviderMangaId.trim();
          if (targetId.length === 0) return [];
          const targetProviderTitle = targetTitleFor(mangaId, targetId);
          return [
            {
              mangaId: mangaId as MigrationPreviewReport['items'][number]['mangaId'],
              targetProviderMangaId: targetId,
              ...(targetProviderTitle !== undefined ? { targetProviderTitle } : {}),
            },
          ];
        },
      );
      return previewMigration(db!, {
        sourceProviderId: activeSourceProviderId,
        targetProviderId,
        selections: draftSelections,
      });
    },
    onSuccess: (report) => {
      onPreviewed(report);
      onAdvance();
    },
    onError: (error) => {
      onPreviewFailed(
        failureMessage(
          error,
          i18n._(msg({ id: 'migration.error.preview', message: 'Could not preview migration.' })),
        ),
      );
    },
  });
}

export function useMigrationApplyMutation(input: {
  readonly db: AppDrizzleDb | null;
  readonly queryClient: QueryClient;
  readonly preview: MigrationPreviewReport | null;
  readonly activeSourceProviderId: string | null;
  readonly targetProviderId: string | null;
  readonly dispatchFlow: FlowDispatch;
  readonly verifyMutation: {
    mutate: (variables: {
      batchId: string;
      mode: 'applied';
      expectations: readonly MigrationVerificationExpectation[];
    }) => void;
  };
  readonly onApplyStarted: () => void;
  readonly onApplied: () => void;
  readonly onApplyFailed: (error: string) => void;
}) {
  const {
    db,
    queryClient,
    preview,
    activeSourceProviderId,
    targetProviderId,
    dispatchFlow,
    verifyMutation,
    onApplyStarted,
    onApplied,
    onApplyFailed,
  } = input;
  return useMutation({
    mutationFn: async (): Promise<AppliedMigrationBatch> => {
      if (preview === null || activeSourceProviderId === null || targetProviderId === null) {
        throw new Error('Preview migration before applying.');
      }
      const expectations = buildMigrationExpectations(preview);
      const draftSelections = preview.items
        .filter((item) => !item.blocked)
        .map((item) => ({
          mangaId: item.mangaId,
          targetProviderMangaId: item.targetProviderMangaId,
          ...(item.targetProviderTitle !== undefined
            ? { targetProviderTitle: item.targetProviderTitle }
            : {}),
        }));
      const result = await applyMigration(db!, {
        sourceProviderId: activeSourceProviderId,
        targetProviderId,
        selections: draftSelections,
      });
      if (!result.ok) throw new Error(result.error.message);
      return {
        report: result.value,
        sourceProviderId: activeSourceProviderId,
        targetProviderId,
        expectations,
      };
    },
    onMutate: () => {
      onApplyStarted();
      dispatchFlow({ type: 'start_apply' });
    },
    onSuccess: (applied) => {
      dispatchFlow({ type: 'apply_completed', apply: applied });
      onApplied();
      invalidateMigrationQueries(queryClient);
      verifyMutation.mutate({
        batchId: applied.report.batchId,
        mode: 'applied',
        expectations: applied.expectations,
      });
    },
    onError: (error) => {
      onApplyFailed(
        failureMessage(
          error,
          i18n._(msg({ id: 'migration.error.apply', message: 'Migration failed.' })),
        ),
      );
    },
  });
}

export function useMigrationRollbackMutation(input: {
  readonly db: AppDrizzleDb | null;
  readonly queryClient: QueryClient;
  readonly titlesById: Readonly<Record<string, string>>;
  readonly dispatchFlow: FlowDispatch;
}) {
  const { db, queryClient, titlesById, dispatchFlow } = input;
  return useMutation({
    mutationFn: async (variables: {
      readonly batchId: string;
      readonly expectations?: readonly MigrationVerificationExpectation[];
    }) => {
      const result = await rollbackMigration(db!, { batchId: variables.batchId });
      if (!result.ok) throw new Error(result.error.message);
      const verify = await runVerification(
        db!,
        {
          batchId: variables.batchId,
          mode: 'rolled_back',
          ...(variables.expectations === undefined ? {} : { expectations: variables.expectations }),
        },
        verifyErrorFallback(),
      );
      return { batchId: variables.batchId, report: result.value, verify };
    },
    onMutate: (variables) => {
      dispatchFlow({ type: 'undo_started', batchId: variables.batchId });
    },
    onSuccess: (outcome) => {
      dispatchFlow({
        type: 'undo_completed',
        batchId: outcome.batchId,
        summary: summarizeMigrationRollback(outcome.report, titlesById),
        verifyReport: outcome.verify.report,
        verifyError: outcome.verify.report === null ? outcome.verify.error : null,
      });
      invalidateMigrationQueries(queryClient);
    },
    onError: (error, variables) => {
      dispatchFlow({
        type: 'undo_failed',
        batchId: variables.batchId,
        error: failureMessage(
          error,
          i18n._(msg({ id: 'migration.error.rollback', message: 'Could not undo migration.' })),
        ),
      });
    },
  });
}

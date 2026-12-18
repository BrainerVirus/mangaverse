import type {
  MigrationApplyReport,
  MigrationVerificationExpectation,
  MigrationVerifyReport,
} from '@/data/migration-repository';

import type { MigrationRollbackSummary, MigrationUndoResultView } from './types.js';

export interface AppliedMigrationBatch {
  readonly report: MigrationApplyReport;
  readonly sourceProviderId: string;
  readonly targetProviderId: string;
  readonly expectations: readonly MigrationVerificationExpectation[];
}

export interface MigrationWizardState {
  readonly mode: 'setup' | 'applying' | 'result';
  readonly apply: AppliedMigrationBatch | null;
  readonly verifyReport: MigrationVerifyReport | null;
  readonly verifyError: string | null;
  readonly verifyErrorCode: string | null;
  readonly undo: MigrationUndoResultView | null;
  readonly undoneBatchIds: readonly string[];
  readonly undoPendingBatchId: string | null;
}

export const INITIAL_MIGRATION_WIZARD_STATE: MigrationWizardState = {
  mode: 'setup',
  apply: null,
  verifyReport: null,
  verifyError: null,
  verifyErrorCode: null,
  undo: null,
  undoneBatchIds: [],
  undoPendingBatchId: null,
};

export type MigrationWizardEvent =
  | { readonly type: 'start_apply' }
  | { readonly type: 'apply_completed'; readonly apply: AppliedMigrationBatch }
  | {
      readonly type: 'verify_started';
    }
  | {
      readonly type: 'verify_completed';
      readonly report: MigrationVerifyReport | null;
      readonly error: string | null;
      readonly errorCode: string | null;
    }
  | { readonly type: 'back_to_preflight' }
  | { readonly type: 'undo_started'; readonly batchId: string }
  | {
      readonly type: 'undo_completed';
      readonly batchId: string;
      readonly summary: MigrationRollbackSummary;
      readonly verifyReport: MigrationVerifyReport | null;
      readonly verifyError: string | null;
    }
  | { readonly type: 'undo_failed'; readonly batchId: string; readonly error: string }
  | { readonly type: 'dismiss_undo' }
  | { readonly type: 'reset' };

export function migrationWizardReducer(
  state: MigrationWizardState,
  event: MigrationWizardEvent,
): MigrationWizardState {
  switch (event.type) {
    case 'start_apply':
      return {
        ...state,
        mode: 'applying',
        apply: null,
        verifyReport: null,
        verifyError: null,
        verifyErrorCode: null,
        undo: null,
        undoPendingBatchId: null,
      };
    case 'apply_completed':
      return {
        ...state,
        mode: 'applying',
        apply: event.apply,
        verifyReport: null,
        verifyError: null,
        verifyErrorCode: null,
      };
    case 'verify_started':
      return { ...state, verifyError: null, verifyErrorCode: null };
    case 'verify_completed':
      return {
        ...state,
        mode: 'result',
        verifyReport: event.report,
        verifyError: event.error,
        verifyErrorCode: event.errorCode,
      };
    case 'back_to_preflight':
      return {
        ...state,
        mode: 'setup',
        apply: null,
        verifyReport: null,
        verifyError: null,
        verifyErrorCode: null,
        undo: null,
        undoPendingBatchId: null,
      };
    case 'undo_started':
      return {
        ...state,
        undoPendingBatchId: event.batchId,
        undo: null,
      };
    case 'undo_completed':
      return {
        ...state,
        undoPendingBatchId: null,
        undo: {
          batchId: event.batchId,
          summary: event.summary,
          verifyReport: event.verifyReport,
          verifyError: event.verifyError,
          error: null,
        },
        undoneBatchIds: state.undoneBatchIds.includes(event.batchId)
          ? state.undoneBatchIds
          : [...state.undoneBatchIds, event.batchId],
      };
    case 'undo_failed':
      return {
        ...state,
        undoPendingBatchId: null,
        undo: {
          batchId: event.batchId,
          summary: null,
          verifyReport: null,
          verifyError: null,
          error: event.error,
        },
      };
    case 'dismiss_undo':
      return { ...state, undo: null };
    case 'reset':
      return { ...INITIAL_MIGRATION_WIZARD_STATE, undoneBatchIds: state.undoneBatchIds };
  }
}

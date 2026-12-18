// @vitest-environment node
import { describe, expect, it } from 'vitest';
import type { MigrationApplyReport, MigrationVerifyReport } from '@/data/migration-repository';

import { INITIAL_MIGRATION_WIZARD_STATE, migrationWizardReducer } from './wizard-state.js';

const applyReport: MigrationApplyReport = {
  batchId: 'batch-1',
  applied: [{ mangaId: 'm1' as never, ok: true }],
  skipped: [],
};
const verifyReport: MigrationVerifyReport = {
  batchId: 'batch-1',
  mode: 'applied',
  status: 'passed',
  items: [],
  passedCount: 0,
  warningCount: 0,
  failedCount: 0,
};
const rollbackVerify: MigrationVerifyReport = { ...verifyReport, mode: 'rolled_back' };

describe('migrationWizardReducer', () => {
  it('moves from applying through verified to result with the batch and report', () => {
    let state = migrationWizardReducer(INITIAL_MIGRATION_WIZARD_STATE, { type: 'start_apply' });
    expect(state.mode).toBe('applying');
    expect(state.apply).toBeNull();
    state = migrationWizardReducer(state, {
      type: 'apply_completed',
      apply: {
        report: applyReport,
        sourceProviderId: 'source',
        targetProviderId: 'target',
        expectations: [],
      },
    });
    expect(state.mode).toBe('applying');
    expect(state.apply?.report.batchId).toBe('batch-1');
    state = migrationWizardReducer(state, { type: 'verify_started' });
    expect(state.verifyError).toBeNull();
    state = migrationWizardReducer(state, {
      type: 'verify_completed',
      report: verifyReport,
      error: null,
      errorCode: null,
    });
    expect(state.mode).toBe('result');
    expect(state.verifyReport).toBe(verifyReport);
    expect(state.verifyError).toBeNull();
  });

  it('keeps undo results per batch, prevents duplicate undone ids, and dismisses results', () => {
    let state = migrationWizardReducer(INITIAL_MIGRATION_WIZARD_STATE, {
      type: 'undo_started',
      batchId: 'batch-1',
    });
    expect(state.undoPendingBatchId).toBe('batch-1');
    state = migrationWizardReducer(state, {
      type: 'undo_completed',
      batchId: 'batch-1',
      summary: { restoredCount: 1, alreadyRestoredCount: 0, skippedCount: 0, skipped: [] },
      verifyReport: rollbackVerify,
      verifyError: null,
    });
    expect(state.undoPendingBatchId).toBeNull();
    expect(state.undo?.batchId).toBe('batch-1');
    expect(state.undo?.verifyReport?.mode).toBe('rolled_back');
    expect(state.undoneBatchIds).toEqual(['batch-1']);

    state = migrationWizardReducer(state, {
      type: 'undo_completed',
      batchId: 'batch-1',
      summary: { restoredCount: 0, alreadyRestoredCount: 1, skippedCount: 0, skipped: [] },
      verifyReport: rollbackVerify,
      verifyError: null,
    });
    expect(state.undoneBatchIds).toEqual(['batch-1']);

    state = migrationWizardReducer(state, { type: 'dismiss_undo' });
    expect(state.undo).toBeNull();
    expect(state.undoneBatchIds).toEqual(['batch-1']);
  });

  it('reports undo failures without marking the batch undone', () => {
    const state = migrationWizardReducer(
      { ...INITIAL_MIGRATION_WIZARD_STATE, undoPendingBatchId: 'batch-1' },
      { type: 'undo_failed', batchId: 'batch-1', error: 'Could not undo migration.' },
    );
    expect(state.undoPendingBatchId).toBeNull();
    expect(state.undo).toMatchObject({
      batchId: 'batch-1',
      summary: null,
      error: 'Could not undo migration.',
    });
    expect(state.undoneBatchIds).toEqual([]);
  });

  it('returns to preflight on back and resets while preserving session undo guards', () => {
    const applied = {
      mode: 'applying' as const,
      apply: {
        report: applyReport,
        sourceProviderId: 'source',
        targetProviderId: 'target',
        expectations: [],
      },
      verifyReport: null,
      verifyError: null,
      verifyErrorCode: null,
      undo: null,
      undoneBatchIds: ['batch-0'],
      undoPendingBatchId: null,
    };
    const back = migrationWizardReducer(applied, { type: 'back_to_preflight' });
    expect(back.mode).toBe('setup');
    expect(back.apply).toBeNull();
    expect(back.undoneBatchIds).toEqual(['batch-0']);

    const reset = migrationWizardReducer(back, { type: 'reset' });
    expect(reset.mode).toBe('setup');
    expect(reset.undoneBatchIds).toEqual(['batch-0']);
  });

  it('clears stale undo and verify state when a new apply starts', () => {
    const state = migrationWizardReducer(
      {
        mode: 'result',
        apply: null,
        verifyReport,
        verifyError: 'old',
        verifyErrorCode: 'old',
        undo: {
          batchId: 'batch-0',
          summary: { restoredCount: 1, alreadyRestoredCount: 0, skippedCount: 0, skipped: [] },
          verifyReport: null,
          verifyError: null,
          error: null,
        },
        undoneBatchIds: ['batch-0'],
        undoPendingBatchId: null,
      },
      { type: 'start_apply' },
    );
    expect(state).toMatchObject({
      mode: 'applying',
      apply: null,
      verifyReport: null,
      verifyError: null,
      verifyErrorCode: null,
      undo: null,
      undoneBatchIds: ['batch-0'],
    });
  });
});

// @vitest-environment node
import { describe, expect, it } from 'vitest';

import {
  buildMigrationTitlesById,
  canRequestMigrationUndo,
  computeUndoDialogModel,
  countReadyMigrationSelections,
  migrationCanPreview,
  migrationProviderNames,
  resolveMigrationPageDefaults,
  showSetupStepUndoStrip,
} from './migration-page-model.js';
import type { MigrationPageProps } from './components/MigrationPage.js';
import type { MigrationCandidate } from './types.js';

function candidate(mangaId: string, title: string): MigrationCandidate {
  return {
    mangaId,
    canonicalTitle: title,
    sourceProviderMangaId: `${mangaId}-source`,
    sourceMappingId: `${mangaId}-mapping`,
    isDefaultProvider: true,
    isActiveProvider: true,
  };
}

const providers = [
  { id: 'source', name: 'Source', enabled: true },
  { id: 'target', name: 'Target', enabled: true },
];

describe('migration-page-model', () => {
  it('builds titles from history and candidates and counts active selections', () => {
    const titles = buildMigrationTitlesById(
      [
        {
          id: 'h1',
          mangaId: 'm1',
          sourceProviderId: 'source',
          sourceProviderMangaId: 's1',
          targetProviderId: 'target',
          targetProviderMangaId: 't1',
          completedAt: '2026-12-01T00:00:00Z',
          canonicalTitle: 'Recorded',
        },
      ],
      [candidate('m1', 'Live'), candidate('m2', 'Second'), candidate('m3', 'Third')],
    );
    expect(titles).toEqual({ m1: 'Live', m2: 'Second', m3: 'Third' });
    expect(
      countReadyMigrationSelections([candidate('m1', 'One'), candidate('m2', 'Two')], {
        m1: ' target-1 ',
        m2: '   ',
      }),
    ).toBe(1);
  });

  it('validates preview readiness and resolves provider names with fallbacks', () => {
    expect(
      migrationCanPreview({
        providers,
        sourceProviderId: 'source',
        targetProviderId: 'target',
        readySelectionCount: 1,
      }),
    ).toBe(true);
    expect(
      migrationCanPreview({
        providers,
        sourceProviderId: 'source',
        targetProviderId: 'target',
        readySelectionCount: 0,
      }),
    ).toBe(false);
    expect(
      migrationCanPreview({
        providers: [providers[0]!],
        sourceProviderId: 'source',
        targetProviderId: 'target',
        readySelectionCount: 1,
      }),
    ).toBe(false);
    expect(
      migrationProviderNames({
        providers,
        sourceProviderId: 'source',
        targetProviderId: 'gone',
        sourceFallback: 'fallback source',
        targetFallback: 'fallback target',
      }),
    ).toEqual({ source: 'Source', target: 'fallback target' });
  });

  it('computes undo dialog state, guards duplicate undo and decides the strip', () => {
    const base = {
      undoBatchId: 'batch-1',
      undoneBatchIds: [],
      undo: null,
      undoPendingBatchId: null,
      isRollingBack: false,
    };
    expect(computeUndoDialogModel(base)).toEqual({
      undoFinished: false,
      undoPending: false,
      undoDialogOpen: true,
    });
    expect(
      computeUndoDialogModel({ ...base, undoPendingBatchId: 'batch-1', isRollingBack: true }),
    ).toMatchObject({ undoPending: true, undoDialogOpen: true });
    const done = computeUndoDialogModel({
      ...base,
      undo: {
        batchId: 'batch-1',
        summary: { restoredCount: 1, alreadyRestoredCount: 0, skippedCount: 0, skipped: [] },
        verifyReport: null,
        verifyError: null,
        error: null,
      },
    });
    expect(done).toMatchObject({ undoFinished: true, undoDialogOpen: false });
    expect(computeUndoDialogModel({ ...base, undoneBatchIds: ['batch-1'] }).undoDialogOpen).toBe(
      false,
    );

    expect(
      canRequestMigrationUndo('batch-1', { undoPendingBatchId: null, undoneBatchIds: [] }),
    ).toBe(true);
    expect(
      canRequestMigrationUndo('batch-1', { undoPendingBatchId: 'batch-2', undoneBatchIds: [] }),
    ).toBe(false);
    expect(
      canRequestMigrationUndo('batch-1', { undoPendingBatchId: null, undoneBatchIds: ['batch-1'] }),
    ).toBe(false);

    const undo = {
      batchId: 'batch-1',
      summary: null,
      verifyReport: null,
      verifyError: null,
      error: 'failed',
    };
    expect(showSetupStepUndoStrip({ step: 'source', undo })).toBe(true);
    expect(showSetupStepUndoStrip({ step: 'result', undo })).toBe(false);
    expect(showSetupStepUndoStrip({ step: 'source', undo: null })).toBe(false);
  });

  it('resolves optional page props once for the step renderer', () => {
    const props = {
      isLoading: false,
      isError: false,
      step: 'source',
      providers,
      candidates: [],
      sourceProviderId: 'source',
      targetProviderId: 'target',
      selections: {},
      searchQueries: {},
      committedSearchQueries: {},
      targetSearches: {},
      preview: null,
      applyReport: null,
      applyError: null,
      verifyReport: null,
      verifyError: null,
      undo: null,
      canRollback: false,
      history: [],
      onSourceProviderChange: () => {},
      onTargetProviderChange: () => {},
      onTargetMangaIdChange: () => {},
      onSearchQueryChange: () => {},
      onRetryTargetSearch: () => {},
      onSelectAllMatched: () => {},
      onDeselectAll: () => {},
      onPreview: () => {},
      onApply: () => {},
      onRetryVerify: () => {},
      onUndo: () => {},
      onDone: () => {},
      onBack: () => {},
      onContinue: () => {},
      onClearPreview: () => {},
      onOpenBackup: () => {},
      onOpenStorage: () => {},
    } satisfies MigrationPageProps;
    expect(resolveMigrationPageDefaults(props)).toMatchObject({
      isPreviewing: false,
      isApplying: false,
      isVerifying: false,
      isRollingBack: false,
      requestedMangaIds: [],
      requestedSourceProviderIds: [],
      skippedRequestedIds: [],
      requestedTitles: {},
      unavailableRequestedSourceProviderId: null,
      undoneBatchIds: [],
      undoPendingBatchId: null,
      appliedBatchId: null,
    });
  });
});

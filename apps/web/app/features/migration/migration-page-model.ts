import type { MigrationHistoryEntry } from '@/data/migration-repository';
import type { MigrationPageProps } from './components/MigrationPage.js';

import type {
  MigrationCandidate,
  MigrationProviderOption,
  MigrationUndoResultView,
  MigrationWizardStep,
} from './types.js';

export function buildMigrationTitlesById(
  history: readonly MigrationHistoryEntry[],
  candidates: readonly MigrationCandidate[],
): Record<string, string> {
  const map: Record<string, string> = {};
  for (const entry of history) {
    if (entry.canonicalTitle !== undefined) map[entry.mangaId] = entry.canonicalTitle;
  }
  for (const candidate of candidates) map[candidate.mangaId] = candidate.canonicalTitle;
  return map;
}

export function countReadyMigrationSelections(
  candidates: readonly MigrationCandidate[],
  selections: Readonly<Record<string, string>>,
): number {
  let count = 0;
  for (const candidate of candidates) {
    const targetId = selections[candidate.mangaId]?.trim();
    if (targetId !== undefined && targetId.length > 0) count += 1;
  }
  return count;
}

function migrationSourceReady(input: {
  readonly providers: readonly MigrationProviderOption[];
  readonly sourceProviderId: string | null;
  readonly targetProviderId: string | null;
}): boolean {
  return (
    input.sourceProviderId !== null &&
    input.targetProviderId !== null &&
    input.sourceProviderId !== input.targetProviderId &&
    input.providers.length >= 2
  );
}

export function migrationCanPreview(input: {
  readonly providers: readonly MigrationProviderOption[];
  readonly sourceProviderId: string | null;
  readonly targetProviderId: string | null;
  readonly readySelectionCount: number;
}): boolean {
  return migrationSourceReady(input) && input.readySelectionCount > 0;
}

export function migrationProviderNames(input: {
  readonly providers: readonly MigrationProviderOption[];
  readonly sourceProviderId: string | null;
  readonly targetProviderId: string | null;
  readonly sourceFallback: string;
  readonly targetFallback: string;
}): { readonly source: string; readonly target: string } {
  return {
    source:
      input.providers.find((provider) => provider.id === input.sourceProviderId)?.name ??
      input.sourceFallback,
    target:
      input.providers.find((provider) => provider.id === input.targetProviderId)?.name ??
      input.targetFallback,
  };
}

export function computeUndoDialogModel(input: {
  readonly undoBatchId: string | null;
  readonly undoneBatchIds: readonly string[];
  readonly undo: MigrationUndoResultView | null;
  readonly undoPendingBatchId: string | null;
  readonly isRollingBack: boolean;
}): {
  readonly undoFinished: boolean;
  readonly undoPending: boolean;
  readonly undoDialogOpen: boolean;
} {
  const { undoBatchId, undoneBatchIds, undo, undoPendingBatchId, isRollingBack } = input;
  const undoFinished =
    undoBatchId !== null &&
    (undoneBatchIds.includes(undoBatchId) ||
      (undo !== null && undo.batchId === undoBatchId && undoPendingBatchId !== undoBatchId));
  const undoPending = isRollingBack || (undoBatchId !== null && undoPendingBatchId === undoBatchId);
  return {
    undoFinished,
    undoPending,
    undoDialogOpen: undoBatchId !== null && !undoFinished,
  };
}

export function canRequestMigrationUndo(
  batchId: string,
  state: {
    readonly undoPendingBatchId: string | null;
    readonly undoneBatchIds: readonly string[];
  },
): boolean {
  return state.undoPendingBatchId === null && !state.undoneBatchIds.includes(batchId);
}

export function showSetupStepUndoStrip(input: {
  readonly step: MigrationWizardStep;
  readonly undo: MigrationUndoResultView | null;
}): boolean {
  return input.undo !== null && input.step !== 'result';
}

const EMPTY_IDS: readonly string[] = [];
const EMPTY_TITLES: Readonly<Record<string, string>> = {};

interface MigrationPageDefaults {
  readonly isPreviewing: boolean;
  readonly isApplying: boolean;
  readonly isVerifying: boolean;
  readonly isRollingBack: boolean;
  readonly requestedMangaIds: readonly string[];
  readonly requestedSourceProviderIds: readonly string[];
  readonly skippedRequestedIds: readonly string[];
  readonly requestedTitles: Readonly<Record<string, string>>;
  readonly unavailableRequestedSourceProviderId: string | null;
  readonly undoneBatchIds: readonly string[];
  readonly undoPendingBatchId: string | null;
  readonly appliedBatchId: string | null;
}

export type ResolvedMigrationPage = Omit<MigrationPageProps, keyof MigrationPageDefaults> &
  MigrationPageDefaults;

export function resolveMigrationPageDefaults(props: MigrationPageProps): ResolvedMigrationPage {
  return {
    ...props,
    isPreviewing: props.isPreviewing ?? false,
    isApplying: props.isApplying ?? false,
    isVerifying: props.isVerifying ?? false,
    isRollingBack: props.isRollingBack ?? false,
    requestedMangaIds: props.requestedMangaIds ?? EMPTY_IDS,
    requestedSourceProviderIds: props.requestedSourceProviderIds ?? EMPTY_IDS,
    skippedRequestedIds: props.skippedRequestedIds ?? EMPTY_IDS,
    requestedTitles: props.requestedTitles ?? EMPTY_TITLES,
    unavailableRequestedSourceProviderId: props.unavailableRequestedSourceProviderId ?? null,
    undoneBatchIds: props.undoneBatchIds ?? EMPTY_IDS,
    undoPendingBatchId: props.undoPendingBatchId ?? null,
    appliedBatchId: props.appliedBatchId ?? null,
  };
}

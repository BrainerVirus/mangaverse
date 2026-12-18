import { msg } from '@lingui/core/macro';
import { useQueries, useQuery, useQueryClient } from '@tanstack/react-query';
import { useMemo, useRef, useState } from 'react';
import type { AppDrizzleDb, MigrationPreviewReport } from '@app/db';
import { getDefaultAppSettings, toMangaId } from '@app/shared';
import { useStateReducer } from '@app/design-system';
import {
  buildMigrationApplyReport,
  fetchMigrationCandidates,
  fetchMigrationHistory,
  fetchMigrationProviders,
  migrationQueryKeys,
  selectAllMatched,
  toMigrationTargetSearchState,
  type MigrationPageProps,
  type MigrationSetupStep,
  type MigrationTargetSearchState,
} from '@/features/migration/index.js';
import {
  INITIAL_MIGRATION_WIZARD_STATE,
  migrationWizardReducer,
  type MigrationWizardEvent,
  type MigrationWizardState,
} from '@/features/migration/wizard-state.js';
import type { MigrationVerificationExpectation } from '@/data/migration-repository';

import { i18n } from '@/i18n/runtime';
import type { MigrationSearch } from '../lib/migration-search.js';
import {
  findUnavailableRequestedSourceProviderId,
  readHandoff,
  resolveRequestedCandidates,
  resolveSourceProviderId,
} from '../lib/migration-handoff.js';
import {
  useMigrationApplyMutation,
  useMigrationPreviewMutation,
  useMigrationRollbackMutation,
  useMigrationVerifyMutation,
} from './migration-mutations.js';
import { migrationTargetSearchQueryOptions } from './migration-query-options.js';
import { providerSelectionScopeQueryOptions } from './provider-selection-query-options.js';
import { appSettingsQueryOptions } from './settings-query-options.js';
import { useLocalDb, useLocalDbRetry, useLocalDbStatus } from '../providers/local-db-provider.js';

const SEARCH_DEBOUNCE_MS = 300;

export interface MigrationControllerOptions {
  /** Updates the URL so setup steps are Back/forward and reload addressable. */
  readonly onStepChange?: (step: MigrationSetupStep) => void;
}

async function fetchRequestedTitles(
  db: AppDrizzleDb,
  mangaIds: readonly string[],
): Promise<Record<string, string>> {
  const { getMangaIdentities } = await import('@app/db');
  const identities = await getMangaIdentities(db, mangaIds.map(toMangaId));
  const titles: Record<string, string> = {};
  for (const identity of identities) titles[identity.id] = identity.canonicalTitle;
  return titles;
}

/** Titles for skipped ids, so the notice does not fall back to raw ids. */
function useRequestedTitles(
  db: AppDrizzleDb | null,
  dbReady: boolean,
  mangaIds: readonly string[],
) {
  return useQuery({
    queryKey: [...migrationQueryKeys.all, 'requested-titles', mangaIds] as const,
    queryFn: () => fetchRequestedTitles(db!, mangaIds),
    enabled: db !== null && dbReady && mangaIds.length > 0,
  });
}

function useMigrationAppSettings(db: AppDrizzleDb | null, dbReady: boolean) {
  const query = useQuery({
    ...appSettingsQueryOptions(db!),
    enabled: db !== null && dbReady,
  });
  return {
    explicitContent: query.data?.settings.explicitContent ?? false,
    contentSelection:
      query.data?.settings.contentLanguages ?? getDefaultAppSettings().contentLanguages,
  };
}

function useTargetSelectionScopeKey(
  db: AppDrizzleDb | null,
  dbReady: boolean,
  targetProviderId: string | null,
  appSelection: ReturnType<typeof getDefaultAppSettings>['contentLanguages'],
): string {
  const query = useQuery({
    ...providerSelectionScopeQueryOptions(db!, targetProviderId ?? 'none', appSelection),
    enabled: db !== null && dbReady && targetProviderId !== null,
  });
  return query.data?.scopeKey ?? 'unresolved';
}

/** One rule for enabling per-row target searches; keeps the hook body readable. */
function isTargetSearchEnabled(input: {
  readonly db: AppDrizzleDb | null;
  readonly dbStatus: string;
  readonly targetProviderId: string | null;
  readonly activeSourceProviderId: string | null;
}): boolean {
  return (
    input.db !== null &&
    input.dbStatus === 'ready' &&
    input.targetProviderId !== null &&
    input.activeSourceProviderId !== input.targetProviderId
  );
}

function resolveSetupStep(input: {
  readonly requested: MigrationSetupStep;
  readonly sourceProviderId: string | null;
  readonly targetProviderId: string | null;
  readonly hasPreview: boolean;
}): MigrationSetupStep {
  if (input.requested === 'source') return 'source';
  if (input.sourceProviderId === null || input.targetProviderId === null) return 'source';
  if (input.requested === 'preflight' && !input.hasPreview) return 'titles';
  return input.requested;
}

function useMigrationCatalog(input: {
  readonly search: MigrationSearch;
  readonly db: AppDrizzleDb | null;
  readonly dbStatus: string;
}) {
  const { search, db, dbStatus } = input;
  const handoff = readHandoff(search);
  const providersQuery = useQuery({
    queryKey: migrationQueryKeys.providers(),
    queryFn: () => fetchMigrationProviders(db!),
    enabled: db !== null && dbStatus === 'ready',
  });
  const { explicitContent, contentSelection: appContentSelection } = useMigrationAppSettings(
    db,
    dbStatus === 'ready',
  );
  const [rawSourceProviderId, setRawSourceProviderId] = useState<string | null>(
    handoff.initialSourceProviderId,
  );
  const [targetProviderId, setTargetProviderId] = useState<string | null>(null);
  const providers = useMemo(() => providersQuery.data ?? [], [providersQuery.data]);
  const activeSourceProviderId = resolveSourceProviderId(
    rawSourceProviderId,
    providers,
    providersQuery.isSuccess,
  );
  const unavailableRequestedSourceProviderId = findUnavailableRequestedSourceProviderId({
    activeSourceProviderId,
    requestedSourceProviderIds: handoff.requestedSourceProviderIds,
    providers,
    providersSettled: providersQuery.isSuccess,
  });
  const candidatesQuery = useQuery({
    queryKey: migrationQueryKeys.candidates(activeSourceProviderId ?? 'none'),
    queryFn: () => fetchMigrationCandidates(db!, activeSourceProviderId!),
    enabled:
      db !== null &&
      dbStatus === 'ready' &&
      activeSourceProviderId !== null &&
      providersQuery.isSuccess,
  });
  const historyQuery = useQuery({
    queryKey: migrationQueryKeys.history(),
    queryFn: () => fetchMigrationHistory(db!),
    enabled: db !== null && dbStatus === 'ready',
  });
  const allCandidates = useMemo(() => candidatesQuery.data ?? [], [candidatesQuery.data]);
  const { candidates, skippedRequestedIds } = resolveRequestedCandidates({
    requestedMangaIds: handoff.requestedMangaIds,
    allCandidates,
    candidatesLoaded: candidatesQuery.isSuccess,
    activeSourceProviderId,
    sourceUnavailable: unavailableRequestedSourceProviderId !== null,
  });
  const requestedTitlesQuery = useRequestedTitles(db, dbStatus === 'ready', skippedRequestedIds);
  const searchEnabled = isTargetSearchEnabled({
    db,
    dbStatus,
    targetProviderId,
    activeSourceProviderId,
  });
  const targetSelectionScopeKey = useTargetSelectionScopeKey(
    db,
    dbStatus === 'ready',
    targetProviderId,
    appContentSelection,
  );
  return {
    handoff,
    providersQuery,
    providers,
    explicitContent,
    activeSourceProviderId,
    targetProviderId,
    setTargetProviderId,
    rawSourceProviderId,
    setRawSourceProviderId,
    unavailableRequestedSourceProviderId,
    candidatesQuery,
    historyQuery,
    candidates,
    skippedRequestedIds,
    requestedTitlesQuery,
    searchEnabled,
    targetSelectionScopeKey,
  };
}

function useTargetSearches(input: {
  readonly candidates: ReturnType<typeof useMigrationCatalog>['candidates'];
  readonly targetProviderId: string | null;
  readonly committedQueries: Readonly<Record<string, string>>;
  readonly searchEnabled: boolean;
  readonly explicitContent: boolean;
  readonly targetSelectionScopeKey: string;
  readonly db: AppDrizzleDb | null;
}) {
  const { candidates, targetProviderId, committedQueries, db } = input;
  const targetSearchResults = useQueries({
    queries: candidates.map((candidate) =>
      migrationTargetSearchQueryOptions(
        db!,
        targetProviderId,
        committedQueries[candidate.mangaId] ?? candidate.canonicalTitle,
        input.searchEnabled,
        input.explicitContent,
        input.targetSelectionScopeKey,
      ),
    ),
  });
  const targetSearches = useMemo(() => {
    const map: Record<string, MigrationTargetSearchState> = {};
    candidates.forEach((candidate, index) => {
      const query = targetSearchResults[index];
      map[candidate.mangaId] = toMigrationTargetSearchState({
        data: query?.data,
        isFetching: query?.isFetching ?? false,
        error: query?.error ?? null,
      });
    });
    return map;
  }, [candidates, targetSearchResults]);
  const resultsByMangaId = useMemo(() => {
    const map: Record<string, (typeof targetSearches)[string]['results']> = {};
    for (const candidate of candidates) {
      map[candidate.mangaId] = targetSearches[candidate.mangaId]?.results ?? [];
    }
    return map;
  }, [candidates, targetSearches]);
  return { targetSearchResults, targetSearches, resultsByMangaId };
}

function findTargetTitle(
  resultsByMangaId: Readonly<
    Record<string, readonly { readonly providerMangaId: string; readonly title: string }[]>
  >,
  mangaId: string,
  targetProviderMangaId: string,
): string | undefined {
  return resultsByMangaId[mangaId]?.find(
    (result) => result.providerMangaId === targetProviderMangaId,
  )?.title;
}

/**
 * Migration page state and side effects, kept out of the route component so the
 * page stays a thin render of one props object.
 */
export function useMigrationController(
  search: MigrationSearch = {},
  options: MigrationControllerOptions = {},
): MigrationPageProps {
  const queryClient = useQueryClient();
  const db = useLocalDb();
  const dbStatus = useLocalDbStatus();
  const retryLocalDb = useLocalDbRetry();
  const catalog = useMigrationCatalog({ search, db, dbStatus });
  const [selections, setSelections] = useState<Record<string, string>>({});
  const [searchQueries, setSearchQueries] = useState<Record<string, string>>({});
  const [committedQueries, setCommittedQueries] = useState<Record<string, string>>({});
  const [preview, setPreview] = useState<MigrationPreviewReport | null>(null);
  const [applyError, setApplyError] = useState<string | null>(null);
  const [fallbackStep, setFallbackStep] = useStateReducer<MigrationSetupStep, MigrationSetupStep>(
    (_current, next) => next,
    search.step ?? 'source',
  );
  const [flow, dispatchFlow] = useStateReducer<MigrationWizardState, MigrationWizardEvent>(
    migrationWizardReducer,
    INITIAL_MIGRATION_WIZARD_STATE,
  );
  const pendingQueries = useRef<Record<string, string>>({});
  const searchTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const {
    handoff,
    providersQuery,
    providers,
    explicitContent,
    activeSourceProviderId,
    targetProviderId,
    setTargetProviderId,
    setRawSourceProviderId,
    unavailableRequestedSourceProviderId,
    candidates,
    skippedRequestedIds,
    requestedTitlesQuery,
    historyQuery,
  } = catalog;
  const { targetSearchResults, targetSearches, resultsByMangaId } = useTargetSearches({
    candidates,
    targetProviderId,
    committedQueries,
    searchEnabled: catalog.searchEnabled,
    explicitContent,
    targetSelectionScopeKey: catalog.targetSelectionScopeKey,
    db,
  });
  const titlesById = useMemo(() => {
    const map: Record<string, string> = { ...(requestedTitlesQuery.data ?? {}) };
    for (const candidate of candidates) map[candidate.mangaId] = candidate.canonicalTitle;
    for (const entry of historyQuery.data ?? []) {
      if (entry.canonicalTitle !== undefined) map[entry.mangaId] = entry.canonicalTitle;
    }
    return map;
  }, [candidates, historyQuery.data, requestedTitlesQuery.data]);
  const blockedMangaIds = useMemo(
    () =>
      new Set(
        (preview?.items ?? []).filter((item) => item.blocked).map((item) => String(item.mangaId)),
      ),
    [preview],
  );
  const applyReport = useMemo(
    () => (flow.apply === null ? null : buildMigrationApplyReport(flow.apply.report, titlesById)),
    [flow.apply, titlesById],
  );
  const setupStep = resolveSetupStep({
    requested: options.onStepChange === undefined ? fallbackStep : (search.step ?? 'source'),
    sourceProviderId: catalog.rawSourceProviderId,
    targetProviderId,
    hasPreview: preview !== null,
  });
  const goToSetupStep = (next: MigrationSetupStep) => {
    if (options.onStepChange !== undefined) options.onStepChange(next);
    else setFallbackStep(next);
  };
  const verifyMutation = useMigrationVerifyMutation({ db, queryClient, dispatchFlow });
  const previewMutation = useMigrationPreviewMutation({
    db,
    activeSourceProviderId,
    targetProviderId,
    selections,
    targetTitleFor: (mangaId, targetId) => findTargetTitle(resultsByMangaId, mangaId, targetId),
    onPreviewed: (report) => {
      setPreview(report);
      setApplyError(null);
    },
    onPreviewFailed: (error) => {
      setPreview(null);
      setApplyError(error);
    },
    onAdvance: () => goToSetupStep('preflight'),
  });
  const applyMutation = useMigrationApplyMutation({
    db,
    queryClient,
    preview,
    activeSourceProviderId,
    targetProviderId,
    dispatchFlow,
    verifyMutation,
    onApplyStarted: () => setApplyError(null),
    onApplied: () => {
      setPreview(null);
      setSelections({});
    },
    onApplyFailed: setApplyError,
  });
  const rollbackMutation = useMigrationRollbackMutation({
    db,
    queryClient,
    titlesById,
    dispatchFlow,
  });
  const step =
    flow.mode === 'result' ? 'result' : flow.mode === 'applying' ? 'applying' : setupStep;
  const canRollback =
    flow.apply !== null && !flow.undoneBatchIds.includes(flow.apply.report.batchId);

  const resetDraftOnProviderChange = () => {
    setSelections({});
    setPreview(null);
    setApplyError(null);
  };

  const onUndo = (batchId: string) => {
    if (flow.undoPendingBatchId !== null || flow.undoneBatchIds.includes(batchId)) return;
    const apply = flow.apply;
    const expectations: readonly MigrationVerificationExpectation[] | undefined =
      apply?.report.batchId === batchId ? apply.expectations : undefined;
    rollbackMutation.mutate({
      batchId,
      ...(expectations === undefined ? {} : { expectations }),
    });
  };

  const onBack = () => {
    if (flow.mode === 'applying') {
      if (applyMutation.isPending || verifyMutation.isPending) return;
      setApplyError(null);
      dispatchFlow({ type: 'back_to_preflight' });
      goToSetupStep('preflight');
      return;
    }
    if (setupStep === 'preflight') goToSetupStep('titles');
    else if (setupStep === 'titles') goToSetupStep('source');
  };

  return {
    isLoading: dbStatus === 'loading' || providersQuery.isLoading,
    isError: dbStatus === 'error',
    onRetryLoad: () => {
      if (dbStatus === 'error') retryLocalDb();
      else void providersQuery.refetch();
    },
    step,
    isPreviewing: previewMutation.isPending,
    isApplying: applyMutation.isPending,
    isVerifying: verifyMutation.isPending,
    isRollingBack: rollbackMutation.isPending,
    providers,
    candidates,
    sourceProviderId: activeSourceProviderId,
    targetProviderId,
    requestedMangaIds: handoff.requestedMangaIds,
    requestedSourceProviderIds: handoff.requestedSourceProviderIds,
    skippedRequestedIds,
    requestedTitles: requestedTitlesQuery.data ?? {},
    unavailableRequestedSourceProviderId,
    ...(handoff.handoffError === undefined ? {} : { handoffError: handoff.handoffError }),
    ...(handoff.handoffIdCount === undefined ? {} : { handoffIdCount: handoff.handoffIdCount }),
    selections,
    searchQueries,
    committedSearchQueries: committedQueries,
    targetSearches,
    preview,
    applyReport,
    applyError,
    verifyReport: flow.verifyReport,
    verifyError: flow.verifyError,
    verifyErrorCode: flow.verifyErrorCode,
    undo: flow.undo,
    undoneBatchIds: flow.undoneBatchIds,
    undoPendingBatchId: flow.undoPendingBatchId,
    canRollback,
    history: historyQuery.data ?? [],
    onSourceProviderChange: (providerId) => {
      setRawSourceProviderId(providerId);
      setTargetProviderId(null);
      resetDraftOnProviderChange();
    },
    onTargetProviderChange: (providerId) => {
      setTargetProviderId(providerId);
      resetDraftOnProviderChange();
    },
    onTargetMangaIdChange: (mangaId, targetProviderMangaId) => {
      setSelections((current) => ({ ...current, [mangaId]: targetProviderMangaId }));
      setPreview(null);
      setApplyError(null);
    },
    onSearchQueryChange: (mangaId, query) => {
      pendingQueries.current = { ...pendingQueries.current, [mangaId]: query };
      setSearchQueries(pendingQueries.current);
      if (searchTimer.current !== null) clearTimeout(searchTimer.current);
      searchTimer.current = setTimeout(() => {
        searchTimer.current = null;
        setCommittedQueries(pendingQueries.current);
      }, SEARCH_DEBOUNCE_MS);
    },
    onRetryTargetSearch: (mangaId) => {
      const index = candidates.findIndex((candidate) => candidate.mangaId === mangaId);
      const query = targetSearchResults[index];
      if (query !== undefined) void query.refetch();
    },
    onSelectAllMatched: () => {
      setSelections((current) =>
        selectAllMatched({ candidates, resultsByMangaId, selections: current, blockedMangaIds }),
      );
      setPreview(null);
      setApplyError(null);
    },
    onDeselectAll: () => {
      setSelections({});
      setPreview(null);
      setApplyError(null);
    },
    onPreview: () => previewMutation.mutate(),
    onApply: () => {
      if (preview === null) {
        setApplyError(i18n._(msg({ id: 'migration.error.apply', message: 'Migration failed.' })));
        return;
      }
      applyMutation.mutate();
    },
    onRetryVerify: () => {
      if (flow.apply === null) return;
      verifyMutation.mutate({
        batchId: flow.apply.report.batchId,
        mode: 'applied',
        expectations: flow.apply.expectations,
      });
    },
    appliedBatchId: flow.apply === null ? null : flow.apply.report.batchId,
    onUndo,
    onDismissUndo: () => {
      dispatchFlow({ type: 'dismiss_undo' });
    },
    onDone: () => {
      setApplyError(null);
      dispatchFlow({ type: 'reset' });
      goToSetupStep('source');
    },
    onBack,
    onContinue: () => {
      const canContinue =
        activeSourceProviderId !== null &&
        targetProviderId !== null &&
        activeSourceProviderId !== targetProviderId;
      if (!canContinue) return;
      setApplyError(null);
      goToSetupStep('titles');
    },
    onClearPreview: () => {
      setPreview(null);
      setApplyError(null);
      if (setupStep === 'preflight') goToSetupStep('titles');
    },
    onOpenBackup: () => {
      window.open('/backup', '_blank', 'noopener,noreferrer');
    },
    onOpenStorage: () => {
      window.open('/storage', '_blank', 'noopener,noreferrer');
    },
  };
}

import { formatters } from '@/i18n/formatters';
import type { I18n } from '@lingui/core';
import { msg, plural } from '@lingui/core/macro';
import { useLingui } from '@lingui/react/macro';
import { LocaleScope } from '@/i18n/LocaleScope';
import { useId, useMemo, useState } from 'react';
import type {
  MigrationHistoryEntry,
  MigrationPreviewReport,
  MigrationVerifyReport,
} from '@/data/migration-repository';
import {
  Alert,
  AlertDescription,
  AlertTitle,
  Badge,
  Button,
  Checkbox,
  Dialog,
  DialogBody,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
  Label,
  DividedList,
  DividedRow,
  LoadingState,
  Progress,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
  SettingsSection,
  PageColumn,
  PageColumns,
  PageContainer,
  PageHeader,
  useStateReducer,
} from '@app/design-system';
import { ConfirmDestructiveDialog } from '@/components/ConfirmDestructiveDialog';
import { DialogContent, Select } from '@/components/LocalizedChrome';
import { ErrorState } from '@/components/LocalizedStates';

import { MIGRATION_BATCH_LIMIT, summarizeMigrationBatch } from '../batch-migration.js';
import { migrationConfidenceBand } from '../score-migration-match.js';
import { migrationBandLabel, migrationIssueText } from '../migration-copy.js';
import { targetMappingLabel } from '../migration-labels.js';
import type {
  MigrationApplyReportView,
  MigrationCandidate,
  MigrationConfidenceBand,
  MigrationHandoffError,
  MigrationProviderOption,
  MigrationSearchResult,
  MigrationTargetSearchState,
  MigrationUndoResultView,
  MigrationWizardStep,
} from '../types.js';
import {
  buildMigrationTitlesById,
  canRequestMigrationUndo,
  computeUndoDialogModel,
  countReadyMigrationSelections,
  migrationCanPreview,
  migrationProviderNames,
  resolveMigrationPageDefaults,
  showSetupStepUndoStrip,
  type ResolvedMigrationPage,
} from '../migration-page-model.js';
import { MigrationPreflight } from './MigrationPreflight.js';
import { MigrationUndoOutcome, MigrationVerification } from './MigrationVerification.js';
import { MigrationStepper, StepFocusRegion } from './MigrationStepper.js';

export interface MigrationPageProps {
  readonly isLoading: boolean;
  readonly isError: boolean;
  readonly onRetryLoad?: () => void;
  readonly step: MigrationWizardStep;
  readonly isPreviewing?: boolean;
  readonly isApplying?: boolean;
  readonly isVerifying?: boolean;
  readonly isRollingBack?: boolean;
  readonly providers: readonly MigrationProviderOption[];
  readonly candidates: readonly MigrationCandidate[];
  readonly sourceProviderId: string | null;
  readonly targetProviderId: string | null;
  readonly selections: Readonly<Record<string, string>>;
  readonly searchQueries: Readonly<Record<string, string>>;
  readonly committedSearchQueries: Readonly<Record<string, string>>;
  readonly targetSearches: Readonly<Record<string, MigrationTargetSearchState>>;
  readonly preview: MigrationPreviewReport | null;
  readonly applyReport: MigrationApplyReportView | null;
  readonly applyError: string | null;
  readonly verifyReport: MigrationVerifyReport | null;
  readonly verifyError: string | null;
  readonly verifyErrorCode?: string | null;
  readonly undo: MigrationUndoResultView | null;
  readonly undoneBatchIds?: readonly string[];
  readonly undoPendingBatchId?: string | null;
  readonly canRollback: boolean;
  readonly appliedBatchId?: string | null;
  readonly history: readonly MigrationHistoryEntry[];
  /** Manga ids handed over by the library bulk action. */
  readonly requestedMangaIds?: readonly string[];
  /** Providers the hand-off titles read from; more than one asks the user to choose. */
  readonly requestedSourceProviderIds?: readonly string[];
  /** Requested ids absent from the selected source, shown as skipped. */
  readonly skippedRequestedIds?: readonly string[];
  /** Titles for the skipped ids, when the local database still knows them. */
  readonly requestedTitles?: Readonly<Record<string, string>>;
  /** A prefilled source that is no longer installed or enabled. */
  readonly unavailableRequestedSourceProviderId?: string | null;
  /** Set when the link could not be read as a batch; batch mode stays blocked. */
  readonly handoffError?: MigrationHandoffError;
  /** How many ids an over-limit link carried. */
  readonly handoffIdCount?: number;
  onSourceProviderChange: (providerId: string) => void;
  onTargetProviderChange: (providerId: string) => void;
  onTargetMangaIdChange: (mangaId: string, targetProviderMangaId: string) => void;
  onSearchQueryChange: (mangaId: string, query: string) => void;
  onRetryTargetSearch: (mangaId: string) => void;
  onSelectAllMatched: () => void;
  onDeselectAll: () => void;
  onPreview: () => void;
  onApply: () => void;
  onRetryVerify: () => void;
  onUndo: (batchId: string) => void;
  onDismissUndo?: () => void;
  onDone: () => void;
  onBack: () => void;
  onContinue: () => void;
  onClearPreview: () => void;
  onOpenBackup: () => void;
  onOpenStorage: () => void;
  /** Clears a rejected hand-off link and returns to a plain migration page. */
  onClearHandoff?: () => void;
}

const PRESERVED_ITEMS = [
  msg({ id: 'migration.preserved.progress', message: 'Reading progress and read state' }),
  msg({ id: 'migration.preserved.categories', message: 'Categories and collections' }),
  msg({ id: 'migration.preserved.library', message: 'Favorite and library entry' }),
  msg({
    id: 'migration.preserved.tracking',
    message: 'Tracking links where the target supports them',
  }),
  msg({ id: 'migration.preserved.reader', message: 'Reader settings and per-title overrides' }),
] as const;

const NOT_MIGRATED_ITEMS = [
  msg({ id: 'migration.notMigrated.files', message: 'Downloaded or cached chapter files' }),
  msg({
    id: 'migration.notMigrated.providerData',
    message: 'Source provider ids, auth and provider-only metadata',
  }),
  msg({ id: 'migration.notMigrated.urls', message: 'Provider-specific URLs and page caches' }),
] as const;

function useMigrationHeader() {
  const { t } = useLingui();
  return {
    title: t({ id: 'migration.title', message: 'Migration' }),
    description: t({
      id: 'migration.description',
      message:
        'Move library titles from one provider to another. Review matches before applying changes.',
    }),
  };
}

function confidenceVariant(band: MigrationConfidenceBand) {
  if (band === 'exact') return 'default' as const;
  if (band === 'high') return 'secondary' as const;
  return 'outline' as const;
}

function ConfidenceBadge({ confidence }: { confidence: number }) {
  const { t, i18n } = useLingui();
  const band = migrationConfidenceBand(confidence);
  const percent = Math.round(confidence * 100);
  return (
    // A span: its only use is inside a target-match `<button>`.
    <Badge
      as="span"
      variant={confidenceVariant(band)}
      title={t({ id: 'migration.matchPercent', message: `${percent}% match` })}
    >
      {migrationBandLabel(band, i18n)}
    </Badge>
  );
}

function TargetSearchStatus({
  providerName,
  state,
  onRetry,
}: {
  providerName: string;
  state: MigrationTargetSearchState;
  onRetry: () => void;
}) {
  const { t } = useLingui();
  if (state.isLoading) {
    return (
      <p className="text-xs text-muted-foreground">
        {t({ id: 'migration.search.searching', message: `Searching ${providerName}…` })}
      </p>
    );
  }

  if (state.error !== null) {
    return (
      <div className="flex flex-wrap items-center gap-2">
        <p role="alert" className="text-xs text-destructive">
          {state.error}
        </p>
        <Button variant="outline" size="sm" onClick={onRetry}>
          {t({ id: 'migration.retry', message: 'Retry' })}
        </Button>
      </div>
    );
  }

  if (state.results.length === 0) {
    return (
      <p className="text-xs text-muted-foreground">
        {t({
          id: 'migration.search.noMatches',
          message: `No matches on ${providerName}. Enter the target id manually.`,
        })}
      </p>
    );
  }

  return null;
}

function ProviderSection({
  providers,
  sourceProviderId,
  targetProviderId,
  onSourceProviderChange,
  onTargetProviderChange,
}: {
  providers: readonly MigrationProviderOption[];
  sourceProviderId: string | null;
  targetProviderId: string | null;
  onSourceProviderChange: (providerId: string) => void;
  onTargetProviderChange: (providerId: string) => void;
}) {
  const { t } = useLingui();
  const sourceLabel = t({ id: 'migration.providers.source', message: 'Source provider' });
  const targetLabel = t({ id: 'migration.providers.target', message: 'Target provider' });
  return (
    <SettingsSection
      title={t({ id: 'migration.providers.title', message: 'Providers' })}
      description={t({
        id: 'migration.providers.description',
        message: 'Choose where titles come from and where they should move.',
      })}
    >
      <div className="grid gap-4 md:grid-cols-2">
        <div className="flex flex-col gap-2">
          <Label htmlFor="migration-source-provider">{sourceLabel}</Label>
          <Select
            onValueChange={(value) => onSourceProviderChange(value)}
            {...(sourceProviderId !== null ? { value: sourceProviderId } : {})}
          >
            <SelectTrigger id="migration-source-provider" aria-label={sourceLabel}>
              <SelectValue
                placeholder={t({
                  id: 'migration.providers.selectSource',
                  message: 'Select source provider',
                })}
              />
            </SelectTrigger>
            <SelectContent>
              <SelectGroup>
                {providers.map((provider) => (
                  <SelectItem key={provider.id} value={provider.id}>
                    {provider.name}
                  </SelectItem>
                ))}
              </SelectGroup>
            </SelectContent>
          </Select>
        </div>
        <div className="flex flex-col gap-2">
          <Label htmlFor="migration-target-provider">{targetLabel}</Label>
          <Select
            onValueChange={(value) => onTargetProviderChange(value)}
            disabled={sourceProviderId === null}
            {...(targetProviderId !== null ? { value: targetProviderId } : {})}
          >
            <SelectTrigger id="migration-target-provider" aria-label={targetLabel}>
              <SelectValue
                placeholder={t({
                  id: 'migration.providers.selectTarget',
                  message: 'Select target provider',
                })}
              />
            </SelectTrigger>
            <SelectContent>
              <SelectGroup>
                {providers
                  .filter((provider) => provider.id !== sourceProviderId)
                  .map((provider) => (
                    <SelectItem key={provider.id} value={provider.id}>
                      {provider.name}
                    </SelectItem>
                  ))}
              </SelectGroup>
            </SelectContent>
          </Select>
        </div>
      </div>
    </SettingsSection>
  );
}

function CandidateRow({
  candidate,
  targetProviderName,
  searchQuery,
  committedQuery,
  searchState,
  selectedId,
  blocked,
  onSearchQueryChange,
  onRetryTargetSearch,
  onTargetMangaIdChange,
}: {
  candidate: MigrationCandidate;
  targetProviderName: string;
  searchQuery: string;
  committedQuery: string;
  searchState: MigrationTargetSearchState;
  selectedId: string;
  blocked: boolean;
  onSearchQueryChange: (mangaId: string, query: string) => void;
  onRetryTargetSearch: (mangaId: string) => void;
  onTargetMangaIdChange: (mangaId: string, targetProviderMangaId: string) => void;
}) {
  const isStale = searchQuery.trim() !== committedQuery.trim();
  // Results belong to the committed query; hide them the moment the input moves
  // ahead of the debounce so an old match cannot be clicked under new text.
  const state: MigrationTargetSearchState = isStale
    ? { isLoading: true, error: null, results: [] }
    : searchState;
  const { t } = useLingui();
  const title = candidate.canonicalTitle;
  const hasSelection = selectedId.length > 0;
  const canInclude = hasSelection || state.results.length > 0;
  const includeId = useId();

  return (
    <DividedRow layout="form">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-medium text-foreground">{candidate.canonicalTitle}</span>
        {candidate.isDefaultProvider ? (
          <Badge variant="secondary">
            {t({ id: 'migration.badge.default', message: 'default' })}
          </Badge>
        ) : null}
        {candidate.isActiveProvider ? (
          <Badge variant="secondary">
            {t({ id: 'migration.badge.active', message: 'active' })}
          </Badge>
        ) : null}
        {blocked ? (
          <Badge variant="destructive">
            {t({ id: 'migration.badge.blocked', message: 'blocked' })}
          </Badge>
        ) : null}
        <label
          htmlFor={includeId}
          className="ml-auto inline-flex items-center gap-2 text-xs text-muted-foreground"
        >
          <Checkbox
            id={includeId}
            checked={hasSelection}
            disabled={blocked || !canInclude}
            aria-label={t({
              id: 'migration.candidate.includeAria',
              message: `Include ${title} in migration`,
            })}
            onCheckedChange={(checked) => {
              const best = state.results[0];
              if (checked === true && best !== undefined) {
                onTargetMangaIdChange(candidate.mangaId, best.providerMangaId);
                return;
              }
              onTargetMangaIdChange(candidate.mangaId, '');
            }}
          />
          {t({ id: 'migration.candidate.include', message: 'Include' })}
        </label>
      </div>
      <p className="text-xs text-muted-foreground">
        {t({
          id: 'migration.candidate.sourceId',
          message: `Source id: ${candidate.sourceProviderMangaId}`,
        })}
      </p>

      <div className="flex flex-col gap-2">
        <Label htmlFor={`search-${candidate.mangaId}`}>
          {t({ id: 'migration.candidate.searchOn', message: `Search on ${targetProviderName}` })}
        </Label>
        <Input
          id={`search-${candidate.mangaId}`}
          value={searchQuery}
          placeholder={t({
            id: 'migration.candidate.searchPlaceholder',
            message: `Search ${targetProviderName} by title`,
          })}
          aria-label={t({
            id: 'migration.candidate.searchAria',
            message: `Target search for ${title}`,
          })}
          onChange={(event) => onSearchQueryChange(candidate.mangaId, event.target.value)}
        />
        <TargetSearchStatus
          providerName={targetProviderName}
          state={state}
          onRetry={() => onRetryTargetSearch(candidate.mangaId)}
        />
        <ul
          className="flex flex-col gap-2"
          aria-label={t({
            id: 'migration.candidate.matchesAria',
            message: `Target matches for ${title}`,
          })}
        >
          {state.results.map((result) => {
            const isSelected = selectedId === result.providerMangaId;
            return (
              <li key={result.providerMangaId}>
                <button
                  type="button"
                  aria-pressed={isSelected}
                  className={`flex w-full flex-wrap items-center gap-2 rounded-control border p-2 text-left text-sm transition-colors focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 ${
                    isSelected
                      ? 'border-ring bg-primary/10 text-foreground'
                      : 'border-border bg-background hover:bg-accent'
                  }`}
                  onClick={() => onTargetMangaIdChange(candidate.mangaId, result.providerMangaId)}
                >
                  <span className="font-medium">{result.title}</span>{' '}
                  <ConfidenceBadge confidence={result.confidence} />{' '}
                  <span className="text-xs text-muted-foreground">{result.providerMangaId}</span>
                  {isSelected ? (
                    <>
                      {' '}
                      <Badge as="span" variant="secondary">
                        {t({ id: 'migration.badge.selected', message: 'selected' })}
                      </Badge>
                    </>
                  ) : null}
                </button>
              </li>
            );
          })}
        </ul>
        <div className="flex flex-col gap-2">
          <Label htmlFor={`target-${candidate.mangaId}`}>
            {t({ id: 'migration.candidate.targetId', message: 'Target provider manga id' })}
          </Label>
          <Input
            id={`target-${candidate.mangaId}`}
            value={selectedId}
            onChange={(event) => onTargetMangaIdChange(candidate.mangaId, event.target.value)}
            placeholder={t({
              id: 'migration.candidate.targetIdPlaceholder',
              message: 'Select a match or enter an id',
            })}
          />
        </div>
      </div>
    </DividedRow>
  );
}

function CandidateSection({
  candidates,
  selections,
  searchQueries,
  committedSearchQueries,
  targetSearches,
  preview,
  targetProviderName,
  isPreviewing,
  isApplying,
  canPreview,
  hasPreview,
  onSearchQueryChange,
  onRetryTargetSearch,
  onTargetMangaIdChange,
  onSelectAllMatched,
  onDeselectAll,
  onPreview,
  onClearPreview,
  onBack,
}: {
  candidates: readonly MigrationCandidate[];
  selections: Readonly<Record<string, string>>;
  searchQueries: Readonly<Record<string, string>>;
  committedSearchQueries: Readonly<Record<string, string>>;
  targetSearches: Readonly<Record<string, MigrationTargetSearchState>>;
  preview: MigrationPreviewReport | null;
  targetProviderName: string;
  isPreviewing: boolean;
  isApplying: boolean;
  canPreview: boolean;
  hasPreview: boolean;
  onSearchQueryChange: (mangaId: string, query: string) => void;
  onRetryTargetSearch: (mangaId: string) => void;
  onTargetMangaIdChange: (mangaId: string, targetProviderMangaId: string) => void;
  onSelectAllMatched: () => void;
  onDeselectAll: () => void;
  onPreview: () => void;
  onClearPreview: () => void;
  onBack: () => void;
}) {
  const { t } = useLingui();
  const [hideBlocked, setHideBlocked] = useState(false);
  const hideBlockedId = useId();

  const blockedMangaIds = useMemo(() => {
    return new Set(
      (preview?.items ?? []).filter((item) => item.blocked).map((item) => String(item.mangaId)),
    );
  }, [preview]);

  const resultsByMangaId = useMemo(() => {
    const map: Record<string, readonly MigrationSearchResult[]> = {};
    for (const candidate of candidates) {
      map[candidate.mangaId] = targetSearches[candidate.mangaId]?.results ?? [];
    }
    return map;
  }, [candidates, targetSearches]);

  const summary = summarizeMigrationBatch({
    candidates,
    selections,
    resultsByMangaId,
    blockedMangaIds,
  });

  const visibleCandidates = hideBlocked
    ? candidates.filter((candidate) => !blockedMangaIds.has(candidate.mangaId))
    : candidates;

  return (
    <SettingsSection
      title={t({ id: 'migration.candidates.title', message: 'Library titles' })}
      description={t({
        id: 'migration.candidates.description',
        message:
          'Search the target provider for each title, review the match, then choose what to migrate.',
      })}
    >
      <Alert className="mb-4">
        <AlertTitle>
          {t({
            id: 'migration.candidates.downloadsTitle',
            message: 'Downloaded chapters may not migrate',
          })}
        </AlertTitle>
        <AlertDescription>
          {t({
            id: 'migration.candidates.downloadsBody',
            message:
              'Cached or downloaded chapter files and provider-specific data stay with the source provider. Export a backup before a large migration.',
          })}
        </AlertDescription>
      </Alert>

      {candidates.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          {t({
            id: 'migration.candidates.empty',
            message: 'No library titles are linked to the selected source provider.',
          })}
        </p>
      ) : (
        <>
          <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <Button size="sm" variant="outline" onClick={onSelectAllMatched}>
                {t({ id: 'migration.candidates.selectAll', message: 'Select all matched' })}
              </Button>
              <Button size="sm" variant="ghost" onClick={onDeselectAll}>
                {t({ id: 'migration.candidates.deselectAll', message: 'Deselect all' })}
              </Button>
              {preview !== null ? (
                <label
                  htmlFor={hideBlockedId}
                  className="inline-flex items-center gap-2 text-xs text-muted-foreground"
                >
                  <Checkbox
                    id={hideBlockedId}
                    checked={hideBlocked}
                    onCheckedChange={(checked) => setHideBlocked(checked === true)}
                  />
                  {t({ id: 'migration.candidates.hideBlocked', message: 'Hide blocked' })}
                </label>
              ) : null}
            </div>
            <p className="text-xs text-muted-foreground" aria-live="polite">
              {t({
                id: 'migration.candidates.summary',
                message: `${summary.selectedCount} of ${summary.totalCount} selected · ${summary.matchedCount} with matches · ${summary.blockedCount} blocked`,
              })}
            </p>
          </div>

          <DividedList
            aria-label={t({ id: 'migration.candidates.aria', message: 'Migration candidates' })}
          >
            {visibleCandidates.map((candidate) => (
              <CandidateRow
                key={candidate.mangaId}
                candidate={candidate}
                targetProviderName={targetProviderName}
                searchQuery={searchQueries[candidate.mangaId] ?? candidate.canonicalTitle}
                committedQuery={
                  committedSearchQueries[candidate.mangaId] ?? candidate.canonicalTitle
                }
                searchState={
                  targetSearches[candidate.mangaId] ?? {
                    isLoading: false,
                    error: null,
                    results: [],
                  }
                }
                selectedId={(selections[candidate.mangaId] ?? '').trim()}
                blocked={blockedMangaIds.has(candidate.mangaId)}
                onSearchQueryChange={onSearchQueryChange}
                onRetryTargetSearch={onRetryTargetSearch}
                onTargetMangaIdChange={onTargetMangaIdChange}
              />
            ))}
          </DividedList>
        </>
      )}

      <div className="mt-4 flex flex-wrap items-center gap-2">
        <Button variant="outline" onClick={onBack} disabled={isPreviewing || isApplying}>
          {t({ id: 'migration.back', message: 'Back' })}
        </Button>
        <Button onClick={onPreview} disabled={!canPreview || isPreviewing || isApplying}>
          {isPreviewing
            ? t({ id: 'migration.previewing', message: 'Previewing…' })
            : t({ id: 'migration.preview', message: 'Preview migration' })}
        </Button>
        {hasPreview ? (
          <Button variant="outline" onClick={onClearPreview} disabled={isPreviewing || isApplying}>
            {t({ id: 'migration.clearPreview', message: 'Clear preview' })}
          </Button>
        ) : null}
      </div>
      {!canPreview && candidates.length > 0 ? (
        <p className="mt-2 text-xs text-muted-foreground">
          {t({
            id: 'migration.titles.validation',
            message: 'Select at least one target match to continue.',
          })}
        </p>
      ) : null}
    </SettingsSection>
  );
}

function SummaryDialog({
  open,
  onOpenChange,
  preview,
  isApplying,
  onOpenBackup,
  onConfirm,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  preview: MigrationPreviewReport | null;
  isApplying: boolean;
  onOpenBackup: () => void;
  onConfirm: () => void;
}) {
  const { t, i18n } = useLingui();
  const readyItems = preview?.items.filter((item) => !item.blocked) ?? [];
  const blockedItems = preview?.items.filter((item) => item.blocked) ?? [];

  return (
    <Dialog open={open} onOpenChange={onOpenChange} presentation="auto">
      <DialogContent size="xl">
        <DialogHeader>
          <DialogTitle>
            {t({ id: 'migration.summary.title', message: 'Review migration' })}
          </DialogTitle>
          <DialogDescription>
            {t({
              id: 'migration.summary.description',
              message: `${readyItems.length} title(s) will be mapped. ${blockedItems.length} will be skipped.`,
            })}
          </DialogDescription>
        </DialogHeader>

        <DialogBody>
          <Alert>
            <AlertTitle>
              {t({ id: 'migration.summary.backupTitle', message: 'Back up first' })}
            </AlertTitle>
            <AlertDescription>
              {t({
                id: 'migration.summary.backupBody',
                message:
                  'Migration cannot be undone once the target mappings change again. Export a backup before applying.',
              })}
              <Button className="mt-3" variant="outline" size="sm" onClick={onOpenBackup}>
                {t({ id: 'migration.summary.openBackup', message: 'Open backup' })}
              </Button>
            </AlertDescription>
          </Alert>

          <section
            aria-label={t({ id: 'migration.summary.selectedAria', message: 'Selected mappings' })}
          >
            <h3 className="type-label mb-2 text-foreground">
              {t({
                id: 'migration.summary.selected',
                message: `Selected mappings (${readyItems.length})`,
              })}
            </h3>
            <DividedList>
              {readyItems.map((item) => (
                <DividedRow key={item.mangaId} layout="stacked">
                  <span className="font-medium">{item.canonicalTitle}</span>
                  <span className="block text-xs text-muted-foreground">
                    {item.sourceProviderMangaId} → {targetMappingLabel(item)}
                  </span>
                </DividedRow>
              ))}
            </DividedList>
          </section>

          {blockedItems.length > 0 ? (
            <section
              aria-label={t({ id: 'migration.summary.blockedAria', message: 'Blocked mappings' })}
            >
              <h3 className="type-label mb-2 text-foreground">
                {t({
                  id: 'migration.summary.blocked',
                  message: `Blocked or skipped (${blockedItems.length})`,
                })}
              </h3>
              <DividedList>
                {blockedItems.map((item) => (
                  <DividedRow key={item.mangaId} layout="stacked">
                    <span className="font-medium">{item.canonicalTitle}</span>
                    <span className="block text-xs text-muted-foreground">
                      <BlockedReason issues={item.issues} i18n={i18n} />
                    </span>
                  </DividedRow>
                ))}
              </DividedList>
            </section>
          ) : null}

          <div className="grid gap-4 @2xl:grid-cols-2">
            <section
              aria-label={t({ id: 'migration.summary.preservedAria', message: 'Preserved data' })}
            >
              <h3 className="type-label mb-2 text-foreground">
                {t({ id: 'migration.summary.preserved', message: 'Preserved' })}
              </h3>
              <ul className="list-disc flex flex-col gap-1 pl-5 text-sm text-muted-foreground">
                {PRESERVED_ITEMS.map((item) => (
                  <li key={item.id}>{i18n._(item)}</li>
                ))}
              </ul>
            </section>
            <section
              aria-label={t({
                id: 'migration.summary.notMigratedAria',
                message: 'Not migrated data',
              })}
            >
              <h3 className="type-label mb-2 text-foreground">
                {t({ id: 'migration.summary.notMigrated', message: 'Not migrated' })}
              </h3>
              <ul className="list-disc flex flex-col gap-1 pl-5 text-sm text-muted-foreground">
                {NOT_MIGRATED_ITEMS.map((item) => (
                  <li key={item.id}>{i18n._(item)}</li>
                ))}
              </ul>
            </section>
          </div>
        </DialogBody>

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            {t({ id: 'migration.cancel', message: 'Cancel' })}
          </Button>
          <Button onClick={onConfirm} disabled={isApplying || readyItems.length === 0}>
            {isApplying
              ? t({ id: 'migration.applying', message: 'Applying…' })
              : t({ id: 'migration.confirm', message: 'Confirm migration' })}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function BlockedReason({
  issues,
  i18n,
}: {
  issues: MigrationPreviewReport['items'][number]['issues'];
  i18n: I18n;
}) {
  const issue = issues.find((candidate) => candidate.severity === 'error');
  return issue === undefined
    ? i18n._(msg({ id: 'migration.summary.notEligible', message: 'Not eligible for migration.' }))
    : migrationIssueText(issue, i18n);
}

function HistorySection({
  history,
  titleFor,
  undoneBatchIds,
  undoPendingBatchId,
  onUndoRequest,
}: {
  history: readonly MigrationHistoryEntry[];
  titleFor: (mangaId: string) => string;
  undoneBatchIds: readonly string[];
  undoPendingBatchId: string | null;
  onUndoRequest: (batchId: string) => void;
}) {
  const { t } = useLingui();
  const seenBatchIds = new Set<string>();
  const undoneBatchSet = new Set(undoneBatchIds);
  return (
    <SettingsSection
      title={t({ id: 'migration.history.title', message: 'Recent migrations' })}
      description={t({
        id: 'migration.history.description',
        message: 'Applied migrations recorded in the local database.',
      })}
    >
      {history.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          {t({ id: 'migration.history.empty', message: 'No migrations recorded yet.' })}
        </p>
      ) : (
        <DividedList aria-label={t({ id: 'migration.history.aria', message: 'Migration history' })}>
          {history.map((entry) => {
            const title = entry.canonicalTitle ?? titleFor(entry.mangaId);
            const batchId = entry.batchId;
            const canUndoBatch =
              batchId !== undefined && batchId !== '' && !seenBatchIds.has(batchId);
            if (batchId !== undefined && batchId !== '') seenBatchIds.add(batchId);
            const undone = batchId !== undefined && undoneBatchSet.has(batchId);
            return (
              <DividedRow key={entry.id} layout="stacked">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-medium">{title}</span>
                  {undone ? (
                    <Badge variant="secondary">
                      {t({ id: 'migration.history.undone', message: 'Undone' })}
                    </Badge>
                  ) : null}
                  {canUndoBatch && batchId !== undefined ? (
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={undone || undoPendingBatchId !== null}
                      aria-label={t({
                        id: 'migration.history.undoAria',
                        message: `Undo migration batch for ${title}`,
                      })}
                      onClick={() => onUndoRequest(batchId)}
                    >
                      {undoPendingBatchId === batchId
                        ? t({ id: 'migration.undo.undoing', message: 'Undoing…' })
                        : t({ id: 'migration.history.undo', message: 'Undo batch' })}
                    </Button>
                  ) : null}
                </div>
                <span className="block text-xs text-muted-foreground">
                  {entry.sourceProviderId} → {entry.targetProviderId} ·{' '}
                  {formatters().timestamp.format(new Date(entry.completedAt))}
                </span>
              </DividedRow>
            );
          })}
        </DividedList>
      )}
    </SettingsSection>
  );
}

function RequestedTitleList({
  mangaIds,
  titles,
}: {
  mangaIds: readonly string[];
  titles: Readonly<Record<string, string>>;
}) {
  const { t } = useLingui();
  return (
    <ul
      className="mt-2 list-disc flex flex-col gap-1 pl-5 text-sm"
      aria-label={t({ id: 'migration.handoff.skippedAria', message: 'Skipped selected titles' })}
    >
      {mangaIds.map((mangaId) => (
        <li key={mangaId}>{titles[mangaId] ?? mangaId}</li>
      ))}
    </ul>
  );
}

function SelectionHandoffNotice({
  requestedMangaIds,
  requestedSourceProviderIds,
  sourceProviderId,
  providers,
}: {
  requestedMangaIds: readonly string[];
  requestedSourceProviderIds: readonly string[];
  sourceProviderId: string | null;
  providers: readonly MigrationProviderOption[];
}) {
  const { t, i18n } = useLingui();
  if (requestedMangaIds.length === 0) return null;

  const nameFor = (providerId: string) =>
    providers.find((provider) => provider.id === providerId)?.name ?? providerId;
  const sourceNames = requestedSourceProviderIds.map(nameFor);
  const selectedName = sourceProviderId === null ? undefined : nameFor(sourceProviderId);
  const sourceName = sourceNames[0];

  if (sourceNames.length > 1) {
    return (
      <Alert>
        <AlertTitle>
          {t({
            id: 'migration.handoff.multipleTitle',
            message: 'Multiple source providers in this selection',
          })}
        </AlertTitle>
        <AlertDescription>
          {i18n._(
            msg({
              id: 'migration.handoff.multipleBody',
              message: `This batch groups titles by their preferred provider mapping across ${sourceNames.join(', ')}. Migration works one source mapping at a time: choose the provider whose mappings you want to migrate. Titles without a mapping on that provider are skipped and listed below.`,
            }),
          )}
          {selectedName !== undefined
            ? t({ id: 'migration.handoff.showing', message: ` Showing ${selectedName}.` })
            : ''}
        </AlertDescription>
      </Alert>
    );
  }

  return (
    <Alert>
      <AlertTitle>
        {t({ id: 'migration.handoff.selectionTitle', message: 'Library selection' })}
      </AlertTitle>
      <AlertDescription>
        {sourceName !== undefined && sourceNames.length === 1
          ? i18n._(
              msg({
                id: 'migration.handoff.selectionOnSource',
                message: plural(requestedMangaIds.length, {
                  one: `# selected title with a mapping on ${sourceName}. Only mappings for this batch are offered.`,
                  other: `# selected titles with a mapping on ${sourceName}. Only mappings for this batch are offered.`,
                }),
              }),
            )
          : i18n._(
              msg({
                id: 'migration.handoff.selection',
                message: plural(requestedMangaIds.length, {
                  one: '# selected title. Only mappings for this batch are offered.',
                  other: '# selected titles. Only mappings for this batch are offered.',
                }),
              }),
            )}
      </AlertDescription>
    </Alert>
  );
}

function UnavailableSourceNotice({
  providerId,
  requestedMangaIds,
  requestedTitles,
}: {
  providerId: string;
  requestedMangaIds: readonly string[];
  requestedTitles: Readonly<Record<string, string>>;
}) {
  const { t, i18n } = useLingui();
  return (
    <Alert variant="destructive">
      <AlertTitle>
        {t({
          id: 'migration.handoff.unavailableTitle',
          message: 'Selected source provider is unavailable',
        })}
      </AlertTitle>
      <AlertDescription>
        {i18n._(
          msg({
            id: 'migration.handoff.unavailableBody',
            message: plural(requestedMangaIds.length, {
              one: `${providerId} is not installed or enabled, so the # selected title cannot be migrated from it. Install or enable the provider, choose another source, or start again from the library.`,
              other: `${providerId} is not installed or enabled, so the # selected titles cannot be migrated from it. Install or enable the provider, choose another source, or start again from the library.`,
            }),
          }),
        )}
      </AlertDescription>
      <RequestedTitleList mangaIds={requestedMangaIds} titles={requestedTitles} />
    </Alert>
  );
}

function SkippedSelectionNotice({
  skippedRequestedIds,
  requestedTitles,
  sourceProviderName,
}: {
  skippedRequestedIds: readonly string[];
  requestedTitles: Readonly<Record<string, string>>;
  sourceProviderName: string;
}) {
  const { t, i18n } = useLingui();
  if (skippedRequestedIds.length === 0) return null;

  return (
    <Alert variant="destructive">
      <AlertTitle>
        {t({ id: 'migration.handoff.skippedTitle', message: 'Some selected titles were skipped' })}
      </AlertTitle>
      <AlertDescription>
        {i18n._(
          msg({
            id: 'migration.handoff.skippedBody',
            message: plural(skippedRequestedIds.length, {
              one: `# title is no longer in the library or have no mapping on ${sourceProviderName}.`,
              other: `# titles are no longer in the library or have no mapping on ${sourceProviderName}.`,
            }),
          }),
        )}
      </AlertDescription>
      <RequestedTitleList mangaIds={skippedRequestedIds} titles={requestedTitles} />
    </Alert>
  );
}

function HandoffErrorNotice({
  error,
  idCount,
  onClearHandoff,
}: {
  error: MigrationHandoffError;
  idCount?: number | undefined;
  onClearHandoff?: (() => void) | undefined;
}) {
  const { t } = useLingui();
  const tooMany = error === 'too-many';
  const limit = MIGRATION_BATCH_LIMIT;

  return (
    <Alert variant="destructive">
      <AlertTitle>
        {tooMany
          ? t({
              id: 'migration.handoff.tooManyTitle',
              message: 'Too many titles for one migration batch',
            })
          : t({ id: 'migration.handoff.invalidTitle', message: 'Invalid migration link' })}
      </AlertTitle>
      <AlertDescription>
        {tooMany
          ? idCount === undefined
            ? t({
                id: 'migration.handoff.tooManyUnknown',
                message: `This link carries too many titles; one batch accepts at most ${limit}. Reduce the selection in the library and try again.`,
              })
            : t({
                id: 'migration.handoff.tooManyBody',
                message: `This link carries ${idCount} titles; one batch accepts at most ${limit}. Reduce the selection in the library and try again.`,
              })
          : t({
              id: 'migration.handoff.invalidBody',
              message:
                'The title list in this link could not be read, so no batch was loaded. Return to the library and choose Migrate selected again.',
            })}
      </AlertDescription>
      {onClearHandoff !== undefined ? (
        <Button className="mt-3" variant="outline" size="sm" onClick={onClearHandoff}>
          {t({ id: 'migration.handoff.clear', message: 'Clear this link' })}
        </Button>
      ) : null}
    </Alert>
  );
}

function ApplyingStep({
  applyError,
  applyReport,
  isApplying,
  isVerifying,
  onRetryApply,
  onBack,
}: {
  applyError: string | null;
  applyReport: MigrationApplyReportView | null;
  isApplying: boolean;
  isVerifying: boolean;
  onRetryApply: () => void;
  onBack: () => void;
}) {
  const { t } = useLingui();
  const verifying = applyReport !== null || isVerifying;
  return (
    <SettingsSection
      title={t({ id: 'migration.step.applying.title', message: 'Applying migration' })}
      description={t({
        id: 'migration.applying.description',
        message: 'Updating provider mappings in the local library. Keep this tab open.',
      })}
    >
      <div className="flex flex-col gap-4">
        {applyError !== null && !isApplying ? (
          <Alert variant="destructive">
            <AlertTitle>
              {t({ id: 'migration.report.failed', message: 'Migration failed' })}
            </AlertTitle>
            <AlertDescription>
              <p>{applyError}</p>
              <div className="mt-3 flex flex-wrap gap-2">
                <Button variant="outline" onClick={onBack}>
                  {t({ id: 'migration.back', message: 'Back' })}
                </Button>
                <Button onClick={onRetryApply}>
                  {t({ id: 'migration.retry', message: 'Retry' })}
                </Button>
              </div>
            </AlertDescription>
          </Alert>
        ) : (
          <>
            {applyReport !== null ? (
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
            ) : null}
            <Progress
              value={null}
              size="md"
              label={
                verifying
                  ? t({ id: 'migration.applying.verifyLabel', message: 'Verifying migration…' })
                  : t({ id: 'migration.applying', message: 'Applying…' })
              }
            />
            <output aria-live="polite" className="block text-sm text-muted-foreground">
              {verifying
                ? t({
                    id: 'migration.verifying.live',
                    message:
                      'Checking provider mappings, chapters, reading progress and downloads.',
                  })
                : t({
                    id: 'migration.applying.live',
                    message: 'Applying migration to your library. Keep this tab open.',
                  })}
            </output>
          </>
        )}
      </div>
    </SettingsSection>
  );
}

export function MigrationPage(props: MigrationPageProps) {
  return (
    <LocaleScope>
      <LocalizedMigrationPage {...props} />
    </LocaleScope>
  );
}

function MigrationLoadingView() {
  const { t } = useLingui();
  const header = useMigrationHeader();
  return (
    <PageContainer variant="read" columns={2}>
      <section
        aria-label={t({ id: 'migration.title', message: 'Migration' })}
        className="flex flex-col gap-6"
      >
        <PageHeader {...header} />
        <LoadingState type="sections" count={2} />
      </section>
    </PageContainer>
  );
}

function MigrationErrorView({ onRetryLoad }: { readonly onRetryLoad?: (() => void) | undefined }) {
  const { t } = useLingui();
  return (
    <PageContainer variant="read">
      <section aria-label={t({ id: 'migration.title', message: 'Migration' })}>
        <ErrorState
          title={t({ id: 'migration.unavailableTitle', message: 'Migration unavailable' })}
          message={t({
            id: 'migration.unavailable',
            message: 'Local database is not ready. Try again after the app finishes initializing.',
          })}
          {...(onRetryLoad !== undefined ? { onRetry: onRetryLoad } : {})}
        />
      </section>
    </PageContainer>
  );
}

interface SourceStepProps {
  readonly providers: readonly MigrationProviderOption[];
  readonly sourceProviderId: string | null;
  readonly targetProviderId: string | null;
  readonly requestedMangaIds: readonly string[];
  readonly requestedSourceProviderIds: readonly string[];
  readonly skippedRequestedIds: readonly string[];
  readonly requestedTitles: Readonly<Record<string, string>>;
  readonly unavailableRequestedSourceProviderId: string | null;
  readonly onSourceProviderChange: (providerId: string) => void;
  readonly onTargetProviderChange: (providerId: string) => void;
  readonly onContinue: () => void;
}

function SourceStep({
  providers,
  sourceProviderId,
  targetProviderId,
  requestedMangaIds,
  requestedSourceProviderIds,
  skippedRequestedIds,
  requestedTitles,
  unavailableRequestedSourceProviderId,
  onSourceProviderChange,
  onTargetProviderChange,
  onContinue,
}: SourceStepProps) {
  const { t } = useLingui();
  const sourceReady =
    sourceProviderId !== null &&
    targetProviderId !== null &&
    sourceProviderId !== targetProviderId &&
    providers.length >= 2;
  const sourceProviderName =
    providers.find((provider) => provider.id === sourceProviderId)?.name ??
    t({ id: 'migration.handoff.selectedSource', message: 'the selected source provider' });

  return (
    <>
      <SelectionHandoffNotice
        requestedMangaIds={requestedMangaIds}
        requestedSourceProviderIds={requestedSourceProviderIds}
        sourceProviderId={sourceProviderId}
        providers={providers}
      />
      <ProviderSection
        providers={providers}
        sourceProviderId={sourceProviderId}
        targetProviderId={targetProviderId}
        onSourceProviderChange={onSourceProviderChange}
        onTargetProviderChange={onTargetProviderChange}
      />
      {unavailableRequestedSourceProviderId !== null ? (
        <UnavailableSourceNotice
          providerId={unavailableRequestedSourceProviderId}
          requestedMangaIds={requestedMangaIds}
          requestedTitles={requestedTitles}
        />
      ) : (
        <SkippedSelectionNotice
          skippedRequestedIds={skippedRequestedIds}
          requestedTitles={requestedTitles}
          sourceProviderName={sourceProviderName}
        />
      )}
      {providers.length < 2 ? (
        <Alert>
          <AlertTitle>
            {t({
              id: 'migration.providers.needTwoTitle',
              message: 'Two providers needed',
            })}
          </AlertTitle>
          <AlertDescription>
            {t({
              id: 'migration.providers.needTwo',
              message: 'Install or enable at least two providers to migrate titles.',
            })}
          </AlertDescription>
        </Alert>
      ) : null}
      {providers.length >= 2 && !sourceReady ? (
        <p className="text-xs text-muted-foreground">
          {t({
            id: 'migration.providers.validation',
            message: 'Choose different source and target providers to continue.',
          })}
        </p>
      ) : null}
      <div className="flex justify-end">
        <Button onClick={onContinue} disabled={!sourceReady}>
          {t({ id: 'migration.next', message: 'Continue' })}
        </Button>
      </div>
    </>
  );
}

interface TitlesStepProps {
  readonly candidates: readonly MigrationCandidate[];
  readonly selections: Readonly<Record<string, string>>;
  readonly searchQueries: Readonly<Record<string, string>>;
  readonly committedSearchQueries: Readonly<Record<string, string>>;
  readonly targetSearches: Readonly<Record<string, MigrationTargetSearchState>>;
  readonly preview: MigrationPreviewReport | null;
  readonly targetProviderName: string;
  readonly isPreviewing: boolean;
  readonly isApplying: boolean;
  readonly canPreview: boolean;
  readonly applyError: string | null;
  readonly onSearchQueryChange: (mangaId: string, query: string) => void;
  readonly onRetryTargetSearch: (mangaId: string) => void;
  readonly onTargetMangaIdChange: (mangaId: string, targetProviderMangaId: string) => void;
  readonly onSelectAllMatched: () => void;
  readonly onDeselectAll: () => void;
  readonly onPreview: () => void;
  readonly onClearPreview: () => void;
  readonly onBack: () => void;
}

function TitlesStep({
  candidates,
  selections,
  searchQueries,
  committedSearchQueries,
  targetSearches,
  preview,
  targetProviderName,
  isPreviewing,
  isApplying,
  canPreview,
  applyError,
  onSearchQueryChange,
  onRetryTargetSearch,
  onTargetMangaIdChange,
  onSelectAllMatched,
  onDeselectAll,
  onPreview,
  onClearPreview,
  onBack,
}: TitlesStepProps) {
  const { t } = useLingui();
  return (
    <>
      <CandidateSection
        candidates={candidates}
        selections={selections}
        searchQueries={searchQueries}
        committedSearchQueries={committedSearchQueries}
        targetSearches={targetSearches}
        preview={preview}
        targetProviderName={targetProviderName}
        isPreviewing={isPreviewing}
        isApplying={isApplying}
        canPreview={canPreview}
        hasPreview={preview !== null}
        onSearchQueryChange={onSearchQueryChange}
        onRetryTargetSearch={onRetryTargetSearch}
        onTargetMangaIdChange={onTargetMangaIdChange}
        onSelectAllMatched={onSelectAllMatched}
        onDeselectAll={onDeselectAll}
        onPreview={onPreview}
        onClearPreview={onClearPreview}
        onBack={onBack}
      />
      {applyError !== null ? (
        <Alert variant="destructive">
          <AlertTitle>
            {t({ id: 'migration.preview.errorTitle', message: 'Could not preview migration' })}
          </AlertTitle>
          <AlertDescription>
            <p>{applyError}</p>
            <Button
              className="mt-2"
              variant="outline"
              size="sm"
              onClick={onPreview}
              disabled={!canPreview || isPreviewing}
            >
              {t({ id: 'migration.retry', message: 'Retry' })}
            </Button>
          </AlertDescription>
        </Alert>
      ) : null}
    </>
  );
}

function PreflightStep({
  preview,
  sourceProviderName,
  targetProviderName,
  isApplying,
  isPreviewing,
  onBack,
  onRequestApply,
  onOpenStorage,
}: {
  readonly preview: MigrationPreviewReport | null;
  readonly sourceProviderName: string;
  readonly targetProviderName: string;
  readonly isApplying: boolean;
  readonly isPreviewing: boolean;
  readonly onBack: () => void;
  readonly onRequestApply: () => void;
  readonly onOpenStorage: () => void;
}) {
  const { t } = useLingui();
  if (preview !== null) {
    return (
      <MigrationPreflight
        preview={preview}
        sourceProviderName={sourceProviderName}
        targetProviderName={targetProviderName}
        isApplying={isApplying}
        isPreviewing={isPreviewing}
        onBack={onBack}
        onRequestApply={onRequestApply}
        onOpenStorage={onOpenStorage}
      />
    );
  }
  return (
    <SettingsSection
      title={t({ id: 'migration.preview.title', message: 'Migration preview' })}
      description={t({
        id: 'migration.review.description',
        message: 'Confirm warnings before applying migration.',
      })}
    >
      <Alert>
        <AlertDescription>
          {t({
            id: 'migration.preview.none',
            message: 'No titles can be migrated with the current selections.',
          })}
        </AlertDescription>
      </Alert>
      <div className="mt-4">
        <Button variant="outline" onClick={onBack}>
          {t({ id: 'migration.back', message: 'Back' })}
        </Button>
      </div>
    </SettingsSection>
  );
}

function MigrationDialogs({
  confirmOpen,
  onConfirmOpenChange,
  preview,
  isApplying,
  onOpenBackup,
  onApply,
  undoDialogOpen,
  undoPending,
  onUndoDialogOpenChange,
  onConfirmUndo,
}: {
  readonly confirmOpen: boolean;
  readonly onConfirmOpenChange: (open: boolean) => void;
  readonly preview: MigrationPreviewReport | null;
  readonly isApplying: boolean;
  readonly onOpenBackup: () => void;
  readonly onApply: () => void;
  readonly undoDialogOpen: boolean;
  readonly undoPending: boolean;
  readonly onUndoDialogOpenChange: (open: boolean) => void;
  readonly onConfirmUndo: () => void;
}) {
  const { t } = useLingui();
  return (
    <>
      <SummaryDialog
        open={confirmOpen}
        onOpenChange={onConfirmOpenChange}
        preview={preview}
        isApplying={isApplying}
        onOpenBackup={onOpenBackup}
        onConfirm={() => {
          onConfirmOpenChange(false);
          onApply();
        }}
      />
      <ConfirmDestructiveDialog
        open={undoDialogOpen}
        title={t({ id: 'migration.undo.confirm.title', message: 'Undo this migration?' })}
        description={t({
          id: 'migration.undo.confirm.description',
          message:
            'This restores the previous default and active provider mappings for this migration batch. Target mappings, chapters, reading progress and offline downloads stay in place.',
        })}
        cancelLabel={t({ id: 'migration.undo.confirm.cancel', message: 'Keep migration' })}
        actionLabel={t({ id: 'migration.undo.confirm.action', message: 'Undo migration' })}
        pendingLabel={t({ id: 'migration.undo.undoing', message: 'Undoing…' })}
        isPending={undoPending}
        onOpenChange={onUndoDialogOpenChange}
        onConfirm={onConfirmUndo}
      />
    </>
  );
}

function LocalizedMigrationPage(props: MigrationPageProps) {
  if (props.isLoading) return <MigrationLoadingView />;
  if (props.isError) return <MigrationErrorView onRetryLoad={props.onRetryLoad} />;
  return <LoadedMigrationPage {...props} />;
}

function StepFocusContent({
  page,
  model,
  onRequestApply,
  onRequestUndo,
}: {
  readonly page: ResolvedMigrationPage;
  readonly model: {
    readonly targetProviderName: string;
    readonly sourceProviderName: string;
    readonly canPreview: boolean;
  };
  readonly onRequestApply: () => void;
  readonly onRequestUndo: (batchId: string) => void;
}) {
  switch (page.step) {
    case 'source':
      return (
        <SourceStep
          providers={page.providers}
          sourceProviderId={page.sourceProviderId}
          targetProviderId={page.targetProviderId}
          requestedMangaIds={page.requestedMangaIds}
          requestedSourceProviderIds={page.requestedSourceProviderIds}
          skippedRequestedIds={page.skippedRequestedIds}
          requestedTitles={page.requestedTitles}
          unavailableRequestedSourceProviderId={page.unavailableRequestedSourceProviderId}
          onSourceProviderChange={page.onSourceProviderChange}
          onTargetProviderChange={page.onTargetProviderChange}
          onContinue={page.onContinue}
        />
      );
    case 'titles':
      return (
        <TitlesStep
          candidates={page.candidates}
          selections={page.selections}
          searchQueries={page.searchQueries}
          committedSearchQueries={page.committedSearchQueries}
          targetSearches={page.targetSearches}
          preview={page.preview}
          targetProviderName={model.targetProviderName}
          isPreviewing={page.isPreviewing}
          isApplying={page.isApplying}
          canPreview={model.canPreview}
          applyError={page.applyError}
          onSearchQueryChange={page.onSearchQueryChange}
          onRetryTargetSearch={page.onRetryTargetSearch}
          onTargetMangaIdChange={page.onTargetMangaIdChange}
          onSelectAllMatched={page.onSelectAllMatched}
          onDeselectAll={page.onDeselectAll}
          onPreview={page.onPreview}
          onClearPreview={page.onClearPreview}
          onBack={page.onBack}
        />
      );
    case 'preflight':
      return (
        <PreflightStep
          preview={page.preview}
          sourceProviderName={model.sourceProviderName}
          targetProviderName={model.targetProviderName}
          isApplying={page.isApplying}
          isPreviewing={page.isPreviewing}
          onBack={page.onBack}
          onRequestApply={onRequestApply}
          onOpenStorage={page.onOpenStorage}
        />
      );
    case 'applying':
      return (
        <ApplyingStep
          applyError={page.applyError}
          applyReport={page.applyReport}
          isApplying={page.isApplying}
          isVerifying={page.isVerifying}
          onRetryApply={page.onApply}
          onBack={page.onBack}
        />
      );
    case 'result':
      return (
        <MigrationVerification
          batchId={page.appliedBatchId}
          applyReport={page.applyReport}
          verifyReport={page.verifyReport}
          verifyError={page.verifyError}
          isVerifying={page.isVerifying}
          undo={page.undo}
          undoneBatchIds={page.undoneBatchIds}
          undoPendingBatchId={page.undoPendingBatchId}
          canRollback={page.canRollback}
          isRollingBack={page.isRollingBack}
          onRetryVerify={page.onRetryVerify}
          onRequestUndo={onRequestUndo}
          onDismissUndo={page.onDismissUndo}
          onDone={page.onDone}
        />
      );
  }
}

function LoadedMigrationPage(props: MigrationPageProps) {
  const { t } = useLingui();
  const header = useMigrationHeader();
  const pageLabel = t({ id: 'migration.title', message: 'Migration' });
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [undoBatchId, setUndoBatchId] = useStateReducer<string | null, string | null>(
    (_current, next) => next,
    null,
  );
  const page = resolveMigrationPageDefaults(props);
  const undoneBatchIds = page.undoneBatchIds;
  const undoPendingBatchId = page.undoPendingBatchId;
  const titlesById = useMemo(
    () => buildMigrationTitlesById(props.history, props.candidates),
    [props.history, props.candidates],
  );
  const readySelectionCount = countReadyMigrationSelections(props.candidates, props.selections);
  const canPreview = migrationCanPreview({
    providers: props.providers,
    sourceProviderId: props.sourceProviderId,
    targetProviderId: props.targetProviderId,
    readySelectionCount,
  });
  const names = migrationProviderNames({
    providers: props.providers,
    sourceProviderId: props.sourceProviderId,
    targetProviderId: props.targetProviderId,
    sourceFallback: t({
      id: 'migration.handoff.selectedSource',
      message: 'the selected source provider',
    }),
    targetFallback: t({ id: 'migration.targetFallback', message: 'the target provider' }),
  });
  const stepLabels: Readonly<Record<MigrationWizardStep, string>> = {
    source: t({ id: 'migration.providers.title', message: 'Providers' }),
    titles: t({ id: 'migration.candidates.title', message: 'Library titles' }),
    preflight: t({ id: 'migration.review.title', message: 'Review' }),
    applying: t({ id: 'migration.step.applying.title', message: 'Applying migration' }),
    result: t({ id: 'migration.step.result.title', message: 'Migration result' }),
  };
  const requestUndo = (batchId: string) => {
    if (canRequestMigrationUndo(batchId, { undoPendingBatchId, undoneBatchIds })) {
      setUndoBatchId(batchId);
    }
  };
  const undoModel = computeUndoDialogModel({
    undoBatchId,
    undoneBatchIds,
    undo: props.undo,
    undoPendingBatchId,
    isRollingBack: page.isRollingBack,
  });
  const model = {
    targetProviderName: names.target,
    sourceProviderName: names.source,
    canPreview,
  };
  return (
    <PageContainer variant="read" columns={2}>
      <section aria-label={pageLabel} className="flex flex-col gap-6">
        <PageHeader {...header} />
        {props.handoffError === undefined ? <MigrationStepper step={props.step} /> : null}
        <PageColumns gap="loose">
          <PageColumn>
            {props.handoffError !== undefined ? (
              <HandoffErrorNotice
                error={props.handoffError}
                idCount={props.handoffIdCount}
                onClearHandoff={props.onClearHandoff}
              />
            ) : (
              <>
                <StepFocusRegion key={props.step} label={stepLabels[props.step]}>
                  <StepFocusContent
                    page={page}
                    model={model}
                    onRequestApply={() => setConfirmOpen(true)}
                    onRequestUndo={requestUndo}
                  />
                </StepFocusRegion>
                {showSetupStepUndoStrip({ step: props.step, undo: props.undo }) &&
                props.undo !== null ? (
                  <MigrationUndoOutcome undo={props.undo} onDismiss={props.onDismissUndo} />
                ) : null}
              </>
            )}
          </PageColumn>
          <PageColumn>
            <HistorySection
              history={props.history}
              titleFor={(mangaId) => titlesById[mangaId] ?? mangaId}
              undoneBatchIds={undoneBatchIds}
              undoPendingBatchId={undoPendingBatchId}
              onUndoRequest={requestUndo}
            />
          </PageColumn>
        </PageColumns>
        <MigrationDialogs
          confirmOpen={confirmOpen}
          onConfirmOpenChange={setConfirmOpen}
          preview={props.preview}
          isApplying={page.isApplying}
          onOpenBackup={props.onOpenBackup}
          onApply={props.onApply}
          undoDialogOpen={undoModel.undoDialogOpen}
          undoPending={undoModel.undoPending}
          onUndoDialogOpenChange={(open) => {
            if (!open) setUndoBatchId(null);
          }}
          onConfirmUndo={() => {
            if (undoBatchId !== null) props.onUndo(undoBatchId);
          }}
        />
      </section>
    </PageContainer>
  );
}

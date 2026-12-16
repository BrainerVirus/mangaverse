import { formatters } from '@/i18n/formatters';
import type { I18n } from '@lingui/core';
import { msg, plural } from '@lingui/core/macro';
import { useLingui } from '@lingui/react/macro';
import { LocaleScope } from '@/i18n/LocaleScope';
import { useId, useMemo, useState, type ReactNode } from 'react';
import type { MigrationHistoryEntry, MigrationPreviewReport } from '@/data/migration-repository';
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
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
  SettingsSection,
  PageContainer,
  PageHeader,
} from '@app/design-system';
import { DialogContent } from '@/components/LocalizedChrome';
import { ErrorState } from '@/components/LocalizedStates';

import { MIGRATION_BATCH_LIMIT, summarizeMigrationBatch } from '../batch-migration.js';
import { migrationConfidenceBand } from '../score-migration-match.js';
import { summarizeMigrationPreview } from '../summarize-migration.js';
import {
  migrationBandLabel,
  migrationIssueText,
  migrationSeverityLabel,
} from '../migration-copy.js';
import type {
  MigrationApplyReportView,
  MigrationCandidate,
  MigrationConfidenceBand,
  MigrationHandoffError,
  MigrationProviderOption,
  MigrationRollbackSummary,
  MigrationSearchResult,
  MigrationTargetSearchState,
} from '../types.js';

export interface MigrationPageProps {
  readonly isLoading: boolean;
  readonly isError: boolean;
  readonly onRetryLoad?: () => void;
  readonly isPreviewing?: boolean;
  readonly isApplying?: boolean;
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
  readonly canRollback: boolean;
  readonly rollbackSummary: MigrationRollbackSummary | null;
  readonly rollbackError: string | null;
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
  onClearPreview: () => void;
  onDismissApplyStatus: () => void;
  onRollback: () => void;
  onOpenBackup: () => void;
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

const EMPTY_REQUESTED_IDS: readonly string[] = [];
const EMPTY_REQUESTED_TITLES: Readonly<Record<string, string>> = {};

function targetMappingLabel(item: {
  readonly targetProviderTitle?: string;
  readonly targetProviderMangaId: string;
}): string {
  return item.targetProviderTitle !== undefined
    ? `${item.targetProviderTitle} (${item.targetProviderMangaId})`
    : item.targetProviderMangaId;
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

function PreviewIssueList({ preview }: { preview: MigrationPreviewReport }) {
  const { t, i18n } = useLingui();
  const summary = summarizeMigrationPreview(preview);
  const blockedLabel = t({ id: 'migration.badge.blocked', message: 'blocked' });

  return (
    <div className="flex flex-col gap-4">
      <Alert>
        <AlertTitle>
          {t({ id: 'migration.preview.title', message: 'Migration preview' })}
        </AlertTitle>
        <AlertDescription>
          {summary.canApply
            ? t({
                id: 'migration.preview.summary',
                message: `${summary.appliedCount} title(s) ready to migrate. ${summary.skippedCount} blocked.`,
              })
            : t({
                id: 'migration.preview.none',
                message: 'No titles can be migrated with the current selections.',
              })}
        </AlertDescription>
      </Alert>

      <DividedList
        aria-label={t({ id: 'migration.preview.itemsAria', message: 'Migration preview items' })}
      >
        {preview.items.map((item) => (
          <DividedRow key={item.mangaId} layout="stacked">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-medium text-foreground">{item.canonicalTitle}</span>
              {item.blocked ? (
                <Badge variant="destructive">{blockedLabel}</Badge>
              ) : (
                <Badge variant="secondary">
                  {t({ id: 'migration.badge.ready', message: 'ready' })}
                </Badge>
              )}
            </div>
            <p className="text-muted-foreground">
              {item.sourceProviderMangaId} → {targetMappingLabel(item)}
            </p>
            {item.issues.length > 0 ? (
              <ul className="mt-2 flex flex-col gap-1">
                {item.issues.map((issue) => (
                  <li key={`${issue.code}-${issue.message}`} className="text-muted-foreground">
                    <Badge variant={issue.severity === 'error' ? 'destructive' : 'secondary'}>
                      {migrationSeverityLabel(issue.severity, i18n)}
                    </Badge>{' '}
                    {migrationIssueText(issue, i18n)}
                  </li>
                ))}
              </ul>
            ) : null}
          </DividedRow>
        ))}
      </DividedList>
    </div>
  );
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
    <DividedRow key={candidate.mangaId} layout="form">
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
                  {/* Spaces keep the accessible name word-separated now that every part is an
                      inline span; a flex container does not render whitespace-only text. */}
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

      <div className="mt-4 flex flex-wrap gap-2">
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
    </SettingsSection>
  );
}

function ReviewSection({
  preview,
  isPreviewing,
  isApplying,
  onRequestApply,
}: {
  preview: MigrationPreviewReport;
  isPreviewing: boolean;
  isApplying: boolean;
  onRequestApply: () => void;
}) {
  const { t } = useLingui();
  return (
    <SettingsSection
      title={t({ id: 'migration.review.title', message: 'Review' })}
      description={t({
        id: 'migration.review.description',
        message: 'Confirm warnings before applying migration.',
      })}
    >
      <PreviewIssueList preview={preview} />
      <div className="mt-4">
        <Button
          onClick={onRequestApply}
          disabled={!summarizeMigrationPreview(preview).canApply || isPreviewing || isApplying}
        >
          {t({ id: 'migration.review.apply', message: 'Review and apply' })}
        </Button>
      </div>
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

function RollbackStatus({
  summary,
  error,
}: {
  summary: MigrationRollbackSummary | null;
  error: string | null;
}) {
  const { t, i18n } = useLingui();
  if (summary === null && error === null) return null;

  return (
    <>
      {summary !== null ? (
        <Alert>
          <AlertTitle>
            {t({ id: 'migration.undone.title', message: 'Migration undone' })}
          </AlertTitle>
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
      ) : null}

      {error !== null ? (
        <Alert variant="destructive">
          <AlertTitle>
            {t({ id: 'migration.undo.unavailable', message: 'Undo unavailable' })}
          </AlertTitle>
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      ) : null}
    </>
  );
}

function ApplyReportPanel({
  applyReport,
  applyError,
  canRollback,
  isRollingBack,
  rollbackSummary,
  rollbackError,
  onRollback,
  onDismissApplyStatus,
}: {
  applyReport: MigrationApplyReportView | null;
  applyError: string | null;
  canRollback: boolean;
  isRollingBack: boolean;
  rollbackSummary: MigrationRollbackSummary | null;
  rollbackError: string | null;
  onRollback: () => void;
  onDismissApplyStatus: () => void;
}) {
  const { t } = useLingui();
  if (applyReport === null && applyError === null) return null;

  return (
    <section
      aria-label={t({ id: 'migration.report.aria', message: 'Migration report' })}
      className="flex flex-col gap-3"
    >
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

      {applyError !== null ? (
        <Alert variant="destructive">
          <AlertTitle>
            {t({ id: 'migration.report.failed', message: 'Migration failed' })}
          </AlertTitle>
          <AlertDescription>{applyError}</AlertDescription>
        </Alert>
      ) : null}

      {applyReport !== null ? (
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
                <span className="font-medium">{item.title}</span>
              </div>
              {item.reason !== undefined ? (
                <p className="text-xs text-muted-foreground">{item.reason}</p>
              ) : null}
            </DividedRow>
          ))}
        </DividedList>
      ) : null}

      <RollbackStatus summary={rollbackSummary} error={rollbackError} />

      <div className="flex flex-wrap items-center gap-3">
        <Button variant="outline" onClick={onRollback} disabled={!canRollback || isRollingBack}>
          {isRollingBack
            ? t({ id: 'migration.undo.undoing', message: 'Undoing…' })
            : t({ id: 'migration.undo.action', message: 'Undo this migration' })}
        </Button>
        {!canRollback && rollbackSummary === null ? (
          <p className="text-xs text-muted-foreground">
            {t({
              id: 'migration.undo.window',
              message: 'Undo is only available until these mappings change again.',
            })}
          </p>
        ) : null}
        <Button variant="ghost" onClick={onDismissApplyStatus}>
          {t({ id: 'migration.dismiss', message: 'Dismiss' })}
        </Button>
      </div>
    </section>
  );
}

function HistorySection({
  history,
  titleFor,
}: {
  history: readonly MigrationHistoryEntry[];
  titleFor: (mangaId: string) => string;
}) {
  const { t } = useLingui();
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
          {history.map((entry) => (
            <DividedRow key={entry.id} layout="stacked">
              <span className="font-medium">{entry.canonicalTitle ?? titleFor(entry.mangaId)}</span>
              <span className="block text-xs text-muted-foreground">
                {entry.sourceProviderId} → {entry.targetProviderId} ·{' '}
                {formatters().timestamp.format(new Date(entry.completedAt))}
              </span>
            </DividedRow>
          ))}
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
  idCount?: number;
  onClearHandoff?: () => void;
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

function HandoffSection({
  handoffError,
  handoffIdCount,
  onClearHandoff,
  requestedMangaIds,
  requestedSourceProviderIds,
  skippedRequestedIds,
  requestedTitles,
  unavailableRequestedSourceProviderId,
  providers,
  sourceProviderId,
  targetProviderId,
  onSourceProviderChange,
  onTargetProviderChange,
  children,
}: {
  handoffError: MigrationHandoffError | undefined;
  handoffIdCount: number | undefined;
  onClearHandoff: (() => void) | undefined;
  requestedMangaIds: readonly string[];
  requestedSourceProviderIds: readonly string[];
  skippedRequestedIds: readonly string[];
  requestedTitles: Readonly<Record<string, string>>;
  unavailableRequestedSourceProviderId: string | null;
  providers: readonly MigrationProviderOption[];
  sourceProviderId: string | null;
  targetProviderId: string | null;
  onSourceProviderChange: (providerId: string) => void;
  onTargetProviderChange: (providerId: string) => void;
  children: ReactNode;
}) {
  const { t } = useLingui();
  if (handoffError !== undefined) {
    return (
      <HandoffErrorNotice
        error={handoffError}
        {...(handoffIdCount === undefined ? {} : { idCount: handoffIdCount })}
        {...(onClearHandoff === undefined ? {} : { onClearHandoff })}
      />
    );
  }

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
          sourceProviderName={
            providers.find((provider) => provider.id === sourceProviderId)?.name ??
            t({ id: 'migration.handoff.selectedSource', message: 'the selected source provider' })
          }
        />
      )}

      {children}
    </>
  );
}

export function MigrationPage(props: MigrationPageProps) {
  return (
    <LocaleScope>
      <LocalizedMigrationPage {...props} />
    </LocaleScope>
  );
}

function LocalizedMigrationPage({
  isLoading,
  isError,
  onRetryLoad,
  isPreviewing = false,
  isApplying = false,
  isRollingBack = false,
  providers,
  candidates,
  sourceProviderId,
  targetProviderId,
  selections,
  searchQueries,
  committedSearchQueries,
  targetSearches,
  preview,
  applyReport,
  applyError,
  canRollback,
  rollbackSummary,
  rollbackError,
  history,
  requestedMangaIds = EMPTY_REQUESTED_IDS,
  requestedSourceProviderIds = EMPTY_REQUESTED_IDS,
  skippedRequestedIds = EMPTY_REQUESTED_IDS,
  requestedTitles = EMPTY_REQUESTED_TITLES,
  unavailableRequestedSourceProviderId = null,
  handoffError,
  handoffIdCount,
  onSourceProviderChange,
  onTargetProviderChange,
  onTargetMangaIdChange,
  onSearchQueryChange,
  onRetryTargetSearch,
  onSelectAllMatched,
  onDeselectAll,
  onPreview,
  onApply,
  onClearPreview,
  onDismissApplyStatus,
  onRollback,
  onOpenBackup,
  onClearHandoff,
}: MigrationPageProps) {
  const { t } = useLingui();
  const header = useMigrationHeader();
  const pageLabel = t({ id: 'migration.title', message: 'Migration' });
  const [confirmOpen, setConfirmOpen] = useState(false);

  const titlesById = useMemo(() => {
    const map: Record<string, string> = {};
    for (const candidate of candidates) map[candidate.mangaId] = candidate.canonicalTitle;
    return map;
  }, [candidates]);

  const readySelectionCount = useMemo(() => {
    return candidates.filter((candidate) => {
      const targetId = selections[candidate.mangaId]?.trim();
      return targetId !== undefined && targetId.length > 0;
    }).length;
  }, [candidates, selections]);

  const canPreview =
    sourceProviderId !== null &&
    targetProviderId !== null &&
    sourceProviderId !== targetProviderId &&
    readySelectionCount > 0;

  const showCandidates =
    sourceProviderId !== null && targetProviderId !== null && sourceProviderId !== targetProviderId;
  const targetProviderName =
    providers.find((provider) => provider.id === targetProviderId)?.name ??
    t({ id: 'migration.targetFallback', message: 'the target provider' });

  if (isLoading) {
    return (
      <PageContainer variant="read">
        <section aria-label={pageLabel} className="flex flex-col gap-6">
          <PageHeader {...header} />
          <LoadingState type="sections" count={2} />
        </section>
      </PageContainer>
    );
  }

  if (isError) {
    return (
      <PageContainer variant="read">
        <section aria-label={pageLabel}>
          <ErrorState
            title={t({ id: 'migration.unavailableTitle', message: 'Migration unavailable' })}
            message={t({
              id: 'migration.unavailable',
              message:
                'Local database is not ready. Try again after the app finishes initializing.',
            })}
            {...(onRetryLoad !== undefined ? { onRetry: onRetryLoad } : {})}
          />
        </section>
      </PageContainer>
    );
  }

  return (
    <PageContainer variant="read">
      <section aria-label={pageLabel} className="flex flex-col gap-6">
        <PageHeader {...header} />

        <ApplyReportPanel
          applyReport={applyReport}
          applyError={applyError}
          canRollback={canRollback}
          isRollingBack={isRollingBack}
          rollbackSummary={rollbackSummary}
          rollbackError={rollbackError}
          onRollback={onRollback}
          onDismissApplyStatus={onDismissApplyStatus}
        />

        <HandoffSection
          handoffError={handoffError}
          handoffIdCount={handoffIdCount}
          onClearHandoff={onClearHandoff}
          requestedMangaIds={requestedMangaIds}
          requestedSourceProviderIds={requestedSourceProviderIds}
          skippedRequestedIds={skippedRequestedIds}
          requestedTitles={requestedTitles}
          unavailableRequestedSourceProviderId={unavailableRequestedSourceProviderId}
          providers={providers}
          sourceProviderId={sourceProviderId}
          targetProviderId={targetProviderId}
          onSourceProviderChange={onSourceProviderChange}
          onTargetProviderChange={onTargetProviderChange}
        >
          {showCandidates ? (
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
            />
          ) : null}

          {preview !== null ? (
            <ReviewSection
              preview={preview}
              isPreviewing={isPreviewing}
              isApplying={isApplying}
              onRequestApply={() => setConfirmOpen(true)}
            />
          ) : null}
        </HandoffSection>

        <HistorySection history={history} titleFor={(mangaId) => titlesById[mangaId] ?? mangaId} />

        <SummaryDialog
          open={confirmOpen}
          onOpenChange={setConfirmOpen}
          preview={preview}
          isApplying={isApplying}
          onOpenBackup={onOpenBackup}
          onConfirm={() => {
            setConfirmOpen(false);
            onApply();
          }}
        />
      </section>
    </PageContainer>
  );
}

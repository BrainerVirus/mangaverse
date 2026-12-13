import {
  EmptyState,
  ErrorState,
  Input,
  LoadingState,
  PageContainer,
  PageHeader,
  Button,
  Badge,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Label,
  ListRow,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  TokenInput,
  useStateReducer,
} from '@app/design-system';
import { useSkeletonReveal } from '@app/design-system/motion';
import type { SavedSearchEntry } from '@/data/search-repository';
import { useCopyDetails } from '@/lib/copy-details.js';
import type { ProviderFailure } from '@/lib/provider-failure.js';
import type { ContentRating, MangaId, MangaIdentity } from '@app/shared';
import { AlertTriangle, Search } from 'lucide-react';
import { useMemo, useRef, useState, type ReactNode, type RefObject } from 'react';
import type { ProviderSessionFailure } from '../session-state.js';
import type { SearchFilters, SearchPageData, SearchSort, SearchViewState } from '../types.js';
import { SignInPrompt } from './SignInPrompt.js';
import { VirtualSearchGrid } from './VirtualSearchGrid.js';

interface SearchProviderOption {
  readonly providerId: string;
  readonly label: string;
}

export interface SearchProviderStatus {
  readonly providerId: string;
  readonly label: string;
  readonly pending: boolean;
  readonly failure?: ProviderFailure;
}

export interface SearchPageProps {
  data: SearchPageData | undefined;
  isLoading: boolean;
  isError: boolean;
  /** Aggregate flags kept for callers that do not report per provider. */
  isProviderPending?: boolean;
  isProviderError?: boolean;
  providers?: readonly SearchProviderOption[];
  providerStatuses?: readonly SearchProviderStatus[];
  savedSearches?: readonly SavedSearchEntry[];
  /** When false, provider failures stay quiet; results are unaffected. */
  showProviderErrors?: boolean;
  explicitContent?: boolean;
  /** The account cannot reach providers (typed session outcome): one sign-in prompt. */
  sessionPrompt?: ProviderSessionFailure;
  /** A provider refusal is settling while the local account state is read. */
  sessionPending?: boolean;
  onSignIn?: () => void;
  /** Refetches only the named provider, so one failure never re-runs the rest. */
  onRetryProvider?: (providerId: string) => void;
  /** Writes the redacted failure line; false when the clipboard refused. */
  onCopyDetails?: (text: string) => Promise<boolean>;
  /** Renders the Check connection control for one failed provider, when available. */
  renderCheckConnection?: (providerId: string, providerName: string) => ReactNode;
  dnsSuggestion?: ReactNode;
  onSaveSearch?: (name: string) => void | Promise<void>;
  onApplySavedSearch?: (entry: SavedSearchEntry) => void;
  onDeleteSavedSearch?: (id: string) => void;
  viewState: SearchViewState;
  onViewStateChange: (next: SearchViewState) => void;
  onOpenManga: (mangaId: MangaId) => void;
  onResultAction?: (manga: MangaIdentity, action: string) => void;
  /** Library membership for result-card badges; omitted renders no badge. */
  libraryMangaIds?: ReadonlySet<MangaId>;
  onBrowseProviders?: () => void;
  onRetry?: () => void;
}

const SORT_OPTIONS: readonly { value: SearchSort; label: string }[] = [
  { value: 'relevance', label: 'Relevance' },
  { value: 'title', label: 'Title' },
  { value: 'latest', label: 'Latest' },
];

function toSort(value: string): SearchSort {
  return value === 'title' || value === 'latest' ? value : 'relevance';
}

function toContentRating(value: string): ContentRating | undefined {
  switch (value) {
    case 'safe':
    case 'suggestive':
    case 'mature':
    case 'explicit':
      return value;
    default:
      return undefined;
  }
}

/**
 * A stable ref callback, so it runs on mount only and never steals focus on a re-render.
 * Touch devices are skipped: focusing there pops the on-screen keyboard over the results.
 */
function focusOnMount(input: HTMLInputElement | null): void {
  if (input === null || typeof window === 'undefined') return;
  if (window.matchMedia?.('(pointer: fine)').matches === true) input.focus();
}

const NO_PROVIDERS: readonly SearchProviderOption[] = [];
const NO_STATUSES: readonly SearchProviderStatus[] = [];
const NO_SAVED_SEARCHES: readonly SavedSearchEntry[] = [];

const RATING_OPTIONS: readonly { value: ContentRating; label: string }[] = [
  { value: 'safe', label: 'Safe' },
  { value: 'suggestive', label: 'Suggestive' },
  { value: 'mature', label: 'Mature' },
  { value: 'explicit', label: 'Explicit' },
];

function hasActiveFilters(filters: SearchFilters | undefined): boolean {
  if (filters === undefined) return false;
  return (
    filters.providerId !== undefined ||
    filters.language !== undefined ||
    filters.contentRating !== undefined ||
    (filters.includedTags?.length ?? 0) > 0 ||
    (filters.excludedTags?.length ?? 0) > 0 ||
    (filters.sort !== undefined && filters.sort !== 'relevance')
  );
}

function ProviderFilter({
  providers,
  selectedProviderId,
  onSelect,
}: {
  providers: readonly SearchProviderOption[];
  selectedProviderId: string | undefined;
  onSelect: (providerId: string | undefined) => void;
}) {
  return (
    <section aria-label="Providers" className="flex flex-wrap items-center gap-2">
      <span className="type-label text-muted-foreground">Providers</span>
      <Button
        type="button"
        size="sm"
        variant={selectedProviderId === undefined ? 'default' : 'outline'}
        aria-pressed={selectedProviderId === undefined}
        onClick={() => onSelect(undefined)}
      >
        All providers
      </Button>
      {providers.map((provider) => (
        <Button
          key={provider.providerId}
          type="button"
          size="sm"
          variant={selectedProviderId === provider.providerId ? 'default' : 'outline'}
          aria-pressed={selectedProviderId === provider.providerId}
          onClick={() => onSelect(provider.providerId)}
        >
          {provider.label}
        </Button>
      ))}
    </section>
  );
}

/** Tags split on commas and line breaks only, so a multi-word tag stays one chip. */
const TAG_SEPARATOR = /[,\n]+/;

interface TagDraft {
  /** The committed list this draft was made against. */
  readonly base: string;
  /** Chips not yet committed, or null to show the committed list. */
  readonly items: readonly string[] | null;
  /** The list last handed to onChange, until it comes back as the saved one. */
  readonly sent: string | null;
}

function sameTags(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((tag, index) => tag === b[index]);
}

/**
 * Chips are a draft until blur or Enter: a typed separator makes a chip but does
 * not search, so typing never churns the query. Removing a chip commits with the
 * next blur or Enter, the same contract as the preferred-languages field.
 */
function TagFilterField({
  id,
  label,
  ariaLabel,
  placeholder,
  tags,
  onChange,
}: {
  id: string;
  label: string;
  ariaLabel: string;
  placeholder: string;
  tags: readonly string[];
  onChange: (next: readonly string[]) => void;
}) {
  const committed = JSON.stringify(tags);
  const [draft, setDraft] = useStateReducer((_previous: TagDraft, next: TagDraft) => next, {
    base: committed,
    items: null,
    sent: null,
  });
  if (draft.base !== committed) {
    // Our own save coming back keeps any edit made since; anything else resets.
    setDraft(
      draft.sent === committed
        ? { base: committed, items: draft.items, sent: null }
        : { base: committed, items: null, sent: null },
    );
  }
  const shown = draft.base === committed && draft.items !== null ? draft.items : tags;
  // The editor reports its chips and then commits in one event, before a re-render.
  const latest = useRef<readonly string[] | null>(null);
  const commit = (next: readonly string[]) => {
    latest.current = null;
    if (!sameTags(next, tags)) {
      setDraft({ base: committed, items: next, sent: JSON.stringify(next) });
      onChange(next);
    }
  };

  return (
    <div className="grid gap-1.5">
      {/* A label cannot point at the chip editor; it names itself through aria-label. */}
      <Label>{label}</Label>
      <TokenInput
        id={id}
        aria-label={ariaLabel}
        placeholder={placeholder}
        separator={TAG_SEPARATOR}
        value={shown}
        onValueChange={(next) => {
          latest.current = next;
          setDraft({ base: committed, items: next, sent: draft.sent });
          // A chip removed without focusing the field gets no blur to commit it. A
          // blur also lands here, then commits itself: defer, and skip if it did.
          if (document.activeElement?.id !== id) {
            queueMicrotask(() => {
              if (latest.current === next) commit(next);
            });
          }
        }}
        onCommit={() => commit(latest.current ?? shown)}
      />
    </div>
  );
}

function FilterBar({
  filters,
  explicitContent,
  onChange,
}: {
  filters: SearchFilters;
  explicitContent: boolean;
  onChange: (next: SearchFilters) => void;
}) {
  const patch = (next: Partial<SearchFilters>) => onChange({ ...filters, ...next });

  // Two columns from the narrowest phone: five stacked fields pushed every result below the
  // fold at 390px.
  return (
    <section aria-label="Search filters" className="grid grid-cols-2 gap-3 lg:grid-cols-5">
      <div className="grid gap-1.5">
        <Label htmlFor="search-sort">Sort</Label>
        <Select
          value={filters.sort ?? 'relevance'}
          onValueChange={(value) => patch({ sort: toSort(value) })}
        >
          <SelectTrigger id="search-sort" aria-label="Sort results">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {SORT_OPTIONS.map((option) => (
              <SelectItem key={option.value} value={option.value}>
                {option.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      <div className="grid gap-1.5">
        <Label htmlFor="search-language">Language</Label>
        <Input
          id="search-language"
          aria-label="Language filter"
          placeholder="e.g. en"
          value={filters.language ?? ''}
          onChange={(event) => {
            const value = event.target.value.trim();
            patch({ language: value.length === 0 ? undefined : value });
          }}
        />
      </div>

      <TagFilterField
        id="search-included-tags"
        label="Included tags"
        ariaLabel="Included tags"
        placeholder="action, comedy"
        tags={filters.includedTags ?? []}
        onChange={(includedTags) => patch({ includedTags })}
      />

      <TagFilterField
        id="search-excluded-tags"
        label="Excluded tags"
        ariaLabel="Excluded tags"
        placeholder="drama"
        tags={filters.excludedTags ?? []}
        onChange={(excludedTags) => patch({ excludedTags })}
      />

      <div className="grid gap-1.5">
        <Label htmlFor="search-rating">Content rating</Label>
        <Select
          value={filters.contentRating ?? 'any'}
          onValueChange={(value) => patch({ contentRating: toContentRating(value) })}
        >
          <SelectTrigger id="search-rating" aria-label="Content rating">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="any">Any</SelectItem>
            {RATING_OPTIONS.filter(
              (option) =>
                explicitContent || (option.value !== 'mature' && option.value !== 'explicit'),
            ).map((option) => (
              <SelectItem key={option.value} value={option.value}>
                {option.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      {hasActiveFilters(filters) ? (
        <div className="flex items-end">
          <Button type="button" variant="ghost" size="sm" onClick={() => onChange({})}>
            Reset filters
          </Button>
        </div>
      ) : null}
    </section>
  );
}

function SaveSearchDialog({
  canSave,
  onSave,
}: {
  canSave: boolean;
  onSave: ((name: string) => void | Promise<void>) | undefined;
}) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');

  if (onSave === undefined) return null;

  const trimmed = name.trim();
  const commit = () => {
    if (trimmed.length === 0) return;
    void onSave(trimmed);
    setName('');
    setOpen(false);
  };

  return (
    <Dialog open={open} onOpenChange={setOpen} presentation="auto">
      <Button
        type="button"
        variant="outline"
        size="sm"
        disabled={!canSave}
        onClick={() => setOpen(true)}
      >
        Save search
      </Button>
      <DialogContent size="md">
        <DialogHeader>
          <DialogTitle>Save this search</DialogTitle>
          <DialogDescription>
            The query and filters are stored on this device and can be replayed later.
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-1.5">
          <Label htmlFor="saved-search-name">Name</Label>
          <Input
            id="saved-search-name"
            aria-label="Saved search name"
            value={name}
            onChange={(event) => setName(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && !event.nativeEvent.isComposing) commit();
            }}
          />
        </div>
        <DialogFooter>
          <Button type="button" variant="ghost" onClick={() => setOpen(false)}>
            Cancel
          </Button>
          <Button type="button" disabled={trimmed.length === 0} onClick={commit}>
            Save
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function SavedSearches({
  savedSearches,
  onApply,
  onDelete,
}: {
  savedSearches: readonly SavedSearchEntry[];
  onApply: ((entry: SavedSearchEntry) => void) | undefined;
  onDelete: ((id: string) => void) | undefined;
}) {
  // Save search rides the query row; this list only appears when there is something to replay.
  if (savedSearches.length === 0) return null;

  return (
    <section aria-label="Saved searches" className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="type-label text-muted-foreground">Saved searches</h2>
        <Badge variant="outline">{savedSearches.length}</Badge>
      </div>
      <ul className="flex flex-wrap gap-2">
        {savedSearches.map((entry) => (
          <li key={entry.id} className="flex max-w-full min-w-0 items-center gap-1">
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="max-w-full min-w-0"
              onClick={() => onApply?.(entry)}
              disabled={onApply === undefined}
            >
              <span className="truncate">{entry.name}</span>
            </Button>
            {onDelete !== undefined ? (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                aria-label={`Delete saved search ${entry.name}`}
                onClick={() => onDelete(entry.id)}
              >
                Delete
              </Button>
            ) : null}
          </li>
        ))}
      </ul>
    </section>
  );
}

interface SettledSearchNoticesProps {
  readonly sessionPrompt: ProviderSessionFailure | undefined;
  readonly onSignIn: (() => void) | undefined;
  readonly hasQuery: boolean;
  readonly pendingStatuses: readonly SearchProviderStatus[];
  readonly failedStatuses: readonly SearchProviderStatus[];
  readonly hasResults: boolean;
  readonly dnsSuggestion: ReactNode;
  readonly onRetryProvider: ((providerId: string) => void) | undefined;
  readonly onCopyDetails: ((text: string) => Promise<boolean>) | undefined;
  readonly renderCheckConnection:
    | ((providerId: string, providerName: string) => ReactNode)
    | undefined;
}

/**
 * The one surface above the filters that a failed provider earns: the sign-in
 * prompt takes precedence, then the inline notice (results still visible) or the
 * unavailable card (nothing found), and the DNS suggestion rides along.
 */
function SettledSearchNotices({
  sessionPrompt,
  onSignIn,
  hasQuery,
  pendingStatuses,
  failedStatuses,
  hasResults,
  dnsSuggestion,
  onRetryProvider,
  onCopyDetails,
  renderCheckConnection,
}: SettledSearchNoticesProps) {
  // Local results stay: the prompt replaces what no session can reach, not the
  // library search that needs no account.
  if (sessionPrompt !== undefined && onSignIn !== undefined) {
    return <SignInPrompt reason={sessionPrompt} onSignIn={onSignIn} />;
  }
  const providerFailed = hasQuery && failedStatuses.length > 0 && pendingStatuses.length === 0;
  if (!providerFailed) return null;

  const retryProps = { failedStatuses, onRetryProvider, onCopyDetails, renderCheckConnection };
  return (
    <>
      {/* Above the filters, so a phone sees the failure without scrolling past them. */}
      {hasResults ? (
        <ProviderErrorNotice {...retryProps} />
      ) : (
        <ProviderUnavailable {...retryProps} />
      )}
      {dnsSuggestion}
    </>
  );
}

interface SettledSearchProps {
  readonly providers: readonly SearchProviderOption[];
  readonly filters: SearchFilters;
  readonly explicitContent: boolean;
  readonly hasQuery: boolean;
  readonly pendingStatuses: readonly SearchProviderStatus[];
  readonly failedStatuses: readonly SearchProviderStatus[];
  readonly sessionPrompt: ProviderSessionFailure | undefined;
  readonly onSignIn: (() => void) | undefined;
  readonly onViewStateChange: (next: SearchViewState) => void;
  readonly onOpenManga: (mangaId: MangaId) => void;
  readonly onResultAction: ((manga: MangaIdentity, action: string) => void) | undefined;
  readonly libraryMangaIds: ReadonlySet<MangaId> | undefined;
  readonly onBrowseProviders: (() => void) | undefined;
  readonly onRetryProvider: ((providerId: string) => void) | undefined;
  readonly onCopyDetails: ((text: string) => Promise<boolean>) | undefined;
  readonly renderCheckConnection:
    | ((providerId: string, providerName: string) => ReactNode)
    | undefined;
  readonly dnsSuggestion: ReactNode;
  readonly viewState: SearchViewState;
  readonly data: SearchPageData | undefined;
}

function SettledSearch({
  providers,
  filters,
  explicitContent,
  hasQuery,
  pendingStatuses,
  failedStatuses,
  sessionPrompt,
  onSignIn,
  onViewStateChange,
  onOpenManga,
  onResultAction,
  libraryMangaIds,
  onBrowseProviders,
  onRetryProvider,
  onCopyDetails,
  renderCheckConnection,
  dnsSuggestion,
  viewState,
  data,
}: SettledSearchProps) {
  const setFilters = (next: SearchFilters) => onViewStateChange({ ...viewState, filters: next });
  const sourceLabels = useMemo(() => {
    const labels: Record<string, string> = {};
    for (const provider of providers) labels[provider.providerId] = provider.label;
    return labels;
  }, [providers]);

  const hasResults = (data?.results.length ?? 0) > 0;

  return (
    <>
      <SettledSearchNotices
        sessionPrompt={sessionPrompt}
        onSignIn={onSignIn}
        hasQuery={hasQuery}
        pendingStatuses={pendingStatuses}
        failedStatuses={failedStatuses}
        hasResults={hasResults}
        dnsSuggestion={dnsSuggestion}
        onRetryProvider={onRetryProvider}
        onCopyDetails={onCopyDetails}
        renderCheckConnection={renderCheckConnection}
      />

      {providers.length > 0 ? (
        <ProviderFilter
          providers={providers}
          selectedProviderId={filters.providerId}
          onSelect={(providerId) => setFilters({ ...filters, providerId })}
        />
      ) : null}

      {hasQuery ? (
        <FilterBar filters={filters} explicitContent={explicitContent} onChange={setFilters} />
      ) : null}

      <SearchResults
        hasQuery={hasQuery}
        results={data?.results ?? []}
        recentSearches={data?.recentSearches ?? []}
        pendingStatuses={pendingStatuses}
        failedStatuses={failedStatuses}
        filtersActive={hasActiveFilters(filters)}
        onViewStateChange={onViewStateChange}
        onOpenManga={onOpenManga}
        {...(onResultAction === undefined ? {} : { onResultAction })}
        {...(libraryMangaIds === undefined ? {} : { libraryMangaIds })}
        onBrowseProviders={onBrowseProviders}
        onResetFilters={() => setFilters({})}
        sourceLabels={sourceLabels}
      />
    </>
  );
}

function statusesFor(
  providerStatuses: readonly SearchProviderStatus[] | undefined,
  isPending: boolean,
  isError: boolean,
): readonly SearchProviderStatus[] {
  if (providerStatuses !== undefined) return providerStatuses;
  if (isError) {
    return [
      {
        providerId: 'provider',
        label: 'Provider',
        pending: false,
        failure: {
          kind: 'provider-unavailable',
          message: "The source isn't responding. Try again in a moment.",
          details: 'Cause: unknown · Code: provider-unavailable',
        },
      },
    ];
  }
  return isPending ? [{ providerId: 'provider', label: 'Provider', pending: true }] : [];
}

interface SearchStatusInput {
  readonly providerStatuses: readonly SearchProviderStatus[] | undefined;
  readonly isProviderPending: boolean;
  readonly isProviderError: boolean;
  readonly sessionPending: boolean;
  readonly hasQuery: boolean;
  readonly isError: boolean;
  readonly isLoading: boolean;
}

/**
 * The per-provider rows the page renders, plus whether the heading may claim a
 * count. While the account state is still being read, a refusal is not final:
 * keep it pending so no error surface (or zero count) flashes before the prompt.
 * "0 results" during a search is a claim, not a state: the count waits for every
 * provider (and a refinement's deferred term) to settle.
 */
function deriveSearchStatuses({
  providerStatuses,
  isProviderPending,
  isProviderError,
  sessionPending,
  hasQuery,
  isError,
  isLoading,
}: SearchStatusInput): {
  readonly pendingStatuses: readonly SearchProviderStatus[];
  readonly failedStatuses: readonly SearchProviderStatus[];
  readonly showCount: boolean;
} {
  const knownStatuses = statusesFor(providerStatuses, isProviderPending, isProviderError);
  const statuses = sessionPending
    ? knownStatuses.map((status) =>
        !status.pending && status.failure !== undefined
          ? { providerId: status.providerId, label: status.label, pending: true }
          : status,
      )
    : knownStatuses;
  const pendingStatuses = statuses.filter((status) => status.pending);
  const failedStatuses = statuses.filter(
    (status) => !status.pending && status.failure !== undefined,
  );
  const searching = hasQuery && !isError && (isLoading || pendingStatuses.length > 0);
  const showCount = hasQuery && !searching;
  return { pendingStatuses, failedStatuses, showCount };
}

const MAX_RECENT_SEARCHES = 8;

/** The count is a claim, so it only appears once the search has settled. */
function SearchHeading({
  showCount,
  resultCount,
}: {
  readonly showCount: boolean;
  readonly resultCount: number;
}) {
  return (
    <PageHeader
      title="Search"
      description="Search your library and your enabled providers."
      {...(showCount
        ? { count: resultCount, countLabel: resultCount === 1 ? 'result' : 'results' }
        : {})}
    />
  );
}

/** The query field (keeps at least 16rem; Save wraps below it on a phone) and its save action. */
function SearchQueryRow({
  query,
  hasQuery,
  onSaveSearch,
  onQueryChange,
}: {
  readonly query: string;
  readonly hasQuery: boolean;
  readonly onSaveSearch: SearchPageProps['onSaveSearch'];
  readonly onQueryChange: (query: string) => void;
}) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <div className="relative min-w-64 flex-1">
        <Search
          aria-hidden="true"
          className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
        />
        <Input
          shape="pill"
          type="search"
          ref={focusOnMount}
          placeholder="Search manga…"
          aria-label="Search manga"
          data-testid="search-input"
          value={query}
          onChange={(event) => onQueryChange(event.target.value)}
          className="h-11 pl-9"
        />
      </div>
      {hasQuery ? <SaveSearchDialog canSave={hasQuery} onSave={onSaveSearch} /> : null}
    </div>
  );
}

interface SearchSettledRegionProps extends SettledSearchProps {
  readonly isLoading: boolean;
  readonly isError: boolean;
  readonly onRetry: (() => void) | undefined;
  readonly revealRef: RefObject<HTMLDivElement | null>;
}

/** Loading, error and settled states; only a query has results to wait for. */
function SearchSettledRegion({
  isLoading,
  isError,
  onRetry,
  revealRef,
  ...settled
}: SearchSettledRegionProps) {
  return (
    <>
      {isLoading && settled.hasQuery ? <LoadingState type="grid" columns="browse" /> : null}

      {isError ? (
        <ErrorState
          title="Could not load search"
          message="Local data failed to load. Try again in a moment."
          {...(onRetry !== undefined ? { onRetry } : {})}
        />
      ) : null}

      {!isLoading && !isError ? (
        <div ref={revealRef} className="flex flex-col gap-4">
          <SettledSearch {...settled} />
        </div>
      ) : null}
    </>
  );
}

export function SearchPage({
  data,
  isLoading,
  isError,
  isProviderPending = false,
  isProviderError = false,
  providers = NO_PROVIDERS,
  providerStatuses,
  savedSearches = NO_SAVED_SEARCHES,
  showProviderErrors = true,
  explicitContent = false,
  sessionPrompt,
  sessionPending = false,
  onSignIn,
  onRetryProvider,
  onSaveSearch,
  onApplySavedSearch,
  onDeleteSavedSearch,
  viewState,
  onViewStateChange,
  onOpenManga,
  onResultAction,
  libraryMangaIds,
  onBrowseProviders,
  onRetry,
  onCopyDetails,
  renderCheckConnection,
  dnsSuggestion,
}: SearchPageProps) {
  const filters = viewState.filters ?? {};
  const hasQuery = viewState.query.trim().length > 0;
  const sessionGated = sessionPrompt !== undefined && onSignIn !== undefined;

  const {
    pendingStatuses,
    failedStatuses,
    showCount: providerShowCount,
  } = deriveSearchStatuses({
    providerStatuses,
    isProviderPending,
    isProviderError,
    sessionPending,
    hasQuery,
    isError,
    isLoading,
  });
  // With a prompt no provider can answer, so a count would only contradict the
  // sign-in ask.
  const showCount = providerShowCount && !sessionGated;
  // Settled results fade up where the skeleton grid stood (m11); the header never moves.
  const revealRef = useSkeletonReveal(isLoading);

  return (
    <PageContainer>
      <section aria-label="Search" className="flex flex-col gap-4">
        <SearchHeading showCount={showCount} resultCount={data?.results.length ?? 0} />

        <SearchQueryRow
          query={viewState.query}
          hasQuery={hasQuery}
          onSaveSearch={onSaveSearch}
          onQueryChange={(query) => onViewStateChange({ ...viewState, query })}
        />

        <SavedSearches
          savedSearches={savedSearches}
          onApply={onApplySavedSearch}
          onDelete={onDeleteSavedSearch}
        />

        <SearchSettledRegion
          isLoading={isLoading}
          isError={isError}
          onRetry={onRetry}
          revealRef={revealRef}
          providers={providers}
          filters={filters}
          explicitContent={explicitContent}
          hasQuery={hasQuery}
          pendingStatuses={pendingStatuses}
          failedStatuses={showProviderErrors ? failedStatuses : NO_STATUSES}
          sessionPrompt={sessionPrompt}
          onSignIn={onSignIn}
          onViewStateChange={onViewStateChange}
          onOpenManga={onOpenManga}
          onResultAction={onResultAction}
          libraryMangaIds={libraryMangaIds}
          onBrowseProviders={onBrowseProviders}
          onRetryProvider={onRetryProvider}
          onCopyDetails={onCopyDetails}
          renderCheckConnection={renderCheckConnection}
          dnsSuggestion={dnsSuggestion}
          viewState={viewState}
          data={data}
        />
      </section>
    </PageContainer>
  );
}

const PROVIDER_ERROR_TITLE = 'Provider search unavailable';

function ProviderPending() {
  return <output className="text-sm text-muted-foreground">Searching providers…</output>;
}

function failureMessageOf(status: SearchProviderStatus): string {
  return status.failure?.message ?? 'Provider search failed.';
}

/** The redacted detail lines, de-duplicated, for one Copy details action. */
function copyDetailsOf(statuses: readonly SearchProviderStatus[]): string {
  const lines = statuses.flatMap((status) =>
    status.failure === undefined ? [] : [status.failure.details],
  );
  return [...new Set(lines)].join('\n');
}

function ProviderErrorNotice({
  failedStatuses,
  onRetryProvider,
  onCopyDetails,
  renderCheckConnection,
}: {
  failedStatuses: readonly SearchProviderStatus[];
  onRetryProvider: ((providerId: string) => void) | undefined;
  onCopyDetails: ((text: string) => Promise<boolean>) | undefined;
  renderCheckConnection: ((providerId: string, providerName: string) => ReactNode) | undefined;
}) {
  const { status, copy } = useCopyDetails(onCopyDetails);
  const first = failedStatuses[0];

  return (
    <output className="flex flex-wrap items-center gap-3 text-sm text-muted-foreground">
      <span className="min-w-0 break-words">
        {PROVIDER_ERROR_TITLE}.{' '}
        {first === undefined ? 'Provider search failed.' : failureMessageOf(first)}
      </span>
      {failedStatuses.map((status) => (
        <div key={status.providerId} className="flex items-center gap-2">
          {failedStatuses.length > 1 ? <span>{status.label}</span> : null}
          {onRetryProvider !== undefined ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => onRetryProvider(status.providerId)}
            >
              {failedStatuses.length > 1 ? `Retry ${status.label}` : 'Retry'}
            </Button>
          ) : null}
          {renderCheckConnection !== undefined
            ? renderCheckConnection(status.providerId, status.label)
            : null}
        </div>
      ))}
      {onCopyDetails !== undefined ? (
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => copy(copyDetailsOf(failedStatuses))}
        >
          Copy details
        </Button>
      ) : null}
      {status === 'copied' ? <span>Copied</span> : null}
      {status === 'failed' ? <span>Couldn’t copy</span> : null}
    </output>
  );
}

function ProviderUnavailable({
  failedStatuses,
  onRetryProvider,
  onCopyDetails,
  renderCheckConnection,
}: {
  failedStatuses: readonly SearchProviderStatus[];
  onRetryProvider: ((providerId: string) => void) | undefined;
  onCopyDetails: ((text: string) => Promise<boolean>) | undefined;
  renderCheckConnection: ((providerId: string, providerName: string) => ReactNode) | undefined;
}) {
  const retry = (providerId: string) => () => onRetryProvider?.(providerId);
  const soleFailure = failedStatuses.length === 1 ? failedStatuses[0] : undefined;
  const { status, copy } = useCopyDetails(onCopyDetails);
  const details = copyDetailsOf(failedStatuses);

  return (
    <div role="alert">
      <ListRow tone="warning" padding="row" className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <AlertTriangle aria-hidden className="size-4 shrink-0 text-warning" />
        <div className="flex min-w-0 flex-1 basis-56 flex-col gap-0.5">
          <p className="type-label text-foreground">{PROVIDER_ERROR_TITLE}</p>
          <p className="type-meta break-words text-muted-foreground">
            {soleFailure !== undefined
              ? failureMessageOf(soleFailure)
              : `Local results found no match and ${failedStatuses.length} providers failed.`}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {onRetryProvider !== undefined && soleFailure !== undefined ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={retry(soleFailure.providerId)}
            >
              Retry
            </Button>
          ) : null}
          {onCopyDetails !== undefined && details.length > 0 ? (
            <Button type="button" variant="outline" size="sm" onClick={() => copy(details)}>
              Copy details
            </Button>
          ) : null}
          {/* One failed provider keeps its check beside Retry, the way a Discover row does. */}
          {renderCheckConnection !== undefined && soleFailure !== undefined
            ? renderCheckConnection(soleFailure.providerId, soleFailure.label)
            : null}
          {status === 'copied' ? <output>Copied</output> : null}
          {status === 'failed' ? <output>Couldn’t copy</output> : null}
        </div>
      </ListRow>
      {failedStatuses.length > 1 && onRetryProvider !== undefined ? (
        <div className="mt-2 flex flex-wrap justify-start gap-2">
          {failedStatuses.map((status_) => (
            <Button
              key={status_.providerId}
              type="button"
              variant="outline"
              size="sm"
              onClick={retry(status_.providerId)}
            >
              Retry {status_.label}
            </Button>
          ))}
        </div>
      ) : null}
      {renderCheckConnection !== undefined && soleFailure === undefined ? (
        <div className="mt-2 flex flex-wrap justify-start gap-2">
          {failedStatuses.map((status_) => (
            <div key={status_.providerId}>
              {renderCheckConnection(status_.providerId, status_.label)}
            </div>
          ))}
        </div>
      ) : null}
    </div>
  );
}

function RecentSearches({
  recentSearches,
  onViewStateChange,
}: {
  recentSearches: SearchPageData['recentSearches'];
  onViewStateChange: (next: SearchViewState) => void;
}) {
  return (
    <section aria-label="Recent searches" className="flex flex-col gap-3">
      <div className="flex items-center gap-2">
        <h2 className="type-label text-muted-foreground">Recent searches</h2>
        <Badge variant="outline">{Math.min(recentSearches.length, MAX_RECENT_SEARCHES)}</Badge>
      </div>
      <ul className="flex flex-wrap gap-2">
        {recentSearches.slice(0, MAX_RECENT_SEARCHES).map((entry) => (
          <li key={entry.id} className="max-w-full min-w-0">
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="max-w-full min-w-0"
              onClick={() => onViewStateChange({ query: entry.query })}
            >
              <span className="truncate">{entry.query}</span>
            </Button>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Results that already exist stay visible whatever the provider is doing. */
function ResultGrid({
  results,
  pendingStatuses,
  onOpenManga,
  sourceLabels,
  onResultAction,
  libraryMangaIds,
}: {
  results: SearchPageData['results'];
  pendingStatuses: readonly SearchProviderStatus[];
  onOpenManga: (mangaId: MangaId) => void;
  sourceLabels: Readonly<Record<string, string>>;
  onResultAction?: (manga: MangaIdentity, action: string) => void;
  libraryMangaIds?: ReadonlySet<MangaId>;
}) {
  return (
    <>
      {pendingStatuses.length > 0 ? <ProviderPending /> : null}
      <VirtualSearchGrid
        results={results}
        onOpenManga={onOpenManga}
        sourceLabels={sourceLabels}
        {...(onResultAction === undefined ? {} : { onResultAction })}
        {...(libraryMangaIds === undefined ? {} : { libraryMangaIds })}
      />
    </>
  );
}

function QueryResults({
  results,
  pendingStatuses,
  failedStatuses,
  onOpenManga,
  onResetFilters,
  filtersActive,
  sourceLabels,
  onResultAction,
  libraryMangaIds,
}: {
  results: SearchPageData['results'];
  pendingStatuses: readonly SearchProviderStatus[];
  failedStatuses: readonly SearchProviderStatus[];
  onOpenManga: (mangaId: MangaId) => void;
  onResetFilters: () => void;
  filtersActive: boolean;
  sourceLabels: Readonly<Record<string, string>>;
  onResultAction?: (manga: MangaIdentity, action: string) => void;
  libraryMangaIds?: ReadonlySet<MangaId>;
}) {
  if (results.length > 0) {
    return (
      <ResultGrid
        results={results}
        pendingStatuses={pendingStatuses}
        onOpenManga={onOpenManga}
        sourceLabels={sourceLabels}
        {...(onResultAction === undefined ? {} : { onResultAction })}
        {...(libraryMangaIds === undefined ? {} : { libraryMangaIds })}
      />
    );
  }

  // A provider outage must not read as a genuine zero-result search, and the
  // empty state must wait until the provider settles.
  if (pendingStatuses.length > 0) {
    return <ProviderPending />;
  }
  // The failure already shows above the filters; an empty state would contradict it.
  if (failedStatuses.length > 0) return null;
  return (
    <EmptyState
      type="no-results"
      {...(filtersActive ? { action: { label: 'Reset filters', onClick: onResetFilters } } : {})}
    />
  );
}

/** The settled search page states, chosen by the query, the cache and provider health. */
function SearchResults({
  hasQuery,
  results,
  recentSearches,
  pendingStatuses,
  failedStatuses,
  filtersActive,
  onViewStateChange,
  onOpenManga,
  onBrowseProviders,
  onResetFilters,
  sourceLabels,
  onResultAction,
  libraryMangaIds,
}: {
  hasQuery: boolean;
  results: SearchPageData['results'];
  recentSearches: SearchPageData['recentSearches'];
  pendingStatuses: readonly SearchProviderStatus[];
  failedStatuses: readonly SearchProviderStatus[];
  filtersActive: boolean;
  onViewStateChange: (next: SearchViewState) => void;
  onOpenManga: (mangaId: MangaId) => void;
  onBrowseProviders: (() => void) | undefined;
  onResetFilters: () => void;
  sourceLabels: Readonly<Record<string, string>>;
  onResultAction?: (manga: MangaIdentity, action: string) => void;
  libraryMangaIds?: ReadonlySet<MangaId>;
}) {
  if (!hasQuery) {
    return recentSearches.length > 0 ? (
      <RecentSearches recentSearches={recentSearches} onViewStateChange={onViewStateChange} />
    ) : (
      <EmptyState
        type="search-prompt"
        {...(onBrowseProviders !== undefined
          ? { action: { label: 'Browse providers', onClick: onBrowseProviders } }
          : {})}
      />
    );
  }

  return (
    <QueryResults
      results={results}
      pendingStatuses={pendingStatuses}
      failedStatuses={failedStatuses}
      onOpenManga={onOpenManga}
      onResetFilters={onResetFilters}
      filtersActive={filtersActive}
      sourceLabels={sourceLabels}
      {...(onResultAction === undefined ? {} : { onResultAction })}
      {...(libraryMangaIds === undefined ? {} : { libraryMangaIds })}
    />
  );
}

import type { I18n, MessageDescriptor } from '@lingui/core';
import { msg, plural } from '@lingui/core/macro';
import { useLingui } from '@lingui/react/macro';
import { sourcesPlaceAction } from '@/lib/sources-place.js';
import { LocaleScope } from '@/i18n/LocaleScope';
import {
  AmbientBackdrop,
  Input,
  LoadingState,
  PageContainer,
  PageHeader,
  Button,
  Badge,
  Chip,
  ChipGroup,
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Field,
  FieldError,
  FieldLabel,
  GlassSurface,
  Label,
  ListRow,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Sheet,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  cn,
  useStateReducer,
  type ComboboxOption,
} from '@app/design-system';
import {
  ComboboxContent,
  ComboboxInput,
  DialogContent,
  SheetContent,
  TokenInput,
  Select,
  Combobox,
} from '@/components/LocalizedChrome';
import { EmptyState, ErrorState } from '@/components/LocalizedStates';
import { titleStatusLabel } from '@/components/manga/title-status.js';
import { useSkeletonReveal } from '@app/design-system/motion';
import { ContentSelectionNoMatchAlert } from '@/components/ContentSelectionNoMatchAlert.js';
import type { SavedSearchEntry } from '@/data/search-repository';
import { useCopyDetails } from '@/lib/copy-details.js';
import { languageOptionsFor } from '@/lib/language-options.js';
import type { ProviderFailure } from '@/lib/provider-failure.js';
import type { ChapterId, ContentRating, LibraryEntry, MangaId, MangaIdentity } from '@app/shared';
import { AlertTriangle, Bookmark, Minus, Plus, Search, SlidersHorizontal, X } from 'lucide-react';
import {
  useCallback,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
} from 'react';
import { deriveSearchContentNoMatch } from '../content-no-match.js';
import { useMinWidth } from '@/features/library/hooks/use-min-width.js';
import { useContainerWidth } from '../hooks/use-container-width.js';
import type { ProviderSessionFailure } from '../session-state.js';
import {
  SEARCH_STATUSES,
  type SearchContentNoMatchState,
  type SearchFilters,
  type SearchLanguageScope,
  type SearchPageData,
  type SearchSort,
  type SearchViewState,
} from '../types.js';
import { SignInPrompt } from './SignInPrompt.js';
import { VirtualSearchGrid } from './VirtualSearchGrid.js';
import { QuickLookHost } from '@/features/quick-look/components/QuickLookHost.js';
import { LibraryEntriesProvider } from '@/features/card-actions/library-entries-context.js';
import { useLayoutStore } from '@/stores/useLayoutStore.js';

interface SearchProviderOption {
  readonly providerId: string;
  readonly label: string;
}

function providerLabelMap(
  providers: readonly {
    readonly providerId: string;
    readonly label?: string;
    readonly providerName?: string;
  }[],
): Record<string, string> {
  const labels: Record<string, string> = {};
  for (const provider of providers) {
    labels[provider.providerId] = provider.label ?? provider.providerName ?? provider.providerId;
  }
  return labels;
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
  /** Local content-selection scope per active provider, for typed no-match. */
  languageScopes?: readonly SearchLanguageScope[];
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
  onOpenChapter?: (chapterId: ChapterId) => void;
  onResultAction?: (manga: MangaIdentity, action: string) => void;
  /** Library membership for result-card badges; omitted renders no badge. */
  libraryMangaIds?: ReadonlySet<MangaId>;
  /** Library entries for in-library result-card quick actions. */
  libraryEntries?: ReadonlyMap<MangaId, LibraryEntry>;
  onBrowseProviders?: () => void;
  onRetry?: () => void;
}

const SORT_OPTIONS: readonly { value: SearchSort; label: MessageDescriptor }[] = [
  { value: 'relevance', label: msg({ id: 'search.sort.relevance', message: 'Relevance' }) },
  { value: 'title', label: msg({ id: 'search.sort.title', message: 'Title' }) },
  { value: 'latest', label: msg({ id: 'chapters.sort.latest', message: 'Latest' }) },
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

/** DESIGN.md §6: the phone class is everything below 600px. */
const PHONE_QUERY = '(max-width: 599.98px)';

const NO_PROVIDERS: readonly SearchProviderOption[] = [];
const NO_STATUSES: readonly SearchProviderStatus[] = [];
const NO_SAVED_SEARCHES: readonly SavedSearchEntry[] = [];
const NO_LANGUAGE_SCOPES: readonly SearchLanguageScope[] = [];

const RATING_OPTIONS: readonly { value: ContentRating; label: MessageDescriptor }[] = [
  { value: 'safe', label: msg({ id: 'search.rating.safe', message: 'Safe' }) },
  {
    value: 'suggestive',
    label: msg({ id: 'mangaCard.rating.suggestive', message: 'Suggestive' }),
  },
  { value: 'mature', label: msg({ id: 'mangaCard.rating.mature', message: 'Mature' }) },
  { value: 'explicit', label: msg({ id: 'mangaCard.rating.explicit', message: 'Explicit' }) },
];

function hasActiveFilters(filters: SearchFilters | undefined): boolean {
  if (filters === undefined) return false;
  return (
    filters.providerId !== undefined ||
    filters.language !== undefined ||
    filters.contentRating !== undefined ||
    filters.status !== undefined ||
    (filters.includedTags?.length ?? 0) > 0 ||
    (filters.excludedTags?.length ?? 0) > 0 ||
    (filters.sort !== undefined && filters.sort !== 'relevance')
  );
}

function normalizedSearchText(value: string): string {
  return value.trim().toLowerCase().replace(/\s+/g, ' ');
}

function editDistance(left: string, right: string): number {
  const previous = Array.from({ length: right.length + 1 }, (_, index) => index);
  for (let i = 1; i <= left.length; i += 1) {
    let diagonal = i - 1;
    previous[0] = i;
    for (let j = 1; j <= right.length; j += 1) {
      const saved = previous[j]!;
      const cost = left[i - 1] === right[j - 1] ? 0 : 1;
      previous[j] = Math.min(previous[j]! + 1, previous[j - 1]! + 1, diagonal + cost);
      diagonal = saved;
    }
  }
  return previous[right.length]!;
}

/**
 * A "Did you mean" hint for an empty search: the nearest earlier term that is close
 * enough to be a typo of the current query. It never invents a title or calls a provider.
 */
function closestRecentQuery(
  query: string,
  recentSearches: readonly { readonly query: string }[],
): string | undefined {
  const target = normalizedSearchText(query);
  if (target.length < 4) return undefined;
  let best: { readonly query: string; readonly distance: number } | undefined;
  for (const entry of recentSearches) {
    const raw = entry.query.trim();
    const candidate = normalizedSearchText(raw);
    if (candidate.length < 3 || candidate === target) continue;
    const distance = editDistance(target, candidate);
    const limit = Math.max(1, Math.floor(Math.max(target.length, candidate.length) / 4));
    if (distance > limit) continue;
    if (best === undefined || distance < best.distance) best = { query: raw, distance };
  }
  return best?.query;
}

function languageLabel(code: string, options: readonly ComboboxOption[]): string {
  return options.find((option) => option.value === code)?.label ?? code;
}

/** How many individual filters are on — the count the Filters button and summary chips show. */
function countActiveFilters(filters: SearchFilters | undefined): number {
  if (filters === undefined) return 0;
  return (
    (filters.providerId !== undefined ? 1 : 0) +
    (filters.language !== undefined ? 1 : 0) +
    (filters.includedTags?.length ?? 0) +
    (filters.excludedTags?.length ?? 0) +
    (filters.contentRating !== undefined ? 1 : 0) +
    (filters.sort !== undefined && filters.sort !== 'relevance' ? 1 : 0)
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
  const { t } = useLingui();
  // One tab stop for the whole row. The group toggles, the page keeps a single choice:
  // pressing another provider replaces the pressed one, pressing it again (or All) clears.
  const selected =
    selectedProviderId !== undefined &&
    providers.some((provider) => provider.providerId === selectedProviderId)
      ? [selectedProviderId]
      : [];
  return (
    <section
      aria-label={t({ id: 'detail.providers.title', message: 'Shops' })}
      className="flex flex-col gap-1.5"
    >
      <span className="type-label text-muted-foreground">
        {t({ id: 'detail.providers.title', message: 'Shops' })}
      </span>
      <ChipGroup
        label={t({ id: 'detail.providers.title', message: 'Shops' })}
        selection="multiple"
        all={{ label: t({ id: 'discover.allProviders', message: 'All shops' }) }}
        value={selected}
        onValueChange={(next) => {
          const picked = next.find((value) => value !== selectedProviderId);
          onSelect(picked ?? next[0]);
        }}
      >
        {providers.map((provider) => (
          <Chip key={provider.providerId} value={provider.providerId}>
            {provider.label}
          </Chip>
        ))}
      </ChipGroup>
    </section>
  );
}

interface LanguageFilterFieldProps {
  readonly value: string | undefined;
  readonly onChange: (next: string | undefined) => void;
}

/**
 * The language filter as a combobox: names and codes both match, Enter takes the highlighted
 * language, and unknown text is refused with a field error instead of silently matching
 * nothing. Clearing happens through the active-filter chips or Reset, like every filter.
 */
function LanguageFilterField({ value, onChange }: LanguageFilterFieldProps) {
  const { t, i18n } = useLingui();
  const [rejected, setRejected] = useStateReducer<string | null, string | null>(
    (_previous, next) => next,
    null,
  );
  // A restored filter whose code the platform list somehow lacks still shows (as its code)
  // instead of vanishing from the field.
  const baseOptions = languageOptionsFor(i18n.locale);
  const options = useMemo(() => {
    if (value === undefined || baseOptions.some((option) => option.value === value)) {
      return baseOptions;
    }
    return [...baseOptions, { value, label: value, keywords: [value], meta: value }];
  }, [baseOptions, value]);

  // Clearing the error on every query change would also clear it for the engine's
  // restore-to-selected-label event after a refusal (when a language was already
  // chosen), so that one event is ignored: only real typing (or a pick) clears it.
  const selectedLabel = value !== undefined ? languageLabel(value, options) : '';

  return (
    <Field invalid={rejected !== null}>
      <FieldLabel>{t({ id: 'setup.language', message: 'Language' })}</FieldLabel>
      <Combobox
        items={options}
        value={value ?? null}
        invalid={rejected !== null}
        onValueChange={(next) => onChange(next ?? undefined)}
        onQueryChange={(next) => {
          if (next !== rejected && next !== selectedLabel) setRejected(null);
        }}
        onUnknownValue={(text) => setRejected(text)}
      >
        <ComboboxInput
          aria-label={t({ id: 'search.language.aria', message: 'Language filter' })}
          placeholder={t({ id: 'search.language.placeholder', message: 'Any language' })}
        />
        <ComboboxContent
          emptyMessage={t({ id: 'search.language.noMatches', message: 'No language matches' })}
        />
      </Combobox>
      <FieldError>
        {rejected === null
          ? ''
          : t({
              id: 'search.language.unknown',
              message: `“${rejected}” isn't a language we know. Pick one from the list.`,
            })}
      </FieldError>
    </Field>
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

interface FilterFieldsProps {
  readonly providers: readonly SearchProviderOption[];
  readonly filters: SearchFilters;
  readonly explicitContent: boolean;
  readonly hasQuery: boolean;
  readonly onChange: (next: SearchFilters) => void;
}

/**
 * Every filter as one stack, shared by the wide inline column and the phone sheet. The
 * provider chips are reachable before a query (they scope every search); the rest narrow a
 * query that exists.
 */
function FilterFields({
  providers,
  filters,
  explicitContent,
  hasQuery,
  onChange,
}: FilterFieldsProps) {
  const { t, i18n } = useLingui();
  const patch = (next: Partial<SearchFilters>) => onChange({ ...filters, ...next });

  return (
    <section
      aria-label={t({ id: 'search.filters.aria', message: 'Search filters' })}
      className="flex flex-col gap-4"
    >
      {providers.length > 0 ? (
        <ProviderFilter
          providers={providers}
          selectedProviderId={filters.providerId}
          onSelect={(providerId) => patch({ providerId })}
        />
      ) : null}

      {hasQuery ? (
        <>
          <div className="grid gap-1.5">
            <Label htmlFor="search-sort">{t({ id: 'library.sort', message: 'Sort' })}</Label>
            <Select
              value={filters.sort ?? 'relevance'}
              onValueChange={(value) => patch({ sort: toSort(value) })}
            >
              <SelectTrigger
                id="search-sort"
                aria-label={t({ id: 'search.sort.aria', message: 'Sort results' })}
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {SORT_OPTIONS.map((option) => (
                  <SelectItem key={option.value} value={option.value}>
                    {i18n._(option.label)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <LanguageFilterField
            value={filters.language}
            onChange={(language) => patch({ language })}
          />

          <TagFilterField
            id="search-included-tags"
            label={t({ id: 'search.includedTags', message: 'Included tags' })}
            ariaLabel={t({ id: 'search.includedTags', message: 'Included tags' })}
            placeholder={t({ id: 'search.includedTags.placeholder', message: 'action, comedy' })}
            tags={filters.includedTags ?? []}
            onChange={(includedTags) => patch({ includedTags })}
          />

          <TagFilterField
            id="search-excluded-tags"
            label={t({ id: 'search.excludedTags', message: 'Excluded tags' })}
            ariaLabel={t({ id: 'search.excludedTags', message: 'Excluded tags' })}
            placeholder={t({ id: 'search.excludedTags.placeholder', message: 'drama' })}
            tags={filters.excludedTags ?? []}
            onChange={(excludedTags) => patch({ excludedTags })}
          />

          <div className="grid gap-1.5">
            <Label htmlFor="search-rating">
              {t({ id: 'search.contentRating', message: 'Content rating' })}
            </Label>
            <Select
              value={filters.contentRating ?? 'any'}
              onValueChange={(value) => patch({ contentRating: toContentRating(value) })}
            >
              <SelectTrigger
                id="search-rating"
                aria-label={t({ id: 'search.contentRating', message: 'Content rating' })}
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="any">
                  {t({ id: 'search.rating.any', message: 'Any' })}
                </SelectItem>
                {RATING_OPTIONS.filter(
                  (option) =>
                    explicitContent || (option.value !== 'mature' && option.value !== 'explicit'),
                ).map((option) => (
                  <SelectItem key={option.value} value={option.value}>
                    {i18n._(option.label)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </>
      ) : null}
    </section>
  );
}

interface ActiveFilterChip {
  readonly key: string;
  readonly label: string;
  readonly ariaLabel: string;
  readonly glyph?: 'include' | 'exclude' | undefined;
  readonly onRemove: () => void;
}

/** One removable chip per active filter, so what is narrowing the results is always on screen. */
function buildActiveFilterChips(
  filters: SearchFilters,
  providers: readonly SearchProviderOption[],
  setFilters: (next: SearchFilters) => void,
  i18n: I18n,
): ActiveFilterChip[] {
  const chips: ActiveFilterChip[] = [];
  const patch = (next: Partial<SearchFilters>) => setFilters({ ...filters, ...next });
  const options = languageOptionsFor(i18n.locale);

  if (filters.providerId !== undefined) {
    const label =
      providers.find((provider) => provider.providerId === filters.providerId)?.label ??
      filters.providerId;
    chips.push({
      key: 'provider',
      label,
      ariaLabel: i18n._(
        msg({ id: 'search.chip.removeProvider', message: `Remove shop filter ${label}` }),
      ),
      onRemove: () => patch({ providerId: undefined }),
    });
  }
  if (filters.language !== undefined) {
    const label = languageLabel(filters.language, options);
    chips.push({
      key: 'language',
      label,
      ariaLabel: i18n._(
        msg({ id: 'search.chip.removeLanguage', message: `Remove language filter ${label}` }),
      ),
      onRemove: () => patch({ language: undefined }),
    });
  }
  for (const tag of filters.includedTags ?? []) {
    chips.push({
      key: `include-${tag}`,
      label: tag,
      ariaLabel: i18n._(
        msg({ id: 'search.chip.removeIncludedTag', message: `Remove included tag ${tag}` }),
      ),
      glyph: 'include',
      onRemove: () =>
        patch({
          includedTags: (filters.includedTags ?? []).filter((candidate) => candidate !== tag),
        }),
    });
  }
  for (const tag of filters.excludedTags ?? []) {
    chips.push({
      key: `exclude-${tag}`,
      label: tag,
      ariaLabel: i18n._(
        msg({ id: 'search.chip.removeExcludedTag', message: `Remove excluded tag ${tag}` }),
      ),
      glyph: 'exclude',
      onRemove: () =>
        patch({
          excludedTags: (filters.excludedTags ?? []).filter((candidate) => candidate !== tag),
        }),
    });
  }
  if (filters.contentRating !== undefined) {
    const ratingOption = RATING_OPTIONS.find((option) => option.value === filters.contentRating);
    const label = ratingOption === undefined ? filters.contentRating : i18n._(ratingOption.label);
    chips.push({
      key: 'rating',
      label,
      ariaLabel: i18n._(
        msg({ id: 'search.chip.removeRating', message: `Remove content rating filter ${label}` }),
      ),
      onRemove: () => patch({ contentRating: undefined }),
    });
  }
  if (filters.sort !== undefined && filters.sort !== 'relevance') {
    const sortOption = SORT_OPTIONS.find((option) => option.value === filters.sort);
    const label = sortOption === undefined ? filters.sort : i18n._(sortOption.label);
    chips.push({
      key: 'sort',
      label,
      ariaLabel: i18n._(
        msg({ id: 'search.chip.removeSort', message: `Remove sort filter ${label}` }),
      ),
      onRemove: () => patch({ sort: undefined }),
    });
  }
  return chips;
}

/** The active filters as removable chips, with one Clear all — the summary above the results. */
function ActiveFilterSummary({
  chips,
  onClearAll,
}: {
  readonly chips: readonly ActiveFilterChip[];
  readonly onClearAll: () => void;
}) {
  const { t } = useLingui();
  if (chips.length === 0) return null;
  return (
    <section
      aria-label={t({ id: 'search.activeFilters', message: 'Active filters' })}
      className="flex flex-wrap items-center gap-2"
    >
      <span className="type-label text-muted-foreground">
        {t({ id: 'library.filters', message: 'Filters' })}
      </span>
      {chips.map((chip) => (
        <Button
          key={chip.key}
          type="button"
          variant="outline"
          size="sm"
          aria-label={chip.ariaLabel}
          onClick={chip.onRemove}
        >
          {chip.glyph === 'include' ? (
            <Plus aria-hidden="true" className="size-4" />
          ) : chip.glyph === 'exclude' ? (
            <Minus aria-hidden="true" className="size-4" />
          ) : null}
          <span className="max-w-40 truncate">{chip.label}</span>
          <X aria-hidden="true" className="size-4" />
        </Button>
      ))}
      <Button type="button" variant="ghost" size="sm" onClick={onClearAll}>
        {t({ id: 'search.clearAll', message: 'Clear all' })}
      </Button>
    </section>
  );
}

interface FiltersSheetProps extends FilterFieldsProps {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly resultCount: number;
}

/** The narrow-screen filters: a bottom sheet over the same fields, applied as they change. */
function FiltersSheet({
  open,
  onOpenChange,
  resultCount,
  filters,
  onChange,
  ...fields
}: FiltersSheetProps) {
  const { t } = useLingui();
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="bottom">
        <SheetHeader>
          <SheetTitle>{t({ id: 'library.filters', message: 'Filters' })}</SheetTitle>
          <SheetDescription>
            {t({
              id: 'search.filters.description',
              message: 'Narrow results across your library and your enabled shops.',
            })}
          </SheetDescription>
        </SheetHeader>
        <FilterFields filters={filters} onChange={onChange} {...fields} />
        <div className="sticky bottom-0 mt-auto flex flex-wrap items-center gap-2">
          {hasActiveFilters(filters) ? (
            <Button type="button" variant="ghost" onClick={() => onChange({})}>
              {t({ id: 'search.resetFilters', message: 'Reset filters' })}
            </Button>
          ) : null}
          <Button type="button" className="ml-auto" onClick={() => onOpenChange(false)}>
            {t({
              id: 'search.showResults',
              message: plural(resultCount, {
                one: 'Show # result',
                other: 'Show # results',
              }),
            })}
          </Button>
        </div>
      </SheetContent>
    </Sheet>
  );
}

/** 40px beside a mouse and 44px under a finger; taller only when very large text wraps the label. */
const PHONE_ACTION = 'h-auto min-h-10 min-w-0 max-w-full';
const PHONE_ACTION_LABEL = 'min-w-0 py-1 text-start whitespace-normal';

function SaveSearchDialog({
  canSave,
  phone,
  onSave,
}: {
  canSave: boolean;
  /** The phone row's look: an icon beside the words, and a label that wraps rather than clips. */
  phone: boolean;
  onSave: ((name: string) => void | Promise<void>) | undefined;
}) {
  const { t } = useLingui();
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
        className={phone ? PHONE_ACTION : undefined}
        disabled={!canSave}
        onClick={() => setOpen(true)}
      >
        {phone ? <Bookmark aria-hidden="true" /> : null}
        <span className={phone ? PHONE_ACTION_LABEL : undefined}>
          {t({ id: 'search.saveSearch', message: 'Save search' })}
        </span>
      </Button>
      <DialogContent size="md">
        <DialogHeader>
          <DialogTitle>
            {t({ id: 'search.saveDialog.title', message: 'Save this search' })}
          </DialogTitle>
          <DialogDescription>
            {t({
              id: 'search.saveDialog.description',
              message: 'The query and filters are stored on this device and can be replayed later.',
            })}
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-1.5">
          <Label htmlFor="saved-search-name">
            {t({ id: 'theme.editor.name.title', message: 'Name' })}
          </Label>
          <Input
            id="saved-search-name"
            aria-label={t({ id: 'search.saveDialog.nameAria', message: 'Saved search name' })}
            value={name}
            onChange={(event) => setName(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && !event.nativeEvent.isComposing) commit();
            }}
          />
        </div>
        <DialogFooter>
          <Button type="button" variant="ghost" onClick={() => setOpen(false)}>
            {t({ id: 'sync.cancel', message: 'Cancel' })}
          </Button>
          <Button type="button" disabled={trimmed.length === 0} onClick={commit}>
            {t({ id: 'library.categories.save', message: 'Save' })}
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
  const { t } = useLingui();
  // Save search rides the query row; this list only appears when there is something to replay.
  if (savedSearches.length === 0) return null;

  return (
    <section
      aria-label={t({ id: 'storage.search.saved', message: 'Saved searches' })}
      className="flex flex-col gap-2"
    >
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="type-label text-muted-foreground">
          {t({ id: 'storage.search.saved', message: 'Saved searches' })}
        </h2>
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
                aria-label={t({
                  id: 'search.deleteSavedSearch',
                  message: `Delete saved search ${entry.name}`,
                })}
                onClick={() => onDelete(entry.id)}
              >
                {t({ id: 'search.delete', message: 'Delete' })}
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
  /** One-line answer tally ("2 of 3 sources answered · X failed"), when there is one. */
  readonly providerSummary?: string | undefined;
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
  providerSummary,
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

  const retryProps = {
    failedStatuses,
    onRetryProvider,
    onCopyDetails,
    renderCheckConnection,
    ...(providerSummary === undefined ? {} : { providerSummary }),
  };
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

function SearchNoMatchNotice({
  contentNoMatch,
  filters,
  setFilters,
}: {
  readonly contentNoMatch: SearchContentNoMatchState | undefined;
  readonly filters: SearchFilters;
  readonly setFilters: (next: SearchFilters) => void;
}) {
  if (contentNoMatch === undefined) return null;
  const isTemporary = contentNoMatch.kind === 'temporary-filter';
  return (
    <ContentSelectionNoMatchAlert
      testId="search-content-no-match"
      context={isTemporary ? 'search-filter' : 'search-selection'}
      sources={contentNoMatch.sources}
      temporaryFilter={contentNoMatch.temporaryFilter}
      onClearTemporaryFilter={
        isTemporary ? () => setFilters({ ...filters, language: undefined }) : undefined
      }
    />
  );
}

/**
 * Whether a title is finished is what decides most searches, so it is one tap above the results
 * rather than a filter in the sheet. The row is there for every query: showing it only once a
 * result has a status would push the grid down under the reader.
 */
function StatusFilter({
  filters,
  onChange,
}: {
  readonly filters: SearchFilters;
  readonly onChange: (next: SearchFilters) => void;
}) {
  const { t, i18n } = useLingui();
  return (
    <ChipGroup
      selection="single"
      layout="scroll"
      label={t({
        id: 'search.statusFilter',
        comment: 'Names the chips that filter search results by publication status.',
        message: 'Publication status',
      })}
      all={{ label: t({ id: 'search.statusAll', message: 'All' }) }}
      value={filters.status ?? null}
      onValueChange={(value) =>
        onChange({ ...filters, status: SEARCH_STATUSES.find((status) => status === value) })
      }
    >
      {SEARCH_STATUSES.map((status) => (
        <Chip key={status} value={status}>
          {titleStatusLabel(status, i18n)}
        </Chip>
      ))}
    </ChipGroup>
  );
}

interface SettledSearchProps {
  readonly providers: readonly SearchProviderOption[];
  readonly filters: SearchFilters;
  readonly explicitContent: boolean;
  /** Inline filter column instead of the phone sheet (a wide enough content column). */
  readonly wideFilters: boolean;
  /** One-line answer tally for the provider notices; omitted for a single source. */
  readonly providerSummary?: string | undefined;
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
  readonly contentNoMatch?: SearchContentNoMatchState | undefined;
}

// react-doctor-disable-next-line react-doctor/no-high-complexity-react-function -- ruling: search-settled-surface: the settled layout composes the optional notice, notice bundle, filter column and empty-state surfaces; the branch count is prop wiring, not logic to split.
function SettledSearch({
  providers,
  filters,
  explicitContent,
  wideFilters,
  providerSummary,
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
  contentNoMatch,
}: SettledSearchProps) {
  const { t, i18n } = useLingui();
  const setFilters = (next: SearchFilters) => onViewStateChange({ ...viewState, filters: next });
  const sourceLabels = useMemo(() => {
    const labels: Record<string, string> = {};
    for (const provider of providers) labels[provider.providerId] = provider.label;
    return labels;
  }, [providers]);

  const hasResults = (data?.results.length ?? 0) > 0;
  const filterChips = buildActiveFilterChips(filters, providers, setFilters, i18n);
  const queryText = viewState.query.trim();
  const narrowed = filters.providerId !== undefined || hasActiveFilters(filters);
  // A provider-scoped empty search offers the wider net first ("Search all sources");
  // any other filtered empty search offers the reset. A typed query can always be cleared.
  const emptyAction =
    filters.providerId !== undefined
      ? {
          label: t({ id: 'search.searchAllSources', message: 'Search all shops' }),
          onClick: () => setFilters({ ...filters, providerId: undefined }),
        }
      : hasActiveFilters(filters)
        ? {
            label: t({ id: 'search.resetFilters', message: 'Reset filters' }),
            onClick: () => setFilters({}),
          }
        : undefined;
  const emptyState = (
    <QueryEmptyState
      queryText={queryText}
      narrowed={narrowed}
      recentSearches={data?.recentSearches ?? []}
      action={emptyAction}
      viewState={viewState}
      onViewStateChange={onViewStateChange}
    />
  );
  const showFilterColumn = wideFilters && (providers.length > 0 || hasQuery);

  return (
    <>
      <SettledSearchNotices
        sessionPrompt={sessionPrompt}
        onSignIn={onSignIn}
        hasQuery={hasQuery}
        pendingStatuses={pendingStatuses}
        failedStatuses={failedStatuses}
        hasResults={hasResults}
        {...(providerSummary === undefined ? {} : { providerSummary })}
        dnsSuggestion={dnsSuggestion}
        onRetryProvider={onRetryProvider}
        onCopyDetails={onCopyDetails}
        renderCheckConnection={renderCheckConnection}
      />

      <ActiveFilterSummary chips={filterChips} onClearAll={() => setFilters({})} />

      <SearchNoMatchNotice
        contentNoMatch={contentNoMatch}
        filters={filters}
        setFilters={setFilters}
      />

      <div className={wideFilters ? 'flex items-start gap-6' : undefined}>
        {showFilterColumn ? (
          <div className="sticky top-20 w-66 shrink-0">
            <FilterFields
              providers={providers}
              filters={filters}
              explicitContent={explicitContent}
              hasQuery={hasQuery}
              onChange={setFilters}
            />
          </div>
        ) : null}

        <div className="flex min-w-0 flex-1 flex-col gap-4">
          {hasQuery ? <StatusFilter filters={filters} onChange={setFilters} /> : null}
          <SearchResults
            hasQuery={hasQuery}
            results={data?.results ?? []}
            recentSearches={data?.recentSearches ?? []}
            pendingStatuses={pendingStatuses}
            failedStatuses={failedStatuses}
            emptyState={emptyState}
            {...(providerSummary === undefined ? {} : { providerSummary })}
            onViewStateChange={onViewStateChange}
            onOpenManga={onOpenManga}
            {...(onResultAction === undefined ? {} : { onResultAction })}
            {...(libraryMangaIds === undefined ? {} : { libraryMangaIds })}
            onBrowseProviders={onBrowseProviders}
            sourceLabels={sourceLabels}
            suppressEmptyState={contentNoMatch !== undefined}
          />
        </div>
      </div>
    </>
  );
}

function statusesFor(
  providerStatuses: readonly SearchProviderStatus[] | undefined,
  isPending: boolean,
  isError: boolean,
  i18n: I18n,
): readonly SearchProviderStatus[] {
  if (providerStatuses !== undefined) return providerStatuses;
  const label = i18n._(msg({ id: 'library.provider', message: 'Shop' }));
  if (isError) {
    return [
      {
        providerId: 'provider',
        label,
        pending: false,
        failure: {
          kind: 'provider-unavailable',
          message: i18n._(
            msg({
              id: 'error.kind.providerUnavailable',
              message: "The shop isn't responding. Try again in a moment.",
            }),
          ),
          details: 'Cause: unknown · Code: provider-unavailable',
        },
      },
    ];
  }
  return isPending ? [{ providerId: 'provider', label, pending: true }] : [];
}

interface SearchStatusInput {
  readonly providerStatuses: readonly SearchProviderStatus[] | undefined;
  readonly isProviderPending: boolean;
  readonly isProviderError: boolean;
  readonly sessionPending: boolean;
  readonly hasQuery: boolean;
  readonly isError: boolean;
  readonly isLoading: boolean;
  readonly i18n: I18n;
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
  i18n,
}: SearchStatusInput): {
  readonly pendingStatuses: readonly SearchProviderStatus[];
  readonly failedStatuses: readonly SearchProviderStatus[];
  readonly answeredCount: number;
  readonly statusCount: number;
  readonly showCount: boolean;
} {
  const knownStatuses = statusesFor(providerStatuses, isProviderPending, isProviderError, i18n);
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
  const answeredCount = statuses.filter(
    (status) => !status.pending && status.failure === undefined,
  ).length;
  const searching = hasQuery && !isError && (isLoading || pendingStatuses.length > 0);
  const showCount = hasQuery && !searching;
  return {
    pendingStatuses,
    failedStatuses,
    answeredCount,
    statusCount: statuses.length,
    showCount,
  };
}

const MAX_RECENT_SEARCHES = 8;

function resultCountLabel(resultCount: number, i18n: I18n): string {
  return i18n._(
    msg({
      id: 'search.resultCount',
      message: plural(resultCount, { one: 'result', other: 'results' }),
    }),
  );
}

/** The count is a claim, so it only appears once the search has settled. */
function SearchHeading({
  showCount,
  resultCount,
}: {
  readonly showCount: boolean;
  readonly resultCount: number;
}) {
  const { t, i18n } = useLingui();
  const phone = useMinWidth(PHONE_QUERY);
  return (
    <PageHeader
      title={t({ id: 'search.title', message: 'Search' })}
      {...(phone
        ? {}
        : {
            description: t({
              id: 'search.description',
              message: 'Search your library and your enabled shops.',
            }),
          })}
      countReserve={`888 ${resultCountLabel(888, i18n)}`}
      {...(showCount
        ? { count: resultCount, countLabel: resultCountLabel(resultCount, i18n) }
        : {})}
    />
  );
}

interface SearchQueryRowProps {
  readonly query: string;
  readonly hasQuery: boolean;
  readonly onSaveSearch: SearchPageProps['onSaveSearch'];
  readonly onQueryChange: (query: string) => void;
  /** Opens the phone filter sheet; omitted where the filters sit in an inline column. */
  readonly onOpenFilters?: (() => void) | undefined;
  readonly activeFilterCount: number;
  /** Moves focus into the results grid; returns false when there is nowhere to land. */
  readonly onFocusFirstResult?: (() => boolean) | undefined;
}

/** The narrow-screen Filters button with its active count. */
function FiltersButton({
  phone,
  activeFilterCount,
  onClick,
}: {
  readonly phone: boolean;
  readonly activeFilterCount: number;
  readonly onClick: () => void;
}) {
  const { t } = useLingui();
  return (
    <Button
      type="button"
      variant="outline"
      size={phone ? 'sm' : 'default'}
      className={phone ? PHONE_ACTION : undefined}
      onClick={onClick}
    >
      <SlidersHorizontal aria-hidden="true" className="size-4" />
      <span className={phone ? PHONE_ACTION_LABEL : undefined}>
        {t({ id: 'library.filters', message: 'Filters' })}
      </span>
      {activeFilterCount > 0 ? (
        <>
          {' '}
          <Badge
            as="span"
            size="meta"
            aria-label={t({
              id: 'library.activeFilters',
              message: `${activeFilterCount} active`,
            })}
          >
            {activeFilterCount}
          </Badge>
        </>
      ) : null}
    </Button>
  );
}

/**
 * Keeps keyboard focus out from under the pinned phone bar: `canvas-strip` gives every control
 * below it this scroll margin. It is the bar's real height, which grows when large text or a long
 * label wraps the actions. Scroll padding on the page would also count the pinned field as hidden,
 * and typing in it would then jump the results to the top.
 */
function measurePinnedBar(bar: HTMLDivElement | null) {
  const page = bar?.parentElement ?? null;
  if (bar === null || page === null) return undefined;
  const update = () => page.style.setProperty('--pinned-bar-height', `${bar.offsetHeight}px`);
  update();
  const observer = new ResizeObserver(update);
  observer.observe(bar);
  return () => {
    observer.disconnect();
    page.style.removeProperty('--pinned-bar-height');
  };
}

/**
 * The sticky search bar: the query field, the narrow-screen Filters button with its active
 * count, and Save search. Enter (or ↓) moves into the results; Escape clears the query.
 * Typing itself searches as before — Enter never waits on a submit.
 *
 * On a phone the field takes the whole width and the two actions keep a row of their own below
 * it. That row is there before a query too, with Save search disabled, so typing moves nothing.
 */
function SearchQueryRow({
  query,
  hasQuery,
  onSaveSearch,
  onQueryChange,
  onOpenFilters,
  activeFilterCount,
  onFocusFirstResult,
}: SearchQueryRowProps) {
  const { t } = useLingui();
  const phone = useMinWidth(PHONE_QUERY);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const attachInput = useCallback((input: HTMLInputElement | null) => {
    inputRef.current = input;
    focusOnMount(input);
  }, []);
  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing) return;
    if (event.key === 'Escape') {
      if (query.length === 0) return;
      event.preventDefault();
      onQueryChange('');
    } else if (event.key === 'ArrowDown' || event.key === 'Enter') {
      if (onFocusFirstResult?.() === true) event.preventDefault();
    }
  };

  const field = (
    <div className={phone ? 'relative w-full' : 'relative min-w-0 flex-1'}>
      <Search
        aria-hidden="true"
        className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
      />
      <Input
        shape="pill"
        type="search"
        nativeClear={!phone}
        ref={attachInput}
        placeholder={t({ id: 'search.input.placeholder', message: 'Search manga…' })}
        aria-label={t({ id: 'search.input.aria', message: 'Search manga' })}
        data-testid="search-input"
        value={query}
        onChange={(event) => onQueryChange(event.target.value)}
        onKeyDown={handleKeyDown}
        className={phone ? cn('h-12 pl-9', query.length > 0 && 'pr-12') : 'h-11 pl-9'}
      />
      {phone && query.length > 0 ? (
        <span className="absolute inset-y-0 right-0.5 flex items-center">
          <Button
            type="button"
            variant="ghost"
            size="icon"
            aria-label={t({ id: 'search.clear', message: 'Clear search' })}
            onClick={() => {
              onQueryChange('');
              inputRef.current?.focus();
            }}
          >
            <X aria-hidden="true" />
          </Button>
        </span>
      ) : null}
    </div>
  );
  const filtersButton =
    onOpenFilters === undefined ? null : (
      <FiltersButton phone={phone} activeFilterCount={activeFilterCount} onClick={onOpenFilters} />
    );

  // The glass bar itself is not the sticky wrapper, and the save dialog never sits inside
  // it: a thick-glass dialog inside regular glass breaks the blur-nesting budget (§2.5).
  // On a phone there is no glass: the bar is a solid strip of the canvas, edge to edge, so covers
  // never show around or between the controls. Its margins take its padding back: nothing moves.
  // Every control keeps its place in the tree in both layouts, so a rotation keeps the field's
  // focus and the save dialog's draft.
  return (
    <div
      ref={phone ? measurePinnedBar : undefined}
      data-no-top-fade={phone ? '' : undefined}
      className={cn(
        'sticky top-0 z-10 flex flex-wrap items-center gap-2',
        phone && 'canvas-strip -mx-4 -my-2 gap-y-2.5 px-4 py-2',
      )}
    >
      {phone ? <AmbientBackdrop /> : null}
      <GlassSurface
        level="regular"
        bare={phone}
        data-testid="search-bar"
        className="min-w-0 flex-1 basis-48"
      >
        <div className={phone ? 'contents' : 'flex items-center gap-2 p-2'}>
          {field}
          {filtersButton}
        </div>
      </GlassSurface>
      {phone || hasQuery ? (
        <SaveSearchDialog canSave={hasQuery} phone={phone} onSave={onSaveSearch} />
      ) : null}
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
  const { t } = useLingui();
  return (
    <>
      {isLoading && settled.hasQuery ? <LoadingState type="grid" columns="browse" /> : null}

      {isError ? (
        <ErrorState
          title={t({ id: 'search.loadFailed.title', message: 'Could not load search' })}
          message={t({
            id: 'library.localLoadError',
            message: 'Local data failed to load. Try again in a moment.',
          })}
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

function searchNoMatchState(input: {
  readonly hasQuery: boolean;
  readonly data: SearchPageData | undefined;
  readonly pendingStatuses: readonly SearchProviderStatus[];
  readonly failedStatuses: readonly SearchProviderStatus[];
  readonly sessionGated: boolean;
  readonly filters: SearchFilters;
  readonly languageScopes: readonly SearchLanguageScope[];
}): SearchContentNoMatchState | undefined {
  return deriveSearchContentNoMatch({
    hasQuery: input.hasQuery,
    resultCount: input.data?.results.length ?? 0,
    pending: input.pendingStatuses.length > 0,
    failed: input.failedStatuses.length > 0 || input.sessionGated,
    temporaryFilter: input.filters.language,
    scopes: input.languageScopes,
  });
}

export function SearchPage(props: SearchPageProps) {
  return (
    <LocaleScope>
      <LocalizedSearchPage {...props} />
    </LocaleScope>
  );
}

function LocalizedSearchPage({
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
  languageScopes = NO_LANGUAGE_SCOPES,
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
  onOpenChapter,
  onResultAction,
  libraryMangaIds,
  libraryEntries,
  onBrowseProviders,
  onRetry,
  onCopyDetails,
  renderCheckConnection,
  dnsSuggestion,
}: SearchPageProps) {
  const { t, i18n } = useLingui();
  const filters = viewState.filters ?? {};
  const hasQuery = viewState.query.trim().length > 0;
  const sessionGated = sessionPrompt !== undefined && onSignIn !== undefined;

  const {
    pendingStatuses,
    failedStatuses,
    answeredCount,
    statusCount,
    showCount: providerShowCount,
  } = deriveSearchStatuses({
    providerStatuses,
    isProviderPending,
    isProviderError,
    sessionPending,
    hasQuery,
    isError,
    isLoading,
    i18n,
  });
  // With a prompt no provider can answer, so a count would only contradict the
  // sign-in ask.
  const showCount = providerShowCount && !sessionGated;
  const contentNoMatch = searchNoMatchState({
    hasQuery,
    data,
    pendingStatuses,
    failedStatuses,
    sessionGated,
    filters,
    languageScopes,
  });
  // Settled results fade up where the skeleton grid stood (m11); the header never moves.
  const revealRef = useSkeletonReveal(isLoading);

  // The filters sit in an inline column once the content column is wide enough to spare
  // 264px for them; narrower screens keep them behind the Filters button. Before the first
  // width measurement, follow the known device layout so phones never flash the 264px column
  // and squeeze the results grid to 1 column on Back navigation.
  const pageRef = useRef<HTMLElement>(null);
  const containerWidth = useContainerWidth(pageRef);
  const deviceLayout = useLayoutStore((state) => state.deviceLayout);
  const wideFilters = containerWidth === 0 ? deviceLayout === 'desktop' : containerWidth >= 840;
  const [filtersOpen, setFiltersOpen] = useStateReducer<boolean, boolean>(
    (_previous, next) => next,
    false,
  );
  const activeFilterCount = countActiveFilters(filters);

  // One tally line for multi-source searches: who answered, who failed. A single source
  // needs no tally, and a gated session must not flash one before its prompt.
  const visibleFailed = showProviderErrors ? failedStatuses : NO_STATUSES;
  const failedNames = visibleFailed.map((status) => status.label).join(', ');
  const providerSummary =
    !hasQuery || sessionGated || statusCount <= 1
      ? undefined
      : i18n._(
          msg({
            id: 'search.providerSummary',
            message: `${answeredCount} of ${statusCount} shops answered`,
          }),
        ) +
        (visibleFailed.length > 0
          ? ' · ' +
            i18n._(msg({ id: 'search.providerSummaryFailed', message: `${failedNames} failed` }))
          : '');

  // ↓ / Enter in the query field lands on the grid's active card (its one tab stop), or
  // on the first mounted card when the active row is scrolled out of the window.
  const focusFirstResult = useCallback((): boolean => {
    const grid = pageRef.current?.querySelector<HTMLElement>('[data-testid="search-results-grid"]');
    if (grid === null || grid === undefined) return false;
    const target =
      grid.querySelector<HTMLElement>('[data-roving-index][tabindex="0"]') ??
      grid.querySelector<HTMLElement>('[data-roving-index]');
    if (target === null) return false;
    target.focus();
    return true;
  }, []);

  const setPageFilters = (next: SearchFilters) =>
    onViewStateChange({ ...viewState, filters: next });

  const sourceLabels = providerLabelMap(providers);

  return (
    <LibraryEntriesProvider entries={libraryEntries}>
      <PageContainer>
        <div className="flex items-start gap-6">
          <section
            ref={pageRef}
            aria-label={t({ id: 'search.title', message: 'Search' })}
            className="flex min-w-0 flex-1 flex-col gap-4"
          >
            <SearchHeading showCount={showCount} resultCount={data?.results.length ?? 0} />

            <SearchQueryRow
              query={viewState.query}
              hasQuery={hasQuery}
              onSaveSearch={onSaveSearch}
              onQueryChange={(query) => onViewStateChange({ ...viewState, query })}
              {...(wideFilters ? {} : { onOpenFilters: () => setFiltersOpen(true) })}
              activeFilterCount={activeFilterCount}
              onFocusFirstResult={focusFirstResult}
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
              wideFilters={wideFilters}
              {...(providerSummary === undefined ? {} : { providerSummary })}
              hasQuery={hasQuery}
              pendingStatuses={pendingStatuses}
              failedStatuses={visibleFailed}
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
              contentNoMatch={contentNoMatch}
            />

            {wideFilters ? null : (
              <FiltersSheet
                open={filtersOpen}
                onOpenChange={setFiltersOpen}
                providers={providers}
                filters={filters}
                explicitContent={explicitContent}
                hasQuery={hasQuery}
                resultCount={data?.results.length ?? 0}
                onChange={setPageFilters}
              />
            )}
          </section>
          <QuickLookHost
            onOpenManga={onOpenManga}
            onOpenChapter={onOpenChapter}
            sourceLabels={sourceLabels}
          />
        </div>
      </PageContainer>
    </LibraryEntriesProvider>
  );
}

function ProviderPending({ providerSummary }: { readonly providerSummary?: string | undefined }) {
  const { t } = useLingui();
  return (
    <output className="text-sm text-muted-foreground">
      <span>{t({ id: 'search.searchingProviders', message: 'Searching shops…' })}</span>
      {providerSummary !== undefined ? <span>{` ${providerSummary}`}</span> : null}
    </output>
  );
}

function failureMessageOf(status: SearchProviderStatus, fallback: string): string {
  return status.failure?.message ?? fallback;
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
  providerSummary,
  onRetryProvider,
  onCopyDetails,
  renderCheckConnection,
}: {
  failedStatuses: readonly SearchProviderStatus[];
  providerSummary?: string | undefined;
  onRetryProvider: ((providerId: string) => void) | undefined;
  onCopyDetails: ((text: string) => Promise<boolean>) | undefined;
  renderCheckConnection: ((providerId: string, providerName: string) => ReactNode) | undefined;
}) {
  const { t } = useLingui();
  const { status: copyStatus, copy } = useCopyDetails(onCopyDetails);
  const first = failedStatuses[0];
  const fallbackMessage = t({
    id: 'search.providerFailedFallback',
    message: 'Shop search failed.',
  });
  const providerErrorTitle = t({
    id: 'search.providerUnavailable',
    message: 'Shop search unavailable',
  });

  return (
    <output className="flex flex-wrap items-center gap-3 text-sm text-muted-foreground">
      <span className="min-w-0 break-words">
        {providerSummary !== undefined ? <span>{`${providerSummary}. `}</span> : null}
        {providerErrorTitle}.{' '}
        {first === undefined ? fallbackMessage : failureMessageOf(first, fallbackMessage)}
      </span>
      {failedStatuses.map((failedStatus) => {
        const label = failedStatus.label;
        return (
          <div key={failedStatus.providerId} className="flex items-center gap-2">
            {failedStatuses.length > 1 ? <span>{label}</span> : null}
            {onRetryProvider !== undefined ? (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => onRetryProvider(failedStatus.providerId)}
              >
                {failedStatuses.length > 1
                  ? t({ id: 'search.retryProvider', message: `Retry ${label}` })
                  : t({ id: 'state.error.retry', message: 'Retry' })}
              </Button>
            ) : null}
            {renderCheckConnection !== undefined
              ? renderCheckConnection(failedStatus.providerId, label)
              : null}
          </div>
        );
      })}
      {onCopyDetails !== undefined ? (
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => copy(copyDetailsOf(failedStatuses))}
        >
          {t({ id: 'discover.copyDetails', message: 'Copy details' })}
        </Button>
      ) : null}
      {copyStatus === 'copied' ? (
        <span>{t({ id: 'discover.copied', message: 'Copied' })}</span>
      ) : null}
      {copyStatus === 'failed' ? (
        <span>{t({ id: 'discover.copyFailed', message: 'Couldn’t copy' })}</span>
      ) : null}
    </output>
  );
}

/** The copy-outcome line of the provider-unavailable card. */
function CopyOutcome({ status }: { readonly status: 'idle' | 'copied' | 'failed' }) {
  const { t } = useLingui();
  if (status === 'copied')
    return <output>{t({ id: 'discover.copied', message: 'Copied' })}</output>;
  if (status === 'failed') {
    return <output>{t({ id: 'discover.copyFailed', message: 'Couldn’t copy' })}</output>;
  }
  return null;
}

/** Retry, Copy details and the check-connection slot for a single failed provider. */
function SoleFailureActions({
  soleFailure,
  details,
  copyStatus,
  onCopy,
  onRetryProvider,
  onCopyDetails,
  renderCheckConnection,
}: {
  readonly soleFailure: SearchProviderStatus | undefined;
  readonly details: string;
  readonly copyStatus: 'idle' | 'copied' | 'failed';
  readonly onCopy: (text: string) => void;
  readonly onRetryProvider: ((providerId: string) => void) | undefined;
  readonly onCopyDetails: ((text: string) => Promise<boolean>) | undefined;
  readonly renderCheckConnection:
    | ((providerId: string, providerName: string) => ReactNode)
    | undefined;
}) {
  const { t } = useLingui();
  return (
    <div className="flex flex-wrap items-center gap-2">
      {onRetryProvider !== undefined && soleFailure !== undefined ? (
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => onRetryProvider(soleFailure.providerId)}
        >
          {t({ id: 'state.error.retry', message: 'Retry' })}
        </Button>
      ) : null}
      {onCopyDetails !== undefined && details.length > 0 ? (
        <Button type="button" variant="outline" size="sm" onClick={() => onCopy(details)}>
          {t({ id: 'discover.copyDetails', message: 'Copy details' })}
        </Button>
      ) : null}
      {/* One failed provider keeps its check beside Retry, the way a Discover row does. */}
      {renderCheckConnection !== undefined && soleFailure !== undefined
        ? renderCheckConnection(soleFailure.providerId, soleFailure.label)
        : null}
      <CopyOutcome status={copyStatus} />
    </div>
  );
}

/** The per-provider Retry and check-connection rows below the multi-failure card. */
function MultiFailureActions({
  failedStatuses,
  soleFailure,
  onRetryProvider,
  renderCheckConnection,
}: {
  readonly failedStatuses: readonly SearchProviderStatus[];
  readonly soleFailure: SearchProviderStatus | undefined;
  readonly onRetryProvider: ((providerId: string) => void) | undefined;
  readonly renderCheckConnection:
    | ((providerId: string, providerName: string) => ReactNode)
    | undefined;
}) {
  const { t } = useLingui();
  return (
    <>
      {failedStatuses.length > 1 && onRetryProvider !== undefined ? (
        <div className="mt-2 flex flex-wrap justify-start gap-2">
          {failedStatuses.map((status_) => {
            const label = status_.label;
            return (
              <Button
                key={status_.providerId}
                type="button"
                variant="outline"
                size="sm"
                onClick={() => onRetryProvider(status_.providerId)}
              >
                {t({ id: 'search.retryProvider', message: `Retry ${label}` })}
              </Button>
            );
          })}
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
    </>
  );
}

function ProviderUnavailable({
  failedStatuses,
  providerSummary,
  onRetryProvider,
  onCopyDetails,
  renderCheckConnection,
}: {
  failedStatuses: readonly SearchProviderStatus[];
  providerSummary?: string | undefined;
  onRetryProvider: ((providerId: string) => void) | undefined;
  onCopyDetails: ((text: string) => Promise<boolean>) | undefined;
  renderCheckConnection: ((providerId: string, providerName: string) => ReactNode) | undefined;
}) {
  const { t } = useLingui();
  const soleFailure = failedStatuses.length === 1 ? failedStatuses[0] : undefined;
  const { status, copy } = useCopyDetails(onCopyDetails);
  const details = copyDetailsOf(failedStatuses);
  const fallbackMessage = t({
    id: 'search.providerFailedFallback',
    message: 'Shop search failed.',
  });

  return (
    <div role="alert">
      <ListRow tone="warning" padding="row" className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <AlertTriangle aria-hidden className="size-4 shrink-0 text-warning" />
        <div className="flex min-w-0 flex-1 basis-56 flex-col gap-0.5">
          <p className="type-label text-foreground">
            {t({ id: 'search.providerUnavailable', message: 'Shop search unavailable' })}
          </p>
          <p className="type-meta break-words text-muted-foreground">
            {providerSummary !== undefined ? <span>{`${providerSummary}. `}</span> : null}
            {soleFailure !== undefined
              ? failureMessageOf(soleFailure, fallbackMessage)
              : t({
                  id: 'search.providerUnavailableSummary',
                  message: plural(failedStatuses.length, {
                    one: 'Local results found no match and # shop failed.',
                    other: 'Local results found no match and # shops failed.',
                  }),
                })}
          </p>
        </div>
        <SoleFailureActions
          soleFailure={soleFailure}
          details={details}
          copyStatus={status}
          onCopy={copy}
          onRetryProvider={onRetryProvider}
          onCopyDetails={onCopyDetails}
          renderCheckConnection={renderCheckConnection}
        />
      </ListRow>
      <MultiFailureActions
        failedStatuses={failedStatuses}
        soleFailure={soleFailure}
        onRetryProvider={onRetryProvider}
        renderCheckConnection={renderCheckConnection}
      />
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
  const { t } = useLingui();
  return (
    <section
      aria-label={t({ id: 'search.recentSearches', message: 'Recent searches' })}
      className="flex flex-col gap-3"
    >
      <div className="flex items-center gap-2">
        <h2 className="type-label text-muted-foreground">
          {t({ id: 'search.recentSearches', message: 'Recent searches' })}
        </h2>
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
  providerSummary,
  onOpenManga,
  sourceLabels,
  onResultAction,
  libraryMangaIds,
}: {
  results: SearchPageData['results'];
  pendingStatuses: readonly SearchProviderStatus[];
  providerSummary?: string | undefined;
  onOpenManga: (mangaId: MangaId) => void;
  sourceLabels: Readonly<Record<string, string>>;
  onResultAction?: (manga: MangaIdentity, action: string) => void;
  libraryMangaIds?: ReadonlySet<MangaId>;
}) {
  // Render the pending status below the grid when results are already shown: inserting a row
  // above the grid shifts every card on each keystroke and jumps WebKit's scrollTop when scrolled
  // down at large text sizes (#897).
  return (
    <>
      <VirtualSearchGrid
        results={results}
        onOpenManga={onOpenManga}
        sourceLabels={sourceLabels}
        roving
        reveal
        {...(onResultAction === undefined ? {} : { onResultAction })}
        {...(libraryMangaIds === undefined ? {} : { libraryMangaIds })}
      />
      {pendingStatuses.length > 0 ? (
        <ProviderPending {...(providerSummary === undefined ? {} : { providerSummary })} />
      ) : null}
    </>
  );
}

interface QueryEmptyStateProps {
  readonly queryText: string;
  readonly narrowed: boolean;
  readonly recentSearches: SearchPageData['recentSearches'];
  readonly action: { readonly label: string; readonly onClick: () => void } | undefined;
  readonly viewState: SearchViewState;
  readonly onViewStateChange: (next: SearchViewState) => void;
}

/** No search matches: names the query, suggests a near recent term and offers outward paths. */
function QueryEmptyState({
  queryText,
  narrowed,
  recentSearches,
  action,
  viewState,
  onViewStateChange,
}: QueryEmptyStateProps) {
  const { t } = useLingui();
  const secondaryAction =
    queryText === ''
      ? undefined
      : {
          label: t({ id: 'search.clear', message: 'Clear search' }),
          onClick: () => onViewStateChange({ ...viewState, query: '' }),
        };
  const suggestionQuery = closestRecentQuery(queryText, recentSearches);
  const title =
    queryText === ''
      ? undefined
      : t({
          id: 'state.empty.noResults.queryTitle',
          comment: 'Empty search heading with the typed query.',
          message: `No matches for “${queryText}”`,
        });
  const description =
    queryText === ''
      ? undefined
      : viewState.filters?.status !== undefined
        ? t({
            id: 'state.empty.noResults.status',
            comment: 'Search found nothing with the chosen publication status. All is the chip.',
            message: 'Not every shop says whether a title is finished. Choose All to see the rest.',
          })
        : narrowed
          ? t({
              id: 'state.empty.noResults.widen',
              message: 'Check the spelling, or widen the search to every shop.',
            })
          : t({
              id: 'state.empty.noResults.spelling',
              message: 'Check the spelling, or try a different search.',
            });
  const suggestion =
    suggestionQuery === undefined ? undefined : (
      <div className="flex flex-wrap items-center justify-center gap-2">
        <span className="type-meta text-muted-foreground">
          {t({ id: 'search.didYouMean', message: 'Did you mean' })}
        </span>
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => onViewStateChange({ ...viewState, query: suggestionQuery })}
        >
          {suggestionQuery}
        </Button>
      </div>
    );
  return (
    <EmptyState
      type="no-results"
      {...(title === undefined ? {} : { title })}
      {...(description === undefined ? {} : { description })}
      {...(action === undefined ? {} : { action })}
      {...(secondaryAction === undefined ? {} : { secondaryAction })}
      {...(suggestion === undefined ? {} : { suggestion })}
    />
  );
}

function QueryResults({
  results,
  pendingStatuses,
  failedStatuses,
  providerSummary,
  emptyState,
  suppressEmptyState = false,
  onOpenManga,
  sourceLabels,
  onResultAction,
  libraryMangaIds,
}: {
  results: SearchPageData['results'];
  pendingStatuses: readonly SearchProviderStatus[];
  failedStatuses: readonly SearchProviderStatus[];
  providerSummary?: string | undefined;
  emptyState?: ReactNode | undefined;
  suppressEmptyState?: boolean;
  onOpenManga: (mangaId: MangaId) => void;
  sourceLabels: Readonly<Record<string, string>>;
  onResultAction?: (manga: MangaIdentity, action: string) => void;
  libraryMangaIds?: ReadonlySet<MangaId>;
}) {
  if (results.length > 0) {
    return (
      <ResultGrid
        results={results}
        pendingStatuses={pendingStatuses}
        {...(providerSummary === undefined ? {} : { providerSummary })}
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
    return <ProviderPending {...(providerSummary === undefined ? {} : { providerSummary })} />;
  }
  // The failure already shows above the filters; an empty state would contradict it.
  if (failedStatuses.length > 0) return null;
  // The typed content-selection/filter no-match notice replaces a silent empty result.
  if (suppressEmptyState) return null;
  return emptyState ?? <EmptyState type="no-results" />;
}

/** The settled search page states, chosen by the query, the cache and provider health. */
function SearchResults({
  hasQuery,
  results,
  recentSearches,
  pendingStatuses,
  failedStatuses,
  providerSummary,
  emptyState,
  suppressEmptyState = false,
  onViewStateChange,
  onOpenManga,
  onBrowseProviders,
  sourceLabels,
  onResultAction,
  libraryMangaIds,
}: {
  hasQuery: boolean;
  results: SearchPageData['results'];
  recentSearches: SearchPageData['recentSearches'];
  pendingStatuses: readonly SearchProviderStatus[];
  failedStatuses: readonly SearchProviderStatus[];
  providerSummary?: string | undefined;
  emptyState?: ReactNode | undefined;
  suppressEmptyState?: boolean;
  onViewStateChange: (next: SearchViewState) => void;
  onOpenManga: (mangaId: MangaId) => void;
  onBrowseProviders: (() => void) | undefined;
  sourceLabels: Readonly<Record<string, string>>;
  onResultAction?: (manga: MangaIdentity, action: string) => void;
  libraryMangaIds?: ReadonlySet<MangaId>;
}) {
  const { i18n } = useLingui();
  if (!hasQuery) {
    return recentSearches.length > 0 ? (
      <RecentSearches recentSearches={recentSearches} onViewStateChange={onViewStateChange} />
    ) : (
      <EmptyState
        type="search-prompt"
        {...(onBrowseProviders !== undefined
          ? {
              action: {
                label: i18n._(sourcesPlaceAction),
                onClick: onBrowseProviders,
              },
            }
          : {})}
      />
    );
  }

  return (
    <QueryResults
      results={results}
      pendingStatuses={pendingStatuses}
      failedStatuses={failedStatuses}
      {...(providerSummary === undefined ? {} : { providerSummary })}
      emptyState={emptyState}
      suppressEmptyState={suppressEmptyState}
      onOpenManga={onOpenManga}
      sourceLabels={sourceLabels}
      {...(onResultAction === undefined ? {} : { onResultAction })}
      {...(libraryMangaIds === undefined ? {} : { libraryMangaIds })}
    />
  );
}

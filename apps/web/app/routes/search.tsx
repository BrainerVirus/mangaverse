import { createFileRoute, useNavigate } from '@tanstack/react-router';
import { useQueries, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { useDeferredValue, useMemo, useRef, useState } from 'react';
import {
  classifySessionFailure,
  mergeSearchPageData,
  parseSearchFilters,
  recordSearchQuery,
  SearchPage,
  searchQueryKeys,
  useProviderAccount,
  useProviderSessionPrompt,
  type ProviderSessionFailure,
  type SearchFilters,
  type SearchPageProps,
  type SearchProviderResult,
  type SearchProviderStatus,
  type SearchViewState,
} from '@/features/search';
import { removeSavedSearch, upsertSavedSearch } from '@/data/search-repository';
import type { SavedSearchEntry } from '@/data/search-repository';
import type { LocalDataHandle } from '@/data/local-data-handle';
import {
  CloudflareDnsSuggestion,
  desktopDns,
  fetchAppSettings,
  settingsQueryKeys,
} from '@/features/settings';
import { CheckConnection } from '@/features/search/components/CheckConnection.js';
import {
  getDefaultAppSettings,
  type AppSettings,
  type DnsResolver,
  type MangaId,
  type MangaIdentity,
} from '@app/shared';
import { copyText } from '../lib/copy-details.js';
import { useDebouncedSearchQuery } from '../lib/search-query-debounce.js';
import { describeProviderFailure, type ProviderFailure } from '../lib/provider-failure.js';
import {
  parseSearchRouteSearch,
  searchRouteSearchFromViewState,
  searchViewStateFromRoute,
  type SearchRouteSearch,
} from '../lib/search-route-search.js';
import { getLocalDb } from '../lib/local-db.js';
import { searchSelectionScopesQueryOptions } from '../queries/provider-selection-query-options.js';
import type { ProviderQueryScopeEntry } from '../lib/provider-query-scope.js';
import {
  savedSearchesQueryOptions,
  searchPageQueryOptions,
  searchProviderQueryOptions,
  searchProvidersQueryOptions,
} from '../queries/search-query-options.js';
import { useCommunityNumbers } from '../queries/source-numbers.js';
import {
  refreshRecentSearches,
  refreshRecentSearchesAfterWrite,
} from '../queries/search-recents.js';
import type { SearchProviderInfo } from '../queries/provider-query-options.js';
import { useLocalDb, useLocalDbStatus, useLocalDbRetry } from '../providers/local-db-provider.js';
import { libraryCardIndexQueryOptions } from '../queries/library-query-options.js';
import { readerSessionState } from '../lib/navigation-history.js';
import { useOwnHistoryIndex } from '../lib/use-own-history-index.js';
import { useMangaCardActions } from '@/features/card-actions/use-manga-card-actions.js';
import type { LocalDbStatus } from '../providers/local-db-provider.js';

export const Route = createFileRoute('/search')({
  validateSearch: (search: Record<string, unknown>): SearchRouteSearch =>
    parseSearchRouteSearch(search),
  component: SearchRoute,
});

/**
 * A saved search can name a provider that was since disabled or removed. Once
 * the list has loaded it is authoritative, so the stale selection falls back to
 * All providers instead of silently querying nobody.
 */
function resolveProviderSelection(
  viewState: SearchViewState,
  providers: readonly SearchProviderInfo[],
  providersSettled: boolean,
): { readonly providerId: string | undefined; readonly viewState: SearchViewState } {
  const selectedProviderId = viewState.filters?.providerId;
  if (
    selectedProviderId === undefined ||
    !providersSettled ||
    providers.some((provider) => provider.providerId === selectedProviderId)
  ) {
    return { providerId: selectedProviderId, viewState };
  }
  return {
    providerId: undefined,
    viewState: { ...viewState, filters: { ...(viewState.filters ?? {}), providerId: undefined } },
  };
}

/**
 * While one term is refined (`ku` → `kur`), a provider's nearest cached titles
 * for that term stay up until the refined ones land, so the grid and its count
 * never drop to zero per keystroke. `useQueries` gives each new term a fresh
 * observer, so the previous result is read from the cache, not the observer. A
 * blank or unrelated term, another provider or another content gate never
 * inherits titles: that would show one search's results under another.
 */
function refinedProviderResults(
  queryClient: QueryClient,
  providerId: string,
  term: string,
  explicitContent: boolean,
  scopeKey: string,
): readonly MangaIdentity[] | undefined {
  if (term.length === 0) return undefined;
  let nearest: { readonly distance: number; readonly data: readonly MangaIdentity[] } | undefined;
  const cached = queryClient.getQueriesData<readonly MangaIdentity[]>({
    queryKey: [...searchQueryKeys.all, 'provider', providerId],
  });
  for (const [key, data] of cached) {
    const [, , , cachedTerm, cachedExplicit, cachedScope] = key;
    if (data === undefined || cachedExplicit !== explicitContent) continue;
    if (cachedScope !== scopeKey) continue;
    if (typeof cachedTerm !== 'string' || cachedTerm.length === 0) continue;
    if (!term.startsWith(cachedTerm) && !cachedTerm.startsWith(term)) continue;
    const distance = Math.abs(cachedTerm.length - term.length);
    if (nearest === undefined || distance < nearest.distance) nearest = { distance, data };
  }
  return nearest?.data;
}

/**
 * Runs the active providers' searches, keeps the previous term's cached titles
 * up while a refinement settles, and derives the per-provider status rows the
 * page renders. Kept out of the route component so its control flow stays flat.
 */
function useProviderSearch({
  db,
  providers,
  queryClient,
  deferredQuery,
  typedTerm,
  explicitContent,
  providerReady,
  scopes,
  searchLanguage,
}: {
  readonly db: LocalDataHandle | null;
  readonly providers: readonly SearchProviderInfo[];
  readonly queryClient: QueryClient;
  readonly deferredQuery: string;
  readonly typedTerm: string;
  readonly explicitContent: boolean;
  readonly providerReady: boolean;
  readonly scopes: ReadonlyMap<string, ProviderQueryScopeEntry>;
  readonly searchLanguage: string | undefined;
}) {
  const queries = useQueries({
    queries: providers.map((provider) => {
      const scope = scopes.get(provider.providerId);
      const scopeKey = scope?.scopeKey ?? `pending:${provider.providerId}`;
      return {
        ...searchProviderQueryOptions(
          db!,
          provider.providerId,
          deferredQuery,
          explicitContent,
          providerReady && scope !== undefined && !scope.noMatch,
          scopeKey,
          searchLanguage,
        ),
        placeholderData: () =>
          refinedProviderResults(
            queryClient,
            provider.providerId,
            deferredQuery.trim(),
            explicitContent,
            scopeKey,
          ),
      };
    }),
  });

  const results: SearchProviderResult[] = providers.flatMap((provider, index) => {
    const data = queries[index]?.data;
    return data === undefined ? [] : [{ providerId: provider.providerId, results: data }];
  });
  // The deferred term trails the box by a render. Until it catches up the
  // providers count as searching, so a typed term never flashes "No results"
  // from the blank term's empty page.
  const termSettling = typedTerm.length > 0 && typedTerm !== deferredQuery.trim();
  const statuses = providers.map((provider, index) => {
    const query = queries[index];
    return {
      providerId: provider.providerId,
      label: provider.label,
      // Titles this source already answered with stay as they are while they refresh, and
      // when that refresh fails: nothing about them is pending or broken for the reader.
      pending:
        termSettling ||
        (query?.isFetching === true && (query.data === undefined || query.isPlaceholderData)),
      ...(query?.isError === true && query.data === undefined
        ? { failure: describeProviderFailure(query.error, 'Provider search failed.') }
        : {}),
    };
  });
  return { queries, results, statuses };
}

/** The first typed session outcome across the active providers' searches. */
function firstProviderSessionFailure(
  queries: readonly { readonly error: unknown }[],
): ProviderSessionFailure | undefined {
  return queries
    .map((query) => classifySessionFailure(query.error))
    .find((session) => session !== undefined);
}

/** The searched providers, narrowed to the selected one once that selection settles. */
function selectActiveProviders(
  providers: readonly SearchProviderInfo[],
  activeProviderId: string | undefined,
): readonly SearchProviderInfo[] {
  if (activeProviderId === undefined) return providers;
  return providers.filter((provider) => provider.providerId === activeProviderId);
}

/** Records a typed term once per change, skipping a broken DB and unchanged terms. */
function recordSearchTerm({
  db,
  dbStatus,
  trimmed,
  queryClient,
  lastRecordedQuery,
  pendingSearchWrite,
}: {
  readonly db: LocalDataHandle | null;
  readonly dbStatus: LocalDbStatus;
  readonly trimmed: string;
  readonly queryClient: QueryClient;
  readonly lastRecordedQuery: { current: string };
  readonly pendingSearchWrite: { current: Promise<void> | null };
}): void {
  if (dbStatus === 'error' || trimmed === lastRecordedQuery.current) return;

  lastRecordedQuery.current = trimmed;
  // The first query can be typed before the DB finishes opening; record
  // against the session promise so that search still reaches history.
  const write = recordSearchQuery(db ?? getLocalDb(), trimmed).catch(() => undefined);
  pendingSearchWrite.current = write;
  void write.then(() => refreshRecentSearches(queryClient));
}

/** Stores a named replay of the current query and filters, replacing a same-name entry. */
async function saveSearchEntry({
  db,
  query,
  effectiveFilters,
  savedSearches,
  name,
  refresh,
}: {
  readonly db: LocalDataHandle | null;
  readonly query: string;
  readonly effectiveFilters: SearchFilters | undefined;
  readonly savedSearches: readonly SavedSearchEntry[];
  readonly name: string;
  readonly refresh: () => Promise<unknown>;
}): Promise<void> {
  const trimmedName = name.trim();
  const trimmedQuery = query.trim();
  if (db === null || trimmedName.length === 0 || trimmedQuery.length === 0) return;

  const duplicate = savedSearches.find(
    (entry) => entry.name.trim().toLowerCase() === trimmedName.toLowerCase(),
  );
  await upsertSavedSearch(db, {
    ...(duplicate !== undefined ? { id: duplicate.id } : {}),
    name: trimmedName,
    query: trimmedQuery,
    filter: { ...(effectiveFilters ?? {}) },
  });
  await refresh();
}

/** Deletes one stored replay and refreshes the saved-search list. */
async function deleteSearchEntry({
  db,
  id,
  refresh,
}: {
  readonly db: LocalDataHandle | null;
  readonly id: string;
  readonly refresh: () => Promise<unknown>;
}): Promise<void> {
  if (db === null) return;
  await removeSavedSearch(db, id);
  await refresh();
}

/** Surfaces the Cloudflare trial once a provider search failed for DNS reasons. */
function SearchDnsSuggestion({
  statuses,
  db,
  resolver,
  onRetryProvider,
}: {
  readonly statuses: readonly { providerId: string; failure?: ProviderFailure }[];
  readonly db: LocalDataHandle | null;
  readonly resolver: DnsResolver | undefined;
  readonly onRetryProvider: (providerId: string) => void;
}) {
  const failure = statuses.find(
    (status) => status.failure?.networkCause === 'dns' && status.failure.dnsHostname !== undefined,
  );
  const hostname = failure?.failure?.dnsHostname;
  if (failure === undefined || hostname === undefined) return null;
  return (
    <CloudflareDnsSuggestion
      key={`${failure.providerId}:${hostname}`}
      db={db}
      resolver={resolver}
      target={{ providerId: failure.providerId, hostname }}
      onRetry={() => onRetryProvider(failure.providerId)}
    />
  );
}

/**
 * The URL is the source of truth: it seeds the page on mount (Back, reload, a
 * shared link) and a fresh history entry re-seeds it. Replacing the URL while
 * typing keeps this same entry, so the page keeps its local input state.
 */
function SearchRoute() {
  const search = Route.useSearch();
  const historyIndex = useOwnHistoryIndex('/search');
  return (
    <SearchRouteContent key={historyIndex} initialViewState={searchViewStateFromRoute(search)} />
  );
}

interface SearchRouteViewProps extends Omit<
  SearchPageProps,
  | 'sessionPrompt'
  | 'libraryMangaIds'
  | 'libraryEntries'
  | 'onRetry'
  | 'renderCheckConnection'
  | 'dnsSuggestion'
  | 'onRetryProvider'
  | 'providerStatuses'
  | 'onCopyDetails'
> {
  readonly onRetryProvider: (providerId: string) => void;
  readonly providerStatuses: readonly SearchProviderStatus[];
  readonly sessionPrompt: ProviderSessionFailure | undefined;
  readonly libraryMangaIds: ReadonlySet<MangaId> | undefined;
  readonly libraryEntries: SearchPageProps['libraryEntries'];
  readonly dbStatus: LocalDbStatus;
  readonly onRetryDb: () => void;
  readonly dnsResolver: DnsResolver | undefined;
  readonly db: LocalDataHandle | null;
  readonly onOpenDnsSettings: () => void;
}

/** The search page with its conditional props resolved in one place. */
function SearchRouteView({
  sessionPrompt,
  libraryMangaIds,
  libraryEntries,
  dbStatus,
  onRetryDb,
  dnsResolver,
  db,
  onOpenDnsSettings,
  onRetryProvider,
  providerStatuses,
  ...pageProps
}: SearchRouteViewProps) {
  return (
    <SearchPage
      {...pageProps}
      {...(sessionPrompt === undefined ? {} : { sessionPrompt })}
      {...(libraryMangaIds === undefined ? {} : { libraryMangaIds })}
      {...(libraryEntries === undefined ? {} : { libraryEntries })}
      providerStatuses={providerStatuses}
      onRetryProvider={onRetryProvider}
      onCopyDetails={copyText}
      renderCheckConnection={(providerId, providerName) => (
        <CheckConnection
          providerId={providerId}
          providerName={providerName}
          dnsAvailable={desktopDns() !== undefined}
          onOpenDns={onOpenDnsSettings}
        />
      )}
      dnsSuggestion={
        <SearchDnsSuggestion
          statuses={providerStatuses}
          db={db}
          resolver={dnsResolver}
          onRetryProvider={onRetryProvider}
        />
      }
      {...(dbStatus === 'error' ? { onRetry: onRetryDb } : {})}
    />
  );
}

function appContentSelectionOf(
  settings: { readonly contentLanguages?: AppSettings['contentLanguages'] } | undefined,
): AppSettings['contentLanguages'] {
  return settings?.contentLanguages ?? getDefaultAppSettings().contentLanguages;
}

function useSearchLanguageScopes(input: {
  readonly db: LocalDataHandle | null;
  readonly dbReady: boolean;
  readonly providerEnabled: boolean;
  readonly activeProviders: readonly SearchProviderInfo[];
  readonly appContentSelection: AppSettings['contentLanguages'];
  readonly searchLanguage: string | undefined;
}): readonly ProviderQueryScopeEntry[] {
  const query = useQuery({
    ...searchSelectionScopesQueryOptions(
      input.db!,
      input.activeProviders.map((provider) => ({
        providerId: provider.providerId,
        label: provider.label,
      })),
      input.appContentSelection,
      input.searchLanguage,
    ),
    enabled: input.dbReady && input.providerEnabled && input.activeProviders.length > 0,
  });
  return query.data ?? [];
}

function SearchRouteContent({ initialViewState }: { readonly initialViewState: SearchViewState }) {
  const navigate = useNavigate({ from: '/search' });
  const queryClient = useQueryClient();
  const db = useLocalDb();
  const dbStatus = useLocalDbStatus();
  const retryDb = useLocalDbRetry();
  const [viewState, setViewState] = useState<SearchViewState>(initialViewState);
  const lastRecordedQuery = useRef('');
  const pendingSearchWrite = useRef<Promise<void> | null>(null);
  const dbReady = dbStatus === 'ready' && db !== null;

  // The account answers before any provider read starts: a gateway build with no
  // session can only be refused, and a late refusal would first paint the provider
  // filter and its rows before it is replaced by the sign-in prompt.
  const account = useProviderAccount(db, dbStatus === 'ready');
  const providerEnabled = account.providerEnabled;

  const appSettingsQuery = useQuery({
    queryKey: settingsQueryKeys.app(),
    queryFn: () => fetchAppSettings(db!),
    enabled: dbReady,
  });

  const explicitContent = appSettingsQuery.data?.settings.explicitContent ?? false;
  // Default to surfacing failures until the stored preference loads.
  const showProviderErrors = appSettingsQuery.data?.settings.showProviderErrors ?? true;
  const appContentSelection = appContentSelectionOf(appSettingsQuery.data?.settings);
  // The input stays immediate. Local reads follow the deferred value, and
  // provider calls follow a trailing debounce so a burst of keystrokes issues
  // one query for the settled term instead of one per deferred value.
  const deferredQuery = useDeferredValue(viewState.query);
  const { committedQuery, scheduleQuery, flushQuery } = useDebouncedSearchQuery(
    initialViewState.query,
  );
  const providerReady = dbReady && appSettingsQuery.isSuccess && providerEnabled;

  const providersQuery = useQuery({
    ...searchProvidersQueryOptions(db!),
    enabled: dbReady && providerEnabled,
  });
  // `enabled` stops the fetch; a cached descriptor list from before the session
  // resolved must not paint the provider filter either.
  const providers = providerEnabled ? (providersQuery.data ?? []) : [];
  const { providerId: activeProviderId, viewState: effectiveViewState } = resolveProviderSelection(
    viewState,
    providers,
    providersQuery.isSuccess,
  );
  const deferredViewState = { ...effectiveViewState, query: deferredQuery };
  const activeProviders = selectActiveProviders(providers, activeProviderId);
  const searchLanguage = deferredViewState.filters?.language;
  const languageScopes = useSearchLanguageScopes({
    db,
    dbReady,
    providerEnabled,
    activeProviders,
    appContentSelection,
    searchLanguage,
  });
  const scopesByProvider = new Map(languageScopes.map((scope) => [scope.providerId, scope]));

  const localQuery = useQuery({
    ...searchPageQueryOptions(db!, deferredViewState, explicitContent),
    enabled: dbReady,
  });

  const {
    queries: providerQueries,
    results: providerResults,
    statuses: providerStatuses,
  } = useProviderSearch({
    db,
    providers: activeProviders,
    queryClient,
    deferredQuery: committedQuery,
    typedTerm: viewState.query.trim(),
    explicitContent,
    providerReady,
    scopes: scopesByProvider,
    searchLanguage,
  });

  // A typed session outcome turns the refusal into one sign-in prompt; a read in
  // flight holds the prompt instead of dropping back to content for a frame.
  const typedSessionFailure = firstProviderSessionFailure(providerQueries);
  const providerFetching = providerQueries.some((query) => query.isFetching);
  const sessionPrompt = useProviderSessionPrompt(
    'search',
    account,
    typedSessionFailure,
    providerFetching,
  );

  const savedSearchesQuery = useQuery({
    ...savedSearchesQueryOptions(db!),
    enabled: dbReady,
  });
  const savedSearches = savedSearchesQuery.data ?? [];
  const libraryIndexQuery = useQuery({
    ...libraryCardIndexQueryOptions(db!),
    enabled: dbReady,
  });
  const libraryEntries = libraryIndexQuery.data?.entriesByManga;
  const libraryMangaIds = useMemo(
    () => (libraryEntries === undefined ? undefined : new Set(libraryEntries.keys())),
    [libraryEntries],
  );
  const cardActions = useMangaCardActions({
    db,
    queryClient,
    categories: libraryIndexQuery.data?.categories ?? [],
  });

  const data = mergeSearchPageData(localQuery.data, providerResults, {
    filters: deferredViewState.filters,
    explicitContent,
  });
  useCommunityNumbers(db, providerFetching ? undefined : data?.results, dbReady);

  const handleViewStateChange = (
    next: SearchViewState,
    options: { readonly immediateQuery?: boolean } = {},
  ) => {
    setViewState(next);
    // Replace keeps one history entry, so Back from a title reopens these
    // results; `resetScroll: false` keeps typing from jumping the list.
    if (options.immediateQuery === true) {
      flushQuery(next.query);
    } else {
      scheduleQuery(next.query);
    }
    void navigate({
      search: searchRouteSearchFromViewState(next),
      replace: true,
      resetScroll: false,
    });

    const trimmed = next.query.trim();
    if (trimmed.length === 0) {
      // Clearing the box shows recent searches. Wait for the last history write
      // before refreshing so the blank-query read cannot precede it.
      const pending = pendingSearchWrite.current;
      pendingSearchWrite.current = null;
      void refreshRecentSearchesAfterWrite(queryClient, pending);
      return;
    }
    recordSearchTerm({
      db,
      dbStatus,
      trimmed,
      queryClient,
      lastRecordedQuery,
      pendingSearchWrite,
    });
  };

  const handleRetryProvider = (providerId: string) => {
    const index = activeProviders.findIndex((provider) => provider.providerId === providerId);
    void (index >= 0 ? providerQueries[index]?.refetch() : undefined);
  };

  const refreshSavedSearches = () =>
    queryClient.invalidateQueries({ queryKey: searchQueryKeys.savedSearches() });

  const handleSaveSearch = (name: string) =>
    saveSearchEntry({
      db,
      query: viewState.query,
      effectiveFilters: effectiveViewState.filters,
      savedSearches,
      name,
      refresh: refreshSavedSearches,
    });

  const handleDeleteSavedSearch = (id: string) =>
    deleteSearchEntry({ db, id, refresh: refreshSavedSearches });

  const handleApplySavedSearch = (entry: SavedSearchEntry) => {
    handleViewStateChange(
      {
        query: entry.query,
        filters: parseSearchFilters(entry.filter),
      },
      { immediateQuery: true },
    );
  };

  return (
    <>
      <SearchRouteView
        data={data}
        isLoading={dbStatus === 'loading' || localQuery.isLoading || account.pending}
        isError={dbStatus === 'error' || localQuery.isError}
        providers={providers}
        providerStatuses={providerStatuses}
        savedSearches={savedSearches}
        showProviderErrors={showProviderErrors}
        explicitContent={explicitContent}
        languageScopes={languageScopes.map((scope) => ({
          providerId: scope.providerId,
          label: scope.label,
          available: scope.available,
          noMatch: scope.noMatch,
          source: scope.resolution.source,
        }))}
        sessionPrompt={sessionPrompt}
        sessionPending={account.pending}
        libraryMangaIds={libraryMangaIds}
        libraryEntries={libraryEntries}
        dbStatus={dbStatus}
        onRetryDb={retryDb}
        dnsResolver={appSettingsQuery.data?.settings.dnsResolver}
        db={db}
        onOpenDnsSettings={() => void navigate({ to: '/settings/app' })}
        onSignIn={() => void navigate({ to: '/', search: { signIn: true } })}
        onRetryProvider={handleRetryProvider}
        onSaveSearch={(name) => void handleSaveSearch(name)}
        onApplySavedSearch={handleApplySavedSearch}
        onDeleteSavedSearch={(id) => void handleDeleteSavedSearch(id)}
        viewState={effectiveViewState}
        onViewStateChange={handleViewStateChange}
        onOpenManga={(mangaId) => navigate({ to: '/manga/$id', params: { id: mangaId } })}
        onOpenChapter={(chapterId) =>
          void navigate({
            to: '/reader/$chapterId',
            params: { chapterId },
            state: (previous) => ({ ...previous, ...readerSessionState }),
          })
        }
        onResultAction={(manga, action) =>
          cardActions.runAction(manga, action, libraryEntries?.get(manga.id))
        }
        onBrowseProviders={() => void navigate({ to: '/extensions' })}
      />
      {cardActions.dialogs}
    </>
  );
}

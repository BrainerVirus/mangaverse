import { useConnectivity } from '../lib/use-connectivity.js';
import { createLazyFileRoute, useNavigate, useRouter } from '@tanstack/react-router';
import { useInfiniteQuery, useQueries, useQuery, useQueryClient } from '@tanstack/react-query';
import { msg } from '@lingui/core/macro';
import { useLingui } from '@lingui/react/macro';
import type { I18n } from '@lingui/core';
import { useCallback, useMemo } from 'react';
import { copyText } from '../lib/copy-details.js';
import { describeProviderFailure } from '../lib/provider-failure.js';
import type { LocalDataHandle } from '@/data/local-data-handle';
import { libraryCardIndexQueryOptions } from '../queries/library-query-options.js';
import { useMangaCardActions } from '@/features/card-actions/use-manga-card-actions.js';
import type { DnsResolver, MangaIdentity } from '@app/shared';
import { CloudflareDnsSuggestion, desktopDns } from '@/features/settings';
import { CheckConnection } from '@/features/search/components/CheckConnection.js';
import {
  DiscoverPage,
  classifySessionFailure,
  discoverQueryKeys,
  useProviderAccount,
  useProviderSessionPrompt,
  type DiscoverExpandedSectionState,
  type DiscoverPageData,
  type DiscoverPageFailure,
  type DiscoverSection,
  type DiscoverSectionFailure,
  type ProviderSessionFailure,
} from '@/features/search';
import { DISCOVER_PREVIEW_SIZE } from '@/features/search/discover-sizes';
import {
  useLocalDb,
  useLocalDbError,
  useLocalDbRetry,
  useLocalDbStatus,
} from '../providers/local-db-provider.js';
import type { LocalDbStatus } from '../providers/local-db-provider.js';
import {
  fetchProviderSectionPage,
  getSectionTitle,
  PROVIDER_SECTION_PAGE_SIZE,
} from '../queries/provider-discover.js';
import {
  discoverPreviewQueryOptions,
  discoverProvidersQueryOptions,
  discoverSettingsQueryOptions,
} from '../queries/discover-query-options.js';
import type { DiscoverProviderDescriptor } from '../queries/provider-discover.js';
import { getProviderBinding } from '../lib/provider-registry.js';
import { goBackIfMarked, readerSessionState } from '../lib/navigation-history.js';
import { LocaleScope } from '@/i18n/LocaleScope';

type ExpandedSection = { providerId: string; sectionId: string };

type ExpandedSectionMeta = {
  binding: NonNullable<ReturnType<typeof getProviderBinding>>;
  title: string;
  sectionId: string;
};

export const Route = createLazyFileRoute('/discover')({
  component: DiscoverRoute,
});

function DiscoverRoute() {
  return (
    <LocaleScope>
      <LocalizedDiscoverRoute />
    </LocaleScope>
  );
}

function toExpandedSection(
  provider: string | undefined,
  section: string | undefined,
): ExpandedSection | null {
  if (provider === undefined || section === undefined) {
    return null;
  }
  return { providerId: provider, sectionId: section };
}

/**
 * The provider package declares the section title, so a deep link or a history
 * navigation renders its header before any preview resolves.
 */
function resolveExpandedSectionMeta(
  expandedSection: ExpandedSection | null,
): ExpandedSectionMeta | null {
  if (expandedSection === null) {
    return null;
  }

  const binding = getProviderBinding(expandedSection.providerId);
  if (binding === null) {
    return null;
  }

  const title = getSectionTitle(binding, expandedSection.sectionId);
  return title === null ? null : { binding, title, sectionId: expandedSection.sectionId };
}

/** Reads the remaining rate-limit horizon out of the normalized failure chain. */
function retryAfterMsOf(error: unknown): number | undefined {
  let current: unknown = error;
  for (let depth = 0; depth < 5 && typeof current === 'object' && current !== null; depth += 1) {
    const details = (current as { readonly details?: unknown }).details;
    if (typeof details === 'object' && details !== null) {
      const value = (details as { readonly retryAfterMs?: unknown }).retryAfterMs;
      if (typeof value === 'number' && Number.isFinite(value) && value > 0) return value;
    }
    current = (current as { readonly cause?: unknown }).cause;
  }
  return undefined;
}

/**
 * A rate-limited source gets its real horizon in the copy; everything else uses
 * the shared classifier, so offline, database and provider failures never share
 * one static sentence.
 */
function describeSectionFailure(
  error: unknown,
  providerName: string,
  i18n: I18n,
): DiscoverSectionFailure {
  const failure = describeProviderFailure(error);
  const retryAfterMs = failure.retryAfterMs ?? retryAfterMsOf(error);
  const seconds = Math.ceil((retryAfterMs ?? 0) / 1000);
  // A gateway quota or upstream park already has source-aware copy with the
  // horizon; only a plain provider 429 is described with the provider's name.
  const gatewayManaged =
    failure.rateLimit?.source === 'gateway_quota' ||
    failure.rateLimit?.source === 'upstream_mangadex';
  const message =
    failure.kind === 'rate-limited' && retryAfterMs !== undefined && !gatewayManaged
      ? i18n._(
          msg({
            id: 'discover.rateLimited',
            comment: 'Provider name, then the remaining rate-limit wait in seconds.',
            message: `${providerName} is limiting requests. Try again in ${seconds}s.`,
          }),
        )
      : failure.message;
  return {
    kind: failure.kind,
    message,
    details: failure.details,
    ...(failure.networkCause !== undefined ? { networkCause: failure.networkCause } : {}),
    ...(failure.dnsHostname !== undefined ? { dnsHostname: failure.dnsHostname } : {}),
    ...(retryAfterMs !== undefined ? { retryAfterMs } : {}),
  };
}

function describePageFailure(error: unknown, i18n: I18n): DiscoverPageFailure {
  const failure = describeProviderFailure(error);
  if (failure.kind === 'database') {
    return {
      kind: 'database',
      title: i18n._(msg({ id: 'discover.libraryFailed', message: 'Could not open your library' })),
      message: failure.message,
    };
  }
  if (failure.kind === 'offline') {
    return {
      kind: 'provider',
      title: i18n._(msg({ id: 'discover.offline', message: "You're offline" })),
      message: failure.message,
      details: failure.details,
    };
  }
  return {
    kind: 'provider',
    title: i18n._(msg({ id: 'discover.loadFailed', message: 'Could not load discover feed' })),
    message: failure.message,
    details: failure.details,
  };
}

/** The drill-down query only runs for the active tab's own expanded section. */
function canLoadExpandedSection(
  providerEnabled: boolean,
  dbStatus: LocalDbStatus,
  db: LocalDataHandle | null,
  meta: ExpandedSectionMeta | null,
  expandedSection: ExpandedSection | null,
  activeProviderId: string | null,
): boolean {
  return (
    providerEnabled &&
    dbStatus === 'ready' &&
    db !== null &&
    meta !== null &&
    expandedSection !== null &&
    expandedSection.providerId === activeProviderId
  );
}

function expandedSectionQueryKey(
  expandedSection: ExpandedSection | null,
  explicitContent: boolean,
  selectionScopeKey: string,
) {
  return expandedSection !== null
    ? discoverQueryKeys.section(
        expandedSection.providerId,
        expandedSection.sectionId,
        explicitContent,
        selectionScopeKey,
      )
    : (['discover', 'section', 'idle', explicitContent] as const);
}

/** Owns the expanded-section drill-down: its header, its paged query and load-more. */
function useExpandedSection(
  db: LocalDataHandle | null,
  dbStatus: LocalDbStatus,
  expandedSection: ExpandedSection | null,
  meta: ExpandedSectionMeta | null,
  activeProviderId: string | null,
  providerEnabled: boolean,
  providerName: string,
  explicitContent: boolean,
  selectionScopeKey: string,
) {
  const { i18n } = useLingui();
  const query = useInfiniteQuery({
    queryKey: expandedSectionQueryKey(expandedSection, explicitContent, selectionScopeKey),
    queryFn: ({ pageParam, signal }) =>
      fetchProviderSectionPage(
        db!,
        meta!.binding,
        meta!.sectionId,
        pageParam,
        PROVIDER_SECTION_PAGE_SIZE,
        signal,
        explicitContent,
      ),
    initialPageParam: 0,
    getNextPageParam: (lastPage) =>
      lastPage.hasMore ? lastPage.offset + PROVIDER_SECTION_PAGE_SIZE : undefined,
    meta: { feedback: { surface: 'inline' }, providerNetwork: true },
    // Interactive: never queue a second request behind a parked gate or timeout.
    retry: false,
    enabled: canLoadExpandedSection(
      providerEnabled,
      dbStatus,
      db,
      meta,
      expandedSection,
      activeProviderId,
    ),
  });

  const results = useMemo(
    () => query.data?.pages.flatMap((page) => page.results) ?? [],
    [query.data?.pages],
  );

  const error =
    query.isError && results.length === 0
      ? describeSectionFailure(query.error, providerName, i18n)
      : undefined;

  const nextPageError = query.isFetchNextPageError
    ? describeSectionFailure(query.error, providerName, i18n)
    : undefined;

  // A failed next page retries only that page; a failed first page starts over.
  const retry = useCallback(() => {
    if ((query.data?.pages.length ?? 0) > 0) {
      void query.fetchNextPage();
      return;
    }
    void query.refetch();
  }, [query]);

  const loadMore = useCallback(() => {
    if (query.hasNextPage && !query.isFetchingNextPage && !query.isFetchNextPageError) {
      void query.fetchNextPage();
    }
  }, [query]);

  const state: DiscoverExpandedSectionState | undefined =
    meta === null
      ? undefined
      : {
          title: meta.title,
          results,
          isLoading: query.isLoading,
          isFetchingNextPage: query.isFetchingNextPage,
          hasNextPage: query.hasNextPage ?? false,
          ...(error !== undefined ? { error } : {}),
          ...(nextPageError !== undefined ? { nextPageError } : {}),
        };

  const sessionFailure =
    query.isError || query.isFetchNextPageError ? classifySessionFailure(query.error) : undefined;

  return { expandedSection, state, retry, loadMore, sessionFailure };
}

/** Only a ready, settled, error-free feed with nothing to show offers "Browse providers". */
function shouldShowProviderHint(
  dbStatus: LocalDbStatus,
  providersLoading: boolean,
  failure: DiscoverPageFailure | undefined,
  settingsFailure: DiscoverPageFailure | undefined,
  providerCount: number,
): boolean {
  return (
    dbStatus === 'ready' &&
    !providersLoading &&
    failure === undefined &&
    settingsFailure === undefined &&
    providerCount === 0
  );
}

// The cursor belongs to the cached preview, not to the mounted route. A fresh first
// page resets it, and overlapping provider pages still advance by the requested limit.
type CachedPreview = DiscoverSection & { readonly nextOffset?: number };

function uniqueTitles(results: readonly MangaIdentity[]) {
  const seen = new Set<string>();
  return results.filter(({ id }) => {
    if (seen.has(id)) return false;
    seen.add(id);
    return true;
  });
}

type RailSectionLoadState = { readonly isFetching: boolean; readonly error: unknown };

type DiscoverSectionQuery = {
  readonly isPending: boolean;
  readonly isError: boolean;
  readonly error: unknown;
  readonly data:
    | { readonly results: readonly MangaIdentity[]; readonly hasMore?: boolean }
    | undefined;
};

/** Joins the descriptor list and each preview query into the page's data shape. */
function buildDiscoverData(
  providers: readonly DiscoverProviderDescriptor[] | undefined,
  activeProviderId: string | null,
  sectionQueries: readonly DiscoverSectionQuery[],
  i18n: I18n,
  railSections: readonly RailSectionLoadState[],
): DiscoverPageData | undefined {
  if (providers === undefined) return undefined;
  return {
    providers: providers.map((provider) => {
      if (provider.providerId !== activeProviderId) {
        return {
          providerId: provider.providerId,
          providerName: provider.providerName,
          sections: provider.sections.map((section) => ({ ...section, results: [] })),
        };
      }
      return {
        providerId: provider.providerId,
        providerName: provider.providerName,
        sections: provider.sections.map((section, index) =>
          toDiscoverSection(
            provider.providerName,
            section,
            sectionQueries[index],
            i18n,
            railSections[index],
          ),
        ),
      };
    }),
  };
}

function toDiscoverSection(
  providerName: string,
  section: DiscoverProviderDescriptor['sections'][number],
  query: DiscoverSectionQuery | undefined,
  i18n: I18n,
  rail: RailSectionLoadState | undefined,
): DiscoverPageData['providers'][number]['sections'][number] {
  if (query === undefined || query.isPending) {
    return { ...section, results: [], status: 'loading' };
  }
  if (query.isError) {
    return {
      ...section,
      results: [],
      status: 'error',
      error: describeSectionFailure(query.error, providerName, i18n),
    };
  }
  const results = uniqueTitles(query.data?.results ?? []);
  return {
    ...section,
    results,
    status: results.length > 0 ? 'ok' : 'empty',
    hasMore: query.data?.hasMore === true,
    ...(rail?.isFetching ? { isFetchingNextPage: true } : {}),
    ...(rail?.error != null && !rail.isFetching
      ? { nextPageError: describeSectionFailure(rail.error, providerName, i18n) }
      : {}),
  };
}

function resolveDiscoverFailure(
  dbStatus: LocalDbStatus,
  dbError: string | null,
  providersError: unknown,
  i18n: I18n,
): DiscoverPageFailure | undefined {
  if (dbStatus === 'error') {
    return {
      kind: 'database',
      title: i18n._(msg({ id: 'discover.libraryFailed', message: 'Could not open your library' })),
      message:
        dbError ??
        i18n._(
          msg({
            id: 'discover.libraryFailedMessage',
            message: 'The local library could not be opened. Try again.',
          }),
        ),
    };
  }
  if (providersError !== undefined) return describePageFailure(providersError, i18n);
  return undefined;
}

function resolveSettingsFailure(isError: boolean, i18n: I18n): DiscoverPageFailure | undefined {
  if (!isError) return undefined;
  return {
    kind: 'settings',
    title: i18n._(msg({ id: 'discover.settingsFailed', message: 'Settings could not be read' })),
    message: i18n._(
      msg({
        id: 'discover.settingsFailedMessage',
        message:
          'Discover is showing safe content only. Try again to load your content preferences.',
      }),
    ),
  };
}

type DiscoverDnsTarget = {
  readonly providerId: string;
  readonly hostname: string;
} & ({ readonly retry: 'expanded' } | { readonly retry: 'section'; readonly sectionId: string });

/** The failed section (or expanded section) whose DNS failure can suggest Cloudflare. */
function selectDiscoverDnsTarget(
  providers: DiscoverPageData['providers'] | undefined,
  activeProviderId: string | null,
  expanded: DiscoverExpandedSectionState | undefined,
): DiscoverDnsTarget | undefined {
  if (activeProviderId === null) return undefined;
  if (expanded !== undefined) {
    const failure = expanded.error ?? expanded.nextPageError;
    if (failure?.networkCause !== 'dns' || failure.dnsHostname === undefined) return undefined;
    return { providerId: activeProviderId, hostname: failure.dnsHostname, retry: 'expanded' };
  }
  const preview = providers
    ?.find((provider) => provider.providerId === activeProviderId)
    ?.sections.find(
      (section) => section.error?.networkCause === 'dns' && section.error.dnsHostname !== undefined,
    );
  const hostname = preview?.error?.dnsHostname;
  if (preview === undefined || hostname === undefined) return undefined;
  return { providerId: activeProviderId, hostname, retry: 'section', sectionId: preview.id };
}

/** Surfaces the Cloudflare trial once a provider section failed for DNS reasons. */
function DiscoverDnsSuggestion({
  providers,
  activeProviderId,
  expanded,
  db,
  resolver,
  onRetrySection,
  onRetryExpanded,
}: {
  readonly providers: DiscoverPageData['providers'] | undefined;
  readonly activeProviderId: string | null;
  readonly expanded: DiscoverExpandedSectionState | undefined;
  readonly db: LocalDataHandle | null;
  readonly resolver: DnsResolver | undefined;
  readonly onRetrySection: (sectionId: string) => void;
  readonly onRetryExpanded: () => void;
}) {
  const target = selectDiscoverDnsTarget(providers, activeProviderId, expanded);
  if (target === undefined) return null;
  return (
    <CloudflareDnsSuggestion
      key={`${target.providerId}:${target.hostname}`}
      db={db}
      resolver={resolver}
      target={{ providerId: target.providerId, hostname: target.hostname }}
      onRetry={
        target.retry === 'expanded' ? onRetryExpanded : () => onRetrySection(target.sectionId)
      }
    />
  );
}

/** The first typed session outcome across the feed, its previews and the drill-down. */
function deriveDiscoverSessionFailure(
  providersError: unknown,
  sectionQueries: readonly DiscoverSectionQuery[],
  expandedSessionFailure: ProviderSessionFailure | undefined,
): ProviderSessionFailure | undefined {
  return (
    classifySessionFailure(providersError) ??
    sectionQueries
      .map((query) => classifySessionFailure(query.error))
      .find((session) => session !== undefined) ??
    expandedSessionFailure
  );
}

/** Retries one preview by its section id, so a failed section never refetches the rest. */
function createDiscoverSectionRetry(
  activeSections: DiscoverProviderDescriptor['sections'],
  sectionQueries: readonly { readonly refetch: () => unknown }[],
): (sectionId: string) => void {
  return (sectionId) => {
    const index = activeSections.findIndex((section) => section.id === sectionId);
    if (index >= 0) void sectionQueries[index]?.refetch();
  };
}

/**
 * The account gate settles before any provider read starts, and cached descriptors
 * are ignored while it is unresolved: `enabled` only stops the fetch, and the tab
 * strip must not come from a previous visit's cache.
 */
function useDiscoverSources(
  db: LocalDataHandle | null,
  dbStatus: LocalDbStatus,
  providerEnabled: boolean,
) {
  const dbReady = dbStatus === 'ready' && db !== null;
  const appSettingsQuery = useQuery({
    ...discoverSettingsQueryOptions(db!),
    enabled: dbReady,
  });

  // A failed settings read must not disable Discover: show safe content and an
  // inline Retry instead of looking like "no providers".
  const explicitContent = appSettingsQuery.data?.settings.explicitContent ?? false;

  const providersQuery = useQuery({
    ...discoverProvidersQueryOptions(db!),
    enabled: dbReady && providerEnabled,
  });

  const providers = providerEnabled ? (providersQuery.data ?? []) : [];
  const providersError = providersQuery.isError ? providersQuery.error : undefined;

  return { dbReady, appSettingsQuery, explicitContent, providersQuery, providers, providersError };
}

/** Resolves the URL's provider, its section previews and the joined page data. */
function useDiscoverActiveProvider(
  db: LocalDataHandle | null,
  dbReady: boolean,
  providerEnabled: boolean,
  providers: readonly DiscoverProviderDescriptor[],
  providersData: readonly DiscoverProviderDescriptor[] | undefined,
  searchProvider: string | undefined,
  explicitContent: boolean,
  isExpandedView: boolean,
) {
  // The URL is the source of truth. A stale or unknown provider falls back to
  // the first tab, so history navigation can never desync tab and panel.
  const { t, i18n } = useLingui();
  const activeProvider =
    providers.find((provider) => provider.providerId === searchProvider) ?? providers[0];
  const activeProviderId = activeProvider?.providerId ?? null;
  const activeSections = activeProvider?.sections ?? [];
  const activeProviderName =
    activeProvider?.providerName ?? t({ id: 'discover.thisProvider', message: 'This provider' });

  const selectionScopeKey = activeProvider?.selectionScopeKey ?? 'unresolved';
  const previews = activeSections.map((section) => ({
    ...discoverPreviewQueryOptions(
      db!,
      activeProviderId ?? '',
      section.id,
      explicitContent,
      selectionScopeKey,
    ),
    // An expanded-section deep link renders only the paged grid; hidden preview
    // queries for every rail must not fire while the expanded view is active.
    enabled: dbReady && activeProviderId !== null && providerEnabled && !isExpandedView,
  }));
  const sectionQueries = useQueries({ queries: previews });
  const queryClient = useQueryClient();
  // Observe one disabled continuation per rail. Scroll and Retry explicitly fetch it;
  // Query coalesces rapid scroll events and cancels when the provider changes.
  const continuations = useQueries({
    queries: previews.map(({ queryKey, meta }, index) => {
      const preview: CachedPreview | undefined = sectionQueries[index]?.data;
      const offset = preview?.nextOffset ?? DISCOVER_PREVIEW_SIZE;
      return {
        queryKey: [...queryKey, 'rail', offset],
        enabled: false,
        retry: false,
        meta: meta ?? { feedback: { surface: 'inline' }, providerNetwork: true },
        queryFn: ({ signal }: { signal: AbortSignal }) =>
          fetchProviderSectionPage(
            db!,
            getProviderBinding(activeProviderId!)!,
            activeSections[index]!.id,
            offset,
            DISCOVER_PREVIEW_SIZE,
            signal,
            explicitContent,
          ),
      };
    }),
  });
  const loadMoreRailSection = (sectionId: string) => {
    const index = activeSections.findIndex((section) => section.id === sectionId);
    const options = previews[index];
    const continuation = continuations[index];
    const preview = sectionQueries[index]?.data;
    if (!options?.enabled || !continuation || !preview?.hasMore) return;
    if (queryClient.getQueryData(options.queryKey) !== preview) return;
    void continuation.refetch({ cancelRefetch: false }).then(({ data: page, isSuccess }) => {
      if (!isSuccess) return;
      queryClient.setQueryData<CachedPreview>(options.queryKey, (current) => {
        if (current !== preview) return undefined;
        const results = uniqueTitles([...current.results, ...page.results]);
        return {
          ...current,
          results,
          hasMore: page.hasMore && results.length > uniqueTitles(current.results).length,
          nextOffset: page.offset + DISCOVER_PREVIEW_SIZE,
        };
      });
    });
  };

  const data = providerEnabled
    ? buildDiscoverData(providersData, activeProviderId, sectionQueries, i18n, continuations)
    : undefined;

  return {
    activeProviderId,
    activeSections,
    activeProviderName,
    stageSelectionScopeKey: selectionScopeKey,
    sectionQueries,
    loadMoreRailSection,
    data,
  };
}

/** Every source Discover reads, so the route only wires its surfaces. */
function useDiscoverFeed(
  db: LocalDataHandle | null,
  dbStatus: LocalDbStatus,
  searchProvider: string | undefined,
  searchSection: string | undefined,
) {
  const account = useProviderAccount(db, dbStatus === 'ready');
  const providerEnabled = account.providerEnabled;
  const sources = useDiscoverSources(db, dbStatus, providerEnabled);
  const {
    activeProviderId,
    activeSections,
    activeProviderName,
    stageSelectionScopeKey,
    sectionQueries,
    loadMoreRailSection,
    data,
  } = useDiscoverActiveProvider(
    db,
    sources.dbReady,
    providerEnabled,
    sources.providers,
    sources.providersQuery.data,
    searchProvider,
    sources.explicitContent,
    searchSection !== undefined,
  );

  const expandedSection = useMemo(
    () => toExpandedSection(searchProvider, searchSection),
    [searchProvider, searchSection],
  );
  const expandedSectionMeta = useMemo(
    () => resolveExpandedSectionMeta(expandedSection),
    [expandedSection],
  );

  const expanded = useExpandedSection(
    db,
    dbStatus,
    expandedSection,
    expandedSectionMeta,
    activeProviderId,
    providerEnabled,
    activeProviderName,
    sources.explicitContent,
    stageSelectionScopeKey,
  );

  return {
    ...sources,
    account,
    providerEnabled,
    activeProviderId,
    activeSections,
    activeProviderName,
    sectionQueries,
    loadMoreRailSection,
    data,
    expandedSection,
    expanded,
  };
}

/** Any provider surface still in flight, so the sign-in prompt waits for it. */
function isDiscoverFetching(
  providersQuery: { readonly isFetching: boolean },
  sectionQueries: readonly { readonly isFetching: boolean }[],
  expandedState: DiscoverExpandedSectionState | undefined,
): boolean {
  return (
    providersQuery.isFetching ||
    sectionQueries.some((query) => query.isFetching) ||
    expandedState?.isLoading === true ||
    expandedState?.isFetchingNextPage === true
  );
}

function LocalizedDiscoverRoute() {
  const { i18n } = useLingui();
  const navigate = useNavigate({ from: '/discover' });
  const connectivity = useConnectivity();
  const router = useRouter();
  const search = Route.useSearch();
  const db = useLocalDb();
  const dbStatus = useLocalDbStatus();
  const dbError = useLocalDbError();
  const retryDb = useLocalDbRetry();
  const queryClient = useQueryClient();
  const libraryIndexQuery = useQuery({
    ...libraryCardIndexQueryOptions(db!),
    enabled: db !== null,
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
  const feed = useDiscoverFeed(db, dbStatus, search.provider, search.section);

  const failure = resolveDiscoverFailure(dbStatus, dbError, feed.providersError, i18n);
  const settingsFailure = resolveSettingsFailure(feed.appSettingsQuery.isError, i18n);

  const typedSessionFailure = deriveDiscoverSessionFailure(
    feed.providersQuery.error,
    feed.sectionQueries,
    feed.expanded.sessionFailure,
  );
  const providerFetching = isDiscoverFetching(
    feed.providersQuery,
    feed.sectionQueries,
    feed.expanded.state,
  );
  const sessionPrompt = useProviderSessionPrompt(
    'discover',
    feed.account,
    typedSessionFailure,
    providerFetching,
  );

  const showProviderHint = shouldShowProviderHint(
    dbStatus,
    feed.providersQuery.isLoading,
    failure,
    settingsFailure,
    feed.providers.length,
  );

  const retrySection = createDiscoverSectionRetry(feed.activeSections, feed.sectionQueries);

  const dnsSuggestion = (
    <DiscoverDnsSuggestion
      providers={feed.data?.providers}
      activeProviderId={feed.activeProviderId}
      expanded={feed.expanded.state}
      db={db}
      resolver={feed.appSettingsQuery.data?.settings.dnsResolver}
      onRetrySection={retrySection}
      onRetryExpanded={feed.expanded.retry}
    />
  );

  return (
    <>
      <DiscoverPage
        data={feed.data}
        selectedProviderId={feed.activeProviderId}
        expandedSection={feed.expandedSection}
        {...(feed.expanded.state !== undefined
          ? { expandedSectionState: feed.expanded.state }
          : {})}
        isLoading={dbStatus === 'loading' || feed.providersQuery.isLoading || feed.account.pending}
        {...(failure !== undefined ? { failure } : {})}
        {...(settingsFailure !== undefined ? { settingsFailure } : {})}
        {...(sessionPrompt !== undefined ? { sessionPrompt } : {})}
        sessionPending={feed.account.pending}
        onSignIn={() => void navigate({ to: '/', search: { signIn: true } })}
        showProviderHint={showProviderHint}
        onSelectProvider={(providerId) => {
          void navigate({ search: { provider: providerId } });
        }}
        onOpenManga={(mangaId) => navigate({ to: '/manga/$id', params: { id: mangaId } })}
        onOpenChapter={(chapterId) =>
          void navigate({
            to: '/reader/$chapterId',
            params: { chapterId },
            state: (previous) => ({ ...previous, ...readerSessionState }),
          })
        }
        {...(libraryMangaIds === undefined ? {} : { libraryMangaIds })}
        {...(libraryEntries === undefined ? {} : { libraryEntries })}
        onResultAction={(manga, action) =>
          cardActions.runAction(manga, action, libraryEntries?.get(manga.id))
        }
        onSeeAllSection={(providerId, sectionId) => {
          const state =
            search.section === undefined ? { navigationOpener: 'discover-feed' as const } : {};
          void navigate({
            search: { provider: providerId, section: sectionId },
            state: (previous) => ({ ...previous, navigationOpener: state.navigationOpener }),
          });
        }}
        onBackFromSection={() => {
          if (goBackIfMarked(router.history, 'discover-feed')) return;
          if (search.provider !== undefined) {
            void navigate({ search: { provider: search.provider }, replace: true });
            return;
          }
          void navigate({ search: {}, replace: true });
        }}
        onLoadMoreSection={feed.expanded.loadMore}
        onLoadMoreRailSection={feed.loadMoreRailSection}
        onRetryRailSection={feed.loadMoreRailSection}
        onRetryExpandedSection={feed.expanded.retry}
        onRetrySection={retrySection}
        onRetrySettings={() => void feed.appSettingsQuery.refetch()}
        onBrowseProviders={() => void navigate({ to: '/extensions' })}
        offline={connectivity.status === 'offline'}
        onOpenLibrary={() => void navigate({ to: '/library' })}
        onCopyDetails={copyText}
        renderCheckConnection={(providerId, providerName) => (
          <CheckConnection
            providerId={providerId}
            providerName={providerName}
            dnsAvailable={desktopDns() !== undefined}
            onOpenDns={() => void navigate({ to: '/settings/app' })}
          />
        )}
        dnsSuggestion={dnsSuggestion}
        onRetry={() => {
          if (dbStatus === 'error') {
            retryDb();
            return;
          }
          void feed.providersQuery.refetch();
        }}
      />
      {cardActions.dialogs}
    </>
  );
}

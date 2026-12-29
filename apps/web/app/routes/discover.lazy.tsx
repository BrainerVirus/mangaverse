import { useConnectivity } from '../lib/use-connectivity.js';
import { createLazyFileRoute, useNavigate, useRouter } from '@tanstack/react-router';
import {
  hashKey,
  useInfiniteQuery,
  useMutation,
  useQueries,
  useQuery,
  useQueryClient,
  type QueryClient,
  type QueryKey,
  type InfiniteData,
} from '@tanstack/react-query';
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
  resolveHomeProviderId,
  saveDiscoverHomeSource,
  useProviderAccount,
  useProviderSessionPrompt,
  type DiscoverExpandedSectionState,
  type DiscoverHomeSourcePrefs,
  type DiscoverPageData,
  type DiscoverPageFailure,
  type DiscoverSection,
  type DiscoverSectionFailure,
  type ProviderSessionFailure,
} from '@/features/search';
import {
  drawsPosters,
  isPrimaryDiscoverSection,
  MAX_POSTERS,
  spotlightSection,
} from '@/features/search/components/discover-shapes';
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
  nextSectionPosition,
  restSectionOf,
  type ProviderSectionPage,
  type ProviderSectionPosition,
} from '../queries/provider-discover.js';
import {
  discoverHomeSourceQueryOptions,
  discoverPreviewQueryOptions,
  discoverProvidersQueryOptions,
  discoverSettingsQueryOptions,
} from '../queries/discover-query-options.js';
import {
  isTransientFailure,
  retryTransient,
  transientRecoveryInterval,
  transientRetryDelay,
} from '../queries/transient-retry.js';
import { useChapterNewsOf, useCommunityScores } from '../queries/source-numbers.js';
import { savedExpandedSection } from '../queries/saved-expanded-section.js';
import { useHeldFailures } from '../queries/use-held-failures.js';
import { loadedChaptersQueryOptions } from '../queries/loaded-chapters.js';
import { useStartReading } from '../queries/use-start-reading.js';
import type { DiscoverProviderDescriptor } from '../queries/provider-discover.js';
import { largeCoverUrl } from '../lib/large-cover-url.js';
import { flushLocalDb } from '../lib/local-db.js';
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

/**
 * A failure that usually clears on its own keeps the section's placeholder with one calm
 * sentence; everything else uses the shared classifier, so offline, database and provider
 * failures never share one static sentence.
 */
function describeSectionFailure(error: unknown, i18n: I18n): DiscoverSectionFailure {
  const failure = describeProviderFailure(error);
  const transient = isTransientFailure(failure);
  return {
    kind: failure.kind,
    message: transient
      ? i18n._(
          msg({
            id: 'discover.takingLonger',
            comment: 'Calm note over a section placeholder after silent retries did not succeed.',
            message: 'Titles are taking longer than usual to load.',
          }),
        )
      : failure.message,
    details: failure.details,
    ...(transient ? { transient: true } : {}),
    ...(failure.networkCause !== undefined ? { networkCause: failure.networkCause } : {}),
    ...(failure.dnsHostname !== undefined ? { dnsHostname: failure.dnsHostname } : {}),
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
  explicitContent: boolean,
  selectionScopeKey: string,
) {
  const { i18n } = useLingui();
  const queryClient = useQueryClient();
  const queryKey = expandedSectionQueryKey(expandedSection, explicitContent, selectionScopeKey);
  const query = useInfiniteQuery({
    queryKey,
    queryFn: ({ pageParam, signal }) =>
      fetchProviderSectionPage(
        db!,
        meta!.binding,
        typeof pageParam === 'number'
          ? meta!.sectionId
          : (restSectionOf(meta!.binding, meta!.sectionId) ?? meta!.sectionId),
        typeof pageParam === 'number' ? pageParam : pageParam.rest,
        PROVIDER_SECTION_PAGE_SIZE,
        signal,
        explicitContent,
      ),
    persister: savedExpandedSection,
    initialPageParam: 0 as ProviderSectionPosition,
    getNextPageParam: (_last, pages, _position, positions) =>
      meta === null
        ? undefined
        : nextSectionPosition(meta.binding, meta.sectionId, pages, positions),
    meta: { feedback: { surface: 'inline' }, providerNetwork: true },
    retry: retryTransient,
    retryDelay: transientRetryDelay,
    refetchInterval: transientRecoveryInterval,
    enabled: canLoadExpandedSection(
      providerEnabled,
      dbStatus,
      db,
      meta,
      expandedSection,
      activeProviderId,
    ),
  });

  // Each title once: sites repeat titles between pages, and the rest repeats the section's own.
  const { results, rest } = useMemo(() => splitSectionPages(query.data), [query.data]);

  const [heldFailure] = useHeldFailures([hashKey(queryKey)], [query]);
  const failure = query.isError ? query.error : heldFailure;
  const error =
    failure !== undefined && results.length === 0
      ? describeSectionFailure(failure, i18n)
      : undefined;

  const nextPageError = query.isFetchNextPageError
    ? describeSectionFailure(query.error, i18n)
    : undefined;

  // A failed next page retries only that page; a failed first page starts over.
  const retry = () => {
    if ((query.data?.pages.length ?? 0) > 0) {
      void query.fetchNextPage();
      return;
    }
    // A reset, not a refetch: it hides the failure and restarts the silent retries.
    void queryClient.resetQueries({ queryKey, exact: true });
  };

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
          rest,
          ...(meta.sectionId === 'latest' ? { loadedAt: query.dataUpdatedAt } : {}),
          lateNumbers: meta.binding.lateNumbers === true,
          isLoading: query.isLoading,
          isFetchingNextPage: query.isFetchingNextPage,
          hasNextPage: query.hasNextPage ?? false,
          ...(error !== undefined ? { error } : {}),
          ...(nextPageError !== undefined ? { nextPageError } : {}),
        };

  const sessionFailure =
    query.isError || query.isFetchNextPageError ? classifySessionFailure(query.error) : undefined;

  return {
    expandedSection,
    state,
    fetching: query.isFetching,
    retry,
    loadMore,
    sessionFailure,
  };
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

function splitSectionPages(data: InfiniteData<ProviderSectionPage, unknown> | undefined) {
  const titles = (inRest: boolean) =>
    (data?.pages ?? [])
      .filter((_, index) => (typeof data?.pageParams[index] !== 'number') === inRest)
      .flatMap((page) => page.results);
  const results = uniqueTitles(titles(false));
  const own = new Set(results.map((manga) => manga.id));
  return { results, rest: uniqueTitles(titles(true)).filter((manga) => !own.has(manga.id)) };
}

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
  heldFailures: readonly unknown[],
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
        genres: provider.genres,
        sections: provider.sections.map((section, index) => ({
          ...toDiscoverSection(
            section,
            sectionQueries[index],
            i18n,
            railSections[index],
            heldFailures[index],
          ),
          lateNumbers: getProviderBinding(provider.providerId)?.lateNumbers === true,
        })),
      };
    }),
  };
}

function toDiscoverSection(
  section: DiscoverProviderDescriptor['sections'][number],
  query: DiscoverSectionQuery | undefined,
  i18n: I18n,
  rail: RailSectionLoadState | undefined,
  heldFailure: unknown,
): DiscoverPageData['providers'][number]['sections'][number] {
  if (query === undefined || (query.isPending && heldFailure === undefined)) {
    return { ...section, results: [], status: 'loading' };
  }
  // Titles already loaded stay on screen when a refresh fails.
  if (query.data === undefined && (query.isError || heldFailure !== undefined)) {
    return {
      ...section,
      results: [],
      status: 'error',
      error: describeSectionFailure(query.isError ? query.error : heldFailure, i18n),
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
      ? { nextPageError: describeSectionFailure(rail.error, i18n) }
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

/**
 * Retries one preview by its section id, so a failed section never refetches the rest. A reset,
 * not a refetch: it hides the failure and restarts the silent retries.
 */
function createDiscoverSectionRetry(
  activeSections: DiscoverProviderDescriptor['sections'],
  resetPreview: (queryKey: QueryKey) => unknown,
  previewKeys: readonly QueryKey[],
): (sectionId: string) => void {
  return (sectionId) => {
    const index = activeSections.findIndex((section) => section.id === sectionId);
    const queryKey = previewKeys[index];
    if (queryKey !== undefined) void resetPreview(queryKey);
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
  const appSettings = appSettingsQuery.data?.settings;
  const explicitContent = appSettings?.explicitContent ?? false;

  const providersQuery = useQuery({
    ...discoverProvidersQueryOptions(db!),
    enabled: dbReady && providerEnabled,
  });

  const homeSourceQuery = useQuery({
    ...discoverHomeSourceQueryOptions(db!),
    enabled: dbReady,
  });

  const providers = providerEnabled ? (providersQuery.data ?? []) : [];
  const providersError = providersQuery.isError ? providersQuery.error : undefined;

  return {
    dbReady,
    appSettingsQuery,
    appSettings,
    explicitContent,
    providersQuery,
    homeSourceQuery,
    providers,
    providersError,
  };
}

/**
 * Secondary Discover rails wait behind primary rails on cold load, but once a secondary query
 * has cached data, an in-flight retry, or a settled error it stays enabled so resetting all
 * sections on Retry cannot toggle `enabled` off and back on to trigger a duplicate fetch.
 */
function isSecondaryPreviewEnabled(
  queryClient: QueryClient,
  queryKey: QueryKey,
  baseEnabled: boolean,
  primarySettled: boolean,
): boolean {
  if (!baseEnabled) return false;
  if (primarySettled) return true;
  const state = queryClient.getQueryState(queryKey);
  return (
    state?.data !== undefined || state?.fetchStatus === 'fetching' || state?.status === 'error'
  );
}

/**
 * Loads above-the-fold sections first so cold single-host shops don't burst 6-7
 * simultaneous scrapes alongside covers. Secondary sections with cached data paint
 * immediately, and the rest unlock as soon as the primary wave settles.
 */
function useStagedDiscoverPreviews(
  db: LocalDataHandle | null,
  activeProviderId: string | null,
  activeSections: DiscoverProviderDescriptor['sections'],
  explicitContent: boolean,
  selectionScopeKey: string,
  baseEnabled: boolean,
) {
  const queryClient = useQueryClient();
  const sectionIds = activeSections.map((section) => section.id);
  const allOptions = activeSections.map((section) =>
    discoverPreviewQueryOptions(
      db!,
      activeProviderId ?? '',
      section.id,
      explicitContent,
      selectionScopeKey,
    ),
  );
  const primaryIndices: number[] = [];
  const secondaryIndices: number[] = [];
  const primaryPosByIndex = new Map<number, number>();
  const secondaryPosByIndex = new Map<number, number>();
  for (let index = 0; index < activeSections.length; index += 1) {
    if (isPrimaryDiscoverSection(activeSections[index]!.id, sectionIds)) {
      primaryPosByIndex.set(index, primaryIndices.length);
      primaryIndices.push(index);
    } else {
      secondaryPosByIndex.set(index, secondaryIndices.length);
      secondaryIndices.push(index);
    }
  }
  const primaryQueries = useQueries({
    queries: primaryIndices.map((index) => ({
      ...allOptions[index]!,
      enabled: baseEnabled,
    })),
  });
  const primarySettled =
    primaryQueries.length === 0 || primaryQueries.every((query) => !query.isPending);
  const secondaryQueries = useQueries({
    queries: secondaryIndices.map((index) => {
      const option = allOptions[index]!;
      return {
        ...option,
        enabled: isSecondaryPreviewEnabled(
          queryClient,
          option.queryKey,
          baseEnabled,
          primarySettled,
        ),
      };
    }),
  });
  const sectionQueries = activeSections.map((_, index) => {
    const primaryPos = primaryPosByIndex.get(index);
    if (primaryPos !== undefined) return primaryQueries[primaryPos]!;
    return secondaryQueries[secondaryPosByIndex.get(index)!]!;
  });
  const previews = allOptions.map((option, index) => ({
    ...option,
    enabled:
      baseEnabled &&
      (primaryPosByIndex.has(index) ||
        isSecondaryPreviewEnabled(queryClient, option.queryKey, baseEnabled, primarySettled)),
  }));
  return { previews, sectionQueries };
}

/** Resolves the URL's provider, its section previews and the joined page data. */
function useDiscoverActiveProvider(
  db: LocalDataHandle | null,
  dbReady: boolean,
  providerEnabled: boolean,
  providers: readonly DiscoverProviderDescriptor[],
  providersData: readonly DiscoverProviderDescriptor[] | undefined,
  searchProvider: string | undefined,
  savedHomeProviderId: string | null | undefined,
  homeSourceSettled: boolean,
  explicitContent: boolean,
  languageContext: {
    readonly contentLanguages?:
      | NonNullable<ReturnType<typeof useDiscoverSources>['appSettings']>['contentLanguages']
      | undefined;
    readonly locale?: string | undefined;
  },
  isExpandedView: boolean,
) {
  // The URL is the source of truth when present; otherwise Discover opens on the
  // saved home source (falling back to the language-ranked default provider).
  const { i18n } = useLingui();
  const effectiveLocale =
    languageContext.locale !== undefined && languageContext.locale !== 'system'
      ? languageContext.locale
      : i18n.locale;
  const homeProviderId = resolveHomeProviderId(providers, savedHomeProviderId, {
    contentLanguages: languageContext.contentLanguages,
    locale: effectiveLocale,
  });
  const activeProvider =
    providers.find((provider) => provider.providerId === searchProvider) ??
    providers.find((provider) => provider.providerId === homeProviderId) ??
    providers[0];
  const activeProviderId = activeProvider?.providerId ?? null;
  const activeSections = activeProvider?.sections ?? [];

  const selectionScopeKey = activeProvider?.selectionScopeKey ?? 'unresolved';
  // An expanded-section deep link renders only the paged grid; hidden preview
  // queries for every rail must not fire while the expanded view is active.
  // Without an explicit URL provider, wait for the local home-source and app-settings
  // reads before firing previews so we never briefly fetch a different provider first.
  const baseEnabled =
    dbReady &&
    activeProviderId !== null &&
    providerEnabled &&
    !isExpandedView &&
    (searchProvider !== undefined || homeSourceSettled);
  const { previews, sectionQueries } = useStagedDiscoverPreviews(
    db,
    activeProviderId,
    activeSections,
    explicitContent,
    selectionScopeKey,
    baseEnabled,
  );
  const heldFailures = useHeldFailures(
    previews.map(({ queryKey }) => hashKey(queryKey)),
    sectionQueries,
  );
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
        retry: retryTransient,
        retryDelay: transientRetryDelay,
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
    ? buildDiscoverData(
        providersData,
        activeProviderId,
        sectionQueries,
        i18n,
        continuations,
        heldFailures,
      )
    : undefined;

  return {
    homeProviderId,
    activeProviderId,
    activeSections,
    stageSelectionScopeKey: selectionScopeKey,
    sectionQueries,
    previewKeys: previews.map(({ queryKey }) => queryKey),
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
    homeProviderId,
    activeProviderId,
    activeSections,
    stageSelectionScopeKey,
    sectionQueries,
    previewKeys,
    loadMoreRailSection,
    data,
  } = useDiscoverActiveProvider(
    db,
    sources.dbReady,
    providerEnabled,
    sources.providers,
    sources.providersQuery.data,
    searchProvider,
    sources.homeSourceQuery.data?.homeProviderId,
    !sources.homeSourceQuery.isLoading && !sources.appSettingsQuery.isLoading,
    sources.explicitContent,
    {
      contentLanguages: sources.appSettings?.contentLanguages,
      locale: sources.appSettings?.locale,
    },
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
    sources.explicitContent,
    stageSelectionScopeKey,
  );

  const listing = expandedSection !== null;
  const posterTitles = listing
    ? (expanded.state?.results ?? [])
    : (data?.providers.flatMap((provider) => [
        ...(spotlightSection(provider.sections)?.results.slice(0, MAX_POSTERS) ?? []),
        ...provider.sections.flatMap((section) =>
          drawsPosters(section.id) ? section.results : [],
        ),
      ]) ?? []);
  // After the lists, so a score never competes with the titles it belongs to.
  const listsSettled = listing
    ? !expanded.fetching
    : sectionQueries.length > 0 && sectionQueries.every((query) => !query.isFetching);
  const scoresSettled = useCommunityScores(db, posterTitles, providerEnabled && listsSettled);
  const latest = data?.providers
    .find((provider) => provider.providerId === activeProviderId)
    ?.sections.find((section) => section.id === 'latest');
  useChapterNewsOf(
    db,
    activeProviderId,
    latest?.results ?? [],
    !listing && providerEnabled && listsSettled,
  );

  return {
    ...sources,
    scoresSettled,
    account,
    providerEnabled,
    homeProviderId,
    activeProviderId,
    activeSections,
    sectionQueries,
    previewKeys,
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
  const { startingMangaId, startReading } = useStartReading(db);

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

  const retrySection = createDiscoverSectionRetry(
    feed.activeSections,
    (queryKey) => queryClient.resetQueries({ queryKey, exact: true }),
    feed.previewKeys,
  );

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

  const setHomeSource = useMutation({
    mutationFn: async (providerId: string) => {
      if (db === null) return undefined;
      const saved = await saveDiscoverHomeSource(db, providerId);
      await flushLocalDb();
      return saved;
    },
    onMutate: async (providerId) => {
      await queryClient.cancelQueries({ queryKey: discoverQueryKeys.homeSource() });
      const previous = queryClient.getQueryData<DiscoverHomeSourcePrefs>(
        discoverQueryKeys.homeSource(),
      );
      queryClient.setQueryData<DiscoverHomeSourcePrefs>(discoverQueryKeys.homeSource(), {
        homeProviderId: providerId,
        promptSeen: true,
      });
      return { previous };
    },
    onSuccess: (saved) => {
      if (saved !== undefined) {
        queryClient.setQueryData<DiscoverHomeSourcePrefs>(discoverQueryKeys.homeSource(), saved);
      }
      void queryClient.invalidateQueries({ queryKey: discoverQueryKeys.homeSource() });
    },
    onError: (_error, _providerId, context) => {
      if (context?.previous !== undefined) {
        queryClient.setQueryData<DiscoverHomeSourcePrefs>(
          discoverQueryKeys.homeSource(),
          context.previous,
        );
      }
      void queryClient.invalidateQueries({ queryKey: discoverQueryKeys.homeSource() });
    },
  });

  return (
    <>
      <DiscoverPage
        data={feed.data}
        selectedProviderId={feed.activeProviderId}
        homeProviderId={feed.homeProviderId}
        expandedSection={feed.expandedSection}
        {...(feed.expanded.state !== undefined
          ? { expandedSectionState: feed.expanded.state }
          : {})}
        isLoading={
          dbStatus === 'loading' ||
          feed.providersQuery.isLoading ||
          (search.provider === undefined && feed.homeSourceQuery.isLoading) ||
          feed.account.pending
        }
        {...(failure !== undefined ? { failure } : {})}
        {...(settingsFailure !== undefined ? { settingsFailure } : {})}
        {...(sessionPrompt !== undefined ? { sessionPrompt } : {})}
        sessionPending={feed.account.pending}
        onSignIn={() => void navigate({ to: '/', search: { signIn: true } })}
        showProviderHint={showProviderHint}
        onSelectProvider={(providerId) => {
          void navigate({ search: { provider: providerId } });
        }}
        onSetHomeProvider={(providerId) => {
          setHomeSource.mutate(providerId);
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
        largeCoverUrl={largeCoverUrl}
        onStartReading={startReading}
        startingMangaId={startingMangaId}
        // The count follows the score on its line, so it waits for it: a later score would push it.
        loadedChapters={
          db === null
            ? undefined
            : (mangaId) => ({
                ...loadedChaptersQueryOptions(db, queryClient, mangaId),
                enabled: feed.scoresSettled,
              })
        }
        onOpenSearch={() => void navigate({ to: '/search' })}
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

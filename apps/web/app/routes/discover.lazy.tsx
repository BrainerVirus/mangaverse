import { createLazyFileRoute, useNavigate, useRouter } from '@tanstack/react-router';
import { useInfiniteQuery, useQueries, useQuery } from '@tanstack/react-query';
import { useCallback, useMemo } from 'react';
import { copyText } from '../lib/copy-details.js';
import { describeProviderFailure } from '../lib/provider-failure.js';
import type { LocalDataHandle } from '@/data/local-data-handle';
import type { DnsResolver, MangaIdentity } from '@app/shared';
import { CloudflareDnsSuggestion, desktopDns } from '@/features/settings';
import { CheckConnection } from '@/features/search/components/CheckConnection.js';
import {
  DiscoverPage,
  classifySessionFailure,
  discoverQueryKeys,
  useProviderSession,
  type DiscoverExpandedSectionState,
  type DiscoverPageData,
  type DiscoverPageFailure,
  type DiscoverSectionFailure,
  type ProviderSessionFailure,
} from '@/features/search';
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
import { goBackIfMarked } from '../lib/navigation-history.js';

type ExpandedSection = { providerId: string; sectionId: string };

type ExpandedSectionMeta = {
  binding: NonNullable<ReturnType<typeof getProviderBinding>>;
  title: string;
  sectionId: string;
};

export const Route = createLazyFileRoute('/discover')({
  component: DiscoverRoute,
});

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
function describeSectionFailure(error: unknown, providerName: string): DiscoverSectionFailure {
  const failure = describeProviderFailure(error);
  const retryAfterMs = retryAfterMsOf(error);
  const message =
    failure.kind === 'rate-limited' && retryAfterMs !== undefined
      ? `${providerName} is limiting requests. Try again in ${Math.ceil(retryAfterMs / 1000)}s.`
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

function describePageFailure(error: unknown): DiscoverPageFailure {
  const failure = describeProviderFailure(error);
  if (failure.kind === 'database') {
    return {
      kind: 'database',
      title: 'Could not open your library',
      message: failure.message,
    };
  }
  if (failure.kind === 'offline') {
    return {
      kind: 'provider',
      title: "You're offline",
      message: failure.message,
      details: failure.details,
    };
  }
  return {
    kind: 'provider',
    title: 'Could not load discover feed',
    message: failure.message,
    details: failure.details,
  };
}

/** Owns the expanded-section drill-down: its header, its paged query and load-more. */
function useExpandedSection(
  db: LocalDataHandle | null,
  dbStatus: LocalDbStatus,
  expandedSection: ExpandedSection | null,
  meta: ExpandedSectionMeta | null,
  activeProviderId: string | null,
  providerName: string,
  explicitContent: boolean,
) {
  const query = useInfiniteQuery({
    queryKey:
      expandedSection !== null
        ? discoverQueryKeys.section(
            expandedSection.providerId,
            expandedSection.sectionId,
            explicitContent,
          )
        : (['discover', 'section', 'idle', explicitContent] as const),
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
    enabled:
      dbStatus === 'ready' &&
      db !== null &&
      meta !== null &&
      expandedSection !== null &&
      expandedSection.providerId === activeProviderId,
  });

  const results = useMemo(
    () => query.data?.pages.flatMap((page) => page.results) ?? [],
    [query.data?.pages],
  );

  const error =
    query.isError && results.length === 0
      ? describeSectionFailure(query.error, providerName)
      : undefined;

  const nextPageError = query.isFetchNextPageError
    ? describeSectionFailure(query.error, providerName)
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

type DiscoverSectionQuery = {
  readonly isPending: boolean;
  readonly isError: boolean;
  readonly error: unknown;
  readonly data: { readonly results: readonly MangaIdentity[] } | undefined;
};

/** Joins the descriptor list and each preview query into the page's data shape. */
function buildDiscoverData(
  providers: readonly DiscoverProviderDescriptor[] | undefined,
  activeProviderId: string | null,
  sectionQueries: readonly DiscoverSectionQuery[],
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
          toDiscoverSection(provider.providerName, section, sectionQueries[index]),
        ),
      };
    }),
  };
}

function toDiscoverSection(
  providerName: string,
  section: DiscoverProviderDescriptor['sections'][number],
  query: DiscoverSectionQuery | undefined,
): DiscoverPageData['providers'][number]['sections'][number] {
  if (query === undefined || query.isPending) {
    return { ...section, results: [], status: 'loading' };
  }
  if (query.isError) {
    return {
      ...section,
      results: [],
      status: 'error',
      error: describeSectionFailure(query.error, providerName),
    };
  }
  const results = query.data?.results ?? [];
  return {
    ...section,
    results,
    status: results.length > 0 ? 'ok' : 'empty',
  };
}

function resolveDiscoverFailure(
  dbStatus: LocalDbStatus,
  dbError: string | null,
  providersError: unknown,
): DiscoverPageFailure | undefined {
  if (dbStatus === 'error') {
    return {
      kind: 'database',
      title: 'Could not open your library',
      message: dbError ?? 'The local library could not be opened. Try again.',
    };
  }
  if (providersError !== undefined) return describePageFailure(providersError);
  return undefined;
}

function resolveSettingsFailure(isError: boolean): DiscoverPageFailure | undefined {
  if (!isError) return undefined;
  return {
    kind: 'settings',
    title: 'Settings could not be read',
    message: 'Discover is showing safe content only. Try again to load your content preferences.',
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

/** Any settled provider refusal, on the feed, a preview or the drill-down. */
function isDiscoverProviderRefused({
  failure,
  sectionRefused,
  expandedSessionFailure,
  expandedSectionState,
}: {
  readonly failure: DiscoverPageFailure | undefined;
  readonly sectionRefused: boolean;
  readonly expandedSessionFailure: ProviderSessionFailure | undefined;
  readonly expandedSectionState: DiscoverExpandedSectionState | undefined;
}): boolean {
  return (
    failure?.kind === 'provider' ||
    sectionRefused ||
    expandedSessionFailure !== undefined ||
    expandedSectionState?.error !== undefined ||
    expandedSectionState?.nextPageError !== undefined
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

function DiscoverRoute() {
  const navigate = useNavigate({ from: '/discover' });
  const router = useRouter();
  const search = Route.useSearch();
  const db = useLocalDb();
  const dbStatus = useLocalDbStatus();
  const dbError = useLocalDbError();
  const retryDb = useLocalDbRetry();

  const appSettingsQuery = useQuery({
    ...discoverSettingsQueryOptions(db!),
    enabled: dbStatus === 'ready' && db !== null,
  });

  // A failed settings read must not disable Discover: show safe content and an
  // inline Retry instead of looking like "no providers".
  const explicitContent = appSettingsQuery.data?.settings.explicitContent ?? false;

  const providersQuery = useQuery({
    ...discoverProvidersQueryOptions(db!),
    enabled: dbStatus === 'ready' && db !== null,
  });

  const providers = providersQuery.data ?? [];

  // The URL is the source of truth. A stale or unknown provider falls back to
  // the first tab, so history navigation can never desync tab and panel.
  const activeProvider =
    providers.find((provider) => provider.providerId === search.provider) ?? providers[0];
  const activeProviderId = activeProvider?.providerId ?? null;
  const activeSections = activeProvider?.sections ?? [];

  const sectionQueries = useQueries({
    queries: activeSections.map((section) => ({
      ...discoverPreviewQueryOptions(db!, activeProviderId ?? '', section.id, explicitContent),
      enabled: dbStatus === 'ready' && db !== null && activeProviderId !== null,
    })),
  });

  const data = buildDiscoverData(providersQuery.data, activeProviderId, sectionQueries);

  const expandedSection = useMemo(
    () => toExpandedSection(search.provider, search.section),
    [search.provider, search.section],
  );
  const expandedSectionMeta = useMemo(
    () => resolveExpandedSectionMeta(expandedSection),
    [expandedSection],
  );

  const {
    state: expandedSectionState,
    retry: retryExpandedSection,
    loadMore: loadMoreSection,
    sessionFailure: expandedSessionFailure,
  } = useExpandedSection(
    db,
    dbStatus,
    expandedSection,
    expandedSectionMeta,
    activeProviderId,
    activeProvider?.providerName ?? 'This provider',
    explicitContent,
  );

  const failure = resolveDiscoverFailure(
    dbStatus,
    dbError,
    providersQuery.isError ? providersQuery.error : undefined,
  );
  const settingsFailure = resolveSettingsFailure(appSettingsQuery.isError);

  // A provider call that settled on an error (not a pending read) is what turns a
  // missing account into the sign-in prompt instead of an error card.
  const providerRefused = isDiscoverProviderRefused({
    failure,
    sectionRefused: sectionQueries.some((query) => query.isError),
    expandedSessionFailure,
    expandedSectionState,
  });
  const typedSessionFailure = deriveDiscoverSessionFailure(
    providersQuery.error,
    sectionQueries,
    expandedSessionFailure,
  );
  const session = useProviderSession(
    db,
    dbStatus === 'ready',
    providerRefused,
    typedSessionFailure,
  );

  const showProviderHint = shouldShowProviderHint(
    dbStatus,
    providersQuery.isLoading,
    failure,
    settingsFailure,
    providers.length,
  );

  const retrySection = createDiscoverSectionRetry(activeSections, sectionQueries);

  const dnsSuggestion = (
    <DiscoverDnsSuggestion
      providers={data?.providers}
      activeProviderId={activeProviderId}
      expanded={expandedSectionState}
      db={db}
      resolver={appSettingsQuery.data?.settings.dnsResolver}
      onRetrySection={retrySection}
      onRetryExpanded={retryExpandedSection}
    />
  );

  return (
    <DiscoverPage
      data={data}
      selectedProviderId={activeProviderId}
      expandedSection={expandedSection}
      {...(expandedSectionState !== undefined ? { expandedSectionState } : {})}
      isLoading={dbStatus === 'loading' || providersQuery.isLoading}
      {...(failure !== undefined ? { failure } : {})}
      {...(settingsFailure !== undefined ? { settingsFailure } : {})}
      {...(session.prompt !== undefined ? { sessionPrompt: session.prompt } : {})}
      sessionPending={session.pending}
      onSignIn={() => void navigate({ to: '/', search: { signIn: true } })}
      showProviderHint={showProviderHint}
      onSelectProvider={(providerId) => {
        void navigate({ search: { provider: providerId } });
      }}
      onOpenManga={(mangaId) => navigate({ to: '/manga/$id', params: { id: mangaId } })}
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
      onLoadMoreSection={loadMoreSection}
      onRetryExpandedSection={retryExpandedSection}
      onRetrySection={retrySection}
      onRetrySettings={() => void appSettingsQuery.refetch()}
      onBrowseProviders={() => void navigate({ to: '/extensions' })}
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
        void providersQuery.refetch();
      }}
    />
  );
}

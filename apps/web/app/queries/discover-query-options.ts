import type { AppDrizzleDb } from '@app/db';
import { queryOptions, type QueryClient } from '@tanstack/react-query';
import {
  DEFAULT_DISCOVER_HOME_SOURCE_PREFS,
  discoverQueryKeys,
  loadDiscoverHomeSourcePrefs,
  resolveHomeProviderId,
} from '@/features/search';
import { isPrimaryDiscoverSection } from '@/features/search/components/discover-shapes';
import { hasDesktopBridge } from '@/features/diagnostics/create-app-platform-adapter';
import { fetchAppSettings, settingsQueryKeys } from '@/features/settings';
import { readSyncConfig } from '@/features/sync/config';
import { loadSyncOverview } from '@/features/sync/status';
import { i18n } from '@/i18n/runtime';
import {
  DEFAULT_SHOP_SEEDS_QUERY_KEY,
  loadDefaultShopSeedState,
} from '../lib/default-catalog-shops.js';
import { readGatewayConfig } from '../lib/gateway-routing';
import { isResultsPage, savedResults } from '../lib/saved-results.js';
import { warmRouteQuery } from '../lib/route-data.js';
import {
  retryTransient,
  transientRecoveryInterval,
  transientRecoveryOnResume,
  transientRetryDelay,
} from './transient-retry.js';
import type { DiscoverSection } from '@/features/search';
import { fetchDiscoverProviders, fetchProviderSectionPreview } from './provider-discover.js';

/**
 * Discover's reads. None reruns a failure when the page mounts: a failure the route loader met
 * reaches the page as it is. The local reads do not retry. A preview retries a transient failure
 * behind its skeleton, then on a slow bounded interval, before only Retry or the next visit asks.
 */

/**
 * The settings read. A failure must not disable the page (it shows safe content and an inline
 * Retry), so there is no retry to sit through first.
 */
export function discoverSettingsQueryOptions(db: AppDrizzleDb) {
  return queryOptions({
    queryKey: settingsQueryKeys.app(),
    queryFn: () => fetchAppSettings(db),
    retry: false,
    retryOnMount: false,
  });
}

export function discoverProvidersQueryOptions(db: AppDrizzleDb) {
  return queryOptions({
    queryKey: discoverQueryKeys.providers(),
    queryFn: () => fetchDiscoverProviders(db),
    meta: { feedback: { surface: 'inline' } },
    retry: false,
    retryOnMount: false,
  });
}

export function discoverHomeSourceQueryOptions(db: AppDrizzleDb) {
  return queryOptions({
    queryKey: discoverQueryKeys.homeSource(),
    // Fail closed: leave prefs undefined on a transient read error so the one-time sheet never reopens.
    queryFn: () => loadDiscoverHomeSourcePrefs(db),
    meta: { feedback: { surface: 'inline' } },
    retry: false,
    retryOnMount: false,
  });
}

export function discoverDefaultShopSeedStateQueryOptions(db: AppDrizzleDb) {
  return queryOptions({
    queryKey: DEFAULT_SHOP_SEEDS_QUERY_KEY,
    queryFn: () => loadDefaultShopSeedState(db),
    meta: { feedback: { surface: 'silent' } },
    retry: false,
    retryOnMount: false,
  });
}

/**
 * Preview rails are reused across navigation and Back for minutes, not the
 * global 30-second default: re-opening Discover must not re-fan-out all
 * section previews (and their covers) right away.
 */
export const DISCOVER_PREVIEW_STALE_MS = 5 * 60 * 1000;
export const DISCOVER_PREVIEW_GC_MS = 30 * 60 * 1000;

/** Rails survive a reload: the saved titles paint first and refresh behind themselves. */
const savedPreview = savedResults<DiscoverSection>({
  kind: 'discover',
  isUsable: (data): data is DiscoverSection => isResultsPage(data),
  select: (section) => (section.results.length > 0 ? section : undefined),
  resultsOf: (section) => section.results,
});

export { isPrimaryDiscoverSection };

export function discoverPreviewQueryOptions(
  db: AppDrizzleDb,
  providerId: string,
  sectionId: string,
  explicitContent: boolean,
  selectionScopeKey = 'unresolved',
) {
  return queryOptions({
    queryKey: discoverQueryKeys.preview(providerId, sectionId, explicitContent, selectionScopeKey),
    queryFn: ({ signal }) =>
      fetchProviderSectionPreview(db, providerId, sectionId, signal, explicitContent),
    persister: savedPreview,
    retry: retryTransient,
    retryDelay: transientRetryDelay,
    refetchInterval: transientRecoveryInterval,
    refetchOnReconnect: transientRecoveryOnResume,
    refetchOnWindowFocus: transientRecoveryOnResume,
    retryOnMount: false,
    // Explicit freshness: a return to Discover within the window reuses the
    // rail instead of refetching every section after the global 30s.
    staleTime: DISCOVER_PREVIEW_STALE_MS,
    gcTime: DISCOVER_PREVIEW_GC_MS,
    // A provider's sections are warmed in parallel; their identical failures are
    // one provider-load failure in the log, while each section keeps its Retry.
    meta: { feedback: { surface: 'inline', coalesce: 'discover-preview' }, providerNetwork: true },
  });
}

/** A function, not an inline check: `signal.aborted` can flip across awaits. */
function isSignalAborted(signal: AbortSignal | undefined): boolean {
  return signal?.aborted === true;
}

/** True on a web build whose providers are only reachable through the gateway session. */
function requiresGatewaySession(): boolean {
  return readSyncConfig() !== null && !hasDesktopBridge() && readGatewayConfig() !== null;
}

/**
 * The route loader's half of Discover: the settings and provider reads, then the previews of the
 * provider the page will open on, into the same cache entries the page reads. An expanded section
 * reads its own paged query, so only the feed is warmed. An abandoned loader (`signal`) starts no
 * preview and stops the ones no page shows yet.
 *
 * On a build that reaches providers only through the gateway, the loader reads the same local
 * overview the pending slice gates the page on and warms nothing until it resolves signed in. A
 * client-side navigation to Discover can match the route before the account gate moves a signed-out
 * reader to the landing, so without this check the loader would read providers for a session that
 * can never show them. A build without a gateway session (desktop, sync-less web) warms as before.
 */
export async function warmDiscover(
  queryClient: QueryClient,
  db: AppDrizzleDb,
  search: { readonly provider?: string | undefined; readonly section?: string | undefined },
  signal?: AbortSignal,
  options: { readonly preload?: boolean } = {},
): Promise<void> {
  if (requiresGatewaySession()) {
    // Fail closed: an overview that cannot be read proves no session, never permission to warm.
    const signedIn = await loadSyncOverview(db, true)
      .then((overview) => overview.signedIn === true)
      .catch(() => false);
    if (!signedIn || isSignalAborted(signal)) return;
  }
  const [appSettings, providers, homeSource] = await Promise.all([
    // The page runs with safe content when settings fail; the warm-up does the same.
    warmRouteQuery(queryClient, discoverSettingsQueryOptions(db), signal).then(
      (data) => data.settings,
      () => undefined,
    ),
    warmRouteQuery(queryClient, discoverProvidersQueryOptions(db), signal),
    warmRouteQuery(queryClient, discoverHomeSourceQueryOptions(db), signal).catch(
      () => DEFAULT_DISCOVER_HOME_SOURCE_PREFS,
    ),
  ]);
  const explicitContent = appSettings?.explicitContent ?? false;
  // A hover/intent preload warms cheap local reads only: fanning out all section
  // previews on hover would spend the gateway/provider budget before a click.
  if (search.section !== undefined || isSignalAborted(signal) || options.preload === true) {
    return;
  }
  const locale =
    appSettings?.locale !== undefined && appSettings.locale !== 'system'
      ? appSettings.locale
      : i18n.locale;
  const defaultProviderId = resolveHomeProviderId(providers, homeSource.homeProviderId, {
    contentLanguages: appSettings?.contentLanguages,
    locale,
  });
  const active =
    providers.find((provider) => provider.providerId === search.provider) ??
    providers.find((provider) => provider.providerId === defaultProviderId) ??
    providers[0];
  if (active === undefined) return;
  const scopeKey = active.selectionScopeKey ?? 'unresolved';
  const allSectionIds = active.sections.map((section) => section.id);
  const primary = active.sections.filter((section) =>
    isPrimaryDiscoverSection(section.id, allSectionIds),
  );
  const secondary = active.sections.filter(
    (section) => !isPrimaryDiscoverSection(section.id, allSectionIds),
  );
  const warmSections = (sections: typeof active.sections) =>
    Promise.allSettled(
      sections.map((section) =>
        warmRouteQuery(
          queryClient,
          discoverPreviewQueryOptions(db, active.providerId, section.id, explicitContent, scopeKey),
          signal,
        ),
      ),
    );
  await warmSections(primary);
  if (isSignalAborted(signal) || secondary.length === 0) return;
  await warmSections(secondary);
}

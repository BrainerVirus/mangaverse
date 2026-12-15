import type { AppDrizzleDb } from '@app/db';
import { queryOptions, type QueryClient } from '@tanstack/react-query';
import { discoverQueryKeys } from '@/features/search';
import { hasDesktopBridge } from '@/features/diagnostics/create-app-platform-adapter';
import { fetchAppSettings, settingsQueryKeys } from '@/features/settings';
import { readSyncConfig } from '@/features/sync/config';
import { loadSyncOverview } from '@/features/sync/status';
import { readGatewayConfig } from '../lib/gateway-routing';
import { warmRouteQuery } from '../lib/route-data.js';
import { fetchDiscoverProviders, fetchProviderSectionPreview } from './provider-discover.js';

/**
 * Discover's reads. None retries on its own and none reruns a failure when the page mounts: a
 * failure the route loader met reaches the page as its inline error with Retry, and only Retry,
 * or the next visit's loader, asks again.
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
    retry: false,
    retryOnMount: false,
    // A provider's sections are warmed in parallel; their identical failures are
    // one provider-load failure in the log, while each section keeps its Retry.
    meta: { feedback: { surface: 'inline', coalesce: 'discover-preview' }, providerNetwork: true },
  });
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
): Promise<void> {
  if (requiresGatewaySession()) {
    // Fail closed: an overview that cannot be read proves no session, never permission to warm.
    const signedIn = await loadSyncOverview(db, true)
      .then((overview) => overview.signedIn === true)
      .catch(() => false);
    if (!signedIn || signal?.aborted === true) return;
  }
  const [explicitContent, providers] = await Promise.all([
    // The page runs with safe content when settings fail; the warm-up does the same.
    warmRouteQuery(queryClient, discoverSettingsQueryOptions(db), signal).then(
      (data) => data.settings.explicitContent,
      () => false,
    ),
    warmRouteQuery(queryClient, discoverProvidersQueryOptions(db), signal),
  ]);
  if (search.section !== undefined || signal?.aborted === true) return;
  const active =
    providers.find((provider) => provider.providerId === search.provider) ?? providers[0];
  if (active === undefined) return;
  const scopeKey = active.selectionScopeKey ?? 'unresolved';
  await Promise.all(
    active.sections.map((section) =>
      warmRouteQuery(
        queryClient,
        discoverPreviewQueryOptions(db, active.providerId, section.id, explicitContent, scopeKey),
        signal,
      ),
    ),
  );
}

import { contentSelectionKey } from '@app/shared';
import { useLingui } from '@lingui/react/macro';
import { useQuery, useQueryClient } from '@tanstack/react-query';

import { loadSyncOverview, readSyncConfig, syncQueryKeys } from '@/features/sync';
import { LocaleScope } from '@/i18n/LocaleScope';
import { seedDefaultCatalogShops } from '@/lib/default-catalog-shops.js';
import { useOnlineStatus } from '@/lib/use-online-status.js';
import { useLocalDb, useLocalDbStatus } from '@/providers/local-db-provider.js';
import { sourceCatalogQueryOptions } from '@/queries/catalog-query-options.js';
import { appSettingsQueryOptions } from '@/queries/settings-query-options.js';

/**
 * Automatically installs eligible default official catalog shops for the
 * reader's configured language(s) once signed in, online and a verified Store
 * catalog is saved on this device. Runs inside the app shell (not only on the
 * Store screen) with zero React effects.
 */
export function DefaultCatalogShopsHost() {
  return (
    <LocaleScope>
      <LocalizedDefaultCatalogShopsHost />
    </LocaleScope>
  );
}

function LocalizedDefaultCatalogShopsHost() {
  const { i18n } = useLingui();
  const db = useLocalDb();
  const dbStatus = useLocalDbStatus();
  const online = useOnlineStatus();
  const queryClient = useQueryClient();
  const enabled = dbStatus === 'ready' && db !== null;
  const configured = readSyncConfig() !== null;

  const session = useQuery({
    queryKey: syncQueryKeys.overview(),
    queryFn: () => loadSyncOverview(db, configured),
    enabled,
  });
  const settings = useQuery({
    ...appSettingsQueryOptions(db!),
    enabled,
  });
  const saved = useQuery({
    ...sourceCatalogQueryOptions(db!),
    enabled,
  });

  const signedIn = session.data?.signedIn === true;
  const catalog = saved.data?.catalog ?? null;
  const appSettings = settings.data?.settings;
  const effectiveLocale =
    appSettings?.locale !== undefined && appSettings.locale !== 'system'
      ? appSettings.locale
      : i18n.locale;

  useQuery({
    queryKey: [
      'extensions',
      'default-catalog-shops',
      catalog?.floor.digest ?? null,
      appSettings !== undefined ? contentSelectionKey(appSettings.contentLanguages) : null,
      effectiveLocale,
      appSettings?.explicitContent ?? false,
    ],
    queryFn: () =>
      seedDefaultCatalogShops(db!, queryClient, {
        signedIn,
        online,
        catalog,
        contentLanguages: appSettings!.contentLanguages,
        locale: effectiveLocale,
        explicitContent: appSettings!.explicitContent,
      }),
    enabled: enabled && signedIn && online && catalog !== null && appSettings !== undefined,
    retry: false,
    staleTime: Infinity,
    refetchOnWindowFocus: false,
    refetchOnReconnect: 'always',
    meta: { feedback: { surface: 'silent' }, providerNetwork: true },
  });

  return null;
}

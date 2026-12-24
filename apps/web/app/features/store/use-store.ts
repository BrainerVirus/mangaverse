import {
  compareInstalledWithCatalog,
  loadInstallLifecycles,
  loadSourceStatuses,
} from '@app/extensions/core';
import { extensionsQueryKeys } from '@app/extensions';
import { useLingui } from '@lingui/react/macro';
import { queryOptions, useQuery, useQueryClient } from '@tanstack/react-query';

import type { LocalDataHandle } from '@/data/local-data-handle';
import { hasDesktopBridge } from '@/features/diagnostics/create-app-platform-adapter.js';
import { loadSyncOverview, readSyncConfig, syncQueryKeys } from '@/features/sync';
import { currentAppVersion } from '@/lib/app-channel.js';
import { readInstalledExtensions } from '@/lib/provider-registry.js';
import { refreshSourceCatalogNow } from '@/lib/source-catalog-refresh.js';
import { useOnlineStatus } from '@/lib/use-online-status.js';
import { useLocalDb, useLocalDbStatus } from '@/providers/local-db-provider.js';
import { sourceCatalogQueryOptions } from '@/queries/catalog-query-options.js';
import { appSettingsQueryOptions } from '@/queries/settings-query-options.js';

import { loadLastStreet } from './model/last-street.js';
import { selectStorePage, visibleWhenSignedOut } from './model/store-page.js';
import { buildStoreSources, type StoreSource } from './model/store-source.js';

/**
 * Everything the store knows from this device. One query, so a source is never drawn before
 * its lifecycle is known: on web it would show as installed without an approval.
 */
function storeDeviceQueryOptions(db: LocalDataHandle) {
  return queryOptions({
    queryKey: [...extensionsQueryKeys.all, 'store'],
    queryFn: async () => {
      const installed = await readInstalledExtensions(db);
      const [lifecycles, statuses, updates, lastStreet] = await Promise.all([
        loadInstallLifecycles({ db }, installed),
        loadSourceStatuses(db),
        compareInstalledWithCatalog({ db }),
        loadLastStreet(db),
      ]);
      if (!lifecycles.ok) throw lifecycles.error;
      return {
        installed,
        lifecycles: lifecycles.value,
        statuses,
        updates: new Map(updates.map((check) => [check.providerId, check])),
        lastStreet,
        readAt: Date.now(),
      };
    },
  });
}

const NO_SOURCES: readonly StoreSource[] = [];

/** The saved answers the store is made of, and the first request when nothing is saved. */
function useStoreReads() {
  const queryClient = useQueryClient();
  const db = useLocalDb();
  const dbStatus = useLocalDbStatus();
  const online = useOnlineStatus();
  const enabled = dbStatus === 'ready' && db !== null;
  const configured = readSyncConfig() !== null;

  const session = useQuery({
    queryKey: syncQueryKeys.overview(),
    queryFn: () => loadSyncOverview(db, configured),
    enabled,
  });
  const settings = useQuery({ ...appSettingsQueryOptions(db!), enabled });
  const saved = useQuery({ ...sourceCatalogQueryOptions(db!), enabled });
  const device = useQuery({ ...storeDeviceQueryOptions(db!), enabled });

  const signedIn = session.data?.signedIn === true;
  const catalog = saved.data?.catalog ?? null;
  // A reader who opens the store with nothing saved should not wait for the next sync pass.
  // Outside the catalogue's own key, which each refresh invalidates.
  const first = useQuery({
    queryKey: ['store', 'first-refresh'],
    queryFn: () => refreshSourceCatalogNow(db!, queryClient),
    enabled: enabled && signedIn && online && saved.data !== undefined && catalog === null,
    retry: false,
    // An answer from before a sign-in says nothing about this session.
    staleTime: 0,
    meta: { feedback: { surface: 'silent' }, providerNetwork: true },
  });

  return {
    db: enabled ? db : null,
    unreadable:
      dbStatus === 'error' ||
      session.isError ||
      settings.isError ||
      saved.isError ||
      device.isError,
    online,
    configured,
    session,
    settings,
    saved,
    device,
    signedIn,
    catalog,
    first,
  };
}

/** The store's sources and page state, always from what is saved on the device. */
export function useStore() {
  const { i18n } = useLingui();
  const { locale } = i18n;
  const { session, settings, saved, device, first, ...reads } = useStoreReads();
  const { signedIn, online, catalog } = reads;

  const ready =
    session.data !== undefined &&
    settings.data !== undefined &&
    saved.data !== undefined &&
    device.data !== undefined;
  const state = selectStorePage({
    ready,
    signedIn,
    online,
    hasCatalog: catalog !== null,
    needsAppUpdate: saved.data?.needsAppUpdate === true,
    firstRefresh: first.isFetching ? undefined : first.data?.kind,
  });

  const built =
    settings.data === undefined || device.data === undefined
      ? NO_SOURCES
      : buildStoreSources({
          catalog,
          expired: saved.data?.expired ?? null,
          installed: device.data.installed,
          lifecycles: device.data.lifecycles,
          statuses: device.data.statuses,
          updates: device.data.updates,
          runtime: hasDesktopBridge() ? 'desktop' : 'web',
          appVersion: currentAppVersion(),
          locale,
          explicitContent: settings.data.settings.explicitContent,
          showDrafts: false,
          now: device.data.readAt,
        });

  return {
    db: reads.db,
    unreadable: reads.unreadable,
    state,
    online,
    canSignIn: reads.configured,
    retryFirst: () => void first.refetch(),
    sources: state === 'signed-out' ? visibleWhenSignedOut(built) : built,
    catalog,
    fetchedAt: saved.data?.fetchedAt ?? null,
    installed: device.data?.installed ?? [],
    updates: device.data?.updates,
    settings: settings.data?.settings,
    lastStreet: device.data?.lastStreet ?? null,
  };
}

export type Store = ReturnType<typeof useStore>;

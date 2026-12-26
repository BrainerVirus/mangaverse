import {
  compareInstalledWithCatalog,
  loadInstallLifecycles,
  loadSourceStatuses,
} from '@app/extensions/core';
import { extensionsQueryKeys } from '@app/extensions';
import { useLingui } from '@lingui/react/macro';
import { queryOptions, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import type { LocalDataHandle } from '@/data/local-data-handle';
import { hasDesktopBridge } from '@/features/diagnostics/create-app-platform-adapter.js';
import { loadSyncOverview, readSyncConfig, syncQueryKeys } from '@/features/sync';
import { currentAppChannel, currentAppVersion } from '@/lib/app-channel.js';
import { loadDeveloperMode } from '@/lib/developer-mode.js';
import { readInstalledExtensions } from '@/lib/provider-registry.js';
import { refreshSourceCatalogNow } from '@/lib/source-catalog-refresh.js';
import { useOnlineStatus } from '@/lib/use-online-status.js';
import { useLocalDb, useLocalDbStatus } from '@/providers/local-db-provider.js';
import { sourceCatalogQueryOptions } from '@/queries/catalog-query-options.js';
import { appSettingsQueryOptions } from '@/queries/settings-query-options.js';

import { selectStorePage, splitHidden, visibleWhenSignedOut } from './model/store-page.js';
import { loadStorePrefs, saveStorePrefs } from './model/store-prefs.js';
import { buildStoreSources, type StoreSource } from './model/store-source.js';

const storeQueryKey = [...extensionsQueryKeys.all, 'store'];

/**
 * Everything the store knows from this device. One query, so a source is never drawn before
 * its lifecycle is known: on web it would show as installed without an approval.
 */
function storeDeviceQueryOptions(db: LocalDataHandle) {
  return queryOptions({
    queryKey: storeQueryKey,
    queryFn: async () => {
      const installed = await readInstalledExtensions(db);
      const [lifecycles, statuses, updates, prefs, isDeveloper] = await Promise.all([
        loadInstallLifecycles({ db }, installed),
        loadSourceStatuses(db),
        compareInstalledWithCatalog({ db }),
        loadStorePrefs(db),
        import.meta.env.DEVELOPER_TOOLS ? loadDeveloperMode(db) : false,
      ]);
      if (!lifecycles.ok) throw lifecycles.error;
      return {
        installed,
        lifecycles: lifecycles.value,
        statuses,
        updates: new Map(updates.map((check) => [check.providerId, check])),
        prefs,
        // The stable list has no drafts, and an app that moved channels may still have an old one.
        showDrafts: isDeveloper && currentAppChannel() === 'nightly',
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

/** Hides sources from the store, or shows them again, on this device. */
export function useHiddenSources({ db }: Pick<Store, 'db'>) {
  const queryClient = useQueryClient();
  const saving = useMutation({
    mutationFn: (change: (hidden: readonly string[]) => readonly string[]) =>
      saveStorePrefs(db!, ({ hidden }) => ({ hidden: change(hidden) })),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: storeQueryKey }),
    meta: { feedback: { surface: 'silent' } },
  });
  const save = (change: (hidden: readonly string[]) => readonly string[]) => {
    if (db !== null) saving.mutate(change);
  };
  return {
    hide: (id: string) => save((hidden) => [...new Set([...hidden, id])]),
    show: (id: string) => save((hidden) => hidden.filter((other) => other !== id)),
    showAll: () => save(() => []),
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
          showDrafts: device.data.showDrafts,
          now: device.data.readAt,
        });

  const sources = state === 'signed-out' ? visibleWhenSignedOut(built) : built;

  return {
    db: reads.db,
    unreadable: reads.unreadable,
    state,
    online,
    canSignIn: reads.configured,
    retryFirst: () => void first.refetch(),
    /** Every source; a link still opens one the reader hid. */
    sources,
    ...splitHidden(sources, device.data?.prefs.hidden ?? []),
    catalog,
    fetchedAt: saved.data?.fetchedAt ?? null,
    /** When the device was read; "today" is the reader's day then. */
    readAt: device.data?.readAt ?? 0,
    installed: device.data?.installed ?? [],
    updates: device.data?.updates,
    settings: settings.data?.settings,
    lastStreet: device.data?.prefs.lastStreet ?? null,
  };
}

export type Store = ReturnType<typeof useStore>;

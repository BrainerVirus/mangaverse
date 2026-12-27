import {
  compareInstalledWithCatalog,
  loadInstallLifecycles,
  loadSourceStatuses,
} from '@app/extensions/core';
import { checkProviderUpdate, extensionsQueryKeys } from '@app/extensions';
import { useLingui } from '@lingui/react/macro';
import { queryOptions, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useSyncExternalStore } from 'react';

import type { LocalDataHandle } from '@/data/local-data-handle';
import { hasDesktopBridge } from '@/features/diagnostics/create-app-platform-adapter.js';
import { discoverQueryKeys, searchQueryKeys } from '@/features/search';
import { loadSyncOverview, readSyncConfig, syncQueryKeys } from '@/features/sync';
import { currentAppChannel, currentAppVersion } from '@/lib/app-channel.js';
import { loadDeveloperMode } from '@/lib/developer-mode.js';
import { createUserInitiatedFetch } from '@/lib/provider-fetch.js';
import { installReviewedUpdate } from '@/lib/provider-operations.js';
import { readInstalledExtensions, refreshRecipeProviderBindings } from '@/lib/provider-registry.js';
import { refreshSourceCatalogNow } from '@/lib/source-catalog-refresh.js';
import { useOnlineStatus } from '@/lib/use-online-status.js';
import { useLocalDb, useLocalDbStatus } from '@/providers/local-db-provider.js';
import { sourceCatalogQueryOptions } from '@/queries/catalog-query-options.js';
import { appSettingsQueryOptions } from '@/queries/settings-query-options.js';

import { selectStorePage, splitHidden, visibleWhenSignedOut } from './model/store-page.js';
import { loadStorePrefs, saveStorePrefs } from './model/store-prefs.js';
import { buildStoreSources, type StoreSource } from './model/store-source.js';

const storeQueryKey = [...extensionsQueryKeys.all, 'store'];

/** Calm freshness window for background Store catalog refreshes (5 minutes). */
const STORE_CATALOG_FRESH_MS = 5 * 60_000;
/** Minimum gap between automatic background catalog refresh attempts per client (60 seconds). */
const STORE_REFRESH_THROTTLE_MS = 60_000;

const lastBackgroundRefreshByClient = new WeakMap<object, number>();
const attemptedAutoUpdatesByClient = new WeakMap<object, Set<string>>();
const inFlightAutoUpdates = new Map<string, Promise<boolean>>();

function getAttemptedAutoUpdates(queryClient: object): Set<string> {
  let set = attemptedAutoUpdatesByClient.get(queryClient);
  if (set === undefined) {
    set = new Set<string>();
    attemptedAutoUpdatesByClient.set(queryClient, set);
  }
  return set;
}

let visibilityResumeCount = 0;
const visibilityListeners = new Set<() => void>();

function onDocumentVisibilityChange(): void {
  if (typeof document !== 'undefined' && document.visibilityState === 'visible') {
    visibilityResumeCount += 1;
    for (const listener of [...visibilityListeners]) listener();
  }
}

function subscribeVisibilityResume(listener: () => void): () => void {
  if (visibilityListeners.size === 0 && typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', onDocumentVisibilityChange);
  }
  visibilityListeners.add(listener);
  return () => {
    visibilityListeners.delete(listener);
    if (visibilityListeners.size === 0 && typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', onDocumentVisibilityChange);
    }
  };
}

function useVisibilityResumeCount(): number {
  return useSyncExternalStore(
    subscribeVisibilityResume,
    () => visibilityResumeCount,
    () => 0,
  );
}

function isCatalogStale(fetchedAt: string | null | undefined, now: number): boolean {
  if (fetchedAt === null || fetchedAt === undefined) return true;
  const parsed = Date.parse(fetchedAt);
  return !Number.isFinite(parsed) || now - parsed >= STORE_CATALOG_FRESH_MS;
}

/**
 * Quietly downloads, re-verifies and applies one non-escalating update for a verified
 * catalog shop. Never applies if the freshly verified bundle requires user review.
 */
function applyVerifiedShopUpdate(
  db: LocalDataHandle,
  providerId: string,
  expectedVersion: string,
): Promise<boolean> {
  const key = `${providerId}@${expectedVersion}`;
  const existing = inFlightAutoUpdates.get(key);
  if (existing !== undefined) return existing;

  const work = (async (): Promise<boolean> => {
    const fresh = await checkProviderUpdate(providerId, {
      db,
      fetch: createUserInitiatedFetch(),
    });
    if (
      fresh.status !== 'available' ||
      fresh.remoteManifest === undefined ||
      fresh.requiresConfirmation !== false ||
      fresh.remoteVersion !== expectedVersion
    ) {
      return false;
    }
    await installReviewedUpdate(db, providerId, fresh.remoteManifest);
    await refreshRecipeProviderBindings(db);
    return true;
  })()
    .catch(() => false)
    .finally(() => {
      inFlightAutoUpdates.delete(key);
    });

  inFlightAutoUpdates.set(key, work);
  return work;
}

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
const NO_AUTO_UPDATES: readonly AutoUpdateTarget[] = [];

interface AutoUpdateTarget {
  readonly id: string;
  readonly version: string;
}

function selectAutoUpdateTargets(
  sources: readonly StoreSource[],
  active: boolean,
): readonly AutoUpdateTarget[] {
  if (!active) return NO_AUTO_UPDATES;
  return sources
    .filter(
      (
        source,
      ): source is StoreSource & {
        readonly state: {
          readonly kind: 'update';
          readonly version: string;
          readonly needsReview: false;
        };
      } => source.verified && source.state.kind === 'update' && source.state.needsReview === false,
    )
    .map((source) => ({ id: source.id, version: source.state.version }))
    .sort((a, b) => a.id.localeCompare(b.id));
}

function useStaleCatalogRefresh({
  db,
  queryClient,
  enabled,
  fetchedAt,
}: {
  readonly db: LocalDataHandle | null;
  readonly queryClient: ReturnType<typeof useQueryClient>;
  readonly enabled: boolean;
  readonly fetchedAt: string | null | undefined;
}): void {
  const visibilityEpoch = useVisibilityResumeCount();

  // When a saved catalog already renders, quietly refresh it in the background on Store visit
  // and visibility resume once it passes the calm freshness window — without flashing loading UI.
  useQuery({
    queryKey: ['store', 'background-refresh', visibilityEpoch],
    queryFn: async () => {
      const now = Date.now();
      const latestFetchedAt =
        queryClient.getQueryData<{ readonly fetchedAt?: string | null }>(
          sourceCatalogQueryOptions(db!).queryKey,
        )?.fetchedAt ?? fetchedAt;
      if (!isCatalogStale(latestFetchedAt, now)) return { kind: 'fresh' as const };
      const lastAttempt = lastBackgroundRefreshByClient.get(queryClient) ?? null;
      if (lastAttempt !== null && now - lastAttempt < STORE_REFRESH_THROTTLE_MS) {
        return { kind: 'fresh' as const };
      }
      lastBackgroundRefreshByClient.set(queryClient, now);
      return refreshSourceCatalogNow(db!, queryClient);
    },
    enabled,
    retry: false,
    staleTime: STORE_REFRESH_THROTTLE_MS,
    refetchOnWindowFocus: false,
    meta: { feedback: { surface: 'silent' }, providerNetwork: true },
  });
}

function useSilentShopUpdates({
  db,
  online,
  sources,
}: {
  readonly db: LocalDataHandle | null;
  readonly online: boolean;
  readonly sources: readonly StoreSource[];
}): void {
  const queryClient = useQueryClient();
  const attempted = getAttemptedAutoUpdates(queryClient);
  const targets = selectAutoUpdateTargets(sources, db !== null && online).filter(
    ({ id, version }) => !attempted.has(`${id}@${version}`),
  );
  const key = targets.map(({ id, version }) => `${id}@${version}`).join(',');

  // Quietly apply verified non-escalating updates in the background; updates that require
  // permission review are never included here and stay gated behind user confirmation.
  useQuery({
    queryKey: ['store', 'auto-update', key],
    queryFn: async () => {
      const pending = targets.filter(({ id, version }) => {
        const targetKey = `${id}@${version}`;
        if (attempted.has(targetKey)) return false;
        attempted.add(targetKey);
        return true;
      });
      if (pending.length === 0) return [];
      const results = await Promise.all(
        pending.map(({ id, version }) => applyVerifiedShopUpdate(db!, id, version)),
      );
      if (results.some(Boolean)) {
        void queryClient.invalidateQueries({ queryKey: storeQueryKey });
        void queryClient.invalidateQueries({ queryKey: extensionsQueryKeys.all });
        void queryClient.invalidateQueries({ queryKey: searchQueryKeys.providers() });
        void queryClient.invalidateQueries({ queryKey: discoverQueryKeys.providers() });
      }
      return results;
    },
    enabled: targets.length > 0,
    retry: false,
    staleTime: Infinity,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    meta: { feedback: { surface: 'silent' }, providerNetwork: true },
  });
}

/** The saved answers the store is made of, and background catalog refreshes when missing or stale. */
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
  const canRefresh = enabled && signedIn && online && saved.data !== undefined;
  // A reader who opens the store with nothing saved should not wait for the next sync pass.
  // Outside the catalogue's own key, which each refresh invalidates.
  const first = useQuery({
    queryKey: ['store', 'first-refresh'],
    queryFn: () => refreshSourceCatalogNow(db!, queryClient),
    enabled: canRefresh && catalog === null,
    retry: false,
    // An answer from before a sign-in says nothing about this session.
    staleTime: 0,
    meta: { feedback: { surface: 'silent' }, providerNetwork: true },
  });

  useStaleCatalogRefresh({
    db,
    queryClient,
    enabled: canRefresh && catalog !== null,
    fetchedAt: saved.data?.fetchedAt,
  });

  const unreadable =
    dbStatus === 'error' || [session, settings, saved, device].some((query) => query.isError);

  return {
    db: enabled ? db : null,
    unreadable,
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

  const ready = [session, settings, saved, device].every((query) => query.data !== undefined);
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

  useSilentShopUpdates({ db: reads.db, online, sources: built });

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

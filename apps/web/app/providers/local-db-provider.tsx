import {
  createContext,
  use,
  useCallback,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import { msg } from '@lingui/core/macro';
import { useQueryClient } from '@tanstack/react-query';
import type { AppDrizzleDb } from '@app/db';
import { loadDesktopDns, watchDesktopDns } from '@/features/settings';
import { i18n } from '@/i18n/runtime';
import { failureMessage } from '../lib/app-feedback.js';
import { syncProviderNetworkAllowlistReported } from '../lib/provider-allowlist-sync.js';
import {
  flushLocalDb,
  getLocalDb,
  resetLocalDb,
  setPersistenceErrorHandler,
  watchLocalDbForExternalChanges,
} from '../lib/local-db.js';
import { shouldRefetchAfterLocalDbChange } from '../lib/local-db-invalidation.js';
import { hasDesktopBridge } from '../features/diagnostics/create-app-platform-adapter.js';
import { readSyncConfig } from '../features/sync/config.js';
import { connectGatewayAccess, readGatewayConfig } from '../lib/gateway-routing.js';
import { localDataProbe } from '../lib/local-data-probe.js';
import { setRouteDataDb } from '../lib/route-data.js';
import { startSavedResults } from '../lib/saved-results.js';

export type LocalDbStatus = 'loading' | 'ready' | 'error';

/** Lazy graphs load after the database opens; kept out of the component for React Compiler. */
const loadSyncScheduler = () => import('../lib/sync-scheduler.js');
const loadFirstPartyProviders = () => import('../lib/first-party-providers.js');
const loadProviderRegistry = () => import('../lib/provider-registry.js');
const loadMangaRefreshQueue = () => import('../lib/manga-refresh-queue.js');

interface LocalDbContextValue {
  readonly status: LocalDbStatus;
  readonly db: AppDrizzleDb | null;
  readonly errorMessage: string | null;
  /** Last durable-write failure, surfaced by the shell banner. */
  readonly persistenceError: string | null;
  readonly retry: () => void;
  readonly retryPersistence: () => void;
  /** Reports a durable-write failure from a caller outside the flush path. */
  readonly reportPersistenceError: (message: string) => void;
}

const LocalDbContext = createContext<LocalDbContextValue>({
  status: 'loading',
  db: null,
  errorMessage: null,
  persistenceError: null,
  retry: () => {},
  retryPersistence: () => {},
  reportPersistenceError: () => {},
});

function formatDbError(error: unknown): string {
  return failureMessage(
    error,
    i18n._(
      msg({ id: 'notices.localDb.openFailed', message: 'The local library could not be opened.' }),
    ),
  );
}

function logDbInitFailure(error: unknown): void {
  const message = formatDbError(error);
  // oxlint-disable-next-line no-console -- ruling: web-console-diagnostics: this sink carries the Error object (stack + cause) that the `errorMessage` state below cannot; without it a dev has nothing to inspect when the DB fails to open. No logger dependency is in scope.
  // react-doctor-disable-next-line eslint/no-console -- ruling: web-console-diagnostics: this sink carries the Error object (stack + cause) that the `errorMessage` state below cannot; without it a dev has nothing to inspect when the DB fails to open. No logger dependency is in scope.
  console.error('[LocalDbProvider] Failed to initialize local database:', message, error);
}

export function LocalDbProvider({ children }: { children: ReactNode }) {
  const [value, setValue] = useState<
    Omit<LocalDbContextValue, 'retry' | 'retryPersistence' | 'reportPersistenceError'>
  >({
    status: 'loading',
    db: null,
    errorMessage: null,
    persistenceError: null,
  });
  const [attempt, setAttempt] = useState(0);
  const [handleVersion, setHandleVersion] = useState(0);
  const queryClient = useQueryClient();

  const retry = useCallback(() => {
    resetLocalDb();
    setRouteDataDb(null);
    setValue({ status: 'loading', db: null, errorMessage: null, persistenceError: null });
    setAttempt((current) => current + 1);
  }, []);

  const retryPersistence = useCallback(() => {
    setValue((current) => ({ ...current, persistenceError: null }));
    void flushLocalDb();
  }, []);

  const reportPersistenceError = useCallback((message: string) => {
    setValue((current) => ({ ...current, persistenceError: message }));
  }, []);

  // react-doctor-disable-next-line team-conventions/no-use-effect -- ruling: web-effect-db-open: opening the IndexedDB/WASM session is a true external-system boundary with an async result; only an effect can start it per `attempt` and cancel on unmount.
  useEffect(() => {
    let cancelled = false;
    let stopRefreshQueue: (() => void) | undefined;
    let stopSyncScheduler: (() => void) | undefined;
    const stopSavedResults = startSavedResults();
    const stopDns = watchDesktopDns(queryClient);
    // Start the lazy provider/queue graphs beside the database open, not after it.
    const firstPartyProviders = loadFirstPartyProviders();
    const providerRegistry = loadProviderRegistry();
    const mangaRefreshQueue = loadMangaRefreshQueue();

    void localDataProbe()
      .then(() => getLocalDb())
      .then(async (handle) => {
        if (cancelled) return;
        await loadDesktopDns(handle);
        if (cancelled) return;
        try {
          const [{ installFirstPartyProviders }, { refreshRecipeProviderBindings }] =
            await Promise.all([firstPartyProviders, providerRegistry]);
          await installFirstPartyProviders(handle);
          // Recipe bindings are rebuilt from the install table before queries run.
          await refreshRecipeProviderBindings(handle);
        } catch (seedError) {
          // oxlint-disable-next-line no-console -- ruling: web-console-diagnostics: a skipped seed is non-fatal and never reaches `errorMessage` or the UI, so this warn is the only signal that a bundled provider is missing.
          // react-doctor-disable-next-line eslint/no-console -- ruling: web-console-diagnostics: a skipped seed is non-fatal and never reaches `errorMessage` or the UI, so this warn is the only signal that a bundled provider is missing.
          console.warn('[LocalDbProvider] Provider seeding skipped:', seedError);
        }
        // Main needs the same domain table before the first provider request; a
        // failure is reported with a retry, and main stays fail-closed until then.
        await syncProviderNetworkAllowlistReported(handle);

        if (!cancelled) {
          // Pending provider refreshes (O5) resume from the persisted queue here
          // and on every reconnect, without adding a React effect of their own.
          const { startMangaRefreshQueue } = await mangaRefreshQueue;
          if (cancelled) return;
          stopRefreshQueue = startMangaRefreshQueue(handle, queryClient);
          // Route loaders warm a page's queries only against a database that is ready.
          setRouteDataDb(handle);
          // Point the web gateway at this database immediately, before the sync
          // graph loads: provider rails can fire (and 403) inside the import
          // gap, and a token asked for before registration reads as signed
          // out — the rail then settles direct-only. Registration is inert
          // until asked; the loader lazy-loads the sync module on first use.
          const gatewaySyncConfig = readSyncConfig();
          if (gatewaySyncConfig !== null && !hasDesktopBridge() && readGatewayConfig() !== null) {
            connectGatewayAccess(async () => {
              const syncModule = await loadSyncScheduler();
              return syncModule.readGatewayAccessFor(handle, gatewaySyncConfig);
            });
          }
          setValue((current) => ({ ...current, status: 'ready', db: handle, errorMessage: null }));
          // An already signed-in device syncs once the database is ready, and again when
          // the network returns; a signed-out device makes no request (spec S1/S2). The
          // sync graph loads after the ready commit, so it never gates the first paint.
          const startSync = async () => {
            const syncModule = await loadSyncScheduler();
            if (cancelled) return;
            stopSyncScheduler = syncModule.startSyncScheduler(handle, queryClient);
          };
          void startSync().catch(() => {
            // Sync stays off; the settings surface reports its own state.
          });
        }
      })
      .catch((error: unknown) => {
        logDbInitFailure(error);
        if (!cancelled) {
          setRouteDataDb(null);
          setValue((current) => ({
            ...current,
            status: 'error',
            db: null,
            errorMessage: formatDbError(error),
          }));
        }
      });

    return () => {
      cancelled = true;
      stopDns?.();
      stopSavedResults();
      stopRefreshQueue?.();
      stopSyncScheduler?.();
      connectGatewayAccess(undefined);
      setRouteDataDb(null);
    };
  }, [attempt, queryClient]);

  // react-doctor-disable-next-line team-conventions/no-use-effect -- ruling: web-effect-sink-registration: `setPersistenceErrorHandler` is a module-level sink in the local-db lib; registering and clearing it is subscription bookkeeping, not derivable state.
  useEffect(() => {
    setPersistenceErrorHandler((message) => {
      setValue((current) => ({ ...current, persistenceError: message }));
    });
    return () => {
      setPersistenceErrorHandler(null);
    };
  }, []);

  // react-doctor-disable-next-line team-conventions/no-use-effect -- ruling: web-effect-external-subscriptions: subscribes to the browser's storage/visibilitychange events and owns the unmount flush.
  useEffect(() => {
    if (value.status !== 'ready') return;

    const unsubscribe = watchLocalDbForExternalChanges((handle) => {
      // Replace the handle on the next render; invalidation happens in the
      // effect below so observers refetch with the fresh handle.
      setRouteDataDb(handle);
      setValue((current) => ({ ...current, status: 'ready', db: handle, errorMessage: null }));
      setHandleVersion((version) => version + 1);
    });

    return () => {
      unsubscribe();
      // Client-side route change: the document survives, so this flush commits.
      // There is deliberately no unload path: an IndexedDB transaction opened
      // from `pagehide` never completes once the document is discarded, so the
      // scheduled post-mutation flush is the only durability point that works.
      void flushLocalDb();
    };
  }, [value.status]);

  // react-doctor-disable-next-line team-conventions/no-use-effect -- ruling: web-effect-query-cache-sync: the cross-tab snapshot handler swaps the handle; invalidating here (after the commit that closes over the new handle) is what makes observers refetch against it.
  useEffect(() => {
    if (value.status !== 'ready' || handleVersion === 0) return;
    // Only the queries that read the local database converge from a change; a
    // provider-network read would refetch its own failure log back into itself.
    void queryClient.invalidateQueries({ predicate: shouldRefetchAfterLocalDbChange });
  }, [handleVersion, queryClient, value.status]);

  const contextValue = useMemo<LocalDbContextValue>(
    () => ({ ...value, retry, retryPersistence, reportPersistenceError }),
    [value, retry, retryPersistence, reportPersistenceError],
  );

  return <LocalDbContext value={contextValue}>{children}</LocalDbContext>;
}

export function useLocalDb(): AppDrizzleDb | null {
  const { status, db } = use(LocalDbContext);
  return status === 'ready' ? db : null;
}

export function useLocalDbStatus(): LocalDbStatus {
  return use(LocalDbContext).status;
}

/** Formatted failure from the last attempt to open the local database. */
export function useLocalDbError(): string | null {
  return use(LocalDbContext).errorMessage;
}

export function useLocalDbRetry(): () => void {
  return use(LocalDbContext).retry;
}

export function usePersistenceError(): string | null {
  return use(LocalDbContext).persistenceError;
}

export function useRetryPersistence(): () => void {
  return use(LocalDbContext).retryPersistence;
}

export function useReportPersistenceError(): (message: string) => void {
  return use(LocalDbContext).reportPersistenceError;
}

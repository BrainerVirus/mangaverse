import type { AppDrizzleDb } from '@app/db/browser';
import type {
  DataHostChangeEvent,
  DataHostClient,
  DataHostClientPort,
  PersistentDatabase,
} from '@app/db/browser';
import { msg } from '@lingui/core/macro';
import { notify } from '@app/design-system';
import type { AppResult } from '@app/shared';
import { i18n } from '@/i18n/runtime';
import { failureMessage, feedback } from './app-feedback.js';
import type { MergingSnapshotStore } from './browser-data-host/fallback-snapshot-merge.js';
import type { BrowserDataHostClient } from './browser-data-host/index.js';
import {
  loadBundledMigrations,
  loadSqlJs,
  resolveInitSqlJs,
  resolveWasmAssetUrl,
} from './local-db-bootstrap.js';
import { createFlushCoordinator } from './local-db-flush.js';
import { browserAuthStore } from './browser-data-host/auth-store.js';
import { readSyncConfig } from '../features/sync/config.js';

// Re-exported because the local-db tests and any interop fix live here historically.
export { resolveInitSqlJs, resolveWasmAssetUrl };

let dbPromise: Promise<PersistentDatabase> | undefined;
/** The Electron data host's handle; `null` when its import failed and sql.js stays in use. */
let hostPromise: Promise<AppDrizzleDb | null> | undefined;
/** The connected data host client (Electron or the browser owner); `null` on the fallback. */
let hostClient: DataHostClient | null = null;
/** The browser Worker data host once it mounted; `null` before or on the IndexedDB fallback. */
let browserHostClient: BrowserDataHostClient | null = null;
/** The fallback's snapshot store, which merges a concurrent tab's snapshot (FU13). */
let fallbackStore: MergingSnapshotStore | null = null;
let generation = 0;
let flushTimer: ReturnType<typeof setTimeout> | null = null;

export function resetLocalDb(): void {
  const session = dbPromise;
  dbPromise = undefined;
  hostPromise = undefined;
  hostClient = null;
  fallbackStore = null;
  browserHostPromise = undefined;
  browserHostClient?.dispose();
  browserHostClient = null;
  generation += 1;
  if (session !== undefined) {
    // Close the WASM database so retries do not leak memory.
    void session.then((handle) => handle.close()).catch(() => {});
  }
}

/** Opens (or returns) the durable local database session. */
export function getLocalDbSession(): Promise<PersistentDatabase> {
  if (typeof window === 'undefined') {
    return Promise.reject(new Error('Local DB is only available in the browser'));
  }

  if (dbPromise === undefined) {
    const holder: { current?: Promise<PersistentDatabase> } = {};
    const attempt = (async () => {
      try {
        const [
          SQL,
          migrations,
          { openPersistentDatabase, configureSyncService },
          { createIndexedDbPersistedBytesStore },
          { createMergingSnapshotStore },
        ] = await Promise.all([
          loadSqlJs(),
          loadBundledMigrations(),
          import('@app/db/browser').then(async (db) => {
            await db.loadLocalProcedures();
            return db;
          }),
          import('./persisted-bytes-idb.js'),
          import('./browser-data-host/fallback-snapshot-merge.js'),
        ]);

        // Another tab's newer snapshot is merged with this tab's rows instead of replacing them.
        const store = createMergingSnapshotStore(
          createIndexedDbPersistedBytesStore(),
          SQL,
          migrations,
        );
        configureSyncService(readSyncConfig());
        fallbackStore = store;
        return openPersistentDatabase({
          authStore: browserAuthStore(),
          sqlModule: SQL,
          store,
          // Coalesced snapshot writes after every mutation; unload is a fallback,
          // not the only durability point.
          onMutation: () => {
            mutationSeq += 1;
            scheduleLocalDbFlush();
            for (const listener of sessionListeners) listener({ kind: 'resync' });
          },
          migrations,
        });
      } catch (error) {
        // Only clear the slot when this attempt is still the current one; a
        // retry that created a newer promise must not be clobbered.
        if (dbPromise === holder.current) {
          dbPromise = undefined;
        }
        throw error;
      }
    })();
    holder.current = attempt;
    dbPromise = attempt;
  }
  return dbPromise;
}

interface DataHostBridge {
  connect(): Promise<AppResult<void>>;
}

/** Present only in the Electron app, where the preload exposes it. */
function dataHostBridge(): DataHostBridge | undefined {
  return (window as { mangaverseDataHost?: DataHostBridge }).mangaverseDataHost;
}

/** The window message the preload posts with the data host port. */
const DATA_HOST_PORT_MESSAGE = 'mangaverse:data-host-port';

function portOf(event: MessageEvent): MessagePort | undefined {
  const [port] = event.ports;
  return event.source === window && event.data === DATA_HOST_PORT_MESSAGE ? port : undefined;
}

function receiveDataHostPort(bridge: DataHostBridge): Promise<MessagePort> {
  return new Promise((resolve, reject) => {
    const onMessage = (event: MessageEvent) => {
      const port = portOf(event);
      if (!port) return;
      window.removeEventListener('message', onMessage);
      resolve(port);
    };
    window.addEventListener('message', onMessage);
    void bridge.connect().then(
      async (result) => {
        if (result.ok) return;
        window.removeEventListener('message', onMessage);
        const { DataHostError } = await import('@app/db/browser');
        reject(new DataHostError(result.error));
      },
      (error: unknown) => {
        window.removeEventListener('message', onMessage);
        reject(error);
      },
    );
  });
}

function clientPort(port: MessagePort): DataHostClientPort {
  return {
    postMessage: (request) => port.postMessage(request),
    onMessage: (listener) => {
      port.onmessage = (event) => listener(event.data);
    },
    close: () => port.close(),
  };
}

/**
 * Main restarted a host that stopped and handed this window a port to it. The handle every
 * caller holds stays the same object, so nothing re-renders to pick it up; the user is told,
 * since a save that was in flight when it stopped ends as `crashed`: it may or may not have
 * been saved, so the message asks them to check rather than to redo it.
 */
async function reconnectDataHost(client: DataHostClient, port: MessagePort): Promise<void> {
  const reopened = await client.reconnect(clientPort(port));
  if (!reopened.ok) {
    const { DataHostError } = await import('@app/db/browser');
    feedback.onFailure(new DataHostError(reopened.error), {
      source: 'data-host.reconnect',
      feedback: {
        surface: 'toast',
        message: i18n._(
          msg({
            id: 'notices.localDb.reopenFailed',
            message: 'The local library could not be reopened.',
          }),
        ),
      },
    });
    return;
  }
  feedback.log(
    { code: 'data-host.restarted', message: 'The data host restarted.' },
    'data-host.reconnect',
  );
  notify.failure({
    key: 'data-host.restarted',
    message: i18n._(
      msg({
        id: 'notices.localDb.restarted',
        message:
          'The local library stopped and was restarted. Saved changes are safe. A change that was saving may not have been saved, so check it.',
      }),
    ),
  });
}

/** Listeners on the sql.js session, which has no host to say what changed. */
const sessionListeners = new Set<(event: DataHostChangeEvent) => void>();

/**
 * Hears committed changes: the data host's batches (ADR 0001, decision 6), or, on the web and
 * the sql.js fallback, a `resync` after each local write.
 */
export function subscribeToLocalChanges(
  listener: (event: DataHostChangeEvent) => void,
): () => void {
  if (hostClient !== null) return hostClient.onChange(listener);
  sessionListeners.add(listener);
  return () => {
    sessionListeners.delete(listener);
  };
}

/** Keeps the window's handle on a host it may reconnect to after a host restart. */
function attachHostClient(client: DataHostClient): void {
  hostClient = client;
  window.addEventListener('message', (event) => {
    const next = portOf(event);
    // A retry after a reset connects a new client; this one is done.
    if (next && hostClient === client) void reconnectDataHost(client, next);
  });
}

/**
 * Connects to the Electron data host, where SQLite runs natively (ADR 0001). On the first
 * start without a native database, the sql.js snapshot is handed over once to be imported;
 * the snapshot itself is only read. Before that import, the renderer-data coordinator (#213)
 * moves IndexedDB page and cover bytes into the page store, so the verified copy rewrites
 * their pointers in the same pass. A failed snapshot import resolves `null` so the window
 * keeps using that snapshot, and the next start tries again.
 */
async function openDataHost(bridge: DataHostBridge): Promise<AppDrizzleDb | null> {
  const [{ createDataHostClient, DataHostError, DATA_HOST_ERROR }, port] = await Promise.all([
    import('@app/db/browser'),
    receiveDataHostPort(bridge),
  ]);
  const client = createDataHostClient(clientPort(port));
  const status = await client.status();
  if (!status.ok) throw new DataHostError(status.error);

  let snapshot: Uint8Array | null = null;
  if (!status.value.open && !status.value.nativeExists) {
    const { createIndexedDbPersistedBytesStore } = await import('./persisted-bytes-idb.js');
    const { cleanBrowserSnapshot } = await import('@app/db/browser');
    snapshot = await cleanBrowserSnapshot(createIndexedDbPersistedBytesStore(), loadSqlJs);
  }

  const { createRendererImportDeps, runRendererDataImport } =
    await import('./renderer-data-import.js');
  const importDeps = createRendererImportDeps(
    (bytes, rewrites) => client.open(bytes, rewrites),
    async (rewrites) => {
      // A #210 profile already holds its rows; move their cache pointers in one transaction.
      const applied = await client.handle.call('rewriteCacheBlobKeys', [rewrites]);
      return typeof applied === 'number' ? applied : 0;
    },
    snapshot,
  );
  // A marker without its native database is a lost verified state (the profile was pruned or
  // restored partially), so the move runs again rather than opening a half-made profile.
  const needsRestore = !status.value.open && !status.value.nativeExists && snapshot !== null;
  const deps =
    importDeps === undefined
      ? undefined
      : needsRestore
        ? { ...importDeps, force: true }
        : importDeps;

  if (deps !== undefined) {
    const outcome = await runRendererDataImport(deps);
    if (outcome.status === 'complete') {
      attachHostClient(client);
      return client.handle;
    }
    if (outcome.status === 'failed') {
      // The host opened before the failure: the window keeps using it, with a visible retry.
      if (outcome.hostOpened && outcome.openResult?.ok === true) {
        attachHostClient(client);
        return client.handle;
      }
      // Never opened: no native file exists, so the untouched sql.js snapshot stays in use.
      if (outcome.openResult !== null && !outcome.openResult.ok) {
        if (outcome.openResult.error.code !== DATA_HOST_ERROR.importFailed) {
          throw new DataHostError(outcome.openResult.error);
        }
      }
      return null;
    }
    // Nothing to move; fall through and open the host the ordinary way.
  }

  const opened = await client.open(snapshot);
  if (opened.ok) {
    attachHostClient(client);
    return client.handle;
  }
  if (opened.error.code !== DATA_HOST_ERROR.importFailed) throw new DataHostError(opened.error);
  return null;
}

/**
 * The `db` repositories take: the data host's handle in the Electron app, the browser
 * Worker host on the web where OPFS and Web Locks exist, and the sql.js session's Drizzle
 * handle on the fallback (and in Electron after a failed import).
 */
export async function getLocalDb(): Promise<AppDrizzleDb> {
  const bridge = typeof window === 'undefined' ? undefined : dataHostBridge();
  if (bridge !== undefined) {
    if (hostPromise === undefined) {
      const attempt = openDataHost(bridge);
      hostPromise = attempt;
      // A failed connect is retried on the next call rather than cached.
      void attempt.then(undefined, () => {
        if (hostPromise === attempt) hostPromise = undefined;
      });
    }
    const handle = await hostPromise;
    if (handle !== null) return handle;
  }
  const browserHost = await getBrowserDataHost();
  if (browserHost !== null) return browserHost.handle;
  return stableSessionHandle(await getLocalDbSession());
}

const stableHandles = new WeakMap<PersistentDatabase, AppDrizzleDb>();

/**
 * The fallback session swaps its Drizzle handle when another tab commits, and closes the one
 * from two syncs ago. Long-lived holders (the gateway token loader, the sync scheduler, the
 * refresh queue) cannot all re-read it, and one that kept the first handle read a closed
 * database: every gateway token lookup then answered "signed out". This handle stays the same
 * for the session's lifetime and reads the session's current one on every access, like the
 * Worker host's handle does.
 */
function stableSessionHandle(session: PersistentDatabase): AppDrizzleDb {
  const existing = stableHandles.get(session);
  if (existing !== undefined) return existing;
  // The first handle is only the Proxy's typed target; every trap reads the current one.
  const handle = new Proxy(session.db, {
    get: (_target, key) => Reflect.get(session.db, key),
    has: (_target, key) => Reflect.has(session.db, key),
    getPrototypeOf: () => Reflect.getPrototypeOf(session.db),
  });
  stableHandles.set(session, handle);
  return handle;
}

let browserHostPromise: Promise<BrowserDataHostClient | null> | undefined;

/**
 * Mounts the browser data host when its capabilities exist (a dedicated Worker, OPFS
 * sync access and Web Locks). `null` means this browser keeps today's main-thread
 * sql.js + IndexedDB path, which is also the fallback when the host cannot start.
 */
async function getBrowserDataHost(): Promise<BrowserDataHostClient | null> {
  if (typeof window === 'undefined' || dataHostBridge() !== undefined) return null;
  if (browserHostPromise === undefined) {
    const attempt = (async () => {
      const { createBrowserDataHost } = await import('./browser-data-host/index.js');
      const client = await createBrowserDataHost();
      if (client !== null) {
        browserHostClient = client;
        hostClient = client;
      }
      return client;
    })();
    browserHostPromise = attempt;
    void attempt.then(undefined, () => {
      if (browserHostPromise === attempt) browserHostPromise = undefined;
    });
  }
  return browserHostPromise;
}

const SYNC_NOTIFY_KEY = 'mangaverse.local-db.version';
let mutationSeq = 0;

let persistenceErrorHandler: ((message: string | null) => void) | null = null;

/** Registers the UI sink for durable-write failures; pass null to clear. */
export function setPersistenceErrorHandler(
  handler: ((message: string | null) => void) | null,
): void {
  persistenceErrorHandler = handler;
}

async function flushOnce(): Promise<{ status: 'saved' | 'reloaded' }> {
  if (dbPromise === undefined) return { status: 'saved' };
  const openedAt = generation;
  const session = await dbPromise;
  // A reset while this flush awaited replaces the session; skip the stale one.
  if (openedAt !== generation) return { status: 'saved' };
  const seqAtStart = mutationSeq;
  const result = await session.flush();
  if (result.status === 'reloaded') {
    await session.syncFromStore();
    return { status: 'reloaded' };
  }
  // The write merged this tab's rows into another tab's newer snapshot: swap the merged copy
  // in so this tab shows both. A write since the export waits for its own flush, which merges
  // it the same way and reloads then.
  if (fallbackStore?.needsReload() === true && mutationSeq === seqAtStart) {
    await session.syncFromStore();
    for (const listener of sessionListeners) listener({ kind: 'resync' });
  }
  // Ping other tabs; storage events do not fire in the writing tab.
  try {
    localStorage.setItem(SYNC_NOTIFY_KEY, String(Date.now()));
  } catch {
    // A blocked storage notification must not fail the committed write.
  }
  return { status: 'saved' };
}

const flushCoordinator = createFlushCoordinator({
  flushOnce,
  currentSeq: () => mutationSeq,
});

/** Durability point; resolves only once writes known at call time are durable. */
export async function flushLocalDb(): Promise<void> {
  try {
    if (browserHostClient !== null) {
      await browserHostClient.flush();
    } else {
      await flushCoordinator.request();
    }
    persistenceErrorHandler?.(null);
  } catch (error) {
    // Surface the failure for the UI and keep it out of unhandled rejections.
    persistenceErrorHandler?.(
      failureMessage(
        error,
        i18n._(
          msg({
            id: 'notices.persistence.saveUnfinished',
            message: 'The local save did not finish.',
          }),
        ),
      ),
    );
    // oxlint-disable-next-line no-console -- ruling: web-console-diagnostics: the handler above forwards only the message to the banner; the Error object here keeps the stack for a dev.
    // react-doctor-disable-next-line eslint/no-console -- ruling: web-console-diagnostics: the handler above forwards only the message to the banner; the Error object here keeps the stack for a dev.
    console.error('[local-db] Failed to persist database snapshot:', error);
  }
}

/**
 * Re-syncs the in-memory database after another tab committed a snapshot.
 * Returns the session's stable handle, which now reads the synced copy, or null
 * when there is nothing to sync.
 */
async function syncLocalDbFromOtherTab(): Promise<AppDrizzleDb | null> {
  if (dbPromise === undefined) return null;
  const openedAt = generation;
  const session = await dbPromise;
  // A reset while this sync awaited closes the session; reviving it would leak
  // a live handle nothing owns.
  if (openedAt !== generation) return null;
  // Persist this tab's unflushed writes first: a sync replaces the working copy, so a write
  // that has not reached the store yet would be dropped (FU13). The flush merges it into the
  // other tab's snapshot.
  let seq: number;
  do {
    seq = mutationSeq;
    await flushCoordinator.request();
  } while (seq !== mutationSeq);
  if (openedAt !== generation) return null;
  await session.syncFromStore();
  // Re-check: a reset can also land while syncFromStore was in flight.
  if (openedAt !== generation) return null;
  return stableSessionHandle(session);
}

/** Invokes `onExternalChange` when another tab commits a snapshot. */
export function watchLocalDbForExternalChanges(
  onExternalChange: (db: AppDrizzleDb) => void,
): () => void {
  // The Worker host already broadcasts committed changes between tabs; its handle is
  // stable, so a remote write only needs the queries invalidated. Focus is the same
  // convergence point the IndexedDB path uses, in case an event arrived while hidden.
  if (browserHostClient !== null) {
    const client = browserHostClient;
    const notify = () => onExternalChange(client.handle);
    const unsubscribe = client.onExternalChange(notify);
    const visibilityListener = () => {
      if (document.visibilityState === 'visible') notify();
    };
    document.addEventListener('visibilitychange', visibilityListener);
    window.addEventListener('focus', notify);
    return () => {
      unsubscribe();
      document.removeEventListener('visibilitychange', visibilityListener);
      window.removeEventListener('focus', notify);
    };
  }
  // Retired handles stay open for one generation (see openPersistentDatabase),
  // so syncing while hidden cannot break an in-flight query.
  const trySync = () => {
    void syncLocalDbFromOtherTab()
      .then((handle) => {
        if (handle !== null) onExternalChange(handle);
      })
      .catch((error: unknown) => {
        // A rejected store read must not become an unhandled rejection.
        // oxlint-disable-next-line no-console -- ruling: web-console-diagnostics: the cross-tab sync failure has no UI surface at all, so this is the only record that it happened.
        // react-doctor-disable-next-line eslint/no-console -- ruling: web-console-diagnostics: the cross-tab sync failure has no UI surface at all, so this is the only record that it happened.
        console.error('[local-db] Cross-tab sync failed:', error);
      });
  };
  const storageListener = (event: StorageEvent) => {
    if (event.key === SYNC_NOTIFY_KEY) trySync();
  };
  const visibilityListener = () => {
    if (document.visibilityState === 'visible') trySync();
  };
  window.addEventListener('storage', storageListener);
  document.addEventListener('visibilitychange', visibilityListener);
  return () => {
    window.removeEventListener('storage', storageListener);
    document.removeEventListener('visibilitychange', visibilityListener);
  };
}

/** Coalesces same-turn mutations; don't leave the snapshot to an unload callback. */
function scheduleLocalDbFlush(): void {
  if (flushTimer !== null) {
    clearTimeout(flushTimer);
  }
  flushTimer = setTimeout(() => {
    flushTimer = null;
    void flushLocalDb();
  }, 0);
}

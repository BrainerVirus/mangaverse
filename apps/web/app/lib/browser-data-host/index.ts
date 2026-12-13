// The browser data host as the app sees it: a stable DataHostClient that either owns the
// OPFS database in this tab's Worker or relays calls to the owning tab over a
// BroadcastChannel. Web Locks elect the one owner; a tab that is already open waits on
// the lock and takes over when the owner closes (W8, ADR 0003).
import type {
  DataHostChangeEvent,
  DataHostClient,
  DataHostClientPort,
  DataHostOpenResult,
  DataHostStatus,
} from '@app/db/browser';
import { DATA_HOST_HANDLE, cleanBrowserSnapshot } from '@app/db/browser';
import { loadSqlJs } from '../local-db-bootstrap.js';
import { createAppError, err, type AppError, type AppResult } from '@app/shared';
import { createIndexedDbPersistedBytesStore } from '../persisted-bytes-idb.js';
import type {
  BrowserHostReply,
  BrowserHostRequest,
  BrowserOwnerMessage,
  BrowserRemoteMessage,
} from './protocol.js';

export interface BrowserDataHostClient extends DataHostClient {
  /** Flushes every write received so far; resolves only once it is durable. */
  flush(): Promise<void>;
  /** Fires only for a change this tab did not make. */
  onExternalChange(listener: () => void): () => void;
  /** True when this tab currently owns the OPFS database. */
  isOwner(): boolean;
  dispose(): void;
}

const LOCK_NAME = 'mangaverse.browser-data-host';
const CHANNEL_NAME = 'mangaverse.browser-data-host.channel';
const PROBE_DIRECTORY = 'mangaverse-probe';
const PROBE_FILE = 'probe';
const PING_KEY = 'mangaverse.local-db.version';
const REQUEST_TIMEOUT_MS = 30_000;

/** A retryable failure to open the Worker host after the lock was taken (F3). */
export class BrowserDataHostError extends Error {
  readonly retryable = true;

  constructor(message: string, cause?: unknown) {
    super(message, cause === undefined ? undefined : { cause });
    this.name = 'BrowserDataHostError';
  }
}

/** The parts of the API this module feature-detects; exported for the fallback unit test. */
export interface BrowserHostCapabilities {
  readonly dedicatedWorker: boolean;
  readonly messageChannel: boolean;
  readonly broadcastChannel: boolean;
  readonly webLocks: boolean;
  readonly opfs: boolean;
  readonly syncAccessHandle: boolean;
  readonly secureContext: boolean;
}

export function detectBrowserHostSupport(
  candidate: Partial<BrowserHostCapabilities> = browserCapabilities(),
): boolean {
  return (
    candidate.dedicatedWorker === true &&
    candidate.messageChannel === true &&
    candidate.broadcastChannel === true &&
    candidate.webLocks === true &&
    candidate.opfs === true &&
    candidate.syncAccessHandle === true &&
    candidate.secureContext === true
  );
}

function browserCapabilities(): BrowserHostCapabilities {
  const navigatorLike = globalThis.navigator as
    | (Navigator & { locks?: { request?: unknown } })
    | undefined;
  const storage = navigatorLike?.storage as StorageManager | undefined;
  // `createSyncAccessHandle` is only exposed inside a Worker, so it cannot be probed
  // here. The Worker confirms it while opening OPFS; a failure there falls back.
  const opfs = typeof storage?.getDirectory === 'function';
  return {
    dedicatedWorker: typeof globalThis.Worker === 'function',
    messageChannel: typeof globalThis.MessageChannel === 'function',
    broadcastChannel: typeof globalThis.BroadcastChannel === 'function',
    webLocks: typeof navigatorLike?.locks?.request === 'function',
    opfs,
    syncAccessHandle: opfs,
    secureContext: globalThis.isSecureContext !== false,
  };
}

interface BrowserLockManager {
  request<T>(
    name: string,
    options: {
      readonly mode: 'exclusive' | 'shared';
      readonly ifAvailable?: boolean;
      readonly signal?: AbortSignal;
    },
    callback: (lock: { readonly name: string } | null) => T,
  ): Promise<T>;
}

export type { BrowserLockManager };

function lockManager(): BrowserLockManager | undefined {
  const locks = (globalThis.navigator as Navigator & { locks?: BrowserLockManager }).locks;
  return typeof locks?.request === 'function' ? locks : undefined;
}

/**
 * Probes OPFS write access before any tab takes the lock (F3). Every tab runs the same
 * probe, so a browser without usable OPFS lands all of them on the IndexedDB fallback
 * instead of one tab failing into IDB while the others relay into a dead channel.
 */
async function probeBrowserDataHostSupport(): Promise<boolean> {
  if (!detectBrowserHostSupport()) return false;
  const storage = (globalThis.navigator as Navigator | undefined)?.storage;
  if (storage?.getDirectory === undefined) return false;
  // A per-tab directory: two tabs probing at once must not remove each other's file.
  const probeDirectory =
    typeof crypto?.randomUUID === 'function'
      ? `${PROBE_DIRECTORY}-${crypto.randomUUID()}`
      : `${PROBE_DIRECTORY}-${Math.random().toString(36).slice(2)}`;
  return storage
    .getDirectory()
    .then(async (root) => {
      const directory = await root.getDirectoryHandle(probeDirectory, { create: true });
      const file = await directory.getFileHandle(PROBE_FILE, { create: true });
      if (typeof file.createWritable !== 'function') return false;
      const writable = await file.createWritable();
      await writable.write(new ArrayBuffer(1));
      await writable.close();
      await root.removeEntry(probeDirectory, { recursive: true }).catch(() => undefined);
      return true;
    })
    .catch(() => false);
}

type Listener = () => void;

export interface BrowserDataHostBackend {
  request(request: BrowserHostRequest): Promise<BrowserHostReply>;
  dispose(): void;
}

function requestTimeout(): Promise<BrowserHostReply> {
  return new Promise((resolve) => {
    setTimeout(() => {
      resolve({
        id: -1,
        result: err(
          createAppError({
            code: 'data-host.timeout',
            message: 'The local database did not answer in time.',
          }),
        ),
        flushed: false,
      });
    }, REQUEST_TIMEOUT_MS);
  });
}

function writePing(): void {
  // Other tabs (and the durability E2E) wait on this committed-snapshot marker.
  // A blocked storage notification must not fail the committed write: the throw becomes
  // a rejected microtask and is ignored.
  void Promise.resolve()
    .then(() => localStorage.setItem(PING_KEY, String(Date.now())))
    .catch(() => undefined);
}

/**
 * The owner's Worker. It attaches one MessagePort for this tab and one per remote tab,
 * so the Worker can answer each tab without shared request ids.
 */
function createOwnerBackend(
  tabId: string,
  onChange: () => void,
  onExternalChange: () => void,
): BrowserDataHostBackend {
  const worker = new Worker(new URL('./worker.ts', import.meta.url), {
    type: 'module',
    name: 'mangaverse-data-host',
  });
  const local = new MessageChannel();
  worker.postMessage({ kind: 'attach' }, [local.port2]);
  const channel = new BroadcastChannel(CHANNEL_NAME);

  let nextId = 1;
  const pending = new Map<number, (reply: BrowserHostReply) => void>();
  const connections = new Map<string, MessagePort>();
  let disposed = false;

  const portFor = (remoteTabId: string): MessagePort => {
    const existing = connections.get(remoteTabId);
    if (existing !== undefined) return existing;
    const created = new MessageChannel();
    worker.postMessage({ kind: 'attach' }, [created.port2]);
    created.port1.onmessage = (event) => {
      const message = event.data as BrowserHostReply | { kind: 'resync' };
      if ('kind' in message && message.kind === 'resync') {
        // The owner sees a remote write as external; relay the event to every tab.
        onChange();
        onExternalChange();
        channel.postMessage({
          kind: 'event',
          tabId,
          sourceTabId: remoteTabId,
          event: message,
        } satisfies BrowserRemoteMessage);
        return;
      }
      const reply = message as BrowserHostReply;
      channel.postMessage({
        kind: 'reply',
        tabId: remoteTabId,
        requestId: reply.id,
        reply,
      } satisfies BrowserRemoteMessage);
    };
    created.port1.start?.();
    connections.set(remoteTabId, created.port1);
    return created.port1;
  };

  local.port1.onmessage = (event) => {
    const message = event.data as BrowserHostReply | { kind: 'resync' };
    if ('kind' in message && message.kind === 'resync') {
      onChange();
      return;
    }
    const reply = message as BrowserHostReply;
    const settle = pending.get(reply.id);
    if (settle !== undefined) {
      pending.delete(reply.id);
      settle(reply);
    }
  };
  local.port1.start?.();

  channel.onmessage = (event) => {
    const message = event.data as BrowserRemoteMessage | BrowserOwnerMessage;
    if (message.kind !== 'request') return;
    const port = portFor(message.tabId);
    // Reuse the remote request id on its own port; ports have separate id spaces.
    port.postMessage({ ...message.request, id: message.requestId } satisfies BrowserHostRequest);
  };
  channel.postMessage({ kind: 'owner', tabId } satisfies BrowserOwnerMessage);

  return {
    request(request) {
      if (disposed) {
        return Promise.resolve({
          id: -1,
          result: err(
            createAppError({ code: 'data-host.crashed', message: 'The data host was closed.' }),
          ),
          flushed: false,
        });
      }
      const id = nextId++;
      const answered = new Promise<BrowserHostReply>((resolve) => {
        pending.set(id, resolve);
      });
      local.port1.postMessage({ ...request, id } satisfies BrowserHostRequest);
      return Promise.race([answered, requestTimeout()]);
    },
    dispose() {
      disposed = true;
      for (const [, settle] of pending) {
        settle({
          id: -1,
          result: err(
            createAppError({ code: 'data-host.crashed', message: 'The data host was closed.' }),
          ),
          flushed: false,
        });
      }
      pending.clear();
      for (const port of connections.values()) port.close();
      connections.clear();
      local.port1.close();
      channel.close();
      worker.terminate();
    },
  };
}

/** Another tab's relay: send each request over the channel and await the owner's reply. */
function createRemoteBackend(
  tabId: string,
  onChange: () => void,
  onExternalChange: () => void,
): BrowserDataHostBackend {
  const channel = new BroadcastChannel(CHANNEL_NAME);
  let nextId = 1;
  const pending = new Map<number, (reply: BrowserHostReply) => void>();
  let disposed = false;

  channel.onmessage = (event) => {
    const message = event.data as BrowserRemoteMessage | BrowserOwnerMessage;
    if (message.kind === 'reply') {
      if (message.tabId !== tabId) return;
      const settle = pending.get(message.requestId);
      if (settle !== undefined) {
        pending.delete(message.requestId);
        settle(message.reply);
      }
      return;
    }
    if (message.kind === 'event') {
      onChange();
      onExternalChange();
    }
  };

  return {
    request(request) {
      if (disposed) {
        return Promise.resolve({
          id: -1,
          result: err(
            createAppError({ code: 'data-host.crashed', message: 'The data host was closed.' }),
          ),
          flushed: false,
        });
      }
      const requestId = nextId++;
      const message = { kind: 'request', tabId, requestId, request } satisfies BrowserRemoteMessage;
      return new Promise<BrowserHostReply>((resolve) => {
        let settled = false;
        let retry: ReturnType<typeof setInterval> | undefined;
        let timeout: ReturnType<typeof setTimeout> | undefined;
        const finish = (reply: BrowserHostReply) => {
          if (settled) return;
          settled = true;
          if (retry !== undefined) clearInterval(retry);
          if (timeout !== undefined) clearTimeout(timeout);
          pending.delete(requestId);
          resolve(reply);
        };
        pending.set(requestId, finish);
        channel.postMessage(message);
        // The owner's channel may not exist yet (a reloading owner, a new tab). Re-send
        // until it answers; the same request id makes the repeat harmless.
        retry = setInterval(() => channel.postMessage(message), 250);
        timeout = setTimeout(() => {
          finish({
            id: requestId,
            result: err(
              createAppError({
                code: 'data-host.timeout',
                message: 'The local database did not answer in time.',
              }),
            ),
            flushed: false,
          });
        }, REQUEST_TIMEOUT_MS);
      });
    },
    dispose() {
      disposed = true;
      for (const [, settle] of pending) {
        settle({
          id: -1,
          result: err(
            createAppError({ code: 'data-host.crashed', message: 'The data host was closed.' }),
          ),
          flushed: false,
        });
      }
      pending.clear();
      channel.close();
    },
  };
}

/** Opens the Worker host, importing the old IndexedDB snapshot once when OPFS is empty. */
async function startOwner(
  tabId: string,
  onChange: () => void,
  onExternalChange: () => void,
): Promise<BrowserDataHostBackend> {
  let lastError: unknown = new Error('The browser data host did not start.');
  // A reloading owner can release the tab lock before its Worker's OPFS handle closes;
  // the new owner retries until the old handle is gone.
  for (let attempt = 0; attempt < 12; attempt += 1) {
    const outcome = await attemptOwner(tabId, onChange, onExternalChange).then(
      (backend) => ({ backend, error: undefined }),
      (error: unknown) => ({ backend: undefined, error }),
    );
    if (outcome.backend !== undefined) return outcome.backend;
    lastError = outcome.error;
    await new Promise((resolve) => setTimeout(resolve, 150));
  }
  throw lastError;
}

async function attemptOwner(
  tabId: string,
  onChange: () => void,
  onExternalChange: () => void,
): Promise<BrowserDataHostBackend> {
  const backend = createOwnerBackend(tabId, onChange, onExternalChange);
  const statusReply = await backend.request({ kind: 'status', id: 0 }).catch((error: unknown) => {
    backend.dispose();
    throw error;
  });
  if (!statusReply.result.ok) {
    backend.dispose();
    throw new Error(statusReply.result.error.message);
  }
  const status = statusReply.result.value as DataHostStatus;
  let snapshot: Uint8Array | null = null;
  if (!status.open && !status.nativeExists) {
    snapshot = await cleanBrowserSnapshot(createIndexedDbPersistedBytesStore(), loadSqlJs);
  }
  const opened = await backend.request({ kind: 'open', id: 0, snapshot });
  if (!opened.result.ok) {
    backend.dispose();
    throw new Error(opened.result.error.message);
  }
  return backend;
}

async function toHostError(error: AppError): Promise<Error> {
  const { DataHostError } = await import('@app/db/browser');
  const rejection = new DataHostError(error);
  // Shared feedback classifies from the cause chain. The only code this host
  // preserves through it is the flush's storage-full verdict; every other host
  // failure keeps today's message-only behavior.
  if (error.code === 'storage-full') rejection.cause = error.cause;
  return rejection;
}

function createFacade(): InstallableClient {
  const changeListeners = new Set<(event: DataHostChangeEvent) => void>();
  const externalListeners = new Set<Listener>();
  let backend: BrowserDataHostBackend | null = null;
  let owner = false;
  let fatal: Error | null = null;

  const emitChange = () => {
    for (const listener of [...changeListeners]) listener({ kind: 'resync' });
  };
  const emitExternal = () => {
    for (const listener of [...externalListeners]) listener();
  };
  const install = (next: BrowserDataHostBackend, isOwner: boolean) => {
    backend?.dispose();
    backend = next;
    owner = isOwner;
    fatal = null;
    // Diagnostics/E2E only: which role this tab holds. A takeover flips it to `owner`.
    (globalThis as { __mangaverseDataHost?: 'owner' | 'relay' | undefined }).__mangaverseDataHost =
      isOwner ? 'owner' : 'relay';
  };

  const dispatch = async (request: BrowserHostRequest): Promise<AppResult<unknown>> => {
    if (fatal !== null) {
      return err(
        createAppError({
          code: 'data-host.unavailable',
          message: fatal.message,
          retryable: true,
        }),
      );
    }
    if (backend === null) {
      return err(
        createAppError({ code: 'data-host.unavailable', message: 'The data host is not ready.' }),
      );
    }
    const reply = await backend.request(request);
    if (reply.flushed) writePing();
    return reply.result;
  };

  const handle = {
    [DATA_HOST_HANDLE]: true as const,
    call: async (method: string, args: readonly unknown[]) => {
      const result = await dispatch({ kind: 'call', id: 0, method, args });
      if (!result.ok) throw await toHostError(result.error);
      return result.value;
    },
  };

  const client: InstallableClient = {
    handle: handle as unknown as DataHostClient['handle'],
    status: async () => {
      const result = await dispatch({ kind: 'status', id: 0 });
      return result as AppResult<DataHostStatus>;
    },
    open: async () => {
      const result = await dispatch({ kind: 'open', id: 0, snapshot: null });
      return result as AppResult<DataHostOpenResult>;
    },
    onChange(listener) {
      changeListeners.add(listener);
      return () => {
        changeListeners.delete(listener);
      };
    },
    onExternalChange(listener) {
      externalListeners.add(listener);
      return () => {
        externalListeners.delete(listener);
      };
    },
    reconnect: async (_port: DataHostClientPort) =>
      err(
        createAppError({
          code: 'data-host.unavailable',
          message: 'The browser data host cannot be reconnected by port.',
        }),
      ),
    flush: async () => {
      const result = await dispatch({ kind: 'flush', id: 0 });
      if (result.ok) return;
      if (result.error.code === 'storage-full') throw await toHostError(result.error);
      throw new Error(result.error.message);
    },
    isOwner: () => owner,
    dispose: () => {
      backend?.dispose();
      backend = null;
      fatal = null;
      changeListeners.clear();
      externalListeners.clear();
      (
        globalThis as { __mangaverseDataHost?: 'owner' | 'relay' | undefined }
      ).__mangaverseDataHost = undefined;
    },
    __install: install,
    __emitResync: emitChange,
    __emitExternal: emitExternal,
    __fail: (error: unknown) => {
      backend?.dispose();
      backend = null;
      fatal =
        error instanceof BrowserDataHostError
          ? error
          : new BrowserDataHostError(
              'The local library could not be opened. Retry to try again.',
              error,
            );
      emitExternal();
    },
  };

  return client;
}

interface InstallableClient extends BrowserDataHostClient {
  __install: (next: BrowserDataHostBackend, isOwner: boolean) => void;
  __emitResync: () => void;
  __emitExternal: () => void;
  __fail: (error: unknown) => void;
}

export interface BrowserDataHostOptions {
  /** Runs before any lock is taken; all tabs must get the same answer (F3). */
  readonly probe?: () => Promise<boolean>;
  readonly locks?: () => BrowserLockManager | undefined;
  readonly startOwner?: (
    tabId: string,
    onChange: () => void,
    onExternalChange: () => void,
  ) => Promise<BrowserDataHostBackend>;
  readonly createRelay?: (
    tabId: string,
    onChange: () => void,
    onExternalChange: () => void,
  ) => BrowserDataHostBackend;
}

type Election =
  | { readonly kind: 'owner'; readonly backend: BrowserDataHostBackend }
  | { readonly kind: 'busy' }
  | { readonly kind: 'failed'; readonly error: unknown };

/**
 * Mounts the owner Worker or the relay. Returns `null` when the pre-lock OPFS probe
 * fails, which keeps today's main-thread sql.js + IndexedDB path for every tab. Once the
 * lock is held, an open failure releases it and surfaces a retryable error instead of
 * silently falling back to the stale IndexedDB import in one tab only (F3).
 */
export async function createBrowserDataHost(
  options: BrowserDataHostOptions = {},
): Promise<BrowserDataHostClient | null> {
  const probe = options.probe ?? probeBrowserDataHostSupport;
  const locksOf = options.locks ?? lockManager;
  const start = options.startOwner ?? startOwner;
  const relay = options.createRelay ?? createRemoteBackend;

  if (!(await probe())) return null;
  const locks = locksOf();
  if (locks === undefined) return null;

  const tabId =
    typeof crypto?.randomUUID === 'function'
      ? crypto.randomUUID()
      : `${String(Date.now())}-${Math.random().toString(36).slice(2)}`;
  const client = createFacade();
  const onChange = () => client.__emitResync();
  const onExternalChange = () => client.__emitExternal();

  const election = await new Promise<Election>((resolve) => {
    void locks.request(LOCK_NAME, { mode: 'exclusive', ifAvailable: true }, (lock) => {
      if (lock === null) {
        resolve({ kind: 'busy' });
        return;
      }
      return Promise.resolve()
        .then(() => start(tabId, onChange, onExternalChange))
        .then(
          (backend) => {
            resolve({ kind: 'owner', backend });
            // Hold the lock for this tab's lifetime; the browser releases it on close.
            return new Promise<void>(() => {});
          },
          (error: unknown) => {
            // Returning releases the lock so another tab can try or fall back cleanly.
            resolve({ kind: 'failed', error });
          },
        );
    });
  });

  if (election.kind === 'failed') {
    client.dispose();
    throw new BrowserDataHostError(
      'The local library could not be opened. Retry to try again.',
      election.error,
    );
  }
  if (election.kind === 'owner') {
    client.__install(election.backend, true);
    return client;
  }

  // Another tab owns it: relay now, and take over when the owner closes.
  client.__install(relay(tabId, onChange, onExternalChange), false);
  void locks.request(LOCK_NAME, { mode: 'exclusive' }, () =>
    Promise.resolve()
      .then(() => start(tabId, onChange, onExternalChange))
      .then(
        (backend) => {
          client.__install(backend, true);
          client.__emitResync();
          client.__emitExternal();
          return new Promise<void>(() => {});
        },
        (error: unknown) => {
          // Release the lock and stop relaying into a dead channel instead of timing out.
          client.__fail(error);
        },
      ),
  );
  return client;
}

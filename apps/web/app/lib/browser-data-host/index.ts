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
import { DATA_HOST_HANDLE } from '@app/db/browser';
import { createAppError, err, type AppResult } from '@app/shared';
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
const PING_KEY = 'mangaverse.local-db.version';
const REQUEST_TIMEOUT_MS = 30_000;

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

function lockManager(): BrowserLockManager | undefined {
  const locks = (globalThis.navigator as Navigator & { locks?: BrowserLockManager }).locks;
  return typeof locks?.request === 'function' ? locks : undefined;
}

type Listener = () => void;

interface Backend {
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
): Backend {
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
): Backend {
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
): Promise<Backend> {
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
): Promise<Backend> {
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
    snapshot = (await createIndexedDbPersistedBytesStore().read())?.bytes ?? null;
  }
  const opened = await backend.request({ kind: 'open', id: 0, snapshot });
  if (!opened.result.ok) {
    backend.dispose();
    throw new Error(opened.result.error.message);
  }
  return backend;
}

function createFacade(): InstallableClient {
  const changeListeners = new Set<(event: DataHostChangeEvent) => void>();
  const externalListeners = new Set<Listener>();
  let backend: Backend | null = null;
  let owner = false;

  const emitChange = () => {
    for (const listener of [...changeListeners]) listener({ kind: 'resync' });
  };
  const emitExternal = () => {
    for (const listener of [...externalListeners]) listener();
  };
  const install = (next: Backend, isOwner: boolean) => {
    backend?.dispose();
    backend = next;
    owner = isOwner;
    // Diagnostics/E2E only: which role this tab holds. A takeover flips it to `owner`.
    (globalThis as { __mangaverseDataHost?: 'owner' | 'relay' | undefined }).__mangaverseDataHost =
      isOwner ? 'owner' : 'relay';
  };

  const dispatch = async (request: BrowserHostRequest): Promise<AppResult<unknown>> => {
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
      if (!result.ok) {
        const { DataHostError } = await import('@app/db/browser');
        throw new DataHostError(result.error);
      }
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
      if (!result.ok) throw new Error(result.error.message);
    },
    isOwner: () => owner,
    dispose: () => {
      backend?.dispose();
      backend = null;
      changeListeners.clear();
      externalListeners.clear();
      (
        globalThis as { __mangaverseDataHost?: 'owner' | 'relay' | undefined }
      ).__mangaverseDataHost = undefined;
    },
    __install: install,
    __emitResync: emitChange,
    __emitExternal: emitExternal,
  };

  return client;
}

interface InstallableClient extends BrowserDataHostClient {
  __install: (next: Backend, isOwner: boolean) => void;
  __emitResync: () => void;
  __emitExternal: () => void;
}

/**
 * Mounts the owner Worker or the relay. Returns `null` when the browser lacks a
 * capability, which keeps today's main-thread sql.js + IndexedDB path.
 */
export async function createBrowserDataHost(): Promise<BrowserDataHostClient | null> {
  if (!detectBrowserHostSupport()) return null;
  const locks = lockManager();
  if (locks === undefined) return null;

  const tabId =
    typeof crypto?.randomUUID === 'function'
      ? crypto.randomUUID()
      : `${String(Date.now())}-${Math.random().toString(36).slice(2)}`;
  const client = createFacade();
  const onChange = () => client.__emitResync();
  const onExternalChange = () => client.__emitExternal();

  const acquired = await new Promise<boolean>((resolve) => {
    void locks.request(LOCK_NAME, { mode: 'exclusive', ifAvailable: true }, (lock) => {
      if (lock === null) {
        resolve(false);
        return;
      }
      resolve(true);
      // Hold the lock for this tab's lifetime; the browser releases it on close/crash.
      return new Promise<void>(() => {});
    });
  });

  if (acquired) {
    const started = await startOwner(tabId, onChange, onExternalChange).catch(() => null);
    if (started === null) {
      client.dispose();
      return null;
    }
    client.__install(started, true);
    return client;
  }

  // Another tab owns it: relay now, and take over when the owner closes.
  client.__install(createRemoteBackend(tabId, onChange, onExternalChange), false);
  void locks.request(LOCK_NAME, { mode: 'exclusive' }, async () => {
    const started = await startOwner(tabId, onChange, onExternalChange).catch(() => null);
    if (started !== null) {
      client.__install(started, true);
      client.__emitResync();
      client.__emitExternal();
    }
    // Keep relaying if the takeover cannot open OPFS; the next tab will try.
    return new Promise<void>(() => {});
  });
  return client;
}

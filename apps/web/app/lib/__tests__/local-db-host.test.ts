/**
 * @vitest-environment jsdom
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createAppError, err, ok, type AppResult } from '@app/shared';

interface FakeSession {
  db: Record<string, unknown>;
  raw: Record<string, unknown>;
  quarantinedBytes: boolean;
  flush: ReturnType<typeof vi.fn<() => Promise<{ status: string }>>>;
  syncFromStore: ReturnType<typeof vi.fn<() => Promise<void>>>;
  close: ReturnType<typeof vi.fn<() => void>>;
}

const mocks = vi.hoisted(() => ({
  openPersistent: vi.fn<(...args: never[]) => Promise<unknown>>(),
  createClient: vi.fn<(...args: never[]) => unknown>(),
  DataHostError: class extends Error {
    readonly code: string;
    constructor(error: { code: string; message: string }) {
      super(error.message);
      this.name = 'DataHostError';
      this.code = error.code;
    }
  },
  loadSqlJs: vi.fn<() => Promise<unknown>>(),
  loadMigrations: vi.fn<() => Promise<unknown>>(),
  loadLocalProcedures: vi.fn<() => Promise<unknown>>(),
  readSnapshotBytes: vi.fn<() => Promise<unknown>>(),
  mergingStore: {
    needsReload: vi.fn<() => boolean>(),
    read: vi.fn<() => Promise<unknown>>(),
    write: vi.fn<() => Promise<unknown>>(),
    clear: vi.fn<() => Promise<void>>(),
  },
  createBrowserHost: vi.fn<() => Promise<unknown>>(),
  createImportDeps: vi.fn<(...args: never[]) => unknown>(),
  runImport: vi.fn<(...args: never[]) => Promise<unknown>>(),
  connect: vi.fn<() => Promise<unknown>>(),
  notifyFailure: vi.fn<(input: { key: string; message: string }) => void>(),
  feedbackLog: vi.fn<(...args: never[]) => void>(),
  feedbackOnFailure: vi.fn<(...args: never[]) => void>(),
  failureMessage: vi.fn<(error: unknown, fallback?: string) => string>(),
  configureSyncService: vi.fn<(...args: never[]) => void>(),
  // Pass-through scrub: these suites exercise import orchestration, not legacy
  // auth scrubbing (covered in @app/db). Mirrors the real no-legacy-auth result.
  cleanBrowserSnapshot: vi.fn<
    (store: { read: () => Promise<{ bytes: Uint8Array } | null> }) => Promise<Uint8Array | null>
  >(async (store) => (await store.read())?.bytes ?? null),
}));

vi.mock('@app/db/browser', () => ({
  openPersistentDatabase: mocks.openPersistent,
  createDataHostClient: mocks.createClient,
  configureSyncService: mocks.configureSyncService,
  loadLocalProcedures: mocks.loadLocalProcedures,
  cleanBrowserSnapshot: mocks.cleanBrowserSnapshot,
  DataHostError: mocks.DataHostError,
  DATA_HOST_ERROR: { importFailed: 'data-host.import_failed' },
}));

vi.mock('../local-db-bootstrap.js', () => ({
  loadSqlJs: mocks.loadSqlJs,
  loadBundledMigrations: mocks.loadMigrations,
  resolveInitSqlJs: (value: unknown) => value,
  resolveWasmAssetUrl: () => '/sql-wasm.wasm',
}));

vi.mock('../persisted-bytes-idb.js', () => ({
  createIndexedDbPersistedBytesStore: () => ({
    read: mocks.readSnapshotBytes,
    write: vi.fn<() => Promise<unknown>>(async () => null),
    clear: vi.fn<() => Promise<unknown>>(async () => undefined),
  }),
}));

vi.mock('../browser-data-host/fallback-snapshot-merge.js', () => ({
  createMergingSnapshotStore: () => mocks.mergingStore,
}));

vi.mock('../browser-data-host/index.js', () => ({
  createBrowserDataHost: mocks.createBrowserHost,
}));

vi.mock('../renderer-data-import.js', () => ({
  createRendererImportDeps: mocks.createImportDeps,
  runRendererDataImport: mocks.runImport,
}));

vi.mock('@app/design-system', () => ({
  notify: { failure: mocks.notifyFailure },
}));

vi.mock('../app-feedback.js', () => ({
  failureMessage: mocks.failureMessage,
  feedback: { log: mocks.feedbackLog, onFailure: mocks.feedbackOnFailure },
}));

import type * as LocalDbModuleShape from '../local-db.js';

type LocalDbModule = typeof LocalDbModuleShape;

let loaded: LocalDbModule | undefined;

async function loadLocalDb(): Promise<LocalDbModule> {
  vi.resetModules();
  loaded = await import('../local-db.js');
  return loaded;
}

class FakePort {
  readonly postMessage = vi.fn<(message: unknown) => void>();
  readonly close = vi.fn<() => void>();
  onmessage: ((event: { data: unknown }) => void) | null = null;

  emit(data: unknown): void {
    this.onmessage?.({ data });
  }
}

interface FakeClient {
  handle: { call: ReturnType<typeof vi.fn<(...args: never[]) => Promise<unknown>>> };
  status: ReturnType<typeof vi.fn<() => Promise<unknown>>>;
  open: ReturnType<typeof vi.fn<(...args: never[]) => Promise<unknown>>>;
  reconnect: ReturnType<typeof vi.fn<(...args: never[]) => Promise<unknown>>>;
  onChange: ReturnType<typeof vi.fn<(...args: never[]) => () => void>>;
}

function makeClient(overrides: Partial<FakeClient> = {}): FakeClient {
  return {
    handle: { call: vi.fn<(...args: never[]) => Promise<unknown>>(async () => 3) },
    status: vi.fn<() => Promise<unknown>>(async () => ok({ open: true, nativeExists: true })),
    open: vi.fn<() => Promise<unknown>>(async () => ok({ imported: null })),
    reconnect: vi.fn<() => Promise<unknown>>(async () => ok({ imported: null })),
    onChange: vi.fn<() => unknown>(() => () => undefined),
    ...overrides,
  };
}

function makeSession(overrides: Partial<FakeSession> = {}): FakeSession {
  return {
    db: { marker: 42 },
    raw: {},
    quarantinedBytes: false,
    flush: vi.fn<() => Promise<{ status: string }>>(async () => ({ status: 'saved' })),
    syncFromStore: vi.fn<() => Promise<void>>(async () => undefined),
    close: vi.fn<() => void>(),
    ...overrides,
  };
}

function installBridge() {
  (window as { mangaverseDataHost?: unknown }).mangaverseDataHost = {
    connect: mocks.connect,
  };
}

function dispatchPortMessage(port: FakePort, overrides: { data?: unknown; source?: unknown } = {}) {
  const event = new Event('message');
  Object.defineProperties(event, {
    data: { value: overrides.data ?? 'mangaverse:data-host-port', configurable: true },
    source: { value: 'source' in overrides ? overrides.source : window, configurable: true },
    ports: { value: [port], configurable: true },
  });
  window.dispatchEvent(event);
}

/** Starts a bridged getLocalDb() and hands it the port main posts back. */
async function getDbWithPort(mod: LocalDbModule, port = new FakePort()) {
  const pending = mod.getLocalDb();
  await vi.waitFor(() => expect(mocks.connect).toHaveBeenCalled());
  dispatchPortMessage(port);
  return { handle: await pending, port };
}

const HANDLE = { handleId: 'host-handle' } as never;

beforeEach(() => {
  mocks.openPersistent.mockReset();
  mocks.createClient.mockReset().mockImplementation((_port: unknown) => {
    const client = makeClient();
    (client.handle as unknown as Record<string, unknown>)['__self'] = HANDLE;
    return client;
  });
  mocks.loadSqlJs.mockReset().mockResolvedValue({ Database: class {} });
  mocks.loadMigrations.mockReset().mockResolvedValue({ journal: {}, files: [] });
  mocks.loadLocalProcedures.mockReset().mockResolvedValue({});
  mocks.readSnapshotBytes.mockReset().mockResolvedValue(undefined);
  mocks.mergingStore.needsReload.mockReset().mockReturnValue(false);
  mocks.mergingStore.read.mockReset().mockResolvedValue(undefined);
  mocks.mergingStore.write.mockReset().mockResolvedValue(null);
  mocks.mergingStore.clear.mockReset().mockResolvedValue(undefined);
  mocks.createBrowserHost.mockReset().mockResolvedValue(null);
  mocks.createImportDeps.mockReset().mockReturnValue(undefined);
  mocks.runImport.mockReset();
  mocks.connect.mockReset().mockResolvedValue(ok(undefined));
  mocks.notifyFailure.mockReset();
  mocks.feedbackLog.mockReset();
  mocks.feedbackOnFailure.mockReset();
  mocks.failureMessage
    .mockReset()
    .mockImplementation((_error: unknown, fallback?: string) => fallback ?? 'classified failure');
});

afterEach(async () => {
  vi.unstubAllGlobals();
  loaded?.resetLocalDb();
  loaded = undefined;
  delete (window as { mangaverseDataHost?: unknown }).mangaverseDataHost;
  vi.restoreAllMocks();
});

describe('getLocalDbSession without a window', () => {
  it('rejects with the browser-only message', async () => {
    const mod = await loadLocalDb();
    vi.stubGlobal('window', undefined);

    await expect(mod.getLocalDbSession()).rejects.toThrow(
      'Local DB is only available in the browser',
    );
    await expect(mod.getLocalDb()).rejects.toThrow('Local DB is only available in the browser');
  });
});

describe('Electron data host connection', () => {
  it('connect failure rejects as DataHostError and the next call retries instead of caching the failure', async () => {
    const mod = await loadLocalDb();
    installBridge();
    const client = makeClient();
    (client.handle as unknown as { __self?: unknown }).__self = HANDLE;
    mocks.createClient.mockReturnValue(client);
    mocks.connect
      .mockResolvedValueOnce(
        err(createAppError({ code: 'data-host.unavailable', message: 'main is down' })),
      )
      .mockResolvedValue(ok(undefined));

    const first = mod.getLocalDb();
    await expect(first).rejects.toMatchObject({
      name: 'DataHostError',
      code: 'data-host.unavailable',
    });

    const { handle } = await getDbWithPort(mod);
    expect(handle).toBe(client.handle);
    expect(mocks.connect).toHaveBeenCalledTimes(2);
  });

  it('a throwing connect rejects with the original error', async () => {
    const mod = await loadLocalDb();
    installBridge();
    const failure = new Error('preload exploded');
    mocks.connect.mockRejectedValue(failure);

    const pending = mod.getLocalDb();
    await expect(pending).rejects.toBe(failure);
  });

  it('ignores messages that are not the data-host port, then accepts the real one', async () => {
    const mod = await loadLocalDb();
    installBridge();
    const client = makeClient();
    mocks.createClient.mockReturnValue(client);
    const port = new FakePort();

    const pending = mod.getLocalDb();
    await vi.waitFor(() => expect(mocks.connect).toHaveBeenCalled());
    dispatchPortMessage(port, { data: 'someone-else' });
    dispatchPortMessage(port, { source: null });
    const emptyMessage = new Event('message');
    Object.defineProperties(emptyMessage, {
      data: { value: 'mangaverse:data-host-port' },
      source: { value: window },
      ports: { value: [] },
    });
    window.dispatchEvent(emptyMessage);
    expect(mocks.createClient).not.toHaveBeenCalled();

    dispatchPortMessage(port);
    await expect(pending).resolves.toBe(client.handle);
    expect(mocks.createClient).toHaveBeenCalledTimes(1);
  });

  it('wraps the raw port for the client: post, message and close all delegate', async () => {
    const mod = await loadLocalDb();
    installBridge();
    let wrapped:
      | {
          postMessage: (request: unknown) => void;
          onMessage: (listener: (data: unknown) => void) => void;
          close: () => void;
        }
      | undefined;
    mocks.createClient.mockImplementation((port: never) => {
      wrapped = port as never;
      return makeClient();
    });

    const { port } = await getDbWithPort(mod);
    const listener = vi.fn<(...args: never[]) => unknown>();
    wrapped?.postMessage({ kind: 'status', id: 1 });
    wrapped?.onMessage(listener);
    port.emit({ kind: 'changes' });
    wrapped?.close();

    expect(port.postMessage).toHaveBeenCalledWith({ kind: 'status', id: 1 });
    expect(listener).toHaveBeenCalledWith({ kind: 'changes' });
    expect(port.close).toHaveBeenCalledTimes(1);
  });

  it('status failure throws DataHostError before any import or open attempt', async () => {
    const mod = await loadLocalDb();
    installBridge();
    const client = makeClient({
      status: vi.fn<() => Promise<unknown>>(async () =>
        err(createAppError({ code: 'data-host.unavailable', message: 'host unreachable' })),
      ),
    });
    mocks.createClient.mockReturnValue(client);

    const pending = mod.getLocalDb();
    await vi.waitFor(() => expect(mocks.connect).toHaveBeenCalled());
    dispatchPortMessage(new FakePort());

    await expect(pending).rejects.toMatchObject({
      name: 'DataHostError',
      message: 'host unreachable',
    });
    expect(mocks.readSnapshotBytes).not.toHaveBeenCalled();
    expect(mocks.createImportDeps).not.toHaveBeenCalled();
    expect(client.open).not.toHaveBeenCalled();
  });
});

describe('Electron import orchestration', () => {
  it('runs the renderer import with force when a snapshot exists for a missing native db, then returns the handle', async () => {
    const mod = await loadLocalDb();
    installBridge();
    const client = makeClient({
      status: vi.fn<() => Promise<unknown>>(async () => ok({ open: false, nativeExists: false })),
    });
    mocks.createClient.mockReturnValue(client);
    mocks.readSnapshotBytes.mockResolvedValue({ bytes: new Uint8Array([1, 2]), version: 1 });
    const importDeps = { marker: 'deps' } as never;
    const captured: { snapshot?: Uint8Array | null } = {};
    mocks.createImportDeps.mockImplementation(
      (_open: unknown, _rewrite: unknown, snapshot: Uint8Array | null) => {
        captured.snapshot = snapshot;
        return importDeps;
      },
    );
    mocks.runImport.mockResolvedValue({
      status: 'complete',
      report: {},
      openResult: ok({ imported: null }),
    });

    const { handle } = await getDbWithPort(mod);

    expect(handle).toBe(client.handle);
    expect(captured.snapshot).toEqual(new Uint8Array([1, 2]));
    expect(mocks.runImport).toHaveBeenCalledWith({ marker: 'deps', force: true });
    // The ordinary open is not used after a completed import.
    expect(client.open).not.toHaveBeenCalled();
  });

  it('without a snapshot the import runs unforced', async () => {
    const mod = await loadLocalDb();
    installBridge();
    const client = makeClient({
      status: vi.fn<() => Promise<unknown>>(async () => ok({ open: false, nativeExists: false })),
    });
    mocks.createClient.mockReturnValue(client);
    const importDeps = { marker: 'deps' } as never;
    mocks.createImportDeps.mockReturnValue(importDeps);
    mocks.runImport.mockResolvedValue({ status: 'skipped' });

    const { handle } = await getDbWithPort(mod);

    expect(handle).toBe(client.handle);
    expect(mocks.runImport).toHaveBeenCalledWith(importDeps);
    // Skipped falls through to the ordinary open with the (empty) snapshot.
    expect(client.open).toHaveBeenCalledWith(null);
  });

  it('returns the opened host handle when the import failed after opening', async () => {
    const mod = await loadLocalDb();
    installBridge();
    const client = makeClient({
      status: vi.fn<() => Promise<unknown>>(async () => ok({ open: true, nativeExists: true })),
    });
    mocks.createClient.mockReturnValue(client);
    mocks.createImportDeps.mockReturnValue({ marker: 'deps' } as never);
    mocks.runImport.mockResolvedValue({
      status: 'failed',
      failure: new Error('pointer blew up'),
      hostOpened: true,
      openResult: ok({ imported: null }),
    });

    const { handle } = await getDbWithPort(mod);

    expect(handle).toBe(client.handle);
    expect(mocks.readSnapshotBytes).not.toHaveBeenCalled();
  });

  it('falls back when the import failed before opening with an import-failed database error', async () => {
    const mod = await loadLocalDb();
    installBridge();
    const client = makeClient({
      status: vi.fn<() => Promise<unknown>>(async () => ok({ open: false, nativeExists: true })),
    });
    mocks.createClient.mockReturnValue(client);
    mocks.createImportDeps.mockReturnValue({ marker: 'deps' } as never);
    mocks.runImport.mockResolvedValue({
      status: 'failed',
      failure: new Error('import blew up'),
      hostOpened: false,
      openResult: err(
        createAppError({ code: 'data-host.import_failed', message: 'snapshot rejected' }),
      ),
    });
    const session = makeSession();
    mocks.openPersistent.mockResolvedValue(session);

    const { handle } = await getDbWithPort(mod);

    // The Electron handle was not returned; the sql.js session handle is.
    expect(handle).not.toBe(client.handle);
    expect(mocks.openPersistent).toHaveBeenCalledTimes(1);
  });

  it('falls back when the import failed before opening and never produced an open result', async () => {
    const mod = await loadLocalDb();
    installBridge();
    const client = makeClient({
      status: vi.fn<() => Promise<unknown>>(async () => ok({ open: true, nativeExists: true })),
    });
    mocks.createClient.mockReturnValue(client);
    mocks.createImportDeps.mockReturnValue({ marker: 'deps' } as never);
    mocks.runImport.mockResolvedValue({
      status: 'failed',
      failure: new Error('blob blew up'),
      hostOpened: false,
      openResult: null,
    });
    mocks.openPersistent.mockResolvedValue(makeSession());

    const { handle } = await getDbWithPort(mod);
    expect(handle).not.toBe(client.handle);
  });

  it('throws DataHostError when the import failed with a non-import database error', async () => {
    const mod = await loadLocalDb();
    installBridge();
    const client = makeClient({
      status: vi.fn<() => Promise<unknown>>(async () => ok({ open: true, nativeExists: true })),
    });
    mocks.createClient.mockReturnValue(client);
    mocks.createImportDeps.mockReturnValue({ marker: 'deps' } as never);
    mocks.runImport.mockResolvedValue({
      status: 'failed',
      failure: new Error('nope'),
      hostOpened: false,
      openResult: err(createAppError({ code: 'data-host.timeout', message: 'open timed out' })),
    });

    const pending = mod.getLocalDb();
    await vi.waitFor(() => expect(mocks.connect).toHaveBeenCalled());
    dispatchPortMessage(new FakePort());
    await expect(pending).rejects.toMatchObject({
      name: 'DataHostError',
      message: 'open timed out',
    });
  });

  it('without import deps, opens the host directly with the snapshot and returns its handle', async () => {
    const mod = await loadLocalDb();
    installBridge();
    const client = makeClient({
      status: vi.fn<() => Promise<unknown>>(async () => ok({ open: false, nativeExists: false })),
    });
    mocks.createClient.mockReturnValue(client);
    mocks.readSnapshotBytes.mockResolvedValue({ bytes: new Uint8Array([3]), version: 1 });
    mocks.createImportDeps.mockReturnValue(undefined);

    const { handle } = await getDbWithPort(mod);

    expect(handle).toBe(client.handle);
    expect(client.open).toHaveBeenCalledWith(new Uint8Array([3]));
    expect(mocks.runImport).not.toHaveBeenCalled();
  });

  it('without import deps, a non-import open failure throws DataHostError', async () => {
    const mod = await loadLocalDb();
    installBridge();
    const client = makeClient({
      status: vi.fn<() => Promise<unknown>>(async () => ok({ open: true, nativeExists: true })),
      open: vi.fn<() => Promise<unknown>>(async () =>
        err(createAppError({ code: 'data-host.timeout', message: 'still timing out' })),
      ),
    });
    mocks.createClient.mockReturnValue(client);

    const pending = mod.getLocalDb();
    await vi.waitFor(() => expect(mocks.connect).toHaveBeenCalled());
    dispatchPortMessage(new FakePort());
    await expect(pending).rejects.toMatchObject({ message: 'still timing out' });
  });

  it('the import callbacks local-db hands over drive client.open and the rewrite call', async () => {
    const mod = await loadLocalDb();
    installBridge();
    const client = makeClient({
      status: vi.fn<() => Promise<unknown>>(async () => ok({ open: true, nativeExists: true })),
    });
    mocks.createClient.mockReturnValue(client);
    let capturedOpen:
      | ((bytes: Uint8Array | null, rewrites: readonly unknown[]) => Promise<unknown>)
      | undefined;
    let capturedRewrite: ((rewrites: readonly unknown[]) => Promise<number>) | undefined;
    mocks.createImportDeps.mockImplementation((open: never, rewrite: never) => {
      capturedOpen = open as never;
      capturedRewrite = rewrite as never;
      return { marker: 'deps' } as never;
    });
    mocks.runImport.mockResolvedValue({ status: 'skipped' });

    await getDbWithPort(mod);

    const bytes = new Uint8Array([7]);
    const rewrites = [{ id: 'cover:x', blobKey: 'page:cover:x' }];
    await capturedOpen?.(bytes, rewrites);
    expect(client.open).toHaveBeenCalledWith(bytes, rewrites);

    await expect(capturedRewrite?.(rewrites)).resolves.toBe(3);
    expect(client.handle.call).toHaveBeenCalledWith('rewriteCacheBlobKeys', [rewrites]);

    (client.handle.call as ReturnType<typeof vi.fn>).mockResolvedValue('not-a-number');
    await expect(capturedRewrite?.(rewrites)).resolves.toBe(0);
  });
});

describe('host restart reconnect', () => {
  it('a new port for the attached client reconnects it and tells the user', async () => {
    const mod = await loadLocalDb();
    installBridge();
    const client = makeClient();
    mocks.createClient.mockReturnValue(client);
    await getDbWithPort(mod);

    const nextPort = new FakePort();
    dispatchPortMessage(nextPort);
    await vi.waitFor(() => expect(client.reconnect).toHaveBeenCalledTimes(1));

    const wrappedPort = (client.reconnect as ReturnType<typeof vi.fn>).mock.calls[0]?.[0] as {
      postMessage: (request: unknown) => void;
    };
    wrappedPort.postMessage({ kind: 'open', id: 9 });
    expect(nextPort.postMessage).toHaveBeenCalledWith({ kind: 'open', id: 9 });

    await vi.waitFor(() => expect(mocks.feedbackLog).toHaveBeenCalled());
    expect(mocks.feedbackLog).toHaveBeenCalledWith(
      { code: 'data-host.restarted', message: 'The data host restarted.' },
      'data-host.reconnect',
    );
    expect(mocks.notifyFailure).toHaveBeenCalledWith(
      expect.objectContaining({ key: 'data-host.restarted' }),
    );
    expect(mocks.notifyFailure.mock.calls[0]?.[0].message).toContain('may not have been saved');
  });

  it('a failed reconnect reports through the feedback failure path and does not toast success', async () => {
    const mod = await loadLocalDb();
    installBridge();
    const client = makeClient({
      reconnect: vi.fn<() => Promise<unknown>>(async () =>
        err(createAppError({ code: 'data-host.crashed', message: 'host gone again' })),
      ),
    });
    mocks.createClient.mockReturnValue(client);
    await getDbWithPort(mod);

    dispatchPortMessage(new FakePort());
    await vi.waitFor(() => expect(mocks.feedbackOnFailure).toHaveBeenCalled());

    const [error, context] = mocks.feedbackOnFailure.mock.calls[0] as unknown as [
      Error,
      { source: string },
    ];
    expect(error).toBeInstanceOf(mocks.DataHostError);
    expect((error as { message: string }).message).toBe('host gone again');
    expect(context.source).toBe('data-host.reconnect');
    expect(mocks.feedbackLog).not.toHaveBeenCalled();
  });

  it('subscribing to changes delegates to the attached host client', async () => {
    const mod = await loadLocalDb();
    installBridge();
    const client = makeClient();
    mocks.createClient.mockReturnValue(client);
    await getDbWithPort(mod);

    const listener = vi.fn<(...args: never[]) => unknown>();
    const unsubscribe = mod.subscribeToLocalChanges(listener);
    expect(client.onChange).toHaveBeenCalledWith(listener);
    expect(unsubscribe).toBeTypeOf('function');
    unsubscribe();
  });
});

describe('browser data host selection', () => {
  it('returns the browser host handle when it mounts, and flush/watch route through it', async () => {
    const mod = await loadLocalDb();
    const browserHandle = { browser: true } as never;
    const hostUnsubscribe = vi.fn<() => void>();
    const onExternalChange = vi.fn<(notify: () => void) => () => void>((notify) => {
      onExternalChange.notify = notify;
      return hostUnsubscribe;
    }) as unknown as ReturnType<typeof vi.fn> & { notify?: () => void };
    const browserClient = {
      handle: browserHandle,
      flush: vi.fn<() => Promise<unknown>>(async () => undefined),
      onExternalChange,
      dispose: vi.fn<() => void>(),
      onChange: vi.fn<() => unknown>(() => () => undefined),
    };
    mocks.createBrowserHost.mockResolvedValue(browserClient);

    await expect(mod.getLocalDb()).resolves.toBe(browserHandle);

    const seen: unknown[] = [];
    const stopWatching = mod.watchLocalDbForExternalChanges((handle) => seen.push(handle));
    (onExternalChange as unknown as { notify?: () => void }).notify?.();
    window.dispatchEvent(new Event('focus'));
    document.dispatchEvent(new Event('visibilitychange'));
    expect(seen).toEqual([browserHandle, browserHandle, browserHandle]);

    await mod.flushLocalDb();
    expect(browserClient.flush).toHaveBeenCalledTimes(1);

    stopWatching();
    expect(hostUnsubscribe).toHaveBeenCalledTimes(1);
    window.dispatchEvent(new Event('focus'));
    expect(seen).toHaveLength(3);

    mod.resetLocalDb();
    expect(browserClient.dispose).toHaveBeenCalledTimes(1);
  });

  it('a browser host startup failure is not cached: the next call retries and falls back', async () => {
    const mod = await loadLocalDb();
    mocks.createBrowserHost
      .mockRejectedValueOnce(new Error('worker failed to start'))
      .mockResolvedValue(null);
    const session = makeSession();
    mocks.openPersistent.mockResolvedValue(session);

    await expect(mod.getLocalDb()).rejects.toThrow('worker failed to start');
    await expect(mod.getLocalDb()).resolves.toBeDefined();
    expect(mocks.createBrowserHost).toHaveBeenCalledTimes(2);
  });

  it('with the Electron bridge present, the browser host is never attempted', async () => {
    const mod = await loadLocalDb();
    installBridge();
    const client = makeClient({
      status: vi.fn<() => Promise<unknown>>(async () => ok({ open: true, nativeExists: true })),
      open: vi.fn<() => Promise<unknown>>(async () =>
        err(createAppError({ code: 'data-host.import_failed', message: 'no native yet' })),
      ),
    });
    mocks.createClient.mockReturnValue(client);
    mocks.createImportDeps.mockReturnValue(undefined);
    mocks.openPersistent.mockResolvedValue(makeSession());

    const { handle } = await getDbWithPort(mod);

    expect(mocks.createBrowserHost).not.toHaveBeenCalled();
    expect(handle).not.toBe(client.handle);
  });
});

describe('fallback sql.js session', () => {
  it('hands out one stable proxy handle whose traps read the current session db', async () => {
    const mod = await loadLocalDb();
    const sessionDb = { marker: 42, greet: () => 'hello' };
    const session = makeSession({ db: sessionDb as never });
    mocks.openPersistent.mockResolvedValue(session);

    const first = (await mod.getLocalDb()) as unknown as typeof sessionDb & object;
    const second = await mod.getLocalDb();
    expect(second).toBe(first);
    expect(first.marker).toBe(42);
    expect(first.greet()).toBe('hello');
    expect('marker' in first).toBe(true);
    expect('nope' in first).toBe(false);
    expect(Object.getPrototypeOf(first)).toBe(Object.prototype);

    // The session swaps its db after a cross-tab sync; the same handle sees it.
    session.db = { marker: 43, greet: () => 'again' } as never;
    expect(first.marker).toBe(43);
    expect(first.greet()).toBe('again');
  });

  it('a failed session open clears the slot so a retry can succeed', async () => {
    const mod = await loadLocalDb();
    mocks.loadSqlJs.mockRejectedValueOnce(new Error('wasm missing'));
    mocks.openPersistent.mockResolvedValue(makeSession());

    await expect(mod.getLocalDbSession()).rejects.toThrow('wasm missing');
    await expect(mod.getLocalDbSession()).resolves.toBeDefined();
    expect(mocks.openPersistent).toHaveBeenCalledTimes(1);
  });

  it('starts loading local procedures in parallel while sql.js is still loading', async () => {
    const mod = await loadLocalDb();
    let resolveSqlJs!: (value: unknown) => void;
    mocks.loadSqlJs.mockReturnValueOnce(
      new Promise((resolve) => {
        resolveSqlJs = resolve;
      }),
    );
    mocks.openPersistent.mockResolvedValue(makeSession());

    const pending = mod.getLocalDbSession();
    await vi.waitFor(() => {
      expect(mocks.loadLocalProcedures).toHaveBeenCalledTimes(1);
    });
    expect(mocks.openPersistent).not.toHaveBeenCalled();

    resolveSqlJs({ Database: class {} });
    await expect(pending).resolves.toBeDefined();
    expect(mocks.openPersistent).toHaveBeenCalledTimes(1);
  });

  it('session mutations notify subscribers with resync and a completed flush clears the error handler', async () => {
    const mod = await loadLocalDb();
    const session = makeSession();
    let onMutation: (() => void) | undefined;
    mocks.openPersistent.mockImplementation(async (input: { onMutation?: () => void }) => {
      onMutation = input.onMutation;
      return session;
    });
    const handler = vi.fn<(...args: never[]) => unknown>();
    mod.setPersistenceErrorHandler(handler);
    await mod.getLocalDbSession();

    const listener = vi.fn<(...args: never[]) => unknown>();
    const unsubscribe = mod.subscribeToLocalChanges(listener);
    onMutation?.();
    expect(listener).toHaveBeenCalledWith({ kind: 'resync' });

    await mod.flushLocalDb();
    expect(session.flush).toHaveBeenCalledTimes(1);
    expect(handler).toHaveBeenCalledWith(null);
    expect(localStorage.getItem('mangaverse.local-db.version')).not.toBeNull();

    unsubscribe();
    onMutation?.();
    expect(listener).toHaveBeenCalledTimes(1);
    mod.setPersistenceErrorHandler(null);
  });

  it('a blocked storage ping does not fail the flush', async () => {
    const mod = await loadLocalDb();
    const session = makeSession();
    let onMutation: (() => void) | undefined;
    mocks.openPersistent.mockImplementation(async (input: { onMutation?: () => void }) => {
      onMutation = input.onMutation;
      return session;
    });
    await mod.getLocalDbSession();
    onMutation?.();
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('denied');
    });

    await expect(mod.flushLocalDb()).resolves.toBeUndefined();
    expect(session.flush).toHaveBeenCalledTimes(1);
  });

  it('a reloaded flush result syncs from the store', async () => {
    const mod = await loadLocalDb();
    const session = makeSession({
      flush: vi.fn<() => Promise<unknown>>(async () => ({ status: 'reloaded' })),
    }) as never;
    let onMutation: (() => void) | undefined;
    mocks.openPersistent.mockImplementation(async (input: { onMutation?: () => void }) => {
      onMutation = input.onMutation;
      return session;
    });
    await mod.getLocalDbSession();
    onMutation?.();

    await mod.flushLocalDb();

    expect((session as unknown as FakeSession).syncFromStore).toHaveBeenCalledTimes(1);
  });

  it('a merged flush that needs reload swaps the snapshot in and resyncs listeners', async () => {
    vi.useFakeTimers();
    try {
      const mod = await loadLocalDb();
      const session = makeSession();
      let onMutation: (() => void) | undefined;
      mocks.openPersistent.mockImplementation(async (input: { onMutation?: () => void }) => {
        onMutation = input.onMutation;
        return session;
      });
      mocks.mergingStore.needsReload.mockReturnValue(true);
      await mod.getLocalDbSession();
      const listener = vi.fn<(...args: never[]) => unknown>();
      mod.subscribeToLocalChanges(listener);
      onMutation?.();
      listener.mockClear();

      await mod.flushLocalDb();

      expect(session.syncFromStore).toHaveBeenCalledTimes(1);
      expect(listener).toHaveBeenCalledWith({ kind: 'resync' });
    } finally {
      vi.useRealTimers();
    }
  });

  it('a write during the flush defers the merged-snapshot reload to its own flush', async () => {
    const mod = await loadLocalDb();
    let onMutation: (() => void) | undefined;
    const session = makeSession({
      flush: vi.fn<() => Promise<unknown>>(async () => {
        onMutation?.();
        return { status: 'saved' };
      }),
    });
    mocks.openPersistent.mockImplementation(async (input: { onMutation?: () => void }) => {
      onMutation = input.onMutation;
      return session;
    });
    mocks.mergingStore.needsReload.mockReturnValue(true);
    await mod.getLocalDbSession();
    onMutation?.();

    await mod.flushLocalDb();

    expect(session.flush).toHaveBeenCalled();
    expect(session.syncFromStore).not.toHaveBeenCalled();
  });

  it('flushing with no session at all is a quiet no-op', async () => {
    const mod = await loadLocalDb();
    const handler = vi.fn<(...args: never[]) => unknown>();
    mod.setPersistenceErrorHandler(handler);

    await mod.flushLocalDb();

    expect(handler).toHaveBeenCalledWith(null);
    mod.setPersistenceErrorHandler(null);
  });

  it('a failed flush reports the classified message and logs the error', async () => {
    const mod = await loadLocalDb();
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const session = makeSession({
      flush: vi.fn<() => Promise<unknown>>(async () => {
        throw new Error('quota');
      }),
    });
    let onMutation: (() => void) | undefined;
    mocks.openPersistent.mockImplementation(async (input: { onMutation?: () => void }) => {
      onMutation = input.onMutation;
      return session;
    });
    await mod.getLocalDbSession();
    onMutation?.();
    const handler = vi.fn<(...args: never[]) => unknown>();
    mod.setPersistenceErrorHandler(handler);

    await mod.flushLocalDb();

    expect(handler).toHaveBeenCalledWith('The local save did not finish.');
    expect(consoleError).toHaveBeenCalledWith(
      '[local-db] Failed to persist database snapshot:',
      expect.any(Error),
    );
    mod.setPersistenceErrorHandler(null);
  });

  it('reset during a pending session open closes the session and the stale flush skips it', async () => {
    const mod = await loadLocalDb();
    let release!: (session: FakeSession) => void;
    const gate = new Promise<FakeSession>((resolve) => {
      release = resolve;
    });
    const session = makeSession();
    mocks.openPersistent.mockReturnValue(gate);

    const opening = mod.getLocalDbSession();
    const flushing = mod.flushLocalDb();
    mod.resetLocalDb();
    release(session);
    await opening;
    await flushing;

    expect(session.close).toHaveBeenCalledTimes(1);
    expect(session.flush).not.toHaveBeenCalled();
  });
});

describe('watchLocalDbForExternalChanges on the fallback', () => {
  async function openFallbackSession() {
    const mod = await loadLocalDb();
    const session = makeSession();
    mocks.openPersistent.mockResolvedValue(session);
    await mod.getLocalDbSession();
    return { mod, session };
  }

  it('a storage ping for the sync key syncs and hands back the stable handle', async () => {
    const { mod, session } = await openFallbackSession();
    const seen: unknown[] = [];
    const stop = mod.watchLocalDbForExternalChanges((handle) => seen.push(handle));

    window.dispatchEvent(new StorageEvent('storage', { key: 'mangaverse.local-db.version' }));
    await vi.waitFor(() => expect(seen).toHaveLength(1));
    expect(session.syncFromStore).toHaveBeenCalledTimes(1);
    expect(seen[0]).toBe(await mod.getLocalDb());
    stop();
  });

  it('storage events for other keys and hidden visibility do not sync', async () => {
    const { mod, session } = await openFallbackSession();
    const onExternalChange = vi.fn<(...args: never[]) => unknown>();
    const stop = mod.watchLocalDbForExternalChanges(onExternalChange);

    window.dispatchEvent(new StorageEvent('storage', { key: 'unrelated' }));
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
    document.dispatchEvent(new Event('visibilitychange'));
    await new Promise((resolve) => setTimeout(resolve, 20));

    expect(session.syncFromStore).not.toHaveBeenCalled();
    expect(onExternalChange).not.toHaveBeenCalled();
    stop();
    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      get: () => 'visible',
    });
  });

  it('returning to a visible tab triggers a sync, and unsubscribing stops later ones', async () => {
    const { mod, session } = await openFallbackSession();
    const onExternalChange = vi.fn<(...args: never[]) => unknown>();
    const stop = mod.watchLocalDbForExternalChanges(onExternalChange);

    document.dispatchEvent(new Event('visibilitychange'));
    await vi.waitFor(() => expect(onExternalChange).toHaveBeenCalledTimes(1));

    stop();
    document.dispatchEvent(new Event('visibilitychange'));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(session.syncFromStore).toHaveBeenCalledTimes(1);
  });

  it('a failing sync is logged instead of becoming an unhandled rejection', async () => {
    const { mod, session } = await openFallbackSession();
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    session.syncFromStore.mockRejectedValue(new Error('store read failed'));
    const onExternalChange = vi.fn<(...args: never[]) => unknown>();
    mod.watchLocalDbForExternalChanges(onExternalChange);

    window.dispatchEvent(new StorageEvent('storage', { key: 'mangaverse.local-db.version' }));
    await vi.waitFor(() => expect(consoleError).toHaveBeenCalled());

    expect(consoleError).toHaveBeenCalledWith(
      '[local-db] Cross-tab sync failed:',
      expect.any(Error),
    );
    expect(onExternalChange).not.toHaveBeenCalled();
  });

  it('a reset while syncing from storage abandons the sync without reviving the session', async () => {
    const { mod, session } = await openFallbackSession();
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    session.syncFromStore.mockImplementation(async () => {
      await gate;
    });
    const onExternalChange = vi.fn<(...args: never[]) => unknown>();
    mod.watchLocalDbForExternalChanges(onExternalChange);

    window.dispatchEvent(new StorageEvent('storage', { key: 'mangaverse.local-db.version' }));
    await vi.waitFor(() => expect(session.syncFromStore).toHaveBeenCalled());
    mod.resetLocalDb();
    release();
    await new Promise((resolve) => setTimeout(resolve, 20));

    expect(onExternalChange).not.toHaveBeenCalled();
  });

  it('with no session open, a storage ping syncs nothing', async () => {
    const mod = await loadLocalDb();
    const onExternalChange = vi.fn<(...args: never[]) => unknown>();
    const stop = mod.watchLocalDbForExternalChanges(onExternalChange);

    window.dispatchEvent(new StorageEvent('storage', { key: 'mangaverse.local-db.version' }));
    await new Promise((resolve) => setTimeout(resolve, 20));

    expect(onExternalChange).not.toHaveBeenCalled();
    expect(mocks.openPersistent).not.toHaveBeenCalled();
    stop();
  });
});

describe('flushLocalDb through the browser host', () => {
  it('a browser host flush failure reports and logs instead of rejecting', async () => {
    const mod = await loadLocalDb();
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const browserClient = {
      handle: {},
      flush: vi.fn<() => Promise<unknown>>(async () => {
        throw new Error('worker died');
      }),
      onExternalChange: vi.fn<() => unknown>(() => () => undefined),
      dispose: vi.fn<() => void>(),
      onChange: vi.fn<() => unknown>(() => () => undefined),
    };
    mocks.createBrowserHost.mockResolvedValue(browserClient);
    await mod.getLocalDb();
    const handler = vi.fn<(...args: never[]) => unknown>();
    mod.setPersistenceErrorHandler(handler);

    await mod.flushLocalDb();

    expect(browserClient.flush).toHaveBeenCalledTimes(1);
    expect(handler).toHaveBeenCalledWith('The local save did not finish.');
    expect(consoleError).toHaveBeenCalled();
    mod.setPersistenceErrorHandler(null);
  });
});

type _ResultCheck = AppResult<unknown>;

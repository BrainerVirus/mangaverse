/**
 * @vitest-environment jsdom
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createAppError, err, ok } from '@app/shared';
import { DataHostError, type PersistedBytesStore } from '@app/db/browser';
import type * as DbBrowserModule from '@app/db/browser';

const mocks = vi.hoisted(() => ({
  readSnapshot: vi.fn<() => Promise<unknown>>(),
}));

vi.mock('../persisted-bytes-idb.js', () => ({
  createIndexedDbPersistedBytesStore: () => ({
    read: mocks.readSnapshot,
    write: vi.fn<() => Promise<unknown>>(async () => null),
    clear: vi.fn<() => Promise<unknown>>(async () => undefined),
  }),
}));

// The legacy-auth scrub loads sql.js, whose WASM does not resolve under Vitest;
// pass the snapshot through unchanged (scrubbing itself is covered in @app/db).
vi.mock('@app/db/browser', async (importOriginal) => {
  const actual = await importOriginal<typeof DbBrowserModule>();
  return {
    ...actual,
    cleanBrowserSnapshot: async (store: PersistedBytesStore) => (await store.read())?.bytes ?? null,
  };
});

import {
  BrowserDataHostError,
  createBrowserDataHost,
  type BrowserDataHostClient,
  type BrowserLockManager,
} from '../browser-data-host/index.js';
import type { BrowserHostReply, BrowserHostRequest } from '../browser-data-host/protocol.js';

const CHANNEL = 'mangaverse.browser-data-host.channel';

type ReplyHandler = (request: BrowserHostRequest) => BrowserHostReply | null;

interface AttachEntry {
  port: MessagePort;
  requests: BrowserHostRequest[];
  handler: ReplyHandler | null;
}

class FakeWorker {
  static instances: FakeWorker[] = [];
  readonly attach: AttachEntry[] = [];
  readonly postMessage = vi.fn<(message: { kind?: string }, transfer?: unknown[]) => unknown>(
    (message: { kind?: string }, transfer?: unknown[]) => {
      if (message?.kind !== 'attach') return;
      const port = transfer?.[0] as MessagePort;
      const entry: AttachEntry = { port, requests: [], handler: null };
      port.onmessage = (event) => {
        const request = event.data as BrowserHostRequest;
        entry.requests.push(request);
        const reply = entry.handler?.(request);
        if (reply) port.postMessage(reply);
      };
      entry.port.start?.();
      this.attach.push(entry);
    },
  );
  readonly terminate = vi.fn<() => unknown>(() => undefined);

  constructor() {
    FakeWorker.instances.push(this);
  }
}

function drive(worker: FakeWorker, attachIndex: number, handler: ReplyHandler): AttachEntry {
  const entry = worker.attach[attachIndex]!;
  entry.handler = handler;
  for (const request of entry.requests.splice(0)) {
    const reply = handler(request);
    if (reply) entry.port.postMessage(reply);
  }
  return entry;
}

const reply = (
  request: BrowserHostRequest,
  result: unknown,
  flushed = false,
): BrowserHostReply => ({
  id: request.id,
  result: result as BrowserHostReply['result'],
  flushed,
});

class FakeLockManager implements BrowserLockManager {
  private held = false;
  private waiters: Array<() => void> = [];
  private forceRelease: (() => void) | null = null;

  request<T>(
    name: string,
    options: { mode: 'exclusive' | 'shared'; ifAvailable?: boolean; signal?: AbortSignal },
    callback: (lock: { readonly name: string } | null) => T | Promise<T>,
  ): Promise<T> {
    if (options.ifAvailable === true) {
      if (this.held) return Promise.resolve(callback(null));
      return this.acquire(name, callback);
    }
    if (!this.held) return this.acquire(name, callback);
    return new Promise<T>((resolve, reject) => {
      this.waiters.push(() => {
        this.acquire(name, callback).then(resolve, reject);
      });
    });
  }

  private acquire<T>(
    name: string,
    callback: (lock: { readonly name: string } | null) => T | Promise<T>,
  ): Promise<T> {
    this.held = true;
    const hold = Promise.resolve(callback({ name }));
    const released = new Promise<void>((resolve) => {
      this.forceRelease = resolve;
    });
    return (Promise.race([hold, released]) as Promise<T>).finally(() => {
      this.forceRelease = null;
      this.release();
    });
  }

  private release(): void {
    this.held = false;
    this.waiters.shift()?.();
  }

  releaseOwner(): void {
    this.forceRelease?.();
  }
}

const clients: BrowserDataHostClient[] = [];
const channels: BroadcastChannel[] = [];

async function ownerClient(
  locks: FakeLockManager,
  options: {
    status?: { open: boolean; nativeExists: boolean };
    onRequest?: ReplyHandler;
    dropCalls?: boolean;
  } = {},
) {
  const status = options.status ?? { open: true, nativeExists: true };
  const pending = createBrowserDataHost({
    probe: async () => true,
    locks: () => locks,
  });
  await vi.waitFor(() => expect(FakeWorker.instances.length).toBeGreaterThan(0));
  const worker = FakeWorker.instances.at(-1)!;
  await vi.waitFor(() => expect(worker.attach.length).toBeGreaterThan(0));
  drive(worker, 0, (request) => {
    if (options.dropCalls === true && request.kind === 'call') return null;
    if (options.onRequest) {
      const handled = options.onRequest(request);
      if (handled) return handled;
    }
    if (request.kind === 'status') return reply(request, ok(status));
    if (request.kind === 'open') return reply(request, ok({ imported: null }));
    return reply(request, ok(null));
  });
  const client = await pending;
  if (client) clients.push(client);
  return { client: client!, worker };
}

beforeEach(() => {
  FakeWorker.instances = [];
  mocks.readSnapshot.mockReset().mockResolvedValue(undefined);
  vi.stubGlobal('Worker', FakeWorker);
});

afterEach(() => {
  for (const client of clients.splice(0)) client.dispose();
  for (const channel of channels.splice(0)) channel.close();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
  delete (globalThis as { __mangaverseDataHost?: unknown }).__mangaverseDataHost;
});

describe('createBrowserDataHost probe defaults', () => {
  function stubProbeEnvironment(overrides: {
    getDirectory?: () => Promise<unknown>;
    worker?: unknown;
    randomUUID?: unknown;
  }) {
    const probeRoot = {
      getDirectoryHandle: vi.fn<() => Promise<unknown>>(async () => ({
        getFileHandle: vi.fn<() => Promise<unknown>>(async () => ({
          createWritable: async () => ({
            write: vi.fn<() => Promise<unknown>>(async () => undefined),
            close: vi.fn<() => Promise<unknown>>(async () => undefined),
          }),
        })),
      })),
      removeEntry: vi.fn<() => Promise<unknown>>(async () => undefined),
    };
    vi.stubGlobal('Worker', overrides.worker === undefined ? FakeWorker : overrides.worker);
    vi.stubGlobal('navigator', {
      locks: { request: vi.fn<(...args: never[]) => unknown>() },
      storage: {
        getDirectory: overrides.getDirectory ?? (async () => probeRoot),
      },
    });
    vi.stubGlobal('isSecureContext', true);
    if ('randomUUID' in overrides) {
      vi.stubGlobal('crypto', { randomUUID: overrides.randomUUID });
    }
    return probeRoot;
  }

  it('a passing probe reaches the lock step, which reports null without locks', async () => {
    const root = stubProbeEnvironment({});

    await expect(createBrowserDataHost({ locks: () => undefined })).resolves.toBeNull();

    expect(root.getDirectoryHandle).toHaveBeenCalledWith(
      expect.stringMatching(/^mangaverse-probe-/),
      { create: true },
    );
    expect(root.removeEntry).toHaveBeenCalledWith(expect.stringMatching(/^mangaverse-probe-/), {
      recursive: true,
    });
  });

  it('a rejecting OPFS directory fails the probe before any lock is taken', async () => {
    const getDirectory = vi.fn<() => Promise<unknown>>(async () => {
      throw new Error('denied');
    });
    const root = stubProbeEnvironment({ getDirectory });
    const locks = vi.fn<() => unknown>(() => undefined);

    await expect(createBrowserDataHost({ locks })).resolves.toBeNull();
    expect(locks).not.toHaveBeenCalled();
    expect(root.getDirectoryHandle).not.toHaveBeenCalled();
  });

  it('a probe file without createWritable fails the probe', async () => {
    const root = {
      getDirectoryHandle: vi.fn<() => Promise<unknown>>(async () => ({
        getFileHandle: vi.fn<() => Promise<unknown>>(async () => ({})),
      })),
      removeEntry: vi.fn<() => Promise<unknown>>(async () => undefined),
    };
    vi.stubGlobal('Worker', FakeWorker);
    vi.stubGlobal('navigator', {
      locks: { request: vi.fn<(...args: never[]) => unknown>() },
      storage: { getDirectory: async () => root },
    });
    vi.stubGlobal('isSecureContext', true);

    await expect(createBrowserDataHost({ locks: () => undefined })).resolves.toBeNull();
    expect(root.removeEntry).not.toHaveBeenCalled();
  });

  it('a failing probe write fails the probe', async () => {
    const writable = {
      write: vi.fn<() => Promise<unknown>>(async () => {
        throw new Error('write denied');
      }),
      close: vi.fn<() => Promise<unknown>>(async () => undefined),
    };
    const root = {
      getDirectoryHandle: vi.fn<() => Promise<unknown>>(async () => ({
        getFileHandle: vi.fn<() => Promise<unknown>>(async () => ({
          createWritable: async () => writable,
        })),
      })),
      removeEntry: vi.fn<() => Promise<unknown>>(async () => undefined),
    };
    vi.stubGlobal('Worker', FakeWorker);
    vi.stubGlobal('navigator', {
      locks: { request: vi.fn<(...args: never[]) => unknown>() },
      storage: { getDirectory: async () => root },
    });
    vi.stubGlobal('isSecureContext', true);

    await expect(createBrowserDataHost({ locks: () => undefined })).resolves.toBeNull();
    expect(writable.close).not.toHaveBeenCalled();
  });

  it('a failing probe cleanup still passes the probe', async () => {
    const root = stubProbeEnvironment({});
    root.removeEntry.mockRejectedValue(new Error('busy'));

    await expect(createBrowserDataHost({ locks: () => undefined })).resolves.toBeNull();
    expect(root.removeEntry).toHaveBeenCalled();
  });

  it('without crypto.randomUUID the probe directory falls back to a random suffix', async () => {
    const root = stubProbeEnvironment({ randomUUID: undefined });

    await expect(createBrowserDataHost({ locks: () => undefined })).resolves.toBeNull();
    expect(root.getDirectoryHandle.mock.calls[0]?.[0]).toMatch(/^mangaverse-probe-/);
  });

  it('without a Worker constructor the probe fails before touching OPFS', async () => {
    const getDirectory = vi.fn<() => Promise<unknown>>(async () => ({}));
    stubProbeEnvironment({ getDirectory, worker: undefined });
    vi.stubGlobal('Worker', undefined);

    await expect(createBrowserDataHost({ locks: () => undefined })).resolves.toBeNull();
    expect(getDirectory).not.toHaveBeenCalled();
  });

  it('with a passing probe but no lock manager the host declines to mount', async () => {
    await expect(
      createBrowserDataHost({ probe: async () => true, locks: () => undefined }),
    ).resolves.toBeNull();
  });
});

describe('owner backend through the default start', () => {
  it('imports the IndexedDB snapshot into a fresh OPFS database, then serves calls with a ping', async () => {
    const locks = new FakeLockManager();
    const snapshot = new Uint8Array([5, 6, 7]);
    mocks.readSnapshot.mockResolvedValue({ bytes: snapshot, version: 7 });
    const setItem = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => undefined);
    const openSnapshots: unknown[] = [];

    const { client } = await ownerClient(locks, {
      status: { open: false, nativeExists: false },
      onRequest: (request) => {
        if (request.kind === 'open') openSnapshots.push(request.snapshot);
        if (request.kind === 'call') return reply(request, ok(42), true);
        return null;
      },
    });

    expect(openSnapshots.map((o) => Array.from(o as Uint8Array))).toEqual([Array.from(snapshot)]);
    expect(client.isOwner()).toBe(true);
    expect((globalThis as { __mangaverseDataHost?: string }).__mangaverseDataHost).toBe('owner');

    await expect(client.status()).resolves.toEqual(ok({ open: false, nativeExists: false }));
    await expect(client.handle.call('anything', [])).resolves.toBe(42);
    await vi.waitFor(() =>
      expect(setItem).toHaveBeenCalledWith('mangaverse.local-db.version', expect.any(String)),
    );
  });

  it('an already-open native database skips the snapshot read and opens with null', async () => {
    const locks = new FakeLockManager();
    const openSnapshots: unknown[] = [];
    await ownerClient(locks, {
      status: { open: true, nativeExists: true },
      onRequest: (request) => {
        if (request.kind === 'open') openSnapshots.push(request.snapshot);
        return null;
      },
    });

    expect(mocks.readSnapshot).not.toHaveBeenCalled();
    expect(openSnapshots).toEqual([null]);
  });

  it('failed starts are retried with a fresh worker until one opens', async () => {
    const locks = new FakeLockManager();
    const pending = createBrowserDataHost({ probe: async () => true, locks: () => locks });
    const script: Array<(request: BrowserHostRequest) => BrowserHostReply> = [
      (request) => reply(request, err(createAppError({ code: 'x', message: 'status boom' }))),
      (request) =>
        request.kind === 'status'
          ? reply(request, ok({ open: true, nativeExists: true }))
          : reply(request, err(createAppError({ code: 'y', message: 'open boom' }))),
      (request) =>
        request.kind === 'status'
          ? reply(request, ok({ open: true, nativeExists: true }))
          : reply(request, ok({ imported: null })),
    ];

    for (let attempt = 0; attempt < script.length; attempt += 1) {
      await vi.waitFor(() => expect(FakeWorker.instances.length).toBeGreaterThan(attempt));
      const worker = FakeWorker.instances[attempt]!;
      await vi.waitFor(() => expect(worker.attach.length).toBeGreaterThan(0));
      drive(worker, 0, script[attempt]!);
      await vi.waitFor(() =>
        expect(attempt === script.length - 1 || worker.terminate).toBeTruthy(),
      );
    }

    const client = await pending;
    if (client) clients.push(client);
    expect(client?.isOwner()).toBe(true);
    expect(FakeWorker.instances).toHaveLength(3);
  });
});

describe('facade lifecycle', () => {
  it('dispose settles pending calls as crashed and later calls report not-ready', async () => {
    const locks = new FakeLockManager();
    const { client } = await ownerClient(locks, {
      onRequest: (request) => (request.kind === 'call' ? null : undefined),
    });

    const pendingCall = client.handle.call('anything', []);
    client.dispose();
    await expect(pendingCall).rejects.toMatchObject({ code: 'data-host.crashed' });
    await expect(client.handle.call('anything', [])).rejects.toMatchObject({
      code: 'data-host.unavailable',
      message: 'The data host is not ready.',
    });
    await expect(client.status()).resolves.toMatchObject({
      ok: false,
      error: { code: 'data-host.unavailable', message: 'The data host is not ready.' },
    });
    expect((globalThis as { __mangaverseDataHost?: unknown }).__mangaverseDataHost).toBeUndefined();
  });

  it('flush resolves on success, preserves storage-full as a typed host error, and plain-errors otherwise', async () => {
    const locks = new FakeLockManager();
    const cause = { name: 'QuotaExceededError', message: 'q' };
    const outcomes: unknown[] = [
      ok(null),
      err(
        createAppError({ code: 'storage-full', message: 'This device is out of storage.', cause }),
      ),
      err(createAppError({ code: 'data-host.procedure_failed', message: 'generic boom' })),
    ];
    const { client } = await ownerClient(locks, {
      onRequest: (request) => (request.kind === 'flush' ? reply(request, outcomes.shift()) : null),
    });

    await expect(client.flush()).resolves.toBeUndefined();

    const full = await client.flush().then(
      () => null,
      (caught: unknown) => caught,
    );
    expect(full).toBeInstanceOf(DataHostError);
    expect(full).toMatchObject({ code: 'storage-full' });
    expect((full as { cause?: unknown }).cause).toEqual(cause);

    const generic = await client.flush().then(
      () => null,
      (caught: unknown) => caught,
    );
    expect(generic).toBeInstanceOf(Error);
    expect(generic).not.toBeInstanceOf(DataHostError);
    expect((generic as Error).message).toBe('generic boom');
    expect((generic as { code?: unknown }).code).toBeUndefined();
  });

  it('reconnect by port is refused with the unavailable reason', async () => {
    const locks = new FakeLockManager();
    const { client } = await ownerClient(locks);

    await expect(client.reconnect({} as never)).resolves.toMatchObject({
      ok: false,
      error: {
        code: 'data-host.unavailable',
        message: 'The browser data host cannot be reconnected by port.',
      },
    });
  });

  it('change listeners hear resyncs until unsubscribed; external listeners stay quiet for own writes', async () => {
    const locks = new FakeLockManager();
    const { client, worker } = await ownerClient(locks);
    const changes: unknown[] = [];
    const external: string[] = [];
    const offChange = client.onChange((event) => changes.push(event));
    const offExternal = client.onExternalChange(() => external.push('external'));

    const localPort = worker.attach[0]!.port;
    localPort.postMessage({ kind: 'resync' });
    await vi.waitFor(() => expect(changes).toEqual([{ kind: 'resync' }]));
    expect(external).toEqual([]);

    offChange();
    offExternal();
    localPort.postMessage({ kind: 'resync' });
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(changes).toHaveLength(1);
  });

  it('__fail keeps a BrowserDataHostError as-is and wraps anything else', async () => {
    const locks = new FakeLockManager();
    const { client } = await ownerClient(locks);
    const installable = client as unknown as {
      __fail: (error: unknown) => void;
    };
    const external: string[] = [];
    client.onExternalChange(() => external.push('external'));

    installable.__fail(new BrowserDataHostError('custom fatal'));
    expect(external).toHaveLength(1);
    await expect(client.flush()).rejects.toThrow('custom fatal');
    await expect(client.handle.call('x', [])).rejects.toMatchObject({
      code: 'data-host.unavailable',
      message: 'custom fatal',
    });

    installable.__fail(new Error('plain boom'));
    await expect(client.flush()).rejects.toThrow(
      'The local library could not be opened. Retry to try again.',
    );
    expect(external).toHaveLength(2);
  });
});

describe('relay tab over the broadcast channel', () => {
  function heldLocks() {
    return new FakeLockManager();
  }

  async function ownerAndRelay() {
    const locks = heldLocks();
    const { client: owner, worker } = await ownerClient(locks);
    const relay = await createBrowserDataHost({
      probe: async () => true,
      locks: () => locks,
    });
    if (relay) clients.push(relay);
    return { locks, owner, relay: relay!, worker };
  }

  it('relays calls to the owner worker and reports the relay role', async () => {
    const { owner, relay, worker } = await ownerAndRelay();
    expect(relay.isOwner()).toBe(false);
    expect((globalThis as { __mangaverseDataHost?: string }).__mangaverseDataHost).toBe('relay');

    const pending = relay.handle.call('someProcedure', ['a']);
    await vi.waitFor(() => expect(worker.attach.length).toBe(2));
    const remotePort = worker.attach[1]!;
    await vi.waitFor(() => expect(remotePort.requests.length).toBeGreaterThan(0));
    const forwarded = remotePort.requests[0]!;
    expect(forwarded).toMatchObject({ kind: 'call', method: 'someProcedure', args: ['a'] });
    remotePort.port.postMessage(reply(forwarded, ok('remote-value')));

    await expect(pending).resolves.toBe('remote-value');
    expect(owner.isOwner()).toBe(true);
  });

  it('a remote write reaches every tab as change plus external, except its originator', async () => {
    const { owner, relay, worker } = await ownerAndRelay();
    const ownerChanges: unknown[] = [];
    const ownerExternal: string[] = [];
    const relayChanges: unknown[] = [];
    const relayExternal: string[] = [];
    owner.onChange((event) => ownerChanges.push(event));
    owner.onExternalChange(() => ownerExternal.push('external'));
    relay.onChange((event) => relayChanges.push(event));
    relay.onExternalChange(() => relayExternal.push('external'));

    const pending = relay.handle.call('someProcedure', []);
    await vi.waitFor(() => expect(worker.attach.length).toBe(2));
    const remotePort = worker.attach[1]!;
    await vi.waitFor(() => expect(remotePort.requests.length).toBeGreaterThan(0));
    // The worker reports a durable remote write on that tab's port.
    remotePort.port.postMessage({ kind: 'resync' });

    await vi.waitFor(() => expect(relayChanges).toEqual([{ kind: 'resync' }]));
    expect(relayExternal).toEqual(['external']);
    expect(ownerChanges).toEqual([{ kind: 'resync' }]);
    expect(ownerExternal).toEqual(['external']);

    remotePort.port.postMessage(reply(remotePort.requests[0]!, ok('done')));
    await expect(pending).resolves.toBe('done');
  });

  it('when the owner tab closes, the relay takes over and announces the switch', async () => {
    const { locks, relay } = await ownerAndRelay();
    const changes: unknown[] = [];
    const external: string[] = [];
    relay.onChange((event) => changes.push(event));
    relay.onExternalChange(() => external.push('external'));

    locks.releaseOwner();
    await vi.waitFor(() => expect(FakeWorker.instances.length).toBeGreaterThan(1));
    const takeoverWorker = FakeWorker.instances.at(-1)!;
    await vi.waitFor(() => expect(takeoverWorker.attach.length).toBeGreaterThan(0));
    drive(takeoverWorker, 0, (request) =>
      request.kind === 'status'
        ? reply(request, ok({ open: true, nativeExists: true }))
        : reply(request, ok({ imported: null })),
    );

    await vi.waitFor(() => expect(relay.isOwner()).toBe(true));
    expect(changes).toContainEqual({ kind: 'resync' });
    expect(external).toEqual(['external']);
    expect((globalThis as { __mangaverseDataHost?: string }).__mangaverseDataHost).toBe('owner');
  });
});

describe('remote backend retry, timeout and dispose', () => {
  async function relayTab() {
    const locks = new FakeLockManager();
    const ownerPending = createBrowserDataHost({
      probe: async () => true,
      locks: () => locks,
      startOwner: async () => ({
        request: () => new Promise<BrowserHostReply>(() => {}),
        dispose: () => {},
      }),
    });
    const owner = await ownerPending;
    if (owner) clients.push(owner);
    const relay = await createBrowserDataHost({ probe: async () => true, locks: () => locks });
    if (relay) clients.push(relay);
    return relay!;
  }

  function fakeOwnerChannel() {
    const channel = new BroadcastChannel(CHANNEL);
    channels.push(channel);
    const requests: Array<{ tabId: string; requestId: number }> = [];
    channel.onmessage = (event) => {
      const message = event.data as { kind?: string; tabId?: string; requestId?: number };
      if (message.kind === 'request') {
        requests.push({ tabId: message.tabId ?? '', requestId: message.requestId ?? -1 });
      }
    };
    return { channel, requests };
  }

  it('re-sends the same request id until the owner answers, then settles once', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
    try {
      const relay = await relayTab();
      const { channel, requests } = fakeOwnerChannel();

      const pending = relay.handle.call('someProcedure', []);
      await vi.waitFor(() => expect(requests.length).toBeGreaterThan(0));
      const first = requests[0]!;

      await vi.advanceTimersByTimeAsync(250);
      const repeats = requests.filter((r) => r.requestId === first.requestId);
      expect(repeats.length).toBeGreaterThanOrEqual(2);
      expect(repeats.every((r) => r.tabId === first.tabId)).toBe(true);

      channel.postMessage({
        kind: 'reply',
        tabId: 'wrong-tab',
        requestId: first.requestId,
        reply: { id: first.requestId, result: ok('wrong'), flushed: false },
      });
      channel.postMessage({
        kind: 'reply',
        tabId: first.tabId,
        requestId: first.requestId,
        reply: { id: first.requestId, result: ok('right'), flushed: false },
      });
      await expect(pending).resolves.toBe('right');
    } finally {
      vi.useRealTimers();
    }
  });

  it('times out after thirty seconds and ignores a late reply', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
    try {
      const relay = await relayTab();
      const { channel, requests } = fakeOwnerChannel();

      const outcome = relay.handle.call('someProcedure', []).then(
        () => 'resolved',
        (caught: unknown) => caught,
      );
      await vi.waitFor(() => expect(requests.length).toBeGreaterThan(0));
      const first = requests[0]!;

      await vi.advanceTimersByTimeAsync(30_000);
      const error = await outcome;
      expect(error).toMatchObject({ code: 'data-host.timeout' });

      channel.postMessage({
        kind: 'reply',
        tabId: first.tabId,
        requestId: first.requestId,
        reply: { id: first.requestId, result: ok('late'), flushed: false },
      });
      await vi.advanceTimersByTimeAsync(0);
      expect(await outcome).toMatchObject({ code: 'data-host.timeout' });
    } finally {
      vi.useRealTimers();
    }
  });

  it('disposing a relay settles its pending calls as crashed and refuses new ones', async () => {
    const relay = await relayTab();
    fakeOwnerChannel();

    const pending = relay.handle.call('someProcedure', []);
    relay.dispose();

    await expect(pending).rejects.toMatchObject({ code: 'data-host.crashed' });
    await expect(relay.handle.call('someProcedure', [])).rejects.toMatchObject({
      code: 'data-host.unavailable',
    });
  });

  it('an owner that never answers times out the local call after thirty seconds', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
    try {
      const locks = new FakeLockManager();
      const { client } = await ownerClient(locks, { dropCalls: true });

      const outcome = client.handle.call('someProcedure', []).then(
        () => 'resolved',
        (caught: unknown) => caught,
      );
      await vi.advanceTimersByTimeAsync(30_000);

      expect(await outcome).toMatchObject({ code: 'data-host.timeout' });
    } finally {
      vi.useRealTimers();
    }
  });
});

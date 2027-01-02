/**
 * An accepted update waits for the old worker's open requests (#870). The two sides of
 * public/sw.js run in a vm: the new worker asks, the old one lets go.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { runInNewContext } from 'node:vm';
import { describe, expect, it, vi } from 'vitest';

const ORIGIN = 'https://web.test';
const source = readFileSync(join(__dirname, '../../../public/sw.js'), 'utf8');

interface FakeClient {
  readonly id: string;
  readonly type?: 'window' | 'worker' | 'sharedworker';
  readonly frameType?: 'top-level';
  readonly postMessage: (message: unknown, transfer: [MessagePort]) => void;
}

/** An open page that answers whether someone reads in it. */
const tab = (id: string, isReading = false): FakeClient => ({
  id,
  type: 'window',
  frameType: 'top-level',
  postMessage: (_message, [port]) => port.postMessage(isReading),
});

/** A live Worker client visible to `self.clients.get()`. */
const workerClient = (id: string, type: 'worker' | 'sharedworker' = 'worker'): FakeClient => ({
  id,
  type,
  postMessage: () => undefined,
});

function loadWorker(clients: readonly FakeClient[]) {
  const listeners = new Map<string, (event: unknown) => void>();
  const active = { postMessage: vi.fn<(message: unknown) => void>() };
  const skipWaiting = vi.fn<() => Promise<void>>(async () => undefined);
  const windows = clients.filter((client) => client.type === 'window');
  const self = {
    location: new URL(`${ORIGIN}/sw.js`),
    addEventListener: (type: string, listener: (event: unknown) => void) =>
      listeners.set(type, listener),
    clients: {
      matchAll: async () => windows,
      get: async (id: string) => clients.find((client) => client.id === id),
    },
    registration: { active },
    skipWaiting,
  };
  const cache = { match: async () => undefined, put: async () => undefined };
  const signals = new Map<string, AbortSignal | undefined>();
  runInNewContext(source, {
    self,
    caches: { open: async () => cache },
    // The network never answers.
    fetch: (request: Request, init?: RequestInit) => {
      signals.set(new URL(request.url).pathname, init?.signal ?? undefined);
      return new Promise<Response>(() => {});
    },
    AbortController,
    URL,
    Request,
    Response,
    Promise,
    MessageChannel,
    setTimeout,
    clearTimeout,
  });

  const message = async (data: unknown, port = { postMessage: vi.fn<(m: unknown) => void>() }) => {
    let work: Promise<unknown> = Promise.resolve();
    listeners.get('message')!({
      data,
      source: { type: 'window', id: 'accepting' },
      ports: [port],
      waitUntil: (value: Promise<unknown>) => (work = value),
    });
    await work;
    return port;
  };
  /** Starts a request that hangs, and tells whether the page got an error for it. */
  const load = (clientId: string, navigate = false, path = `/assets/${clientId}.js`) => {
    const request = new Request(`${ORIGIN}${path}`);
    if (navigate) Object.defineProperty(request, 'mode', { value: 'navigate' });
    const seen = { failed: false };
    listeners.get('fetch')!({
      request,
      clientId: navigate ? '' : clientId,
      resultingClientId: navigate ? clientId : '',
      respondWith: (value: Promise<Response>) =>
        void value.then((response) => (seen.failed = response.type === 'error')),
    });
    return seen;
  };
  /** Simulates the fetch that creates a dedicated or shared Worker for `ownerId`. */
  const startWorker = (
    ownerId: string,
    workerId: string,
    destination: 'worker' | 'sharedworker' = 'worker',
  ) => {
    const request = new Request(`${ORIGIN}/assets/${workerId}.js`);
    Object.defineProperty(request, 'destination', { value: destination });
    listeners.get('fetch')!({
      request,
      clientId: ownerId,
      resultingClientId: workerId,
      respondWith: () => undefined,
    });
  };
  return { active, load, message, signals, skipWaiting, startWorker };
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('an accepted update', () => {
  it('Given it may go ahead, Then the old worker is asked to let go for the page that accepts', async () => {
    const worker = loadWorker([tab('accepting'), tab('other')]);
    const port = await worker.message({ type: 'SKIP_WAITING' });
    expect(worker.skipWaiting).toHaveBeenCalledTimes(1);
    expect(worker.active.postMessage).toHaveBeenCalledWith({
      type: 'RELEASE_REQUESTS',
      clientId: 'accepting',
    });
    // Pages take any answer as a refusal.
    expect(port.postMessage).not.toHaveBeenCalled();
  });

  it('Given someone reads in another tab, Then nothing is let go', async () => {
    const worker = loadWorker([tab('accepting'), tab('other', true)]);
    const port = await worker.message({ type: 'SKIP_WAITING' });
    expect(port.postMessage).toHaveBeenCalledWith({ type: 'UPDATE_DEFERRED' });
    expect(worker.active.postMessage).not.toHaveBeenCalled();
    expect(worker.skipWaiting).not.toHaveBeenCalled();
  });

  it('Given open requests, Then only those of the accepting page and of pages that are gone end', async () => {
    const worker = loadWorker([tab('accepting'), tab('other')]);
    const own = worker.load('accepting');
    const gone = worker.load('closed');
    const other = worker.load('other');
    const opening = worker.load('opening', true);
    await settle();
    expect([own, gone, other, opening].some(({ failed }) => failed)).toBe(false);

    await worker.message({ type: 'RELEASE_REQUESTS', clientId: 'accepting' });
    await settle();
    expect(own.failed).toBe(true);
    expect(gone.failed).toBe(true);
    expect(other.failed).toBe(false);
    expect(worker.signals.get('/assets/accepting.js')?.aborted).toBe(true);
    expect(worker.signals.get('/assets/closed.js')?.aborted).toBe(true);
    expect(worker.signals.get('/assets/other.js')?.aborted).toBe(false);
    // A tab on its way in is not a client yet, and must still open.
    expect(opening.failed).toBe(false);
  });

  it('Given a hanging request from the accepting page Worker, Then only that Worker ends and other tabs Workers keep loading', async () => {
    const worker = loadWorker([
      tab('accepting'),
      tab('other'),
      workerClient('own-worker'),
      workerClient('other-worker'),
    ]);
    worker.startWorker('accepting', 'own-worker');
    worker.startWorker('other', 'other-worker');

    const ownWasm = worker.load('own-worker', false, '/assets/sql-wasm.wasm');
    const otherWasm = worker.load('other-worker', false, '/assets/sql-wasm.wasm');
    await settle();
    expect(ownWasm.failed).toBe(false);
    expect(otherWasm.failed).toBe(false);

    await worker.message({ type: 'RELEASE_REQUESTS', clientId: 'accepting' });
    await settle();
    expect(ownWasm.failed).toBe(true);
    expect(otherWasm.failed).toBe(false);
  });

  it('Given a nested Worker started by the accepting page Worker, Then it ends and its ownership chain is cleared', async () => {
    const worker = loadWorker([
      tab('accepting'),
      workerClient('own-worker'),
      workerClient('nested-worker'),
    ]);
    worker.startWorker('accepting', 'own-worker');
    worker.startWorker('own-worker', 'nested-worker');

    const nestedReq = worker.load('nested-worker', false, '/assets/chunk.js');
    await settle();
    expect(nestedReq.failed).toBe(false);

    await worker.message({ type: 'RELEASE_REQUESTS', clientId: 'accepting' });
    await settle();
    expect(nestedReq.failed).toBe(true);

    // Ownership entries for both the parent and nested Worker were cleared after release.
    const laterReq = worker.load('nested-worker', false, '/assets/later.js');
    await settle();
    await worker.message({ type: 'RELEASE_REQUESTS', clientId: 'accepting' });
    await settle();
    expect(laterReq.failed).toBe(false);
  });

  it('Given a SharedWorker started by the accepting page, Then its request is not released', async () => {
    const worker = loadWorker([
      tab('accepting'),
      tab('other'),
      workerClient('shared-worker', 'sharedworker'),
    ]);
    worker.startWorker('accepting', 'shared-worker', 'sharedworker');

    const sharedReq = worker.load('shared-worker', false, '/assets/shared.js');
    await settle();
    expect(sharedReq.failed).toBe(false);

    await worker.message({ type: 'RELEASE_REQUESTS', clientId: 'accepting' });
    await settle();
    expect(sharedReq.failed).toBe(false);
  });
});

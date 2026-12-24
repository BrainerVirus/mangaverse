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
  readonly frameType: 'top-level';
  readonly postMessage: (message: unknown, transfer: [MessagePort]) => void;
}

/** An open page that answers whether someone reads in it. */
const tab = (id: string, isReading = false): FakeClient => ({
  id,
  frameType: 'top-level',
  postMessage: (_message, [port]) => port.postMessage(isReading),
});

function loadWorker(windows: readonly FakeClient[]) {
  const listeners = new Map<string, (event: unknown) => void>();
  const active = { postMessage: vi.fn<(message: unknown) => void>() };
  const skipWaiting = vi.fn<() => Promise<void>>(async () => undefined);
  const self = {
    location: new URL(`${ORIGIN}/sw.js`),
    addEventListener: (type: string, listener: (event: unknown) => void) =>
      listeners.set(type, listener),
    clients: {
      matchAll: async () => windows,
      get: async (id: string) => windows.find((client) => client.id === id),
    },
    registration: { active },
    skipWaiting,
  };
  const cache = { match: async () => undefined, put: async () => undefined };
  runInNewContext(source, {
    self,
    caches: { open: async () => cache },
    // The network never answers.
    fetch: () => new Promise<Response>(() => {}),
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
  const load = (clientId: string, navigate = false) => {
    const request = new Request(`${ORIGIN}/assets/${clientId}.js`);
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
  return { active, load, message, skipWaiting };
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
    // A tab on its way in is not a client yet, and must still open.
    expect(opening.failed).toBe(false);
  });
});

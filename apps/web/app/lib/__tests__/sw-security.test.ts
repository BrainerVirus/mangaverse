/**
 * Security hunt probes for public/sw.js (#501, WEB-SW-* rows in docs/security-audit.md).
 * The worker runs in a vm with in-memory Cache Storage and a scripted network.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { runInNewContext } from 'node:vm';
import { describe, expect, it } from 'vitest';

const ORIGIN = 'https://web.test';
const source = readFileSync(join(__dirname, '../../../public/sw.js'), 'utf8');

type Listener = (event: unknown) => void;

function loadWorker(network: (url: string) => Response) {
  const listeners = new Map<string, Listener>();
  const stores = new Map<string, Map<string, Response>>();
  const fetched: string[] = [];
  const keyOf = (input: Request | string) =>
    typeof input === 'string' ? new URL(input, ORIGIN).href : input.url;
  const caches = {
    open: async (name: string) => {
      const store = stores.get(name) ?? new Map<string, Response>();
      stores.set(name, store);
      return {
        match: async (input: Request | string) => store.get(keyOf(input))?.clone(),
        put: async (input: Request | string, response: Response) => {
          store.set(keyOf(input), response);
        },
        add: async () => undefined,
      };
    },
    keys: async () => [...stores.keys()],
    delete: async (name: string) => stores.delete(name),
  };
  const self = {
    location: new URL(`${ORIGIN}/sw.js`),
    addEventListener: (type: string, listener: Listener) => listeners.set(type, listener),
    skipWaiting: () => undefined,
  };
  runInNewContext(source, {
    self,
    caches,
    fetch: async (request: Request) => {
      fetched.push(request.url);
      return network(request.url);
    },
    URL,
    Request,
    Response,
    Promise,
  });

  async function dispatch(url: string, init: { method?: string; navigate?: boolean } = {}) {
    const request = new Request(url, { method: init.method ?? 'GET' });
    if (init.navigate === true) Object.defineProperty(request, 'mode', { value: 'navigate' });
    let responded: Promise<Response> | undefined;
    listeners.get('fetch')!({
      request,
      respondWith: (value: Promise<Response>) => {
        responded = value;
      },
    });
    return responded === undefined ? undefined : await responded;
  }

  return { dispatch, stores, fetched };
}

describe('sw.js', () => {
  it('WEB-SW-01 never intercepts a cross-origin request (Supabase, gateway)', async () => {
    const worker = loadWorker(() => new Response('x'));
    expect(await worker.dispatch('https://project.supabase.co/auth/v1/token')).toBeUndefined();
    expect(await worker.dispatch('https://gateway.test/fetch?url=x')).toBeUndefined();
  });

  it('WEB-SW-02 never intercepts a non-GET request', async () => {
    const worker = loadWorker(() => new Response('x'));
    expect(await worker.dispatch(`${ORIGIN}/assets/a.js`, { method: 'POST' })).toBeUndefined();
  });

  it('WEB-SW-03 never caches the worker script itself', async () => {
    const worker = loadWorker(() => new Response('x'));
    expect(await worker.dispatch(`${ORIGIN}/sw.js`)).toBeUndefined();
  });

  it('WEB-SW-04 an error response is not cached', async () => {
    const worker = loadWorker(() => new Response('nope', { status: 500 }));
    await worker.dispatch(`${ORIGIN}/assets/a.js`);
    expect(worker.stores.get('mangaverse-assets-v1')?.size ?? 0).toBe(0);
  });

  it('WEB-SW-05 offline navigation falls back to the cached shell only', async () => {
    let online = true;
    const worker = loadWorker(() => {
      if (!online) throw new TypeError('offline');
      return new Response('shell');
    });
    await worker.dispatch(`${ORIGIN}/`, { navigate: true });
    online = false;
    const offline = await worker.dispatch(`${ORIGIN}/library`, { navigate: true });
    expect(await offline?.text()).toBe('shell');
  });

  it.each([
    '/theme-boot.js',
    '/favicon.svg',
    '/manifest.webmanifest',
    '/apple-touch-icon.png',
    '/icon-192.png',
  ])(
    'WEB-SW-06 a redeployed unhashed %s reaches an existing client and works offline',
    async (path) => {
      let version: string | null = 'v1';
      const worker = loadWorker(() => {
        if (version === null) throw new TypeError('offline');
        return new Response(version);
      });
      await worker.dispatch(`${ORIGIN}${path}`);
      version = 'v2';
      expect(await (await worker.dispatch(`${ORIGIN}${path}`))?.text()).toBe('v2');
      version = null;
      expect(await (await worker.dispatch(`${ORIGIN}${path}`))?.text()).toBe('v2');
    },
  );

  it('WEB-SW-07 navigations are cached under their full URL, query included', async () => {
    const worker = loadWorker(() => new Response('page'));
    await worker.dispatch(`${ORIGIN}/sync?email=a%40b.test`, { navigate: true });
    expect([...(worker.stores.get('mangaverse-shell-v1')?.keys() ?? [])]).toContain(
      `${ORIGIN}/sync?email=a%40b.test`,
    );
  });

  it('WEB-SW-08 an invite link is cached without its token and still opens offline', async () => {
    let online = true;
    const worker = loadWorker(() => {
      if (!online) throw new TypeError('offline');
      return new Response('invite page');
    });
    await worker.dispatch(`${ORIGIN}/invite#secret-token`, { navigate: true });
    expect([...(worker.stores.get('mangaverse-shell-v1')?.keys() ?? [])]).toEqual([
      `${ORIGIN}/invite`,
    ]);
    online = false;
    const offline = await worker.dispatch(`${ORIGIN}/invite#secret-token`, { navigate: true });
    expect(await offline?.text()).toBe('invite page');
  });
});

/**
 * @vitest-environment jsdom
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type * as ServiceWorkerModuleShape from '../service-worker.js';

type ServiceWorkerModule = typeof ServiceWorkerModuleShape;
type Handler = (event: never) => void;

class FakeTarget {
  readonly handlers = new Map<string, Set<Handler>>();

  addEventListener = (type: string, handler: Handler) => {
    const set = this.handlers.get(type) ?? new Set<Handler>();
    set.add(handler);
    this.handlers.set(type, set);
  };

  removeEventListener = (type: string, handler: Handler) => {
    this.handlers.get(type)?.delete(handler);
  };

  dispatch = (type: string, event: unknown = {}) => {
    for (const handler of [...(this.handlers.get(type) ?? [])]) handler(event as never);
  };

  listenerCount = (type: string) => this.handlers.get(type)?.size ?? 0;
}

class FakeWorker extends FakeTarget {
  state = 'waiting';
  readonly postMessage = vi.fn<(message: unknown, transfer?: unknown[]) => void>();

  constructor(readonly scriptURL: string) {
    super();
  }
}

class FakeRegistration extends FakeTarget {
  waiting: FakeWorker | null = null;
  installing: FakeWorker | null = null;
  active: FakeWorker | null = null;
  readonly update = vi.fn<() => Promise<unknown>>(async () => undefined);
}

class FakeContainer extends FakeTarget {
  controller: FakeWorker | null = null;
  existing: FakeRegistration | undefined;
  getRegistrationError: Error | undefined;
  registerError: Error | undefined;
  registeredWith: FakeRegistration | undefined;

  readonly getRegistration = vi.fn<(_scope: string) => Promise<unknown>>(async (_scope: string) => {
    if (this.getRegistrationError) throw this.getRegistrationError;
    return this.existing;
  });

  readonly register = vi.fn<(_url: string, _options?: unknown) => Promise<unknown>>(
    async (_url: string, _options?: unknown) => {
      if (this.registerError) throw this.registerError;
      return this.registeredWith ?? new FakeRegistration();
    },
  );
}

interface FakeLocation {
  protocol: string;
  pathname: string;
  reload: ReturnType<typeof vi.fn<() => void>>;
}

const realLocation = window.location;
let locationFake: FakeLocation;
let container: FakeContainer;

/** Fresh module instance per load: update state is module-level. */
async function loadServiceWorker(): Promise<ServiceWorkerModule> {
  vi.resetModules();
  return import('../service-worker.js');
}

async function flush(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
  await new Promise<void>((resolve) => setTimeout(resolve, 0));
}

function installContainer(next: FakeContainer) {
  container = next;
  Object.defineProperty(window.navigator, 'serviceWorker', {
    configurable: true,
    enumerable: true,
    get: () => container,
  });
}

/**
 * Arrange a parked waiting worker talking to a fresh module instance:
 * registration runs production mode, an existing waiting SW for /sw.js is
 * found while this page is already controlled.
 */
async function arrangeWaitingWorker() {
  const swModule = await loadServiceWorker();
  const waiting = new FakeWorker('https://localhost/sw.js');
  const reg = new FakeRegistration();
  reg.waiting = waiting;
  const fakeContainer = new FakeContainer();
  fakeContainer.controller = waiting;
  fakeContainer.existing = reg;
  installContainer(fakeContainer);
  swModule.registerServiceWorker();
  await flush();
  return { swModule, waiting, reg, fakeContainer };
}

beforeEach(() => {
  locationFake = {
    protocol: 'http:',
    pathname: '/',
    reload: vi.fn<() => void>(),
  };
  Object.defineProperty(window, 'location', {
    configurable: true,
    value: locationFake,
  });
  // Vitest runs as DEV; registration is production-only, so flip the flag the
  // module reads at call time.
  vi.stubEnv('DEV', 'false');
  (import.meta.env as { DEV?: boolean }).DEV = false;
});

afterEach(() => {
  const store = globalThis as Record<symbol, (() => void) | undefined>;
  store[Symbol.for('mangaverse.swUpdateLifecycleCleanup')]?.();
  Object.defineProperty(document, 'visibilityState', {
    configurable: true,
    value: 'visible',
  });
  Object.defineProperty(window.navigator, 'onLine', {
    configurable: true,
    value: true,
  });
  Object.defineProperty(window, 'location', {
    configurable: true,
    value: realLocation,
  });
  delete (window as { mangaversePlatform?: unknown }).mangaversePlatform;
  (import.meta.env as { DEV?: boolean }).DEV = true;
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.resetModules();
});

describe('registerServiceWorker guards', () => {
  it('Given dev mode, When registering, Then the service worker is never touched', async () => {
    (import.meta.env as { DEV?: boolean }).DEV = true;
    const swModule = await loadServiceWorker();
    const fakeContainer = new FakeContainer();
    installContainer(fakeContainer);

    swModule.registerServiceWorker();
    await flush();

    expect(fakeContainer.getRegistration).not.toHaveBeenCalled();
    expect(fakeContainer.register).not.toHaveBeenCalled();
  });

  it('Given no service worker support, When registering, Then it returns quietly', async () => {
    Object.defineProperty(window.navigator, 'serviceWorker', {
      configurable: true,
      enumerable: true,
      get: () => undefined,
    });
    const swModule = await loadServiceWorker();

    expect(() => swModule.registerServiceWorker()).not.toThrow();
  });

  it('Given a non-http(s) page, When registering, Then it returns quietly', async () => {
    locationFake.protocol = 'app:';
    const swModule = await loadServiceWorker();
    const fakeContainer = new FakeContainer();
    installContainer(fakeContainer);

    swModule.registerServiceWorker();
    await flush();

    expect(fakeContainer.getRegistration).not.toHaveBeenCalled();
  });

  it('Given the Electron shell platform flag, When registering, Then the web worker stays out', async () => {
    (window as { mangaversePlatform?: unknown }).mangaversePlatform = {};
    const swModule = await loadServiceWorker();
    const fakeContainer = new FakeContainer();
    installContainer(fakeContainer);

    swModule.registerServiceWorker();
    await flush();

    expect(fakeContainer.getRegistration).not.toHaveBeenCalled();
    expect(fakeContainer.register).not.toHaveBeenCalled();
  });
});

describe('registerServiceWorker registration flow', () => {
  it('Given an existing /sw.js registration, When registering, Then no duplicate registration is made', async () => {
    const swModule = await loadServiceWorker();
    const reg = new FakeRegistration();
    reg.active = new FakeWorker('https://localhost/sw.js');
    const fakeContainer = new FakeContainer();
    fakeContainer.existing = reg;
    installContainer(fakeContainer);

    swModule.registerServiceWorker();
    await flush();

    expect(fakeContainer.getRegistration).toHaveBeenCalledWith('/');
    expect(fakeContainer.register).not.toHaveBeenCalled();
    expect(reg.update).toHaveBeenCalledTimes(1);
    expect(swModule.getUpdateState()).toBe('idle');
  });

  it('Given an existing registration for a different script, When registering, Then /sw.js is registered', async () => {
    const swModule = await loadServiceWorker();
    const stale = new FakeRegistration();
    stale.active = new FakeWorker('https://localhost/old-sw.js');
    const fresh = new FakeRegistration();
    const fakeContainer = new FakeContainer();
    fakeContainer.existing = stale;
    fakeContainer.registeredWith = fresh;
    installContainer(fakeContainer);

    swModule.registerServiceWorker();
    await flush();

    expect(fakeContainer.register).toHaveBeenCalledWith('/sw.js', { scope: '/' });
    expect(fresh.update).toHaveBeenCalledTimes(1);
  });

  it('Given no existing registration, When registering, Then /sw.js is registered', async () => {
    const swModule = await loadServiceWorker();
    const fakeContainer = new FakeContainer();
    fakeContainer.existing = undefined;
    installContainer(fakeContainer);

    swModule.registerServiceWorker();
    await flush();

    expect(fakeContainer.register).toHaveBeenCalledWith('/sw.js', { scope: '/' });
  });

  it('Given an already-parked waiting worker, When registering, Then the update is offered immediately', async () => {
    const { swModule, waiting } = await arrangeWaitingWorker();

    expect(swModule.getUpdateState()).toBe('waiting');
    expect(waiting).toBeInstanceOf(FakeWorker);
  });

  it('Given a parked worker but no controller yet, When registering, Then nothing is offered', async () => {
    const swModule = await loadServiceWorker();
    const reg = new FakeRegistration();
    reg.waiting = new FakeWorker('https://localhost/sw.js');
    const fakeContainer = new FakeContainer();
    fakeContainer.existing = reg;
    fakeContainer.controller = null;
    installContainer(fakeContainer);

    swModule.registerServiceWorker();
    await flush();

    expect(swModule.getUpdateState()).toBe('idle');
  });

  it('Given the registration lookup rejects, When registering, Then the failure is swallowed', async () => {
    const swModule = await loadServiceWorker();
    const fakeContainer = new FakeContainer();
    fakeContainer.getRegistrationError = new Error('lookup failed');
    installContainer(fakeContainer);

    swModule.registerServiceWorker();
    await flush();

    expect(fakeContainer.register).not.toHaveBeenCalled();
    expect(swModule.getUpdateState()).toBe('idle');
  });

  it('Given the register call rejects, When registering, Then the failure is swallowed', async () => {
    const swModule = await loadServiceWorker();
    const fakeContainer = new FakeContainer();
    fakeContainer.registerError = new Error('register failed');
    installContainer(fakeContainer);

    swModule.registerServiceWorker();
    await flush();

    expect(swModule.getUpdateState()).toBe('idle');
  });

  it('Given an updatefound installing worker completes, When it installs, Then its waiting successor is offered', async () => {
    const swModule = await loadServiceWorker();
    const reg = new FakeRegistration();
    const fakeContainer = new FakeContainer();
    fakeContainer.existing = reg;
    fakeContainer.registeredWith = reg;
    fakeContainer.controller = new FakeWorker('https://localhost/sw.js');
    installContainer(fakeContainer);
    swModule.registerServiceWorker();
    await flush();
    expect(swModule.getUpdateState()).toBe('idle');

    const installing = new FakeWorker('https://localhost/sw.js');
    installing.state = 'installing';
    const parked = new FakeWorker('https://localhost/sw.js');
    reg.installing = installing;
    reg.waiting = parked;
    reg.dispatch('updatefound');
    installing.state = 'installed';
    installing.dispatch('statechange');

    expect(swModule.getUpdateState()).toBe('waiting');
  });

  it('Given an installing worker, When its state changes before installing or without a controller, Then nothing is offered yet', async () => {
    const swModule = await loadServiceWorker();
    const reg = new FakeRegistration();
    const installing = new FakeWorker('https://localhost/sw.js');
    installing.state = 'installing';
    reg.installing = installing;
    const fakeContainer = new FakeContainer();
    fakeContainer.existing = reg;
    fakeContainer.registeredWith = reg;
    fakeContainer.controller = new FakeWorker('https://localhost/sw.js');
    installContainer(fakeContainer);
    swModule.registerServiceWorker();
    await flush();
    reg.waiting = new FakeWorker('https://localhost/sw.js');

    // Still installing: not yet offerable.
    installing.dispatch('statechange');
    expect(swModule.getUpdateState()).toBe('idle');

    // Installed, but this page is not controlled yet: first install, no offer.
    installing.state = 'installed';
    fakeContainer.controller = null;
    installing.dispatch('statechange');
    expect(swModule.getUpdateState()).toBe('idle');

    // Controlled now: the parked successor is offered.
    fakeContainer.controller = new FakeWorker('https://localhost/sw.js');
    installing.dispatch('statechange');
    expect(swModule.getUpdateState()).toBe('waiting');
  });
});

describe('CHECK_READER message', () => {
  it('Given the worker asks whether we are reading, Then it answers with the current route kind', async () => {
    const swModule = await loadServiceWorker();
    const fakeContainer = new FakeContainer();
    fakeContainer.existing = new FakeRegistration();
    installContainer(fakeContainer);
    swModule.registerServiceWorker();
    await flush();

    const answers: boolean[] = [];
    const ask = () =>
      fakeContainer.dispatch('message', {
        data: { type: 'CHECK_READER' },
        ports: [{ postMessage: (value: boolean) => answers.push(value) }],
      });

    locationFake.pathname = '/library';
    ask();
    locationFake.pathname = '/reader/chapter-1';
    ask();
    locationFake.pathname = '/reader';
    ask();
    locationFake.pathname = '/readers-guide';
    ask();

    expect(answers).toEqual([false, true, true, false]);
  });

  it('Given an unrelated message or no port, When it arrives, Then nothing is answered', async () => {
    const swModule = await loadServiceWorker();
    const fakeContainer = new FakeContainer();
    fakeContainer.existing = new FakeRegistration();
    installContainer(fakeContainer);
    swModule.registerServiceWorker();
    await flush();

    const postMessage = vi.fn<(...args: never[]) => unknown>();
    fakeContainer.dispatch('message', {
      data: { type: 'SOMETHING_ELSE' },
      ports: [{ postMessage }],
    });
    fakeContainer.dispatch('message', { data: { type: 'CHECK_READER' }, ports: [] });
    fakeContainer.dispatch('message', { ports: [{ postMessage }] });

    expect(postMessage).not.toHaveBeenCalled();
  });
});

describe('applyUpdate', () => {
  it('Given an update is waiting, When applying off-reader and the worker takes control, Then the page reloads once', async () => {
    const { swModule, waiting, fakeContainer } = await arrangeWaitingWorker();
    const listener = vi.fn<(...args: never[]) => unknown>();
    swModule.subscribeToUpdateState(listener);

    swModule.applyUpdate();

    expect(swModule.getUpdateState()).toBe('applying');
    expect(waiting.postMessage).toHaveBeenCalledTimes(1);
    const [message, transfer] = waiting.postMessage.mock.calls[0] as unknown as [
      { type: string },
      [MessagePort],
    ];
    expect(message).toEqual({ type: 'SKIP_WAITING' });
    expect(transfer).toHaveLength(1);
    expect(listener).toHaveBeenCalled();

    // A controllerchange for some other worker must not reload this page.
    fakeContainer.controller = new FakeWorker('https://localhost/sw.js');
    fakeContainer.dispatch('controllerchange');
    expect(locationFake.reload).not.toHaveBeenCalled();

    fakeContainer.controller = waiting;
    fakeContainer.dispatch('controllerchange');
    expect(locationFake.reload).toHaveBeenCalledTimes(1);

    // Listeners are cleaned up: a second controllerchange does not reload again.
    fakeContainer.dispatch('controllerchange');
    expect(locationFake.reload).toHaveBeenCalledTimes(1);
    expect(fakeContainer.listenerCount('controllerchange')).toBe(0);
    expect(waiting.listenerCount('statechange')).toBe(0);
  });

  it('Given the waiting worker goes redundant instead of activating, When applying, Then the offer is withdrawn', async () => {
    const { swModule, waiting } = await arrangeWaitingWorker();
    const listener = vi.fn<(...args: never[]) => unknown>();
    swModule.subscribeToUpdateState(listener);
    swModule.applyUpdate();
    listener.mockClear();

    waiting.state = 'redundant';
    waiting.dispatch('statechange');

    expect(swModule.getUpdateState()).toBe('idle');
    expect(listener).toHaveBeenCalledTimes(1);
    expect(locationFake.reload).not.toHaveBeenCalled();

    // Nothing parked any more: applying again is a no-op.
    swModule.applyUpdate();
    expect(waiting.postMessage).toHaveBeenCalledTimes(1);
  });

  it('Given the worker acknowledges SKIP_WAITING over the channel, When applying, Then the state returns to waiting', async () => {
    const { swModule, waiting } = await arrangeWaitingWorker();
    swModule.applyUpdate();
    const transfer = waiting.postMessage.mock.calls[0]?.[1] as [MessagePort];
    const workerSide = transfer[0];

    workerSide.postMessage('acknowledged');
    await flush();
    await flush();

    expect(swModule.getUpdateState()).toBe('waiting');
    workerSide.close();
  });

  it('Given a chapter is open, When applying, Then the parked worker is left alone', async () => {
    const { swModule, waiting } = await arrangeWaitingWorker();
    locationFake.pathname = '/reader/chapter-9';

    swModule.applyUpdate();

    expect(waiting.postMessage).not.toHaveBeenCalled();
    expect(swModule.getUpdateState()).toBe('waiting');
    expect(locationFake.reload).not.toHaveBeenCalled();
  });

  it('Given nothing is waiting, When applying, Then nothing happens', async () => {
    const swModule = await loadServiceWorker();

    swModule.applyUpdate();

    expect(swModule.getUpdateState()).toBe('idle');
  });
});

describe('dismissUpdate', () => {
  it('Given a waiting update, When dismissed, Then the prompt hides and applying is blocked', async () => {
    const { swModule, waiting } = await arrangeWaitingWorker();
    const listener = vi.fn<(...args: never[]) => unknown>();
    swModule.subscribeToUpdateState(listener);

    swModule.dismissUpdate();

    expect(swModule.getUpdateState()).toBe('idle');
    expect(listener).toHaveBeenCalledTimes(1);

    swModule.applyUpdate();
    expect(waiting.postMessage).not.toHaveBeenCalled();
  });

  it('Given a dismissal, When a different worker parks, Then the new update is offered again', async () => {
    const { swModule, fakeContainer } = await arrangeWaitingWorker();
    swModule.dismissUpdate();
    expect(swModule.getUpdateState()).toBe('idle');

    const next = new FakeRegistration();
    next.waiting = new FakeWorker('https://localhost/sw.js');
    fakeContainer.existing = next;
    swModule.registerServiceWorker();
    await flush();

    expect(swModule.getUpdateState()).toBe('waiting');
  });

  it('Given the same worker parks again, When re-registering, Then no second notification fires', async () => {
    const { swModule, fakeContainer } = await arrangeWaitingWorker();
    const listener = vi.fn<(...args: never[]) => unknown>();
    swModule.subscribeToUpdateState(listener);

    swModule.registerServiceWorker();
    await flush();

    expect(listener).not.toHaveBeenCalled();
    expect(swModule.getUpdateState()).toBe('waiting');
    expect(fakeContainer).toBeDefined();
  });

  it('Given an unsubscribed listener, When the state changes, Then it is not called', async () => {
    const { swModule } = await arrangeWaitingWorker();
    const listener = vi.fn<(...args: never[]) => unknown>();
    const unsubscribe = swModule.subscribeToUpdateState(listener);
    unsubscribe();

    swModule.dismissUpdate();

    expect(listener).not.toHaveBeenCalled();
  });
});

function setVisibility(value: 'visible' | 'hidden'): void {
  Object.defineProperty(document, 'visibilityState', {
    configurable: true,
    value,
  });
  document.dispatchEvent(new Event('visibilitychange'));
}

function setOnline(value: boolean): void {
  Object.defineProperty(window.navigator, 'onLine', {
    configurable: true,
    value,
  });
}

describe('live PWA update checks on resume, reconnect and interval', () => {
  it('Given an active registration, When the PWA resumes after 60s, Then reg.update runs and throttles bursts', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2027-02-15T12:00:00Z'));

    const swModule = await loadServiceWorker();
    const reg = new FakeRegistration();
    reg.active = new FakeWorker('https://localhost/sw.js');
    const fakeContainer = new FakeContainer();
    fakeContainer.controller = reg.active;
    fakeContainer.existing = reg;
    installContainer(fakeContainer);

    swModule.registerServiceWorker();
    await vi.advanceTimersByTimeAsync(0);
    expect(reg.update).toHaveBeenCalledTimes(1);

    // Going hidden never checks.
    setVisibility('hidden');
    expect(reg.update).toHaveBeenCalledTimes(1);

    // Resuming inside the 60s throttle window is ignored.
    await vi.advanceTimersByTimeAsync(30_000);
    setVisibility('visible');
    expect(reg.update).toHaveBeenCalledTimes(1);

    // Once 60s have elapsed, resuming checks again.
    await vi.advanceTimersByTimeAsync(30_000);
    setVisibility('visible');
    await vi.advanceTimersByTimeAsync(0);
    expect(reg.update).toHaveBeenCalledTimes(2);

    // Immediate repeated visibility events stay throttled.
    setVisibility('hidden');
    setVisibility('visible');
    expect(reg.update).toHaveBeenCalledTimes(2);
  });

  it('Given the device resumes while offline and later reconnects, When online fires, Then reg.update runs immediately', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2027-02-15T12:00:00Z'));

    const swModule = await loadServiceWorker();
    const reg = new FakeRegistration();
    reg.active = new FakeWorker('https://localhost/sw.js');
    const fakeContainer = new FakeContainer();
    fakeContainer.controller = reg.active;
    fakeContainer.existing = reg;
    installContainer(fakeContainer);

    swModule.registerServiceWorker();
    await vi.advanceTimersByTimeAsync(0);
    expect(reg.update).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(65_000);
    setOnline(false);
    setVisibility('visible');
    // Offline resume skips without consuming the 60s throttle.
    expect(reg.update).toHaveBeenCalledTimes(1);

    setOnline(true);
    window.dispatchEvent(new Event('online'));
    await vi.advanceTimersByTimeAsync(0);
    expect(reg.update).toHaveBeenCalledTimes(2);
  });

  it('Given the PWA launches while offline, When it reconnects within 60s, Then reg.update runs immediately without being throttled', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2027-02-15T12:00:00Z'));
    setOnline(false);

    const swModule = await loadServiceWorker();
    const reg = new FakeRegistration();
    reg.active = new FakeWorker('https://localhost/sw.js');
    const fakeContainer = new FakeContainer();
    fakeContainer.controller = reg.active;
    fakeContainer.existing = reg;
    installContainer(fakeContainer);

    swModule.registerServiceWorker();
    await vi.advanceTimersByTimeAsync(0);
    // Offline startup must not call reg.update or consume the 60s throttle window.
    expect(reg.update).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(10_000);
    setOnline(true);
    window.dispatchEvent(new Event('online'));
    await vi.advanceTimersByTimeAsync(0);
    expect(reg.update).toHaveBeenCalledTimes(1);
  });

  it('Given the PWA stays open, When 30 minutes elapse while visible vs hidden, Then periodic checks only run while visible', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2027-02-15T12:00:00Z'));

    const swModule = await loadServiceWorker();
    const reg = new FakeRegistration();
    reg.active = new FakeWorker('https://localhost/sw.js');
    const fakeContainer = new FakeContainer();
    fakeContainer.controller = reg.active;
    fakeContainer.existing = reg;
    installContainer(fakeContainer);

    swModule.registerServiceWorker();
    await vi.advanceTimersByTimeAsync(0);
    expect(reg.update).toHaveBeenCalledTimes(1);

    // While hidden, the 30-minute timer skips.
    setVisibility('hidden');
    await vi.advanceTimersByTimeAsync(30 * 60_000);
    expect(reg.update).toHaveBeenCalledTimes(1);

    // Becoming visible checks right away, and another 30 visible minutes triggers the periodic check.
    setVisibility('visible');
    await vi.advanceTimersByTimeAsync(0);
    expect(reg.update).toHaveBeenCalledTimes(2);

    await vi.advanceTimersByTimeAsync(30 * 60_000);
    expect(reg.update).toHaveBeenCalledTimes(3);
  });

  it('Given reg.update resolves with a waiting worker, When resuming, Then the update is offered without auto-skipWaiting', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2027-02-15T12:00:00Z'));

    const swModule = await loadServiceWorker();
    const reg = new FakeRegistration();
    const active = new FakeWorker('https://localhost/sw.js');
    const nextWaiting = new FakeWorker('https://localhost/sw.js');
    reg.active = active;
    const fakeContainer = new FakeContainer();
    fakeContainer.controller = active;
    fakeContainer.existing = reg;
    installContainer(fakeContainer);

    swModule.registerServiceWorker();
    await vi.advanceTimersByTimeAsync(0);
    expect(swModule.getUpdateState()).toBe('idle');

    const listener = vi.fn<() => void>();
    swModule.subscribeToUpdateState(listener);

    reg.update.mockImplementationOnce(async () => {
      reg.waiting = nextWaiting;
    });
    await vi.advanceTimersByTimeAsync(65_000);
    setVisibility('visible');
    await vi.advanceTimersByTimeAsync(0);

    expect(swModule.getUpdateState()).toBe('waiting');
    expect(listener).toHaveBeenCalledTimes(1);
    expect(nextWaiting.postMessage).not.toHaveBeenCalled();
  });
});

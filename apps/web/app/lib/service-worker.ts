// Registration and the ask-first update state for the web service worker (W9).
// The worker never calls skipWaiting on its own; a waiting version stays parked until
// the person accepts it from a non-reader screen, so a chapter is never swapped mid-read.
type UpdateState = 'idle' | 'waiting' | 'applying';

const listeners = new Set<() => void>();
let state: UpdateState = 'idle';
let waiting: ServiceWorker | null = null;
let dismissed = false;

function emit(): void {
  for (const listener of [...listeners]) listener();
}

export function getUpdateState(): UpdateState {
  return dismissed ? 'idle' : state;
}

export function subscribeToUpdateState(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Hides the prompt for this launch; the parked worker is not activated. */
export function dismissUpdate(): void {
  dismissed = true;
  emit();
}

function isReading(): boolean {
  return /^\/reader(?:\/|$)/.test(window.location.pathname);
}

/** Activates the parked worker, then reloads once it controls this page. */
export function applyUpdate(): void {
  if (waiting === null || getUpdateState() !== 'waiting') return;
  if (isReading()) return;
  const target = waiting;
  const channel = new MessageChannel();
  const worker = navigator.serviceWorker;
  const finish = () => {
    worker.removeEventListener('controllerchange', onControllerChange);
    target.removeEventListener('statechange', onStateChange);
    channel.port1.close();
  };
  const onControllerChange = () => {
    if (worker.controller !== target) return;
    finish();
    window.location.reload();
  };
  const onStateChange = () => {
    if (target.state !== 'redundant') return;
    finish();
    if (waiting === target) {
      waiting = null;
      state = 'idle';
      emit();
    }
  };
  channel.port1.onmessage = () => {
    finish();
    if (waiting === target) {
      state = 'waiting';
      emit();
    }
  };
  state = 'applying';
  emit();
  worker.addEventListener('controllerchange', onControllerChange);
  target.addEventListener('statechange', onStateChange);
  target.postMessage({ type: 'SKIP_WAITING' }, [channel.port2]);
}

function noteWaiting(candidate: ServiceWorker | null): void {
  if (candidate === null || candidate === waiting) return;
  waiting = candidate;
  state = 'waiting';
  dismissed = false;
  emit();
}

function watchInstalling(reg: ServiceWorkerRegistration): void {
  const installing = reg.installing;
  if (installing === null) return;
  installing.addEventListener('statechange', () => {
    if (installing.state === 'installed' && navigator.serviceWorker.controller !== null) {
      noteWaiting(reg.waiting);
    }
  });
}

/**
 * Registers the shell worker on the web only, and only under http(s). The Electron
 * `app://` shell and Vite's dev server keep their current behaviour.
 */
export function registerServiceWorker(): void {
  if (typeof window === 'undefined' || navigator.serviceWorker === undefined) return;
  if (import.meta.env.DEV) return;
  if (window.location.protocol !== 'http:' && window.location.protocol !== 'https:') return;
  if ((window as { mangaversePlatform?: unknown }).mangaversePlatform !== undefined) return;

  const worker = navigator.serviceWorker;
  worker.addEventListener('message', (event) => {
    if (event.data?.type === 'CHECK_READER') {
      event.ports[0]?.postMessage(isReading());
    }
  });
  void worker
    .getRegistration('/')
    .then((existing) => {
      const registered = existing?.waiting ?? existing?.installing ?? existing?.active;
      if (registered && new URL(registered.scriptURL).pathname === '/sw.js') return existing;
      return worker.register('/sw.js', { scope: '/' });
    })
    .then((reg) => {
      if (reg === undefined) return;
      // An update may already be parked from a previous visit.
      if (reg.waiting !== null && navigator.serviceWorker.controller !== null) {
        noteWaiting(reg.waiting);
      }
      watchInstalling(reg);
      reg.addEventListener('updatefound', () => {
        watchInstalling(reg);
      });
      void reg.update().catch(() => undefined);
    })
    .catch(() => undefined);
}

/** Test seam for the update-decision unit test. */
export function decideUpdateAction(input: {
  readonly hasWaiting: boolean;
  readonly isReader: boolean;
  readonly dismissed: boolean;
}): 'offer' | 'defer' | 'none' {
  if (!input.hasWaiting || input.dismissed) return 'none';
  return input.isReader ? 'defer' : 'offer';
}

// Registration and the ask-first update state for the web service worker (W9).
// The worker never calls skipWaiting on its own; a waiting version stays parked until
// the person accepts it from a non-reader screen, so a chapter is never swapped mid-read.
type UpdateState = 'idle' | 'waiting';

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

/** Activates the parked worker, then reloads once it controls this page. */
export function applyUpdate(): void {
  if (waiting === null) return;
  const target = waiting;
  navigator.serviceWorker.addEventListener(
    'controllerchange',
    () => {
      window.location.reload();
    },
    { once: true },
  );
  target.postMessage({ type: 'SKIP_WAITING' });
}

function noteWaiting(candidate: ServiceWorker | null): void {
  if (candidate === null) return;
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

  void navigator.serviceWorker
    .register('/sw.js', { scope: '/' })
    .then((reg) => {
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

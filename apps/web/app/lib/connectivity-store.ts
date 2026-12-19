/**
 * The connectivity the shell shows (Offline & connection, Option C: Quiet Indicator + In-context).
 *
 * `navigator.onLine` flaps on a weak network, and a flapping cue is worse than none. The store
 * therefore commits a change of connectivity only after the raw value has held for `debounceMs`
 * (about 3s). On a committed return to online with work queued behind the connection it reports
 * `syncing` with that count for `syncingMs`, then settles to `online`; with nothing queued it
 * goes straight back to `online`, because the return is confirmed quietly and never celebrated.
 *
 * It is a plain external store (the browser is the external system): `getSnapshot` is stable
 * between changes, so `useSyncExternalStore` can read it, and every timer and listener is
 * injectable so the transitions are testable with fake timers.
 */
type ConnectivityStatus = 'online' | 'offline' | 'syncing';

export interface ConnectivitySnapshot {
  readonly status: ConnectivityStatus;
  /** Work waiting on the connection when it returned (`syncing` only). */
  readonly pending: number;
  /** True for a moment after a committed return to online, so it can be confirmed once. */
  readonly returned: boolean;
}

export interface ConnectivityStoreOptions {
  readonly isOnline: () => boolean;
  readonly subscribeRaw: (notify: () => void) => () => void;
  /** Queued network work right now (paused queries); read once, when the connection returns. */
  readonly pendingWork?: () => number;
  readonly debounceMs?: number;
  readonly syncingMs?: number;
  readonly setTimer?: (callback: () => void, ms: number) => unknown;
  readonly clearTimer?: (handle: unknown) => void;
}

export const CONNECTIVITY_DEBOUNCE_MS = 3000;
export const CONNECTIVITY_SYNCING_MS = 2200;

export interface ConnectivityStore {
  readonly subscribe: (listener: () => void) => () => void;
  readonly getSnapshot: () => ConnectivitySnapshot;
}

export function createConnectivityStore(options: ConnectivityStoreOptions): ConnectivityStore {
  const debounceMs = options.debounceMs ?? CONNECTIVITY_DEBOUNCE_MS;
  const syncingMs = options.syncingMs ?? CONNECTIVITY_SYNCING_MS;
  const setTimer = options.setTimer ?? ((callback, ms) => globalThis.setTimeout(callback, ms));
  const clearTimer =
    options.clearTimer ??
    ((handle) => globalThis.clearTimeout(handle as ReturnType<typeof setTimeout>));

  const listeners = new Set<() => void>();
  let snapshot: ConnectivitySnapshot = {
    status: options.isOnline() ? 'online' : 'offline',
    pending: 0,
    returned: false,
  };
  let debounceTimer: unknown;
  let syncingTimer: unknown;
  let stopRaw: (() => void) | undefined;

  function publish(next: ConnectivitySnapshot): void {
    if (
      next.status === snapshot.status &&
      next.pending === snapshot.pending &&
      next.returned === snapshot.returned
    ) {
      return;
    }
    snapshot = next;
    for (const listener of listeners) listener();
  }

  function commit(): void {
    debounceTimer = undefined;
    const online = options.isOnline();
    if (!online) {
      clearTimer(syncingTimer);
      publish({ status: 'offline', pending: 0, returned: false });
      return;
    }
    if (snapshot.status !== 'offline') return;
    const pending = options.pendingWork?.() ?? 0;
    if (pending <= 0) {
      publish({ status: 'online', pending: 0, returned: true });
    } else {
      publish({ status: 'syncing', pending, returned: true });
    }
    // The confirmation is quiet and once: after this the cue is gone.
    syncingTimer = setTimer(
      () => publish({ status: 'online', pending: 0, returned: false }),
      syncingMs,
    );
  }

  function onRaw(): void {
    clearTimer(debounceTimer);
    const settled = options.isOnline()
      ? snapshot.status !== 'offline'
      : snapshot.status === 'offline';
    if (settled) {
      debounceTimer = undefined;
      return;
    }
    debounceTimer = setTimer(commit, debounceMs);
  }

  return {
    subscribe(listener) {
      listeners.add(listener);
      if (stopRaw === undefined) {
        stopRaw = options.subscribeRaw(onRaw);
        // Events were not tracked while nobody listened: re-check against the browser now.
        onRaw();
      }
      return () => {
        listeners.delete(listener);
        if (listeners.size === 0) {
          stopRaw?.();
          stopRaw = undefined;
          clearTimer(debounceTimer);
          clearTimer(syncingTimer);
        }
      };
    },
    getSnapshot: () => snapshot,
  };
}

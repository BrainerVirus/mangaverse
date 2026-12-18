import { useCallback, useSyncExternalStore } from 'react';
import { useStateReducer } from '@app/design-system';

/** How long a status message stays on screen before it clears itself. */
const INFO_TIMEOUT_MS = 4_000;
const ERROR_TIMEOUT_MS = 6_000;

type ReaderStatusTone = 'info' | 'error';

export interface ReaderStatusShowOptions {
  /** Failures stay a little longer than confirmations; defaults to `info`. */
  readonly tone?: ReaderStatusTone;
}

export interface ReaderStatusMessage {
  /** Changes on every show, so the same text is announced again. */
  readonly id: number;
  readonly message: string;
  readonly tone: ReaderStatusTone;
}

interface ReaderStatusStore {
  readonly show: (message: string, options?: ReaderStatusShowOptions) => void;
  readonly clear: () => void;
  readonly getSnapshot: () => ReaderStatusMessage | null;
  readonly subscribe: (listener: () => void) => () => void;
}

function createReaderStatusStore(): ReaderStatusStore {
  let snapshot: ReaderStatusMessage | null = null;
  let nextId = 0;
  let timer: ReturnType<typeof setTimeout> | null = null;
  // Once every subscriber is gone the reader is unmounted; a late action must
  // not start a timer that outlives it.
  let disposed = false;
  const listeners = new Set<() => void>();

  const emit = (next: ReaderStatusMessage | null) => {
    snapshot = next;
    for (const listener of listeners) listener();
  };

  const cancelTimer = () => {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
  };

  const clear = () => {
    cancelTimer();
    if (snapshot !== null) emit(null);
  };

  const show = (message: string, options?: ReaderStatusShowOptions) => {
    if (disposed) return;
    cancelTimer();
    const tone = options?.tone ?? 'info';
    nextId += 1;
    const id = nextId;
    emit({ id, message, tone });
    timer = setTimeout(
      () => {
        timer = null;
        if (snapshot?.id === id) emit(null);
      },
      tone === 'error' ? ERROR_TIMEOUT_MS : INFO_TIMEOUT_MS,
    );
  };

  return {
    show,
    clear,
    getSnapshot: () => snapshot,
    subscribe: (listener) => {
      // A Strict Mode remount re-subscribes the same store: accept it again.
      disposed = false;
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
        if (listeners.size === 0) {
          disposed = true;
          clear();
        }
      };
    },
  };
}

function readServerStatus(): ReaderStatusMessage | null {
  return null;
}

export interface ReaderStatusController {
  readonly status: ReaderStatusMessage | null;
  readonly show: (message: string, options?: ReaderStatusShowOptions) => void;
  readonly clear: () => void;
}

/**
 * One transient status line per reader instance. The store lives outside React
 * state so a timer can clear it without an effect, and the last subscriber
 * leaving (unmount) cancels any pending timer.
 */
export function useReaderStatus(): ReaderStatusController {
  const [store] = useStateReducer<ReaderStatusStore, never>(
    (current) => current,
    createReaderStatusStore,
  );
  const status = useSyncExternalStore(store.subscribe, store.getSnapshot, readServerStatus);
  const show = useCallback(
    (message: string, options?: ReaderStatusShowOptions) => store.show(message, options),
    [store],
  );
  const clear = useCallback(() => store.clear(), [store]);
  return { status, show, clear };
}

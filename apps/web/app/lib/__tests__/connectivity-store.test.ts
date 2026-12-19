import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  CONNECTIVITY_DEBOUNCE_MS,
  CONNECTIVITY_SYNCING_MS,
  createConnectivityStore,
} from '../connectivity-store.js';

function harness(options: { online?: boolean; pending?: number } = {}) {
  let online = options.online ?? true;
  let pending = options.pending ?? 0;
  let notify: () => void = () => undefined;
  const store = createConnectivityStore({
    isOnline: () => online,
    subscribeRaw: (callback) => {
      notify = callback;
      return () => undefined;
    },
    pendingWork: () => pending,
  });
  const seen: string[] = [];
  const stop = store.subscribe(() => seen.push(store.getSnapshot().status));
  return {
    store,
    seen,
    stop,
    set(next: boolean) {
      online = next;
      notify();
    },
    setPending(next: number) {
      pending = next;
    },
  };
}

describe('connectivity store (debounced Offline indicator)', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('Given the connection drops, When it stays down for ~3s, Then it commits to offline once', () => {
    const h = harness();
    h.set(false);
    vi.advanceTimersByTime(CONNECTIVITY_DEBOUNCE_MS - 1);
    expect(h.store.getSnapshot().status).toBe('online');
    vi.advanceTimersByTime(1);
    expect(h.store.getSnapshot().status).toBe('offline');
    expect(h.seen).toEqual(['offline']);
  });

  it('Given a flapping connection, When it comes back inside the window, Then nothing is ever shown', () => {
    const h = harness();
    h.set(false);
    vi.advanceTimersByTime(1500);
    h.set(true);
    vi.advanceTimersByTime(10_000);
    expect(h.store.getSnapshot().status).toBe('online');
    expect(h.seen).toEqual([]);
  });

  it('Given offline with queued work, When the connection returns, Then it syncs the count, then settles', () => {
    const h = harness({ online: false });
    expect(h.store.getSnapshot().status).toBe('offline');
    h.setPending(3);
    h.set(true);
    vi.advanceTimersByTime(CONNECTIVITY_DEBOUNCE_MS);
    expect(h.store.getSnapshot()).toEqual({ status: 'syncing', pending: 3, returned: true });
    vi.advanceTimersByTime(CONNECTIVITY_SYNCING_MS);
    expect(h.store.getSnapshot()).toEqual({ status: 'online', pending: 0, returned: false });
    expect(h.seen).toEqual(['syncing', 'online']);
  });

  it('Given offline with nothing queued, When the connection returns, Then it confirms once and quietly', () => {
    const h = harness({ online: false });
    h.set(true);
    vi.advanceTimersByTime(CONNECTIVITY_DEBOUNCE_MS);
    expect(h.store.getSnapshot()).toEqual({ status: 'online', pending: 0, returned: true });
    vi.advanceTimersByTime(CONNECTIVITY_SYNCING_MS);
    expect(h.store.getSnapshot().returned).toBe(false);
  });

  it('Given it dropped again while syncing, Then the sync cue is replaced by offline', () => {
    const h = harness({ online: false });
    h.setPending(2);
    h.set(true);
    vi.advanceTimersByTime(CONNECTIVITY_DEBOUNCE_MS);
    expect(h.store.getSnapshot().status).toBe('syncing');
    h.set(false);
    vi.advanceTimersByTime(CONNECTIVITY_DEBOUNCE_MS);
    expect(h.store.getSnapshot().status).toBe('offline');
    vi.advanceTimersByTime(CONNECTIVITY_SYNCING_MS);
    expect(h.store.getSnapshot().status).toBe('offline');
  });

  it('Given the last listener leaves, Then pending timers are cleared and nothing fires', () => {
    const h = harness();
    h.set(false);
    h.stop();
    vi.advanceTimersByTime(CONNECTIVITY_DEBOUNCE_MS * 2);
    expect(h.seen).toEqual([]);
  });
});

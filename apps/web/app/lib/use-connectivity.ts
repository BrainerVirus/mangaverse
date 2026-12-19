import { use, useSyncExternalStore } from 'react';
import { QueryClientContext, type QueryClient } from '@tanstack/react-query';
import {
  createConnectivityStore,
  type ConnectivitySnapshot,
  type ConnectivityStore,
} from './connectivity-store.js';

const ONLINE: ConnectivitySnapshot = { status: 'online', pending: 0, returned: false };

function isNavigatorOnline(): boolean {
  return typeof navigator === 'undefined' || navigator.onLine;
}

function subscribeRaw(notify: () => void): () => void {
  window.addEventListener('online', notify);
  window.addEventListener('offline', notify);
  return () => {
    window.removeEventListener('online', notify);
    window.removeEventListener('offline', notify);
  };
}

const stores = new WeakMap<QueryClient, ConnectivityStore>();
// Without a query client (an isolated render) there is no queued work to report.
const standalone = createConnectivityStore({
  isOnline: isNavigatorOnline,
  subscribeRaw,
});

function storeFor(queryClient: QueryClient): ConnectivityStore {
  let store = stores.get(queryClient);
  if (store === undefined) {
    store = createConnectivityStore({
      isOnline: isNavigatorOnline,
      subscribeRaw,
      pendingWork: () =>
        queryClient.getQueryCache().findAll({ predicate: (q) => q.state.fetchStatus === 'paused' })
          .length,
    });
    stores.set(queryClient, store);
  }
  return store;
}

/**
 * The debounced connectivity the shell, the page-title chip and the in-context notes share. One
 * store per query client, so every consumer sees the same committed value and the debounce runs
 * once. Queued work is the number of queries paused behind the connection (`offlineFirst` pauses
 * a failed fetch's retry while offline and resumes it, automatically, on return).
 */
export function useConnectivity(): ConnectivitySnapshot {
  const queryClient = use(QueryClientContext);
  const store = queryClient === undefined ? standalone : storeFor(queryClient);
  return useSyncExternalStore(store.subscribe, store.getSnapshot, () => ONLINE);
}

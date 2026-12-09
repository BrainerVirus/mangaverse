import type { QueryClient } from '@tanstack/react-query';
import type { LocalDataHandle } from '@/data/local-data-handle';
import { isLocalSyncHandle, readAuthSession } from '@/data/sync-repository';
import { readSyncConfig, runSyncNow, syncQueryKeys } from '@/features/sync';
import { rememberGatewayAccessToken } from './gateway-routing.js';

let running = false;

/**
 * Sync on app start (once the database is ready) and on network recovery. No timer: this
 * reuses the `online` event the shell already listens to elsewhere, and backoff stays
 * caller-owned. A signed-out device returns immediately, so local use never waits on it.
 *
 * The trigger stays in the renderer on both platforms, but on Electron `runSyncNow` calls
 * the data host's procedure, so the engine itself runs beside the database. The gateway
 * token seed is web-only: on Electron the token never leaves the host.
 */
export function startSyncScheduler(db: LocalDataHandle, queryClient: QueryClient): () => void {
  const config = readSyncConfig();
  if (config === null) return () => {};

  const run = () => {
    if (running) return;
    // Seed the gateway transport with the session this database already holds,
    // including after a reload: it never reads the database itself.
    if (isLocalSyncHandle(db)) rememberGatewayAccessToken(readAuthSession(db)?.accessToken);
    running = true;
    void runSyncNow(db, config).finally(() => {
      running = false;
      void queryClient.invalidateQueries({ queryKey: syncQueryKeys.all });
    });
  };

  run();
  window.addEventListener('online', run);
  return () => {
    window.removeEventListener('online', run);
  };
}

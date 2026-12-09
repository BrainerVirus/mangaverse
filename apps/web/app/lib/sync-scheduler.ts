import type { QueryClient } from '@tanstack/react-query';
import type { LocalDataHandle } from '@/data/local-data-handle';
import { hasDesktopBridge } from '@/features/diagnostics/create-app-platform-adapter';
import { readGatewayAccess, readSyncConfig, runSyncNow, syncQueryKeys } from '@/features/sync';
import { connectGatewayAccess, readGatewayConfig } from './gateway-routing.js';

let running = false;

/**
 * Sync on app start (once the database is ready) and on network recovery. No timer: this
 * reuses the `online` event the shell already listens to elsewhere, and backoff stays
 * caller-owned. A signed-out device returns immediately, so local use never waits on it.
 *
 * The trigger stays in the renderer on both platforms, but on Electron `runSyncNow` calls
 * the data host's procedure, so the engine itself runs beside the database.
 *
 * It also points the web gateway at this database for its token, whichever backend holds
 * it (#504): the gateway asks on demand and the session holder refreshes. On Electron the
 * desktop platform has no gateway, so nothing ever asks.
 */
export function startSyncScheduler(db: LocalDataHandle, queryClient: QueryClient): () => void {
  const config = readSyncConfig();
  if (config === null) return () => {};

  const useGateway = !hasDesktopBridge() && readGatewayConfig() !== null;
  if (useGateway) connectGatewayAccess(() => readGatewayAccess(db, config));

  const run = () => {
    if (running) return;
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
    if (useGateway) connectGatewayAccess(undefined);
  };
}

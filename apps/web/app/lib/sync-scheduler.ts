import type { QueryClient } from '@tanstack/react-query';
import type { LocalDataHandle } from '@/data/local-data-handle';
import { hasDesktopBridge } from '@/features/diagnostics/create-app-platform-adapter';
import { readGatewayAccess, readSyncConfig, runSyncNow, syncQueryKeys } from '@/features/sync';
import { onboardingQueryKeys } from '@/features/onboarding/query-keys';
import { connectGatewayAccess, readGatewayConfig } from './gateway-routing.js';
import { createSyncScheduler, type SyncLockManager } from './sync-scheduler-core.js';
import { subscribeSyncSessionChanged } from './sync-session-signal.js';
import { reportSyncPassSettled } from './sync-pass-status.js';

/**
 * One sync scheduler per tab, single-flighted per device (FU4/#506).
 *
 * Triggers: app start (once the database is ready), `online`, `visibilitychange` becoming
 * visible, and a 5-minute periodic timer. A failed pass backs off exponentially (30 s
 * doubling to 30 min) so a down server is not hammered; a success returns to 5 minutes.
 * Every trigger is coalesced through one timer, and the per-scheduler running guard drops
 * an overlapping pass.
 *
 * Across tabs, one pass at a time comes from the Web Locks API: a pass holds
 * `mangaverse.sync-pass` exclusively and a tab that cannot take it immediately skips, so
 * duplicate refreshes inside one device are suppressed (registry D5). A browser without
 * Web Locks falls back to the per-tab running guard, and on Electron the data host still
 * serializes the engine whatever the window does.
 *
 * The trigger stays in the renderer on both platforms, but on Electron `runSyncNow` calls
 * the data host's procedure, so the engine itself runs beside the database.
 *
 * It also points the web gateway at this database for its token, whichever backend holds
 * it (#504): the gateway asks on demand and the session holder refreshes. On Electron the
 * desktop platform has no gateway, so nothing ever asks.
 *
 * Signing out (or removing the account) announces on `sync-session-signal` and the
 * scheduler clears its timer; signing in resumes it, so switching accounts cannot leave a
 * timer running against the previous session.
 */
/**
 * The web gateway's token read for one database handle. Exported for the
 * early registration in `local-db-provider` (which cannot import this module
 * eagerly); `startSyncScheduler` registers the same read directly once the
 * deferred sync graph has loaded.
 */
export function readGatewayAccessFor(
  db: LocalDataHandle,
  config: NonNullable<ReturnType<typeof readSyncConfig>>,
) {
  return readGatewayAccess(db, config);
}

export function startSyncScheduler(db: LocalDataHandle, queryClient: QueryClient): () => void {
  const config = readSyncConfig();
  if (config === null) return () => {};

  const useGateway = !hasDesktopBridge() && readGatewayConfig() !== null;
  if (useGateway) connectGatewayAccess(() => readGatewayAccessFor(db, config));

  const locks = lockManager();
  const scheduler = createSyncScheduler({
    ...(locks === undefined ? {} : { locks }),
    run: async () => {
      try {
        const outcome = await runSyncNow(db, config);
        void queryClient.invalidateQueries({ queryKey: syncQueryKeys.all });
        // A pulled completion field changes what the onboarding gate routes on.
        void queryClient.invalidateQueries({ queryKey: onboardingQueryKeys.all });
        return outcome.kind;
      } finally {
        reportSyncPassSettled();
      }
    },
  });

  const onOnline = () => scheduler.notifyOnline();
  const onVisibilityChange = () => {
    if (document.visibilityState === 'visible') scheduler.notifyVisible();
  };
  window.addEventListener('online', onOnline);
  document.addEventListener('visibilitychange', onVisibilityChange);
  const unsubscribeSession = subscribeSyncSessionChanged(({ signedIn, passCompleted }) =>
    scheduler.setSignedIn(signedIn, { passCompleted }),
  );

  scheduler.start();
  return () => {
    window.removeEventListener('online', onOnline);
    document.removeEventListener('visibilitychange', onVisibilityChange);
    unsubscribeSession();
    scheduler.dispose();
    if (useGateway) connectGatewayAccess(undefined);
  };
}

/** The Web Locks manager when the platform has one; `undefined` otherwise. */
function lockManager(): SyncLockManager | undefined {
  const locks = (globalThis.navigator as (Navigator & { locks?: SyncLockManager }) | undefined)
    ?.locks;
  return typeof locks?.request === 'function' ? locks : undefined;
}

import type { QueryClient } from '@tanstack/react-query';
import type { DataHostChangeEvent } from '@app/db/browser';
import type { LocalDataHandle } from '@/data/local-data-handle';
import { hasDesktopBridge } from '@/features/diagnostics/create-app-platform-adapter';
import {
  loadSyncOverview,
  readGatewayAccess,
  readSyncConfig,
  runSyncNow,
  syncQueryKeys,
} from '@/features/sync';
import { onboardingQueryKeys } from '@/features/onboarding/query-keys';
import { connectGatewayAccess, readGatewayConfig } from './gateway-routing.js';
import { subscribeToLocalChanges } from './local-db.js';
import { refreshSourceCatalogInBackground } from './source-catalog-refresh.js';
import { createSyncScheduler, webLocks } from './sync-scheduler-core.js';
import { subscribeSyncSessionChanged } from './sync-session-signal.js';
import { reportSyncPassSettled } from './sync-pass-status.js';

/**
 * One sync scheduler per tab, single-flighted per device (FU4/#506).
 *
 * Triggers: app start (once the database is ready), `online`, `visibilitychange` becoming
 * visible, the window getting the focus, an edit that has to be sent (about 2 s after it),
 * and a 5-minute periodic timer. A failed pass backs off exponentially (30 s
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
 * A pass that finds a session also brings the source catalogue up to date (#788).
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

/** The browser says only that something was written; the desktop names the tables. */
function mayHaveQueuedEdit(event: DataHostChangeEvent): boolean {
  return (
    event.kind === 'resync' ||
    event.changes.some(({ table, op }) => table === 'sync_outbox' && op !== 'delete')
  );
}

/**
 * Answers whether an edit is waiting that this tab has not tried to send yet. An edit the
 * server refuses stays in the outbox, and a pass writes to the database itself, so without
 * remembering the newest one tried, each pass would start the next.
 */
function unsentEditsOf(db: LocalDataHandle): () => Promise<boolean> {
  let tried: string | null = null;
  return async () => {
    const overview = await loadSyncOverview(db, true).catch(() => undefined);
    if (overview?.signedIn !== true || overview.generationStopped) return false;
    const newest = overview.newestUnsentEdit;
    if (newest === null || newest === tried) return false;
    tried = newest;
    return true;
  };
}

export function startSyncScheduler(db: LocalDataHandle, queryClient: QueryClient): () => void {
  const config = readSyncConfig();
  if (config === null) return () => {};

  const useGateway = !hasDesktopBridge() && readGatewayConfig() !== null;
  if (useGateway) connectGatewayAccess(() => readGatewayAccessFor(db, config));

  const locks = webLocks();
  const scheduler = createSyncScheduler({
    ...(locks === undefined ? {} : { locks }),
    hasUnsentEdits: unsentEditsOf(db),
    run: async () => {
      try {
        const outcome = await runSyncNow(db, config);
        void queryClient.invalidateQueries({ queryKey: syncQueryKeys.all });
        // A pulled completion field changes what the onboarding gate routes on.
        void queryClient.invalidateQueries({ queryKey: onboardingQueryKeys.all });
        // Not awaited: the catalogue never holds the pass, its lock or its cadence.
        if (outcome.kind !== 'signed-out') void refreshSourceCatalogInBackground(db, queryClient);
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
  // Going back to a window that was never hidden changes no visibility.
  window.addEventListener('focus', onVisibilityChange);
  const unsubscribeChanges = subscribeToLocalChanges((event) => {
    if (mayHaveQueuedEdit(event)) scheduler.notifyEdit();
  });
  const unsubscribeSession = subscribeSyncSessionChanged(({ signedIn, passCompleted }) => {
    scheduler.setSignedIn(signedIn, { passCompleted });
    // The sign-in ran its own pass, so the scheduler's next one is minutes away.
    if (signedIn && passCompleted)
      void refreshSourceCatalogInBackground(db, queryClient, { force: true });
  });

  scheduler.start();
  return () => {
    window.removeEventListener('online', onOnline);
    document.removeEventListener('visibilitychange', onVisibilityChange);
    window.removeEventListener('focus', onVisibilityChange);
    unsubscribeChanges();
    unsubscribeSession();
    scheduler.dispose();
    if (useGateway) connectGatewayAccess(undefined);
  };
}

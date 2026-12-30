import { useSyncExternalStore } from 'react';
import { Navigate, createLazyFileRoute } from '@tanstack/react-router';
import { UpdatesPage } from '@/features/updates';
import {
  checkForUpdatesNow,
  getServerUpdateStateSnapshot,
  getUpdateStateSnapshot,
  hasUpdateBridgeSnapshot,
  installUpdateNow,
  subscribeUpdateBridge,
  subscribeUpdateState,
} from '../lib/update-state-store.js';

export const Route = createLazyFileRoute('/settings/updates')({
  component: SettingsUpdatesRoute,
});

function SettingsUpdatesRoute() {
  const desktop = useSyncExternalStore(
    subscribeUpdateBridge,
    hasUpdateBridgeSnapshot,
    // The server cannot tell; it draws the page and the browser moves on as it starts.
    () => true,
  );
  const state = useSyncExternalStore(
    subscribeUpdateState,
    getUpdateStateSnapshot,
    getServerUpdateStateSnapshot,
  );

  // A browser always runs the current version, so there is nothing to see here.
  if (!desktop) return <Navigate to="/settings" replace />;
  return (
    <UpdatesPage
      state={state}
      onCheck={() => void checkForUpdatesNow()}
      onInstall={installUpdateNow}
    />
  );
}

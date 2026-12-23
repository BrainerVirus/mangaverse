// Keep first: Zod caches its eval probe on the first parse.
import './lib/zod-jitless.js';
// Before hydration: the bridge must see UI SDK controls as they mount.
import './lib/ui-agent.js';
import { setAppChannel, setWebAppVersion } from '@app/extensions/core/host-version';
import { currentAppChannel, currentAppVersion } from './lib/app-channel.js';
import { startInstallGuidance } from './lib/install-guidance.js';
import { localDataProbe } from './lib/local-data-probe.js';
import { registerServiceWorker } from './lib/service-worker.js';
import { StrictMode, startTransition } from 'react';
import { hydrateRoot } from 'react-dom/client';
import { StartClient } from '@tanstack/react-start/client';

// Before any provider is registered or installed: compatibility checks compare against it.
setWebAppVersion(currentAppVersion());
// Only this channel's source catalogue counts.
setAppChannel(currentAppChannel());
// Capture the browser's install prompt before the first paint, and park any waiting
// shell worker until the person accepts it (never on the reader surface).
startInstallGuidance();
registerServiceWorker();
// Read storage metadata before the database opens, so a fresh profile can open
// setup without waiting for SQLite.
void localDataProbe();

startTransition(() => {
  hydrateRoot(
    document,
    <StrictMode>
      <StartClient />
    </StrictMode>,
  );
});

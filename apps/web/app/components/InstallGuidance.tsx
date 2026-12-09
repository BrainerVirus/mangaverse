import { useSyncExternalStore } from 'react';
import { Alert, AlertDescription, AlertTitle, Button } from '@app/design-system';
import {
  dismissInstallGuidance,
  getInstallGuidance,
  getServerInstallGuidance,
  promptInstall,
  subscribeToInstallGuidance,
} from '../lib/install-guidance.js';

/**
 * Explains the real limits of browser storage (W11). iOS Safari removes storage for a
 * site that has not been opened in seven days unless it is on the Home Screen; this
 * banner says so and points at the browser's own install flow where one exists.
 */
export function InstallGuidance() {
  const { kind, dismissed } = useSyncExternalStore(
    subscribeToInstallGuidance,
    getInstallGuidance,
    getServerInstallGuidance,
  );
  if (dismissed || kind === 'none') return null;

  if (kind === 'ios') {
    return (
      <Alert>
        <AlertTitle>Add MangaVerse to your Home Screen</AlertTitle>
        <AlertDescription className="flex flex-wrap items-center justify-between gap-3">
          <span>
            On iPhone, a site that is not on the Home Screen can lose its saved library, progress
            and downloads after seven days without a visit. Open Share, then Add to Home Screen, to
            keep local data longer. Downloads still pause when the app closes.
          </span>
          <Button variant="ghost" size="sm" onClick={dismissInstallGuidance}>
            Not now
          </Button>
        </AlertDescription>
      </Alert>
    );
  }

  return (
    <Alert>
      <AlertTitle>Install MangaVerse</AlertTitle>
      <AlertDescription className="flex flex-wrap items-center justify-between gap-3">
        <span>Install the app for a dedicated window and steadier local storage.</span>
        <span className="flex flex-wrap items-center gap-2">
          <Button size="sm" onClick={() => void promptInstall()}>
            Install
          </Button>
          <Button variant="ghost" size="sm" onClick={dismissInstallGuidance}>
            Not now
          </Button>
        </span>
      </AlertDescription>
    </Alert>
  );
}

import { useSyncExternalStore } from 'react';
import { Alert, AlertDescription, AlertTitle, Button } from '@app/design-system';
import {
  applyUpdate,
  dismissUpdate,
  getUpdateState,
  subscribeToUpdateState,
} from '../lib/service-worker.js';

/**
 * Ask-first shell update (W9). The waiting worker is only activated when this button
 * is pressed, and `AppNotices` never renders this on the reader surface, so a chapter
 * is never swapped mid-read.
 */
export function UpdatePrompt() {
  const state = useSyncExternalStore(subscribeToUpdateState, getUpdateState, getUpdateState);
  if (state !== 'waiting') return null;

  return (
    <Alert>
      <AlertTitle>A new version is ready</AlertTitle>
      <AlertDescription className="flex flex-wrap items-center justify-between gap-3">
        <span>The reader stays on this chapter until you update.</span>
        <span className="flex flex-wrap items-center gap-2">
          <Button size="sm" onClick={applyUpdate}>
            Update now
          </Button>
          <Button variant="ghost" size="sm" onClick={dismissUpdate}>
            Later
          </Button>
        </span>
      </AlertDescription>
    </Alert>
  );
}

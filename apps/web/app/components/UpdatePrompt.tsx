import { useSyncExternalStore } from 'react';
import { useLingui } from '@lingui/react/macro';
import { Alert, AlertDescription, AlertTitle, Button } from '@app/design-system';
import {
  applyUpdate,
  dismissUpdate,
  getUpdateState,
  subscribeToUpdateState,
} from '../lib/service-worker.js';
import { LocaleScope } from '../i18n/LocaleScope.js';

/**
 * Ask-first shell update (W9). The waiting worker is only activated when this button
 * is pressed, and `AppNotices` never renders this on the reader surface, so a chapter
 * is never swapped mid-read.
 */
export function UpdatePrompt() {
  return (
    <LocaleScope>
      <LocalizedUpdatePrompt />
    </LocaleScope>
  );
}

function LocalizedUpdatePrompt() {
  const { t } = useLingui();
  const state = useSyncExternalStore(subscribeToUpdateState, getUpdateState, getUpdateState);
  if (state !== 'waiting') return null;

  return (
    <Alert>
      <AlertTitle>
        {t({ id: 'notices.update.title', message: 'A new version is ready' })}
      </AlertTitle>
      <AlertDescription className="flex flex-wrap items-center justify-between gap-3">
        <span>
          {t({
            id: 'notices.update.body',
            message: 'The reader stays on this chapter until you update.',
          })}
        </span>
        <span className="flex flex-wrap items-center gap-2">
          <Button size="sm" onClick={applyUpdate}>
            {t({ id: 'notices.update.now', message: 'Update now' })}
          </Button>
          <Button variant="ghost" size="sm" onClick={dismissUpdate}>
            {t({ id: 'notices.update.later', message: 'Later' })}
          </Button>
        </span>
      </AlertDescription>
    </Alert>
  );
}

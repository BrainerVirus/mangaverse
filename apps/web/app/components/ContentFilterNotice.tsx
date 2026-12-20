import { Alert, AlertDescription, Button } from '@app/design-system';
import { useLingui } from '@lingui/react/macro';
import { useSyncExternalStore } from 'react';
import { hasDesktopBridge } from '../features/diagnostics/create-app-platform-adapter.js';
import { LocaleScope } from '../i18n/LocaleScope.js';
import { probeContentFilter } from '../lib/content-filter.js';

// One check per document. Returning from the reader or onboarding must not undo
// dismissal, and a negative check does not need to be repeated on every mount.
let visible: boolean | undefined;
let cancelProbe: (() => void) | null = null;
const listeners = new Set<() => void>();

/** Onboarding is a focused flow; its shell must stay free of this notice. */
function inOnboardingShell() {
  return (
    typeof document !== 'undefined' && document.querySelector('[data-onboarding-shell]') !== null
  );
}

function setVisible(value: boolean) {
  visible = value;
  cancelProbe = null;
  for (const notify of listeners) notify();
}

function subscribe(notify: () => void) {
  listeners.add(notify);
  if (inOnboardingShell()) {
    if (visible === true) setVisible(false);
    return () => {
      listeners.delete(notify);
    };
  }
  if (visible === undefined && cancelProbe === null && !hasDesktopBridge()) {
    cancelProbe = probeContentFilter(setVisible);
  }
  return () => {
    listeners.delete(notify);
    if (listeners.size === 0) {
      cancelProbe?.();
      cancelProbe = null;
    }
  };
}

function getSnapshot() {
  return visible === true && !inOnboardingShell();
}

function getServerSnapshot() {
  return false;
}

export function ContentFilterNotice() {
  const show = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
  return show ? (
    <LocaleScope>
      <LocalizedNotice />
    </LocaleScope>
  ) : null;
}

function LocalizedNotice() {
  const { t } = useLingui();
  return (
    <Alert density="compact">
      <AlertDescription>
        <div className="flex flex-wrap items-center gap-2">
          <output className="min-w-0 flex-1 basis-80">
            {t({
              id: 'notices.contentFilter.body',
              message:
                'MangaVerse shows no ads. An ad blocker may hide parts of the site. If something is missing, turn it off for this site only and reload the page.',
            })}
          </output>
          <Button variant="outline" size="sm" onClick={() => setVisible(false)}>
            {t({ id: 'notices.contentFilter.dismiss', message: 'Dismiss notice' })}
          </Button>
        </div>
      </AlertDescription>
    </Alert>
  );
}

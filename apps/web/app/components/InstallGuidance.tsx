import { useRef, useSyncExternalStore } from 'react';
import { msg } from '@lingui/core/macro';
import { useLingui } from '@lingui/react/macro';
import {
  Alert,
  AlertDescription,
  AlertTitle,
  Button,
  Sheet,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  useStateReducer,
} from '@app/design-system';
import { SheetContent } from '@/components/LocalizedChrome';
import { House, Share, SquarePlus } from '@app/design-system/icons';
import {
  dismissInstallGuidance,
  getInstallGuidance,
  getServerInstallGuidance,
  promptInstall,
  subscribeToInstallGuidance,
} from '../lib/install-guidance.js';
import { LocaleScope } from '../i18n/LocaleScope.js';

/**
 * The three plain steps Safari needs to put the site on the Home Screen. The
 * icons mirror the controls the person will tap; no browser jargon.
 */
const IOS_ADD_STEPS = [
  { icon: Share, label: msg({ id: 'notices.install.stepShare', message: 'Tap the Share button' }) },
  {
    icon: SquarePlus,
    label: msg({ id: 'notices.install.stepAdd', message: 'Choose "Add to Home Screen"' }),
  },
  {
    icon: House,
    label: msg({
      id: 'notices.install.stepOpen',
      message: 'Open MangaVerse from your Home Screen',
    }),
  },
] as const;

/**
 * Explains the real limits of browser storage (W11). iOS Safari removes storage for a
 * site that has not been opened in seven days unless it is on the Home Screen; this
 * banner says so briefly, points at the browser's own install flow where one exists,
 * and on iOS opens a short sheet with the Home Screen steps.
 */
export function InstallGuidance() {
  return (
    <LocaleScope>
      <LocalizedInstallGuidance />
    </LocaleScope>
  );
}

function LocalizedInstallGuidance() {
  const { t, i18n } = useLingui();
  const { kind, dismissed } = useSyncExternalStore(
    subscribeToInstallGuidance,
    getInstallGuidance,
    getServerInstallGuidance,
  );
  const [sheetOpen, setSheetOpen] = useStateReducer(
    (_state: boolean, event: 'open' | 'close') => event === 'open',
    false,
  );
  const triggerRef = useRef<HTMLButtonElement>(null);
  if (dismissed || kind === 'none') return null;

  if (kind === 'ios') {
    return (
      <>
        <Alert>
          <AlertTitle>
            {t({ id: 'notices.install.iosTitle', message: 'Add MangaVerse to your Home Screen' })}
          </AlertTitle>
          <AlertDescription className="flex flex-col gap-2">
            <span>
              {t({
                id: 'notices.install.iosBody',
                message:
                  "So your library and progress aren't deleted after 7 days without a visit.",
              })}
            </span>
            <div className="flex flex-wrap items-center gap-2">
              <Button ref={triggerRef} size="sm" onClick={() => setSheetOpen('open')}>
                {t({ id: 'notices.install.addToHome', message: 'Add to Home Screen' })}
              </Button>
              <Button variant="ghost" size="sm" onClick={dismissInstallGuidance}>
                {t({ id: 'notices.install.notNow', message: 'Not now' })}
              </Button>
            </div>
          </AlertDescription>
        </Alert>

        <Sheet
          open={sheetOpen}
          onOpenChange={(open) => setSheetOpen(open ? 'open' : 'close')}
          onOpenChangeComplete={(open) => {
            // A touch-open needn't focus the trigger, and a scrim tap can drop
            // focus. Restore it after the sheet releases the background.
            if (!open) triggerRef.current?.focus({ preventScroll: true });
          }}
        >
          <SheetContent side="bottom">
            <SheetHeader>
              <SheetTitle>
                {t({ id: 'notices.install.addToHome', message: 'Add to Home Screen' })}
              </SheetTitle>
              <SheetDescription>
                {t({
                  id: 'notices.install.sheetDescription',
                  message: 'Three quick steps in Safari.',
                })}
              </SheetDescription>
            </SheetHeader>
            <ol className="flex flex-col gap-4">
              {IOS_ADD_STEPS.map(({ icon: Icon, label }, index) => (
                <li key={label.id} className="flex items-start gap-3">
                  <span className="flex size-9 shrink-0 items-center justify-center rounded-control bg-muted text-foreground">
                    <Icon className="size-5" aria-hidden="true" />
                  </span>
                  <div className="flex flex-col gap-0.5">
                    <span className="type-micro text-muted-foreground">
                      {t({ id: 'notices.install.step', message: `Step ${index + 1}` })}
                    </span>
                    <span className="type-body text-foreground">{i18n._(label)}</span>
                  </div>
                </li>
              ))}
            </ol>
          </SheetContent>
        </Sheet>
      </>
    );
  }

  return (
    <Alert>
      <AlertTitle>{t({ id: 'notices.install.title', message: 'Install MangaVerse' })}</AlertTitle>
      <AlertDescription className="flex flex-col gap-2">
        <span>
          {t({
            id: 'notices.install.body',
            message: 'For full-screen reading, and to keep your library safe.',
          })}
        </span>
        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" onClick={() => void promptInstall()}>
            {t({ id: 'notices.install.install', message: 'Install' })}
          </Button>
          <Button variant="ghost" size="sm" onClick={dismissInstallGuidance}>
            {t({ id: 'notices.install.notNow', message: 'Not now' })}
          </Button>
        </div>
      </AlertDescription>
    </Alert>
  );
}

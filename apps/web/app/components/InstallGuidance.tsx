import { useRef, useSyncExternalStore } from 'react';
import {
  Alert,
  AlertDescription,
  AlertTitle,
  Button,
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  useStateReducer,
} from '@app/design-system';
import { House, Share, SquarePlus } from 'lucide-react';
import {
  dismissInstallGuidance,
  getInstallGuidance,
  getServerInstallGuidance,
  promptInstall,
  subscribeToInstallGuidance,
} from '../lib/install-guidance.js';

/**
 * The three plain steps Safari needs to put the site on the Home Screen. The
 * icons mirror the controls the person will tap; no browser jargon.
 */
const IOS_ADD_STEPS = [
  { icon: Share, label: 'Tap the Share button' },
  { icon: SquarePlus, label: 'Choose "Add to Home Screen"' },
  { icon: House, label: 'Open MangaVerse from your Home Screen' },
] as const;

/**
 * Explains the real limits of browser storage (W11). iOS Safari removes storage for a
 * site that has not been opened in seven days unless it is on the Home Screen; this
 * banner says so briefly, points at the browser's own install flow where one exists,
 * and on iOS opens a short sheet with the Home Screen steps.
 */
export function InstallGuidance() {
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
          <AlertTitle>Add MangaVerse to your Home Screen</AlertTitle>
          <AlertDescription className="flex flex-col gap-2">
            <span>
              So your library and progress aren&apos;t deleted after 7 days without a visit.
            </span>
            <div className="flex flex-wrap items-center gap-2">
              <Button ref={triggerRef} size="sm" onClick={() => setSheetOpen('open')}>
                Add to Home Screen
              </Button>
              <Button variant="ghost" size="sm" onClick={dismissInstallGuidance}>
                Not now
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
              <SheetTitle>Add to Home Screen</SheetTitle>
              <SheetDescription>Three quick steps in Safari.</SheetDescription>
            </SheetHeader>
            <ol className="flex flex-col gap-4">
              {IOS_ADD_STEPS.map(({ icon: Icon, label }, index) => (
                <li key={label} className="flex items-start gap-3">
                  <span className="flex size-9 shrink-0 items-center justify-center rounded-control bg-muted text-foreground">
                    <Icon className="size-5" aria-hidden="true" />
                  </span>
                  <div className="flex flex-col gap-0.5">
                    <span className="type-micro text-muted-foreground">Step {index + 1}</span>
                    <span className="type-body text-foreground">{label}</span>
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
      <AlertTitle>Install MangaVerse</AlertTitle>
      <AlertDescription className="flex flex-col gap-2">
        <span>For full-screen reading, and to keep your library safe.</span>
        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" onClick={() => void promptInstall()}>
            Install
          </Button>
          <Button variant="ghost" size="sm" onClick={dismissInstallGuidance}>
            Not now
          </Button>
        </div>
      </AlertDescription>
    </Alert>
  );
}

import type { ReactNode } from 'react';
import { useLingui } from '@lingui/react/macro';
import {
  Button,
  Dialog,
  DialogBody,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Kbd,
} from '@app/design-system';
import { DialogContent } from '@/components/LocalizedChrome';
import { LocaleScope } from '@/i18n/LocaleScope';
import { useShortcutsHelpStore } from '@/stores/useShortcutsHelpStore';

function ShortcutRow({ label, hint }: { readonly label: string; readonly hint: ReactNode }) {
  return (
    <li className="flex items-center justify-between gap-4">
      <span className="text-sm">{label}</span>
      <span className="flex shrink-0 items-center gap-1">{hint}</span>
    </li>
  );
}

function ShortcutGroup({
  title,
  rows,
}: {
  readonly title: string;
  readonly rows: readonly { readonly label: string; readonly hint: ReactNode }[];
}) {
  return (
    <section aria-label={title} className="flex flex-col gap-2">
      <h3 className="type-label text-muted-foreground">{title}</h3>
      <ul className="flex flex-col gap-1.5">
        {rows.map((row) => (
          <ShortcutRow key={row.label} label={row.label} hint={row.hint} />
        ))}
      </ul>
    </section>
  );
}

/** The shell's `?` help: the app-wide shortcuts, on the app's own dialog surface. */
export function ShellShortcutsDialog() {
  return (
    <LocaleScope>
      <LocalizedShellShortcutsDialog />
    </LocaleScope>
  );
}

function LocalizedShellShortcutsDialog() {
  const { t } = useLingui();
  const isOpen = useShortcutsHelpStore((state) => state.isOpen);
  const close = useShortcutsHelpStore((state) => state.close);

  const goSequence = (second: string) => (
    <>
      <Kbd keys="g" />
      <Kbd keys={second} />
    </>
  );

  return (
    <Dialog
      open={isOpen}
      onOpenChange={(next) => {
        if (!next) close();
      }}
      presentation="auto"
    >
      <DialogContent size="md">
        <DialogHeader>
          <DialogTitle>{t({ id: 'shortcuts.title', message: 'Keyboard shortcuts' })}</DialogTitle>
          <DialogDescription>
            {t({
              id: 'shortcuts.description',
              message: 'Keys for moving around MangaVerse. Press ? or Escape to close.',
            })}
          </DialogDescription>
        </DialogHeader>
        <DialogBody>
          <ShortcutGroup
            title={t({ id: 'shortcuts.section.shell', message: 'Shell' })}
            rows={[
              {
                label: t({ id: 'shortcuts.commandPalette', message: 'Open command palette' }),
                hint: <Kbd keys="mod+k" />,
              },
              {
                label: t({ id: 'shortcuts.search', message: 'Go to Search' }),
                hint: <Kbd keys="/" />,
              },
              {
                label: t({ id: 'shortcuts.goLibrary', message: 'Go to Library' }),
                hint: goSequence('l'),
              },
              {
                label: t({ id: 'shortcuts.goDiscover', message: 'Go to Discover' }),
                hint: goSequence('d'),
              },
              {
                label: t({ id: 'shortcuts.goSettings', message: 'Go to Settings' }),
                hint: goSequence('s'),
              },
              {
                label: t({ id: 'shortcuts.openHelp', message: 'Open keyboard shortcuts' }),
                hint: <Kbd keys="?" />,
              },
              {
                label: t({ id: 'shortcuts.closeRow', message: 'Close this dialog' }),
                hint: <Kbd keys="escape" />,
              },
            ]}
          />
        </DialogBody>
        <DialogFooter>
          <Button type="button" variant="ghost" onClick={close}>
            {t({ id: 'shortcuts.closeButton', message: 'Close' })}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

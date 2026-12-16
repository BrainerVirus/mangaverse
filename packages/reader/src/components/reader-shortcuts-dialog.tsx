import type { ReactNode } from 'react';
import { withLabelDefaults } from '../ui/label-defaults.js';
import {
  Button,
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Kbd,
} from '@app/design-system';
import {
  KEYBOARD_SHORTCUT_ACTION_LABELS,
  formatKeyboardShortcut,
  type KeyboardShortcut,
  type KeyboardShortcutAction,
} from '@app/shared';

/** A stage button face for the reader dialogs (§7.6): ghost ink on stage glass. */
const STAGE_DIALOG_BUTTON =
  'text-stage-foreground hover:bg-glass-plate hover:text-stage-foreground';

interface ShortcutRow {
  readonly label: string;
  readonly hint: ReactNode;
}

function configuredHint(
  shortcuts: readonly KeyboardShortcut[],
  action: KeyboardShortcutAction,
): ReactNode {
  const shortcut = shortcuts.find((candidate) => candidate.action === action);
  if (shortcut === undefined) return null;
  return <Kbd tone="stage">{formatKeyboardShortcut(shortcut)}</Kbd>;
}

function ShortcutGroup({
  title,
  rows,
}: {
  readonly title: string;
  readonly rows: readonly ShortcutRow[];
}) {
  return (
    <section aria-label={title} className="flex flex-col gap-2">
      <h3 className="type-label text-stage-muted-foreground">{title}</h3>
      <ul className="flex flex-col gap-1.5">
        {rows.map((row) => (
          <li key={row.label} className="flex items-center justify-between gap-4">
            <span className="text-sm">{row.label}</span>
            {row.hint}
          </li>
        ))}
      </ul>
    </section>
  );
}

export interface ReaderShortcutsDialogLabels {
  readonly close: string;
  readonly shortcutsTitle: string;
  readonly shortcutsDescription: string;
  readonly navigationGroup: string;
  readonly chromeGroup: string;
  readonly chapterGroup: string;
  readonly shortcutsRow: string;
  readonly shortcutActions: Readonly<Record<KeyboardShortcutAction, string>>;
}

export const DEFAULT_READER_SHORTCUTS_DIALOG_LABELS: ReaderShortcutsDialogLabels = {
  close: 'Close',
  shortcutsTitle: 'Keyboard shortcuts',
  shortcutsDescription: 'Your configured reader keys. Press ? or Escape to close.',
  navigationGroup: 'Navigation',
  chromeGroup: 'Chrome',
  chapterGroup: 'Chapter',
  shortcutsRow: 'Keyboard shortcuts',
  shortcutActions: KEYBOARD_SHORTCUT_ACTION_LABELS,
};

export interface ReaderShortcutsDialogProps {
  readonly open: boolean;
  /** The configured bindings (defaults filled in by the caller). */
  readonly shortcuts: readonly KeyboardShortcut[];
  readonly onOpenChange: (open: boolean) => void;
  /** Caller-supplied copy; each key falls back to the English default. */
  readonly labels?: Partial<ReaderShortcutsDialogLabels> | undefined;
}

/**
 * The `?` help (§3.5): the configured reader keys, grouped Navigation / Chrome /
 * Chapter, on the stage tone. Opacity-only presence (§7.6); Escape closes it.
 */
export function ReaderShortcutsDialog({
  open,
  shortcuts,
  onOpenChange,
  labels,
}: ReaderShortcutsDialogProps) {
  const copy = withLabelDefaults(DEFAULT_READER_SHORTCUTS_DIALOG_LABELS, labels);
  const row = (action: KeyboardShortcutAction): ShortcutRow => ({
    label: copy.shortcutActions[action],
    hint: configuredHint(shortcuts, action),
  });
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent tone="reader" size="md" closeLabel={copy.close}>
        <DialogHeader>
          <DialogTitle>{copy.shortcutsTitle}</DialogTitle>
          <DialogDescription>{copy.shortcutsDescription}</DialogDescription>
        </DialogHeader>
        <DialogBody>
          <ShortcutGroup
            title={copy.navigationGroup}
            rows={[row('nextPage'), row('prevPage'), row('firstPage'), row('lastPage')]}
          />
          <ShortcutGroup
            title={copy.chromeGroup}
            rows={[
              row('toggleChrome'),
              row('toggleFullscreen'),
              { label: copy.shortcutsRow, hint: <Kbd tone="stage">?</Kbd> },
              { label: copy.close, hint: <Kbd tone="stage">Esc</Kbd> },
            ]}
          />
          <ShortcutGroup
            title={copy.chapterGroup}
            rows={[row('nextChapter'), row('prevChapter')]}
          />
        </DialogBody>
        <DialogFooter>
          <Button
            variant="ghost"
            className={STAGE_DIALOG_BUTTON}
            onClick={() => onOpenChange(false)}
          >
            {copy.close}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

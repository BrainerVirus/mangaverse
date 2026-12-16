import { useLingui } from '@lingui/react/macro';
import { ConfirmDestructiveDialog } from '@/components/ConfirmDestructiveDialog.js';
import { LocaleScope } from '@/i18n/LocaleScope';

export interface ConfirmDeleteThemeDialogProps {
  readonly open: boolean;
  readonly themeName: string;
  readonly isDeleting?: boolean;
  onOpenChange: (open: boolean) => void;
  onConfirm: () => void;
}

/** Destructive actions need a labelled confirmation before the theme row is removed. */
export function ConfirmDeleteThemeDialog(props: ConfirmDeleteThemeDialogProps) {
  return (
    <LocaleScope>
      <LocalizedConfirmDeleteThemeDialog {...props} />
    </LocaleScope>
  );
}

function LocalizedConfirmDeleteThemeDialog({
  open,
  themeName,
  isDeleting = false,
  onOpenChange,
  onConfirm,
}: ConfirmDeleteThemeDialogProps) {
  const { t } = useLingui();
  return (
    <ConfirmDestructiveDialog
      open={open}
      title={t({ id: 'theme.delete.title', message: `Delete “${themeName}”?` })}
      description={t({
        id: 'theme.delete.description',
        message:
          'The custom theme is removed from this device. The selection falls back to the default theme.',
      })}
      cancelLabel={t({ id: 'theme.delete.keep', message: 'Keep theme' })}
      actionLabel={t({ id: 'theme.editor.delete', message: 'Delete theme' })}
      pendingLabel={t({ id: 'theme.delete.pending', message: 'Deleting…' })}
      isPending={isDeleting}
      onOpenChange={onOpenChange}
      onConfirm={onConfirm}
    />
  );
}

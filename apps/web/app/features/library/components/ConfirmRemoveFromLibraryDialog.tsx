import { useLingui } from '@lingui/react/macro';
import { ConfirmDestructiveDialog } from '@/components/ConfirmDestructiveDialog.js';
import { LocaleScope } from '@/i18n/LocaleScope';

export interface ConfirmRemoveFromLibraryDialogProps {
  readonly open: boolean;
  readonly mangaTitle: string;
  readonly isRemoving?: boolean;
  onOpenChange: (open: boolean) => void;
  onConfirm: () => void;
}

/**
 * Removing a title deletes its entry, progress and favorite, so it asks first. They are kept in
 * memory (`last-removed-entry.ts`), so the copy promises them back only until the page closes.
 */
export function ConfirmRemoveFromLibraryDialog(props: ConfirmRemoveFromLibraryDialogProps) {
  return (
    <LocaleScope>
      <LocalizedConfirmRemoveFromLibraryDialog {...props} />
    </LocaleScope>
  );
}

function LocalizedConfirmRemoveFromLibraryDialog({
  open,
  mangaTitle,
  isRemoving = false,
  onOpenChange,
  onConfirm,
}: ConfirmRemoveFromLibraryDialogProps) {
  const { t } = useLingui();
  return (
    <ConfirmDestructiveDialog
      open={open}
      title={
        <>
          {t({
            id: 'library.removeDialog.title',
            comment: 'Title between curly quotes; removes the title from the library.',
            message: `Remove “${mangaTitle}” from your library?`,
          })}
        </>
      }
      description={t({
        id: 'library.removeDialog.description',
        message:
          'Its reading progress and favorite come back if you undo this or add the title again before you close or reload the app.',
      })}
      cancelLabel={t({ id: 'library.removeDialog.cancel', message: 'Keep in library' })}
      actionLabel={t({ id: 'library.removeDialog.confirm', message: 'Remove title' })}
      pendingLabel={t({ id: 'library.removeDialog.pending', message: 'Removing…' })}
      isPending={isRemoving}
      onOpenChange={onOpenChange}
      onConfirm={onConfirm}
    />
  );
}

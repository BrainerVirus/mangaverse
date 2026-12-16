import { useLingui } from '@lingui/react/macro';
import { LocaleScope } from '@/i18n/LocaleScope';
import {
  Button,
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@app/design-system';
import { DialogContent } from '@/components/LocalizedChrome';

export interface SyncDeleteDialogProps {
  readonly open: boolean;
  readonly isDeleting: boolean;
  readonly error: string | null;
  onCancel: () => void;
  onConfirm: () => void;
}

/** Confirms the destructive server-side delete (spec S9); local data stays. */
export function SyncDeleteDialog(props: SyncDeleteDialogProps) {
  return (
    <LocaleScope>
      <LocalizedSyncDeleteDialog {...props} />
    </LocaleScope>
  );
}

function LocalizedSyncDeleteDialog({
  open,
  isDeleting,
  error,
  onCancel,
  onConfirm,
}: SyncDeleteDialogProps) {
  const { t } = useLingui();
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next && !isDeleting) onCancel();
      }}
    >
      <DialogContent role="alertdialog" size="sm">
        <DialogHeader>
          <DialogTitle>
            {t({ id: 'sync.deleteDialog.title', message: `Delete my sync data?` })}
          </DialogTitle>
          <DialogDescription>
            {t({
              id: 'sync.deleteDialog.body',
              message: `This deletes your synced library metadata and reading progress from the server. Other devices stop syncing and ask before doing anything. This device’s library is not deleted.`,
            })}
          </DialogDescription>
        </DialogHeader>
        {error !== null ? (
          <p className="text-sm text-destructive" role="alert">
            {error}
          </p>
        ) : null}
        <DialogFooter>
          <Button variant="outline" disabled={isDeleting} onClick={onCancel}>
            {t({ id: 'sync.cancel', message: `Cancel` })}
          </Button>
          <Button variant="destructive" disabled={isDeleting} onClick={onConfirm}>
            {isDeleting
              ? t({ id: 'sync.deleteDialog.deleting', message: `Deleting…` })
              : t({ id: 'sync.deleteDialog.confirm', message: `Delete sync data` })}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export interface SyncRemoveDialogProps {
  readonly open: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}

/** Confirms clearing this device's account bookkeeping; the library is not removed. */
export function SyncRemoveDialog(props: SyncRemoveDialogProps) {
  return (
    <LocaleScope>
      <LocalizedSyncRemoveDialog {...props} />
    </LocaleScope>
  );
}

function LocalizedSyncRemoveDialog({ open, onCancel, onConfirm }: SyncRemoveDialogProps) {
  const { t } = useLingui();
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onCancel();
      }}
    >
      <DialogContent role="alertdialog" size="sm">
        <DialogHeader>
          <DialogTitle>
            {t({ id: 'sync.removeDialog.title', message: `Remove local data?` })}
          </DialogTitle>
          <DialogDescription>
            {t({
              id: 'sync.removeDialog.body',
              message: `This removes this device’s pending changes and sync history for the account. Your library on this device stays, and another account’s data is not touched.`,
            })}
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="outline" onClick={onCancel}>
            {t({ id: 'sync.cancel', message: `Cancel` })}
          </Button>
          <Button variant="destructive" onClick={onConfirm}>
            {t({ id: 'sync.remove', message: `Remove local data` })}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

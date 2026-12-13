import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@app/design-system';

export interface SyncDeleteDialogProps {
  readonly open: boolean;
  readonly isDeleting: boolean;
  readonly error: string | null;
  onCancel: () => void;
  onConfirm: () => void;
}

/** Confirms the destructive server-side delete (spec S9); local data stays. */
export function SyncDeleteDialog({
  open,
  isDeleting,
  error,
  onCancel,
  onConfirm,
}: SyncDeleteDialogProps) {
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next && !isDeleting) onCancel();
      }}
    >
      <DialogContent role="alertdialog" size="sm">
        <DialogHeader>
          <DialogTitle>Delete my sync data?</DialogTitle>
          <DialogDescription>
            This deletes your synced library metadata and reading progress from the server. Other
            devices stop syncing and ask before doing anything. This device’s library is not
            deleted.
          </DialogDescription>
        </DialogHeader>
        {error !== null ? (
          <p className="text-sm text-destructive" role="alert">
            {error}
          </p>
        ) : null}
        <DialogFooter>
          <Button variant="outline" disabled={isDeleting} onClick={onCancel}>
            Cancel
          </Button>
          <Button variant="destructive" disabled={isDeleting} onClick={onConfirm}>
            {isDeleting ? 'Deleting…' : 'Delete sync data'}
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
export function SyncRemoveDialog({ open, onCancel, onConfirm }: SyncRemoveDialogProps) {
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onCancel();
      }}
    >
      <DialogContent role="alertdialog" size="sm">
        <DialogHeader>
          <DialogTitle>Remove local data?</DialogTitle>
          <DialogDescription>
            This removes this device’s pending changes and sync history for the account. Your
            library on this device stays, and another account’s data is not touched.
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="outline" onClick={onCancel}>
            Cancel
          </Button>
          <Button variant="destructive" onClick={onConfirm}>
            Remove local data
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

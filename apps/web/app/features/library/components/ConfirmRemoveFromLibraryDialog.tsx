import { ConfirmDestructiveDialog } from '@/components/ConfirmDestructiveDialog.js';

export interface ConfirmRemoveFromLibraryDialogProps {
  readonly open: boolean;
  readonly mangaTitle: string;
  readonly isRemoving?: boolean;
  onOpenChange: (open: boolean) => void;
  onConfirm: () => void;
}

/** Removing a title deletes its entry, progress and favorite, so it asks first. */
export function ConfirmRemoveFromLibraryDialog({
  open,
  mangaTitle,
  isRemoving = false,
  onOpenChange,
  onConfirm,
}: ConfirmRemoveFromLibraryDialogProps) {
  return (
    <ConfirmDestructiveDialog
      open={open}
      title={<>Remove “{mangaTitle}” from your library?</>}
      description="Its reading progress and favorite are removed from this device. You can add the title back at any time."
      cancelLabel="Keep in library"
      actionLabel="Remove title"
      pendingLabel="Removing…"
      isPending={isRemoving}
      onOpenChange={onOpenChange}
      onConfirm={onConfirm}
    />
  );
}

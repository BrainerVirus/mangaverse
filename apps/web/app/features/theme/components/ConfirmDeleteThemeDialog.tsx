import { ConfirmDestructiveDialog } from '@/components/ConfirmDestructiveDialog.js';

export interface ConfirmDeleteThemeDialogProps {
  readonly open: boolean;
  readonly themeName: string;
  readonly isDeleting?: boolean;
  onOpenChange: (open: boolean) => void;
  onConfirm: () => void;
}

/** Destructive actions need a labelled confirmation before the theme row is removed. */
export function ConfirmDeleteThemeDialog({
  open,
  themeName,
  isDeleting = false,
  onOpenChange,
  onConfirm,
}: ConfirmDeleteThemeDialogProps) {
  return (
    <ConfirmDestructiveDialog
      open={open}
      title={<>Delete “{themeName}”?</>}
      description="The custom theme is removed from this device. The selection falls back to the default theme."
      cancelLabel="Keep theme"
      actionLabel="Delete theme"
      pendingLabel="Deleting…"
      isPending={isDeleting}
      onOpenChange={onOpenChange}
      onConfirm={onConfirm}
    />
  );
}

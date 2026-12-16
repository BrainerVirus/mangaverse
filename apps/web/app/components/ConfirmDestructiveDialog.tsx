import type { ReactNode } from 'react';
import {
  Button,
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@app/design-system';
import { DialogContent } from '@/components/LocalizedChrome';

export interface ConfirmDestructiveDialogProps {
  readonly open: boolean;
  readonly title: ReactNode;
  readonly description: ReactNode;
  /** The safe choice at inline-start, such as "Keep theme". */
  readonly cancelLabel: string;
  /** Verb and object, such as "Delete theme" (DESIGN.md §7.4). */
  readonly actionLabel: string;
  readonly pendingLabel: string;
  readonly isPending?: boolean;
  onOpenChange: (open: boolean) => void;
  onConfirm: () => void;
}

/**
 * A destructive confirmation on the overlay grammar (DESIGN.md §7.4): an `sm` alertdialog, so the
 * primitive applies Escape-cancels, no outside dismissal, focus on Cancel and no close button.
 * While the action runs the decision stays open, with Cancel disabled.
 */
export function ConfirmDestructiveDialog({
  open,
  title,
  description,
  cancelLabel,
  actionLabel,
  pendingLabel,
  isPending = false,
  onOpenChange,
  onConfirm,
}: ConfirmDestructiveDialogProps) {
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next && isPending) return;
        onOpenChange(next);
      }}
    >
      <DialogContent role="alertdialog" size="sm">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="outline" disabled={isPending} onClick={() => onOpenChange(false)}>
            {cancelLabel}
          </Button>
          <Button variant="destructive" disabled={isPending} onClick={onConfirm}>
            {isPending ? pendingLabel : actionLabel}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

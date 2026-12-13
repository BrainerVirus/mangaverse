import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DividedList,
  DividedRow,
} from '@app/design-system';
import type { PendingSignIn, SignInChoice } from '../actions.js';
import { uploadRows } from '../format.js';

export interface UploadPreviewDialogProps {
  readonly pending: PendingSignIn;
  readonly isSubmitting: boolean;
  readonly error: string | null;
  onCancel: () => void;
  onChoose: (choice: SignInChoice) => void;
}

function CountsList({ pending }: { readonly pending: PendingSignIn }) {
  const rows = uploadRows(pending.counts).filter((row) => row.count > 0);
  if (rows.length === 0) {
    return (
      <p className="type-body text-muted-foreground">
        Nothing on this device yet. You can upload a library later from Settings.
      </p>
    );
  }
  return (
    <DividedList as="dl" aria-label="Rows that will upload">
      {rows.map((row) => (
        <DividedRow key={row.label} as="div">
          <dt className="text-muted-foreground">{row.label}</dt>
          <dd className="font-mono text-foreground">{row.count}</dd>
        </DividedRow>
      ))}
    </DividedList>
  );
}

/**
 * The first-sign-in preview and the second-account choice. Nothing has been written to
 * the account yet: the dialog is the confirmation, and every branch is an explicit user
 * choice (spec S9 and the lifecycle rules).
 */
export function UploadPreviewDialog({
  pending,
  isSubmitting,
  error,
  onCancel,
  onChoose,
}: UploadPreviewDialogProps) {
  const secondAccount = pending.mode === 'second-account';
  const email = pending.email;

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !isSubmitting) onCancel();
      }}
      presentation="auto"
    >
      <DialogContent size="md">
        <DialogHeader>
          <DialogTitle>
            {secondAccount ? 'Sign in with a different account' : 'Upload this device’s library?'}
          </DialogTitle>
          <DialogDescription>
            {secondAccount
              ? `This device was last used with ${pending.previousEmail ?? 'another account'}. Sync state is per account, so choose what happens to the library on this device.`
              : `These rows will be added to ${email}. Page images and reading history stay on this device. The project owner can read what syncs.`}
          </DialogDescription>
        </DialogHeader>

        <CountsList pending={pending} />

        {secondAccount ? (
          <p className="type-body text-muted-foreground">
            Removing local data clears the previous account’s pending changes and sync history from
            this device. The library stays.
          </p>
        ) : null}

        {error !== null ? (
          <p className="text-sm text-destructive" role="alert">
            {error}
          </p>
        ) : null}

        {/* The upload label carries the account's address, which can be any length. Inline-size
            containment keeps it from setting the dialog's minimum width (an unbreakable label
            pushed the whole dialog, body text included, past a phone's edges); the footer takes
            the width the header gives it and the address truncates inside the button. */}
        <div className="contain-inline-size">
          <DialogFooter>
            <Button variant="ghost" disabled={isSubmitting} onClick={onCancel}>
              Cancel
            </Button>
            <Button variant="outline" disabled={isSubmitting} onClick={() => onChoose('keep')}>
              {secondAccount ? 'Keep unsynced' : 'Keep local only'}
            </Button>
            {secondAccount ? (
              <Button
                variant="destructive"
                disabled={isSubmitting}
                onClick={() => onChoose('remove-previous')}
              >
                Remove local data
              </Button>
            ) : null}
            <Button disabled={isSubmitting} onClick={() => onChoose('upload')}>
              <span className="min-w-0 truncate">
                {isSubmitting ? 'Connecting…' : `Upload to ${email}`}
              </span>
            </Button>
          </DialogFooter>
        </div>
      </DialogContent>
    </Dialog>
  );
}

import { useLingui } from '@lingui/react/macro';
import { LocaleScope } from '@/i18n/LocaleScope';
import {
  Button,
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DividedList,
  DividedRow,
} from '@app/design-system';
import { DialogContent } from '@/components/LocalizedChrome';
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
  const { t } = useLingui();
  const rows = uploadRows(pending.counts).filter((row) => row.count > 0);
  if (rows.length === 0) {
    return (
      <p className="type-body text-muted-foreground">
        {t({
          id: 'sync.preview.empty',
          message: `Nothing on this device yet. You can upload a library later from Settings.`,
        })}
      </p>
    );
  }
  return (
    <DividedList
      as="dl"
      aria-label={t({ id: 'sync.preview.rows', message: `Rows that will upload` })}
    >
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
export function UploadPreviewDialog(props: UploadPreviewDialogProps) {
  return (
    <LocaleScope>
      <LocalizedUploadPreviewDialog {...props} />
    </LocaleScope>
  );
}

function LocalizedUploadPreviewDialog({
  pending,
  isSubmitting,
  error,
  onCancel,
  onChoose,
}: UploadPreviewDialogProps) {
  const { t } = useLingui();
  const secondAccount = pending.mode === 'second-account';
  const email = pending.email;
  const previous =
    pending.previousEmail ?? t({ id: 'sync.preview.anotherAccount', message: `another account` });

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
            {secondAccount
              ? t({ id: 'sync.preview.otherTitle', message: `Sign in with a different account` })
              : t({ id: 'sync.preview.title', message: `Upload this device’s library?` })}
          </DialogTitle>
          <DialogDescription>
            {secondAccount
              ? t({
                  id: 'sync.preview.other',
                  message: `This device was last used with ${previous}. Sync state is per account, so choose what happens to the library on this device.`,
                })
              : t({
                  id: 'sync.preview.body',
                  message: `These rows will be added to ${email}. Page images and reading history stay on this device. The project owner can read what syncs.`,
                })}
          </DialogDescription>
        </DialogHeader>

        <CountsList pending={pending} />

        {secondAccount ? (
          <p className="type-body text-muted-foreground">
            {t({
              id: 'sync.preview.removeHelp',
              message: `Removing local data clears the previous account’s pending changes and sync history from this device. The library stays.`,
            })}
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
              {t({ id: 'sync.cancel', message: `Cancel` })}
            </Button>
            <Button variant="outline" disabled={isSubmitting} onClick={() => onChoose('keep')}>
              {secondAccount
                ? t({ id: 'sync.preview.keepUnsynced', message: `Keep unsynced` })
                : t({ id: 'sync.preview.keepLocal', message: `Keep local only` })}
            </Button>
            {secondAccount ? (
              <Button
                variant="destructive"
                disabled={isSubmitting}
                onClick={() => onChoose('remove-previous')}
              >
                {t({ id: 'sync.remove', message: `Remove local data` })}
              </Button>
            ) : null}
            <Button disabled={isSubmitting} onClick={() => onChoose('upload')}>
              <span className="min-w-0 truncate">
                {isSubmitting
                  ? t({ id: 'sync.preview.connecting', message: `Connecting…` })
                  : t({ id: 'sync.preview.upload', message: `Upload to ${email}` })}
              </span>
            </Button>
          </DialogFooter>
        </div>
      </DialogContent>
    </Dialog>
  );
}

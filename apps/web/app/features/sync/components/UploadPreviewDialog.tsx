import { CircleAlert } from '@app/design-system/icons';
import { useLingui } from '@lingui/react/macro';
import { LocaleScope } from '@/i18n/LocaleScope';
import {
  Alert,
  AlertDescription,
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
import { hasDesktopBridge } from '../../diagnostics/create-app-platform-adapter.js';

export interface UploadPreviewDialogProps {
  readonly pending: PendingSignIn;
  readonly isSubmitting: boolean;
  readonly error: string | null;
  /** Explanatory sync notices are desktop-only; on web an account and syncing are assumed. */
  readonly isDesktop?: boolean;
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
  isDesktop = hasDesktopBridge(),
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
          <DialogDescription className="wrap-anywhere">
            {secondAccount
              ? t({
                  id: 'sync.preview.other',
                  message: `This device was last used with ${previous}. Sync state is per account, so choose what happens to the library on this device.`,
                })
              : isDesktop
                ? t({
                    id: 'sync.preview.body',
                    message: `These rows will be added to ${email}. Page images and reading history stay on this device. The project owner can read what syncs.`,
                  })
                : t({
                    id: 'sync.preview.destination',
                    message: `These rows will be added to ${email}.`,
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
          <Alert variant="destructive" density="compact" role="alert">
            <CircleAlert aria-hidden="true" />
            <AlertDescription className="wrap-anywhere">{error}</AlertDescription>
          </Alert>
        ) : null}

        {/* The footer keeps DS DialogFooter's wrap/shrink contract; its wrapper holds inline-size
            containment so the footer buttons stay inside the panel's 24px inset and wrap rather
            than widen the dialog, even for a very long address in the description above. */}
        <div className="contain-inline-size">
          <DialogFooter className="sm:justify-between">
            <Button variant="ghost" disabled={isSubmitting} onClick={onCancel}>
              {t({ id: 'sync.cancel', message: `Cancel` })}
            </Button>
            <div className="flex min-w-0 flex-col-reverse gap-2 sm:flex-row sm:flex-wrap sm:justify-end">
              {isDesktop || secondAccount ? (
                <Button
                  variant="secondary"
                  disabled={isSubmitting}
                  onClick={() => onChoose('keep')}
                >
                  {secondAccount
                    ? t({ id: 'sync.preview.keepUnsynced', message: `Keep unsynced` })
                    : t({ id: 'sync.preview.keepLocal', message: `Keep local only` })}
                </Button>
              ) : null}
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
                {isSubmitting
                  ? t({ id: 'sync.preview.connecting', message: `Connecting…` })
                  : t({ id: 'sync.preview.uploadLibrary', message: `Upload library` })}
              </Button>
            </div>
          </DialogFooter>
        </div>
      </DialogContent>
    </Dialog>
  );
}

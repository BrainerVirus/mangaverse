import { Trans, useLingui } from '@lingui/react/macro';
import {
  Button,
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
  Label,
} from '@app/design-system';
import { DialogContent } from '@/components/LocalizedChrome';
import { LocaleScope } from '@/i18n/LocaleScope';

export type RevokeAction = 'disable' | 'remove';

export interface RevokeDialogProps {
  readonly action: RevokeAction;
  readonly email: string;
  readonly confirmText: string;
  readonly isWorking: boolean;
  readonly error: string | null;
  onConfirmTextChange: (value: string) => void;
  onCancel: () => void;
  onConfirm: () => void;
}

/** Whether the typed confirmation matches the account's email (trimmed, any case). */
function confirmationMatches(typed: string, email: string): boolean {
  return typed.trim().toLowerCase() === email.trim().toLowerCase();
}

/**
 * The destructive decision for one account. The owner types the address to confirm, as
 * the server also requires. While the call runs every control is disabled and the
 * dialog stays open; a failure keeps it open with the reason and a Retry.
 */
export function RevokeDialog(props: RevokeDialogProps) {
  return (
    <LocaleScope>
      <LocalizedRevokeDialog {...props} />
    </LocaleScope>
  );
}

function LocalizedRevokeDialog({
  action,
  email,
  confirmText,
  isWorking,
  error,
  onConfirmTextChange,
  onCancel,
  onConfirm,
}: RevokeDialogProps) {
  const { t } = useLingui();
  const copy =
    action === 'disable'
      ? {
          title: t({ id: 'invites.revoke.disable.title', message: 'Disable this account?' }),
          description: t({
            id: 'invites.revoke.disable.description',
            message:
              'They are signed out of sync and cannot sign in or use the gateway. Their synced library is kept, and you can enable the account again later.',
          }),
          label: t({ id: 'invites.revoke.disable.label', message: 'Disable account' }),
          working: t({ id: 'invites.revoke.disable.working', message: 'Disabling…' }),
        }
      : {
          title: t({ id: 'invites.revoke.remove.title', message: 'Remove this account?' }),
          description: t({
            id: 'invites.revoke.remove.description',
            message:
              'This permanently deletes the account and its synced library, settings and devices, and blocks it at the gateway. It cannot be undone; inviting the address again creates a new, empty account.',
          }),
          label: t({ id: 'invites.revoke.remove.label', message: 'Remove account' }),
          working: t({ id: 'invites.revoke.remove.working', message: 'Removing…' }),
        };
  const matches = confirmationMatches(confirmText, email);
  return (
    <Dialog
      open
      onOpenChange={(next) => {
        if (!next && !isWorking) onCancel();
      }}
    >
      <DialogContent role="alertdialog" size="sm">
        <form
          className="flex flex-col gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            if (matches && !isWorking) onConfirm();
          }}
        >
          <DialogHeader>
            <DialogTitle>{copy.title}</DialogTitle>
            <DialogDescription>{copy.description}</DialogDescription>
          </DialogHeader>
          <div className="flex flex-col gap-2">
            <Label htmlFor="invite-revoke-confirm">
              <Trans id="invites.revoke.confirmLabel">
                Type <span className="font-semibold break-all">{email}</span> to confirm
              </Trans>
            </Label>
            <Input
              id="invite-revoke-confirm"
              type="email"
              autoComplete="off"
              spellCheck={false}
              value={confirmText}
              disabled={isWorking}
              onChange={(event) => onConfirmTextChange(event.currentTarget.value)}
            />
          </div>
          {error !== null ? (
            <p className="text-sm text-destructive" role="alert">
              {error}
            </p>
          ) : null}
          <DialogFooter>
            <Button type="button" variant="outline" disabled={isWorking} onClick={onCancel}>
              {t({ id: 'sync.cancel', message: 'Cancel' })}
            </Button>
            <Button type="submit" variant="destructive" disabled={!matches || isWorking}>
              {isWorking
                ? copy.working
                : error !== null
                  ? t({ id: 'state.error.retry', message: 'Retry' })
                  : copy.label}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

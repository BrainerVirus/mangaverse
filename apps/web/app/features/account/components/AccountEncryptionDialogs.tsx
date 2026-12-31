import { Check, CircleAlert, Copy, RefreshCw } from '@app/design-system/icons';
import { useLingui } from '@lingui/react/macro';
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
import { formatCountdown, useCountdownSeconds } from '../use-countdown-seconds.js';

export interface ActiveTransferCode {
  readonly code: string;
  readonly slotId: string;
  readonly expiresAt: string;
}

export interface AddDeviceDialogProps {
  readonly open: boolean;
  readonly isCreating: boolean;
  readonly isRevoking: boolean;
  readonly activeTransfer: ActiveTransferCode | null;
  readonly copied: boolean;
  readonly error: string | null;
  readonly onCopy: () => void;
  readonly onRevoke: () => void;
  readonly onRegenerate: () => void;
  readonly onClose: () => void;
}

function ActiveTransferView({
  transfer,
  copied,
  isRevoking,
  onCopy,
  onRevoke,
  onRegenerate,
}: {
  readonly transfer: ActiveTransferCode;
  readonly copied: boolean;
  readonly isRevoking: boolean;
  readonly onCopy: () => void;
  readonly onRevoke: () => void;
  readonly onRegenerate: () => void;
}) {
  const { t } = useLingui();
  const secondsLeft = useCountdownSeconds(transfer.expiresAt);
  const expired = secondsLeft === 0;
  const countdownText = expired
    ? t({
        id: 'account.addDevice.expired',
        message: `This code has expired. Generate a new one to try again.`,
      })
    : secondsLeft !== null
      ? t({
          id: 'account.addDevice.countdown',
          message: `Expires in ${formatCountdown(secondsLeft)}`,
        })
      : t({ id: 'account.addDevice.ttl', message: `Expires in 5 minutes` });

  return (
    <>
      <DividedList
        aria-label={t({ id: 'account.open.deviceCodeLabel', message: `One-time device code` })}
      >
        <DividedRow as="div">
          <output
            data-testid="transfer-code-value"
            aria-label={t({ id: 'account.open.deviceCodeLabel', message: `One-time device code` })}
            className="select-all font-mono text-sm text-foreground wrap-anywhere"
          >
            {transfer.code}
          </output>
        </DividedRow>
      </DividedList>

      <output className="block type-meta tabular-nums text-muted-foreground">
        {countdownText}
      </output>

      <div className="flex flex-wrap gap-2">
        {expired ? (
          <Button type="button" variant="outline" onClick={onRegenerate}>
            <RefreshCw aria-hidden="true" />
            {t({ id: 'account.addDevice.newCode', message: `Generate new code` })}
          </Button>
        ) : (
          <>
            <Button type="button" variant="outline" onClick={onCopy}>
              {copied ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
              {copied
                ? t({ id: 'account.recovery.copied', message: `Copied` })
                : t({ id: 'account.addDevice.copy', message: `Copy code` })}
            </Button>
            <Button type="button" variant="outline" disabled={isRevoking} onClick={onRevoke}>
              {t({ id: 'account.addDevice.revoke', message: `Cancel code` })}
            </Button>
          </>
        )}
      </div>
    </>
  );
}

function RevokedTransferView({ onRegenerate }: { readonly onRegenerate: () => void }) {
  const { t } = useLingui();
  return (
    <div className="flex flex-col gap-2">
      <p className="type-body text-muted-foreground">
        {t({
          id: 'account.addDevice.revoked',
          message: `That one-time code was cancelled and can no longer be used.`,
        })}
      </p>
      <div className="flex">
        <Button type="button" variant="outline" onClick={onRegenerate}>
          <RefreshCw aria-hidden="true" />
          {t({ id: 'account.addDevice.newCode', message: `Generate new code` })}
        </Button>
      </div>
    </div>
  );
}

/** Displays a 5-minute single-use transfer code with live countdown, copy, and revoke. */
export function AddDeviceDialog({
  open,
  isCreating,
  isRevoking,
  activeTransfer,
  copied,
  error,
  onCopy,
  onRevoke,
  onRegenerate,
  onClose,
}: AddDeviceDialogProps) {
  const { t } = useLingui();

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
      presentation="auto"
    >
      <DialogContent size="md">
        <DialogHeader>
          <DialogTitle>{t({ id: 'account.addDevice.title', message: `Add a device` })}</DialogTitle>
          <DialogDescription>
            {t({
              id: 'account.addDevice.body',
              message: `Paste this one-time code on your new device after signing in. It works once and expires in 5 minutes.`,
            })}
          </DialogDescription>
        </DialogHeader>

        <div className="flex flex-col gap-3">
          {isCreating ? (
            <p className="type-body text-muted-foreground">
              {t({ id: 'account.addDevice.creating', message: `Creating one-time code…` })}
            </p>
          ) : activeTransfer !== null ? (
            <ActiveTransferView
              transfer={activeTransfer}
              copied={copied}
              isRevoking={isRevoking}
              onCopy={onCopy}
              onRevoke={onRevoke}
              onRegenerate={onRegenerate}
            />
          ) : (
            <RevokedTransferView onRegenerate={onRegenerate} />
          )}

          {error !== null ? (
            <Alert variant="destructive" density="compact" role="alert">
              <CircleAlert aria-hidden="true" />
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          ) : null}
        </div>

        <DialogFooter>
          <Button type="button" onClick={onClose}>
            {t({ id: 'account.addDevice.done', message: `Done` })}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export interface KeyActionConfirmDialogProps {
  readonly open: boolean;
  readonly isPending: boolean;
  readonly title: string;
  readonly description: string;
  readonly confirmLabel: string;
  readonly pendingLabel: string;
  readonly error: string | null;
  readonly onCancel: () => void;
  readonly onConfirm: () => void;
}

/** Shared destructive confirmation dialog for `start_over` and `change_key`. */
export function KeyActionConfirmDialog({
  open,
  isPending,
  title,
  description,
  confirmLabel,
  pendingLabel,
  error,
  onCancel,
  onConfirm,
}: KeyActionConfirmDialogProps) {
  const { t } = useLingui();

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next && !isPending) onCancel();
      }}
    >
      <DialogContent role="alertdialog" size="sm">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        {error !== null ? (
          <Alert variant="destructive" density="compact" role="alert">
            <CircleAlert aria-hidden="true" />
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        ) : null}
        <DialogFooter>
          <Button type="button" variant="outline" disabled={isPending} onClick={onCancel}>
            {t({ id: 'sync.cancel', message: `Cancel` })}
          </Button>
          <Button type="button" variant="destructive" disabled={isPending} onClick={onConfirm}>
            {isPending ? pendingLabel : confirmLabel}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

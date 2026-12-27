import { Check, Copy, Download, ShieldCheck } from 'lucide-react';
import { useLingui } from '@lingui/react/macro';
import {
  Alert,
  AlertDescription,
  AlertTitle,
  Button,
  Checkbox,
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DividedList,
  DividedRow,
  Label,
  useStateReducer,
} from '@app/design-system';
import { DialogContent } from '@/components/LocalizedChrome';
import { LocaleScope } from '@/i18n/LocaleScope';
import { copySecretToClipboard, downloadRecoveryCodeFile } from '../actions.js';

export interface RecoveryCodeGateProps {
  /** Formatted 7×4 recovery code shown once and never persisted or logged. */
  readonly recoveryCode: string;
  readonly heading?: string;
  readonly continueLabel?: string;
  readonly onContinue: () => void;
}

interface SaveFlags {
  readonly copied: boolean;
  readonly copyFailed: boolean;
  readonly downloaded: boolean;
  readonly confirmed: boolean;
}

type SaveAction =
  | { readonly type: 'copied' }
  | { readonly type: 'copy-failed' }
  | { readonly type: 'downloaded' }
  | { readonly type: 'confirmed'; readonly value: boolean };

function flagsReducer(state: SaveFlags, action: SaveAction): SaveFlags {
  switch (action.type) {
    case 'copied':
      return { ...state, copied: true, copyFailed: false };
    case 'copy-failed':
      return { ...state, copied: false, copyFailed: true };
    case 'downloaded':
      return { ...state, downloaded: true };
    case 'confirmed':
      return { ...state, confirmed: action.value };
  }
}

/**
 * Required recovery-code confirmation step (#764 E4, owner choice #7): everyone saves the
 * recovery code before continuing. Copy and Download are provided alongside an explicit
 * checkbox gate. Never persists or logs the code.
 */
export function RecoveryCodeGate(props: RecoveryCodeGateProps) {
  return (
    <LocaleScope>
      <LocalizedRecoveryCodeGate {...props} />
    </LocaleScope>
  );
}

function LocalizedRecoveryCodeGate({
  recoveryCode,
  heading,
  continueLabel,
  onContinue,
}: RecoveryCodeGateProps) {
  const { t } = useLingui();
  const [flags, dispatch] = useStateReducer(flagsReducer, {
    copied: false,
    copyFailed: false,
    downloaded: false,
    confirmed: false,
  });

  const handleCopy = () => {
    void copySecretToClipboard(recoveryCode).then((ok) => {
      dispatch({ type: ok ? 'copied' : 'copy-failed' });
    });
  };

  const handleDownload = () => {
    const note = t({
      id: 'account.recovery.downloadNote',
      message: `MangaVerse recovery code — keep it somewhere safe. Nobody else can read your library, history, or settings.`,
    });
    if (downloadRecoveryCodeFile(recoveryCode, note)) {
      dispatch({ type: 'downloaded' });
    }
  };

  return (
    <div className="flex flex-col gap-4" data-slot="recovery-code-gate">
      {heading !== undefined ? (
        <header className="flex flex-col gap-1.5">
          <h2 className="type-title text-foreground">{heading}</h2>
          <p className="type-body text-muted-foreground">
            {t({
              id: 'account.recovery.promise',
              message: `Nobody else can read your library, history, or settings. Save this recovery code now — it is shown once and cannot be emailed to you.`,
            })}
          </p>
        </header>
      ) : (
        <p className="type-body text-muted-foreground">
          {t({
            id: 'account.recovery.promise',
            message: `Nobody else can read your library, history, or settings. Save this recovery code now — it is shown once and cannot be emailed to you.`,
          })}
        </p>
      )}

      <DividedList aria-label={t({ id: 'account.recovery.codeLabel', message: `Recovery code` })}>
        <DividedRow as="div">
          <output
            data-testid="recovery-code-value"
            aria-label={t({ id: 'account.recovery.codeLabel', message: `Recovery code` })}
            className="select-all font-mono text-sm tracking-wider text-foreground wrap-anywhere"
          >
            {recoveryCode}
          </output>
        </DividedRow>
      </DividedList>

      <div className="flex flex-wrap gap-2">
        <Button type="button" variant="outline" onClick={handleCopy}>
          {flags.copied ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
          {flags.copied
            ? t({ id: 'account.recovery.copied', message: `Copied` })
            : t({ id: 'account.recovery.copy', message: `Copy code` })}
        </Button>
        <Button type="button" variant="outline" onClick={handleDownload}>
          <Download aria-hidden="true" />
          {flags.downloaded
            ? t({ id: 'account.recovery.downloaded', message: `Downloaded (.txt)` })
            : t({ id: 'account.recovery.download', message: `Download (.txt)` })}
        </Button>
      </div>

      {flags.copyFailed ? (
        <output className="block type-meta text-muted-foreground">
          {t({
            id: 'account.recovery.copyManual',
            message: `Clipboard access wasn’t available. Select and copy the code above, or download it.`,
          })}
        </output>
      ) : null}

      <Alert density="compact">
        <ShieldCheck aria-hidden="true" />
        <AlertTitle>
          {t({ id: 'account.recovery.warningTitle', message: `Keep it somewhere safe` })}
        </AlertTitle>
        <AlertDescription>
          {t({
            id: 'account.recovery.warningBody',
            message: `If you lose every open device and this recovery code, your encrypted data cannot be recovered and the account starts empty.`,
          })}
        </AlertDescription>
      </Alert>

      <div className="flex items-start gap-3">
        <Checkbox
          id="account-recovery-saved"
          checked={flags.confirmed}
          onCheckedChange={(checked) => dispatch({ type: 'confirmed', value: checked === true })}
        />
        <Label htmlFor="account-recovery-saved" className="leading-snug">
          {t({
            id: 'account.recovery.confirmSaved',
            message: `I saved this recovery code`,
          })}
        </Label>
      </div>

      <div className="flex">
        <Button type="button" size="lg" disabled={!flags.confirmed} onClick={onContinue}>
          {continueLabel ?? t({ id: 'account.recovery.continue', message: `Continue` })}
        </Button>
      </div>
    </div>
  );
}

export interface RecoveryCodeDialogProps {
  readonly recoveryCode: string | null;
  readonly title: string;
  readonly description?: string;
  readonly onContinue: () => void;
}

/**
 * Non-dismissible dialog presentation for Settings flows (initial setup, renewing recovery
 * code, or after changing the encryption key). Closes only once the user confirms saving.
 */
export function RecoveryCodeDialog(props: RecoveryCodeDialogProps) {
  return (
    <LocaleScope>
      <LocalizedRecoveryCodeDialog {...props} />
    </LocaleScope>
  );
}

function LocalizedRecoveryCodeDialog({
  recoveryCode,
  title,
  description,
  onContinue,
}: RecoveryCodeDialogProps) {
  const { t } = useLingui();
  const [confirmed, setConfirmed] = useStateReducer(
    (_previous: boolean, next: boolean) => next,
    false,
  );
  const [copied, setCopied] = useStateReducer((_previous: boolean, next: boolean) => next, false);
  const [downloaded, setDownloaded] = useStateReducer(
    (_previous: boolean, next: boolean) => next,
    false,
  );
  if (recoveryCode === null) return null;

  return (
    <Dialog open onOpenChange={() => undefined} presentation="auto">
      <DialogContent size="md" closeButton={false}>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>
            {description ??
              t({
                id: 'account.recovery.promise',
                message: `Nobody else can read your library, history, or settings. Save this recovery code now — it is shown once and cannot be emailed to you.`,
              })}
          </DialogDescription>
        </DialogHeader>

        <div className="flex flex-col gap-4">
          <DividedList
            aria-label={t({ id: 'account.recovery.codeLabel', message: `Recovery code` })}
          >
            <DividedRow as="div">
              <output
                data-testid="recovery-code-value"
                aria-label={t({ id: 'account.recovery.codeLabel', message: `Recovery code` })}
                className="select-all font-mono text-sm tracking-wider text-foreground wrap-anywhere"
              >
                {recoveryCode}
              </output>
            </DividedRow>
          </DividedList>

          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                void copySecretToClipboard(recoveryCode).then((ok) => {
                  if (ok) setCopied(true);
                });
              }}
            >
              {copied ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
              {copied
                ? t({ id: 'account.recovery.copied', message: `Copied` })
                : t({ id: 'account.recovery.copy', message: `Copy code` })}
            </Button>
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                const note = t({
                  id: 'account.recovery.downloadNote',
                  message: `MangaVerse recovery code — keep it somewhere safe. Nobody else can read your library, history, or settings.`,
                });
                if (downloadRecoveryCodeFile(recoveryCode, note)) setDownloaded(true);
              }}
            >
              <Download aria-hidden="true" />
              {downloaded
                ? t({ id: 'account.recovery.downloaded', message: `Downloaded (.txt)` })
                : t({ id: 'account.recovery.download', message: `Download (.txt)` })}
            </Button>
          </div>

          <div className="flex items-start gap-3">
            <Checkbox
              id="account-recovery-dialog-saved"
              checked={confirmed}
              onCheckedChange={(checked) => setConfirmed(checked === true)}
            />
            <Label htmlFor="account-recovery-dialog-saved" className="leading-snug">
              {t({
                id: 'account.recovery.confirmSaved',
                message: `I saved this recovery code`,
              })}
            </Label>
          </div>
        </div>

        <DialogFooter>
          <Button type="button" disabled={!confirmed} onClick={onContinue}>
            {t({ id: 'account.recovery.continue', message: `Continue` })}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

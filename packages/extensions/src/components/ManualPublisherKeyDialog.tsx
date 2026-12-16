import {
  Alert,
  AlertDescription,
  AlertTitle,
  Badge,
  Button,
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
  Label,
  ListRow,
} from '@app/design-system';
import type { AppError } from '@app/shared';
import { useRef, type RefObject } from 'react';
import type {
  ManualPublisherKeyInput,
  ManualPublisherKeyPreview,
  PublisherKeyTrustInfo,
} from '../core/index.js';
import {
  DEFAULT_KEY_TRUST_PROMPT_LABELS,
  KeyTrustPrompt,
  type KeyTrustPromptLabels,
} from './KeyTrustPrompt.js';
import { withLabelDefaults } from './label-defaults.js';

type SavedFingerprintSource = 'pinned' | 'official' | 'confirmed';

export interface ManualPublisherKeyDialogLabels {
  readonly keyTrust: KeyTrustPromptLabels;
  readonly title: string;
  readonly description: string;
  readonly close: string;
  readonly done: string;
  readonly cancel: string;
  readonly computing: string;
  readonly showFingerprint: string;
  readonly startOver: string;
  readonly publisherId: string;
  readonly publisherPlaceholder: string;
  readonly keyId: string;
  readonly keyIdPlaceholder: string;
  readonly publicKey: string;
  readonly publicKeyPlaceholder: string;
  readonly officialKeyTitle: string;
  readonly officialKeyBody: string;
  readonly official: string;
  readonly publisher: string;
  readonly fingerprint: string;
  /** Error heading keyed by the stable app-error code. */
  readonly errorTitle: (code: string) => string;
  /** Saved fingerprint row label keyed by which detail the error carries. */
  readonly savedFingerprintLabel: (source: SavedFingerprintSource) => string;
  readonly enteredFingerprint: string;
}

function defaultErrorTitle(code: string): string {
  if (code === 'extensions.catalog.key_substitution') {
    return 'Possible key substitution (man-in-the-middle)';
  }
  if (code === 'extensions.catalog.key_revoked') return 'Publisher key revoked';
  if (code === 'extensions.catalog.key_fingerprint_mismatch') return 'Fingerprint mismatch';
  if (code === 'extensions.catalog.publisher_key_invalid') return 'Invalid publisher key';
  if (code === 'extensions.catalog.key_conflict') return 'Publisher key conflict';
  return 'Could not trust publisher key';
}

export const DEFAULT_MANUAL_PUBLISHER_KEY_DIALOG_LABELS: ManualPublisherKeyDialogLabels = {
  keyTrust: DEFAULT_KEY_TRUST_PROMPT_LABELS,
  title: 'Trust a publisher key',
  description:
    "Enter a custom publisher's public key to compute its fingerprint. Compare the fingerprint out of band before trusting it. Public keys only; trusting a key installs no provider and is stored only on this device.",
  close: 'Close',
  done: 'Done',
  cancel: 'Cancel',
  computing: 'Computing…',
  showFingerprint: 'Show fingerprint',
  startOver: 'Start over',
  publisherId: 'Publisher ID',
  publisherPlaceholder: 'custom-publisher',
  keyId: 'Key ID',
  keyIdPlaceholder: 'publisher-key-2026',
  publicKey: 'Public key (base64url, 32-byte Ed25519)',
  publicKeyPlaceholder: '43-character base64url public key',
  officialKeyTitle: 'Official publisher key',
  officialKeyBody:
    'This key matches the shipped official trust root. No trust record is written and no action is needed.',
  official: 'Official',
  publisher: 'Publisher',
  fingerprint: 'Key fingerprint (SHA-256, grouped)',
  errorTitle: defaultErrorTitle,
  savedFingerprintLabel: (source) => {
    if (source === 'official') return 'Official key fingerprint';
    if (source === 'pinned') return 'Pinned key fingerprint';
    return 'Confirmed key fingerprint';
  },
  enteredFingerprint: 'Entered key fingerprint',
};

export interface ManualPublisherKeyDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Fingerprint preview computed by core; null until the user asks to preview. */
  preview: ManualPublisherKeyPreview | null;
  /** Trust confirmation result; null until the explicit trust action succeeds. */
  trusted: PublisherKeyTrustInfo | null;
  isLoading: boolean;
  /** Typed validation, substitution, revocation or trust error; never private key text. */
  error: AppError | null;
  onPreview: (input: ManualPublisherKeyInput) => void;
  onTrustKey: (preview: ManualPublisherKeyPreview) => void;
  onReset: () => void;
  /** Caller-supplied copy; each key falls back to the English default. */
  labels?: Partial<ManualPublisherKeyDialogLabels> | undefined;
}

function detailString(error: AppError, key: string): string | null {
  const value = error.details?.[key];
  return typeof value === 'string' ? value : null;
}

function savedFingerprintSource(error: AppError): SavedFingerprintSource {
  if (detailString(error, 'officialFingerprint') !== null) return 'official';
  if (detailString(error, 'pinnedFingerprint') !== null) return 'pinned';
  return 'confirmed';
}

function savedFingerprint(error: AppError): string | null {
  return (
    detailString(error, 'pinnedFingerprint') ??
    detailString(error, 'officialFingerprint') ??
    detailString(error, 'confirmedFingerprint')
  );
}

function KeyErrorAlert({
  error,
  labels,
}: {
  error: AppError;
  labels: ManualPublisherKeyDialogLabels;
}) {
  const saved = savedFingerprint(error);
  const presented = detailString(error, 'presentedFingerprint');
  return (
    <Alert variant="destructive" data-testid="manual-key-error">
      <AlertTitle>{labels.errorTitle(error.code)}</AlertTitle>
      <AlertDescription>
        <div className="flex flex-col gap-3">
          <p>{error.message}</p>
          {saved !== null && presented !== null ? (
            <dl className="grid gap-2 text-sm sm:grid-cols-2">
              <div>
                <dt>{labels.savedFingerprintLabel(savedFingerprintSource(error))}</dt>
                <dd>
                  <code className="break-all text-xs" data-testid="manual-key-pinned-fingerprint">
                    {saved}
                  </code>
                </dd>
              </div>
              <div>
                <dt>{labels.enteredFingerprint}</dt>
                <dd>
                  <code
                    className="break-all text-xs"
                    data-testid="manual-key-presented-fingerprint"
                  >
                    {presented}
                  </code>
                </dd>
              </div>
            </dl>
          ) : null}
        </div>
      </AlertDescription>
    </Alert>
  );
}

function OfficialKeyNotice({
  preview,
  labels,
}: {
  preview: ManualPublisherKeyPreview;
  labels: ManualPublisherKeyDialogLabels;
}) {
  return (
    <ListRow
      tone="outline"
      padding="md"
      className="flex flex-col gap-3"
      data-testid="manual-key-official"
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <p className="font-medium">{labels.officialKeyTitle}</p>
          <p className="text-sm text-muted-foreground">{labels.officialKeyBody}</p>
        </div>
        <Badge variant="secondary" data-testid="key-trust-status">
          {labels.official}
        </Badge>
      </div>
      <dl className="grid gap-2 text-sm sm:grid-cols-2">
        <div>
          <dt className="text-muted-foreground">{labels.publisher}</dt>
          <dd data-testid="key-trust-publisher">{preview.trust.publisherId}</dd>
        </div>
        <div>
          <dt className="text-muted-foreground">{labels.keyId}</dt>
          <dd data-testid="key-trust-id">{preview.trust.keyId}</dd>
        </div>
        <div className="sm:col-span-2">
          <dt className="text-muted-foreground">{labels.fingerprint}</dt>
          <dd>
            <code className="break-all text-xs" data-testid="key-trust-fingerprint">
              {preview.trust.displayFingerprint}
            </code>
          </dd>
        </div>
      </dl>
    </ListRow>
  );
}

function ManualKeyFields({
  publisherIdRef,
  keyIdRef,
  publicKeyRef,
  disabled,
  labels,
}: {
  readonly publisherIdRef: RefObject<HTMLInputElement | null>;
  readonly keyIdRef: RefObject<HTMLInputElement | null>;
  readonly publicKeyRef: RefObject<HTMLInputElement | null>;
  readonly disabled: boolean;
  readonly labels: ManualPublisherKeyDialogLabels;
}) {
  return (
    <>
      <div className="grid gap-2">
        <Label htmlFor="manual-key-publisher">{labels.publisherId}</Label>
        <Input
          id="manual-key-publisher"
          ref={publisherIdRef}
          defaultValue=""
          autoComplete="off"
          spellCheck={false}
          placeholder={labels.publisherPlaceholder}
          disabled={disabled}
        />
      </div>

      <div className="grid gap-2">
        <Label htmlFor="manual-key-key-id">{labels.keyId}</Label>
        <Input
          id="manual-key-key-id"
          ref={keyIdRef}
          defaultValue=""
          autoComplete="off"
          spellCheck={false}
          placeholder={labels.keyIdPlaceholder}
          disabled={disabled}
        />
      </div>

      <div className="grid gap-2">
        <Label htmlFor="manual-key-public-key">{labels.publicKey}</Label>
        <Input
          id="manual-key-public-key"
          ref={publicKeyRef}
          defaultValue=""
          autoComplete="off"
          spellCheck={false}
          placeholder={labels.publicKeyPlaceholder}
          disabled={disabled}
        />
      </div>
    </>
  );
}

function ManualKeyPreviewSection({
  preview,
  trusted,
  error,
  isLoading,
  onTrustKey,
  labels,
}: {
  readonly preview: ManualPublisherKeyPreview | null;
  readonly trusted: PublisherKeyTrustInfo | null;
  readonly error: AppError | null;
  readonly isLoading: boolean;
  readonly onTrustKey: (preview: ManualPublisherKeyPreview) => void;
  readonly labels: ManualPublisherKeyDialogLabels;
}) {
  if (trusted !== null) {
    return <KeyTrustPrompt trust={trusted} isBusy={isLoading} labels={labels.keyTrust} />;
  }
  if (preview === null || error !== null) return null;
  if (preview.official) return <OfficialKeyNotice preview={preview} labels={labels} />;
  return (
    <KeyTrustPrompt
      trust={preview.trust}
      recorded={preview.recorded}
      isBusy={isLoading}
      onTrustKey={() => onTrustKey(preview)}
      labels={labels.keyTrust}
    />
  );
}

function ManualKeyPrimaryAction({
  preview,
  trusted,
  error,
  isLoading,
  onPreviewFields,
  onReset,
  labels,
}: {
  readonly preview: ManualPublisherKeyPreview | null;
  readonly trusted: PublisherKeyTrustInfo | null;
  readonly error: AppError | null;
  readonly isLoading: boolean;
  readonly onPreviewFields: () => void;
  readonly onReset: () => void;
  readonly labels: ManualPublisherKeyDialogLabels;
}) {
  if (preview === null && trusted === null) {
    return (
      <Button type="button" onClick={onPreviewFields} disabled={isLoading}>
        {isLoading ? labels.computing : labels.showFingerprint}
      </Button>
    );
  }
  if (preview !== null && trusted === null && error !== null) {
    return (
      <Button type="button" onClick={onReset} disabled={isLoading}>
        {labels.startOver}
      </Button>
    );
  }
  return null;
}

/**
 * Manual publisher public-key entry: paste or type publisherId, keyId and a
 * base64url 32-byte Ed25519 public key, preview the fingerprint computed by
 * core, then separately confirm out-of-band trust. Typing and previewing write
 * nothing; no private key material is accepted or stored.
 */
export function ManualPublisherKeyDialog({
  open,
  onOpenChange,
  preview,
  trusted,
  isLoading,
  error,
  onPreview,
  onTrustKey,
  onReset,
  labels,
}: ManualPublisherKeyDialogProps) {
  const copy = withLabelDefaults(DEFAULT_MANUAL_PUBLISHER_KEY_DIALOG_LABELS, labels);
  const publisherIdRef = useRef<HTMLInputElement | null>(null);
  const keyIdRef = useRef<HTMLInputElement | null>(null);
  const publicKeyRef = useRef<HTMLInputElement | null>(null);
  const terminal = preview !== null || trusted !== null;

  function previewFields() {
    onPreview({
      publisherId: publisherIdRef.current?.value ?? '',
      keyId: keyIdRef.current?.value ?? '',
      publicKey: publicKeyRef.current?.value ?? '',
    });
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange} presentation="auto">
      <DialogContent size="lg" data-testid="manual-publisher-key-dialog" closeLabel={copy.close}>
        <DialogHeader>
          <DialogTitle>{copy.title}</DialogTitle>
          <DialogDescription>{copy.description}</DialogDescription>
        </DialogHeader>

        <DialogBody data-testid="manual-publisher-key-body">
          <div className="flex flex-col gap-4 py-1.5">
            {error !== null ? <KeyErrorAlert error={error} labels={copy} /> : null}
            <ManualKeyFields
              publisherIdRef={publisherIdRef}
              keyIdRef={keyIdRef}
              publicKeyRef={publicKeyRef}
              disabled={isLoading || terminal}
              labels={copy}
            />
            <ManualKeyPreviewSection
              preview={preview}
              trusted={trusted}
              error={error}
              isLoading={isLoading}
              onTrustKey={onTrustKey}
              labels={copy}
            />
          </div>
        </DialogBody>

        <DialogFooter>
          <Button
            type="button"
            variant="ghost"
            onClick={() => onOpenChange(false)}
            disabled={isLoading}
          >
            {terminal ? copy.done : copy.cancel}
          </Button>
          <ManualKeyPrimaryAction
            preview={preview}
            trusted={trusted}
            error={error}
            isLoading={isLoading}
            onPreviewFields={previewFields}
            onReset={onReset}
            labels={copy}
          />
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

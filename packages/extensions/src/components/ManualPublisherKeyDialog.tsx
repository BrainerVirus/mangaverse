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
import { KeyTrustPrompt } from './KeyTrustPrompt.js';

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
}

function detailString(error: AppError, key: string): string | null {
  const value = error.details?.[key];
  return typeof value === 'string' ? value : null;
}

function errorTitle(error: AppError): string {
  if (error.code === 'extensions.catalog.key_substitution') {
    return 'Possible key substitution (man-in-the-middle)';
  }
  if (error.code === 'extensions.catalog.key_revoked') return 'Publisher key revoked';
  if (error.code === 'extensions.catalog.key_fingerprint_mismatch') {
    return 'Fingerprint mismatch';
  }
  if (error.code === 'extensions.catalog.publisher_key_invalid') return 'Invalid publisher key';
  if (error.code === 'extensions.catalog.key_conflict') return 'Publisher key conflict';
  return 'Could not trust publisher key';
}

function savedFingerprintLabel(error: AppError): string {
  if (detailString(error, 'officialFingerprint') !== null) return 'Official key fingerprint';
  if (detailString(error, 'pinnedFingerprint') !== null) return 'Pinned key fingerprint';
  return 'Confirmed key fingerprint';
}

function savedFingerprint(error: AppError): string | null {
  return (
    detailString(error, 'pinnedFingerprint') ??
    detailString(error, 'officialFingerprint') ??
    detailString(error, 'confirmedFingerprint')
  );
}

function KeyErrorAlert({ error }: { error: AppError }) {
  const saved = savedFingerprint(error);
  const presented = detailString(error, 'presentedFingerprint');
  return (
    <Alert variant="destructive" data-testid="manual-key-error">
      <AlertTitle>{errorTitle(error)}</AlertTitle>
      <AlertDescription>
        <div className="flex flex-col gap-3">
          <p>{error.message}</p>
          {saved !== null && presented !== null ? (
            <dl className="grid gap-2 text-sm sm:grid-cols-2">
              <div>
                <dt>{savedFingerprintLabel(error)}</dt>
                <dd>
                  <code className="break-all text-xs" data-testid="manual-key-pinned-fingerprint">
                    {saved}
                  </code>
                </dd>
              </div>
              <div>
                <dt>Entered key fingerprint</dt>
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

function OfficialKeyNotice({ preview }: { preview: ManualPublisherKeyPreview }) {
  return (
    <ListRow
      tone="outline"
      padding="md"
      className="flex flex-col gap-3"
      data-testid="manual-key-official"
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <p className="font-medium">Official publisher key</p>
          <p className="text-sm text-muted-foreground">
            This key matches the shipped official trust root. No trust record is written and no
            action is needed.
          </p>
        </div>
        <Badge variant="secondary" data-testid="key-trust-status">
          Official
        </Badge>
      </div>
      <dl className="grid gap-2 text-sm sm:grid-cols-2">
        <div>
          <dt className="text-muted-foreground">Publisher</dt>
          <dd data-testid="key-trust-publisher">{preview.trust.publisherId}</dd>
        </div>
        <div>
          <dt className="text-muted-foreground">Key ID</dt>
          <dd data-testid="key-trust-id">{preview.trust.keyId}</dd>
        </div>
        <div className="sm:col-span-2">
          <dt className="text-muted-foreground">Key fingerprint (SHA-256, grouped)</dt>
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
}: {
  readonly publisherIdRef: RefObject<HTMLInputElement | null>;
  readonly keyIdRef: RefObject<HTMLInputElement | null>;
  readonly publicKeyRef: RefObject<HTMLInputElement | null>;
  readonly disabled: boolean;
}) {
  return (
    <>
      <div className="grid gap-2">
        <Label htmlFor="manual-key-publisher">Publisher ID</Label>
        <Input
          id="manual-key-publisher"
          ref={publisherIdRef}
          defaultValue=""
          autoComplete="off"
          spellCheck={false}
          placeholder="custom-publisher"
          disabled={disabled}
        />
      </div>

      <div className="grid gap-2">
        <Label htmlFor="manual-key-key-id">Key ID</Label>
        <Input
          id="manual-key-key-id"
          ref={keyIdRef}
          defaultValue=""
          autoComplete="off"
          spellCheck={false}
          placeholder="publisher-key-2026"
          disabled={disabled}
        />
      </div>

      <div className="grid gap-2">
        <Label htmlFor="manual-key-public-key">Public key (base64url, 32-byte Ed25519)</Label>
        <Input
          id="manual-key-public-key"
          ref={publicKeyRef}
          defaultValue=""
          autoComplete="off"
          spellCheck={false}
          placeholder="43-character base64url public key"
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
}: {
  readonly preview: ManualPublisherKeyPreview | null;
  readonly trusted: PublisherKeyTrustInfo | null;
  readonly error: AppError | null;
  readonly isLoading: boolean;
  readonly onTrustKey: (preview: ManualPublisherKeyPreview) => void;
}) {
  if (trusted !== null) return <KeyTrustPrompt trust={trusted} isBusy={isLoading} />;
  if (preview === null || error !== null) return null;
  if (preview.official) return <OfficialKeyNotice preview={preview} />;
  return (
    <KeyTrustPrompt
      trust={preview.trust}
      recorded={preview.recorded}
      isBusy={isLoading}
      onTrustKey={() => onTrustKey(preview)}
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
}: {
  readonly preview: ManualPublisherKeyPreview | null;
  readonly trusted: PublisherKeyTrustInfo | null;
  readonly error: AppError | null;
  readonly isLoading: boolean;
  readonly onPreviewFields: () => void;
  readonly onReset: () => void;
}) {
  if (preview === null && trusted === null) {
    return (
      <Button type="button" onClick={onPreviewFields} disabled={isLoading}>
        {isLoading ? 'Computing…' : 'Show fingerprint'}
      </Button>
    );
  }
  if (preview !== null && trusted === null && error !== null) {
    return (
      <Button type="button" onClick={onReset} disabled={isLoading}>
        Start over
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
}: ManualPublisherKeyDialogProps) {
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
      <DialogContent size="lg" data-testid="manual-publisher-key-dialog">
        <DialogHeader>
          <DialogTitle>Trust a publisher key</DialogTitle>
          <DialogDescription>
            Enter a custom publisher&apos;s public key to compute its fingerprint. Compare the
            fingerprint out of band before trusting it. Public keys only; trusting a key installs no
            provider and is stored only on this device.
          </DialogDescription>
        </DialogHeader>

        <DialogBody data-testid="manual-publisher-key-body">
          <div className="flex flex-col gap-4 py-1.5">
            {error !== null ? <KeyErrorAlert error={error} /> : null}
            <ManualKeyFields
              publisherIdRef={publisherIdRef}
              keyIdRef={keyIdRef}
              publicKeyRef={publicKeyRef}
              disabled={isLoading || terminal}
            />
            <ManualKeyPreviewSection
              preview={preview}
              trusted={trusted}
              error={error}
              isLoading={isLoading}
              onTrustKey={onTrustKey}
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
            {terminal ? 'Done' : 'Cancel'}
          </Button>
          <ManualKeyPrimaryAction
            preview={preview}
            trusted={trusted}
            error={error}
            isLoading={isLoading}
            onPreviewFields={previewFields}
            onReset={onReset}
          />
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

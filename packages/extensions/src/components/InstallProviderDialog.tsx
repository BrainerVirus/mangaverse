import {
  Alert,
  AlertDescription,
  AlertTitle,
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
import type { ReactNode } from 'react';
import type {
  ExtensionInstallPreview,
  ExtensionInstallSession,
  PublisherKeyTrustInfo,
} from '../core/index.js';
import { ContentFlagsGrid } from './ContentFlagsGrid.js';
import { KeyTrustPrompt } from './KeyTrustPrompt.js';

export interface InstallProviderDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  manifestUrl: string;
  onManifestUrlChange: (value: string) => void;
  session: ExtensionInstallSession | null;
  isLoading: boolean;
  errorMessage: string | null;
  /** Typed content-selection no-match warning rendered inside the review. */
  contentNoMatchNotice?: ReactNode;
  /** Explicit out-of-band key verification, separate from install confirmation. */
  onTrustKey?: (trust: PublisherKeyTrustInfo) => void;
  onFetchManifest: () => void;
  onConfirmInstall: () => void;
  onCancel: () => void;
}

const CONTENT_FLAGS = [
  { key: 'nsfw', label: 'NSFW' },
  { key: 'suggestive', label: 'Suggestive' },
  { key: 'violence', label: 'Violence' },
] as const;

function signatureLabel(preview: ExtensionInstallPreview): string {
  if (preview.signatureStatus === 'present_unverified') return 'Unverified (present)';
  if (preview.signatureStatus !== 'verified') return 'Unverified (not provided)';
  const keyId = preview.signatureKeyId ?? 'unknown key';
  const keyTrust = preview.signatureKeyTrust;
  const untrustedCustom =
    keyTrust !== undefined &&
    keyTrust.status !== 'official' &&
    keyTrust.status !== 'trusted-custom';
  return untrustedCustom
    ? `Signature valid (Ed25519, ${keyId}) · publisher key unverified`
    : `Verified (Ed25519, ${keyId})`;
}

function customKeyTrust(
  keyTrust: PublisherKeyTrustInfo | undefined,
): PublisherKeyTrustInfo | undefined {
  return keyTrust !== undefined && keyTrust.status !== 'official' ? keyTrust : undefined;
}

function PreviewKeyTrust({
  keyTrust,
  onTrustKey,
}: {
  readonly keyTrust: PublisherKeyTrustInfo | undefined;
  readonly onTrustKey?: (trust: PublisherKeyTrustInfo) => void;
}) {
  const custom = customKeyTrust(keyTrust);
  if (custom === undefined) return null;
  return <KeyTrustPrompt trust={custom} {...(onTrustKey !== undefined ? { onTrustKey } : {})} />;
}

export function InstallPreviewPanel({
  preview,
  onTrustKey,
}: {
  preview: ExtensionInstallPreview;
  onTrustKey?: (trust: PublisherKeyTrustInfo) => void;
}) {
  const enabledCapabilities = Object.entries(preview.capabilities)
    .filter(([, enabled]) => enabled)
    .map(([key]) => key);
  const matureFlags = CONTENT_FLAGS.filter((flag) => preview.contentFlags[flag.key]).map(
    (flag) => flag.label,
  );

  return (
    <ListRow tone="outline" padding="md" className="flex flex-col gap-4">
      <div>
        <p className="font-medium">{preview.providerName}</p>
        <p className="text-sm text-muted-foreground">
          {preview.providerId} · v{preview.version}
        </p>
      </div>
      <dl className="grid gap-2 text-sm sm:grid-cols-2">
        <div>
          <dt className="text-muted-foreground">Version</dt>
          <dd>{preview.version}</dd>
        </div>
        <div>
          <dt className="text-muted-foreground">Publisher</dt>
          <dd>{preview.publisher ?? 'Unknown'}</dd>
        </div>
        <div>
          <dt className="text-muted-foreground">Source</dt>
          <dd className="break-all">{preview.sourceUrl}</dd>
        </div>
        {preview.manifestUrl !== undefined ? (
          <div>
            <dt className="text-muted-foreground">Manifest URL</dt>
            <dd className="break-all">{preview.manifestUrl}</dd>
          </div>
        ) : null}
        <div>
          <dt className="text-muted-foreground">Platforms</dt>
          <dd>{preview.platforms.join(', ')}</dd>
        </div>
        <div>
          <dt className="text-muted-foreground">Languages</dt>
          <dd>{preview.languages.join(', ') || '—'}</dd>
        </div>
        <div>
          <dt className="text-muted-foreground">Capabilities</dt>
          <dd>{enabledCapabilities.join(', ') || 'None declared'}</dd>
        </div>
        {preview.capabilityLimitations.length > 0 ? (
          <div>
            <dt className="text-muted-foreground">Capability limitations</dt>
            <dd>
              <ul className="list-disc pl-5">
                {preview.capabilityLimitations.map((limitation) => (
                  <li key={limitation}>{limitation}</li>
                ))}
              </ul>
            </dd>
          </div>
        ) : null}
        <div>
          <dt className="text-muted-foreground">Permissions</dt>
          <dd>{preview.permissions.join(', ') || 'None declared'}</dd>
        </div>
        <div>
          <dt className="text-muted-foreground">Network domains</dt>
          <dd>
            {preview.domains.length === 0 ? (
              'No network access'
            ) : (
              <ul className="list-disc pl-5">
                {preview.domains.map((domain) => (
                  <li key={domain}>{domain}</li>
                ))}
              </ul>
            )}
          </dd>
        </div>
        <div>
          <dt className="text-muted-foreground">Checksum</dt>
          <dd>
            {preview.checksumStatus === 'present_unverified'
              ? 'Present (unverified)'
              : 'Not provided'}
          </dd>
        </div>
        <div>
          <dt className="text-muted-foreground">Signature</dt>
          <dd data-testid="install-signature">{signatureLabel(preview)}</dd>
        </div>
      </dl>
      <PreviewKeyTrust
        keyTrust={preview.signatureKeyTrust}
        {...(onTrustKey !== undefined ? { onTrustKey } : {})}
      />
      <div>
        <p className="mb-2 text-sm text-muted-foreground">Content flags</p>
        <ContentFlagsGrid flags={preview.contentFlags} />
      </div>
      {matureFlags.length > 0 ? (
        <Alert variant="destructive">
          <AlertTitle>Mature content</AlertTitle>
          <AlertDescription>
            This provider declares {matureFlags.join(', ')} content. Content from this provider may
            not be suitable for all readers.
          </AlertDescription>
        </Alert>
      ) : null}
      {preview.warnings.length > 0 ? (
        <Alert>
          <AlertTitle>Review warnings</AlertTitle>
          <AlertDescription>
            <ul className="list-disc pl-5">
              {preview.warnings.map((warning) => (
                <li key={warning.code}>{warning.message}</li>
              ))}
            </ul>
          </AlertDescription>
        </Alert>
      ) : null}
    </ListRow>
  );
}

export function InstallProviderDialog({
  open,
  onOpenChange,
  manifestUrl,
  onManifestUrlChange,
  session,
  isLoading,
  errorMessage,
  contentNoMatchNotice,
  onTrustKey,
  onFetchManifest,
  onConfirmInstall,
  onCancel,
}: InstallProviderDialogProps) {
  const awaitingConfirmation =
    session?.step === 'awaitingConfirmation' && session.preview !== undefined;
  const installing = session?.step === 'installing';

  return (
    <Dialog open={open} onOpenChange={onOpenChange} presentation="auto">
      <DialogContent size="lg" data-testid="install-provider-dialog">
        <DialogHeader>
          <DialogTitle>Install provider</DialogTitle>
          <DialogDescription>
            Enter a manifest URL to review capabilities, permissions, and content flags before
            installing.
          </DialogDescription>
        </DialogHeader>

        <DialogBody data-testid="install-provider-body">
          <div className="flex flex-col gap-4 py-1.5">
            <div className="flex flex-col gap-2">
              <Label htmlFor="manifest-url">Manifest URL</Label>
              <Input
                id="manifest-url"
                type="url"
                placeholder="https://example.com/provider/manifest.json"
                value={manifestUrl}
                onChange={(event) => onManifestUrlChange(event.target.value)}
                disabled={isLoading || installing}
              />
            </div>

            {errorMessage !== null ? (
              <Alert variant="destructive">
                <AlertTitle>Install failed</AlertTitle>
                <AlertDescription>{errorMessage}</AlertDescription>
              </Alert>
            ) : null}

            {awaitingConfirmation ? (
              <>
                <InstallPreviewPanel
                  preview={session.preview!}
                  {...(onTrustKey !== undefined ? { onTrustKey } : {})}
                />
                {contentNoMatchNotice}
              </>
            ) : null}
          </div>
        </DialogBody>

        <DialogFooter>
          <Button
            type="button"
            variant="ghost"
            onClick={onCancel}
            disabled={isLoading || installing}
          >
            Cancel
          </Button>
          {awaitingConfirmation ? (
            <Button type="button" onClick={onConfirmInstall} disabled={isLoading || installing}>
              Confirm install
            </Button>
          ) : (
            <Button
              type="button"
              onClick={onFetchManifest}
              disabled={isLoading || manifestUrl.trim().length === 0}
            >
              {isLoading ? 'Fetching…' : 'Review manifest'}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

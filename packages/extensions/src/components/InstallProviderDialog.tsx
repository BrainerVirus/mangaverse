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
import type { ExtensionInstallWarning } from '@app/shared';
import { formatCapabilityLimitations } from '../core/install-session.js';
import { defaultCapabilityLabel, defaultPermissionLabel } from './provider-data-labels.js';
import type {
  ExtensionInstallPreview,
  ExtensionInstallSession,
  PublisherKeyTrustInfo,
  PublisherKeyTrustStatus,
} from '../core/index.js';
import {
  ContentFlagsGrid,
  DEFAULT_CONTENT_FLAGS_GRID_LABELS,
  type ContentFlagsGridLabels,
} from './ContentFlagsGrid.js';
import {
  DEFAULT_KEY_TRUST_PROMPT_LABELS,
  KeyTrustPrompt,
  type KeyTrustPromptLabels,
} from './KeyTrustPrompt.js';
import { withLabelDefaults } from './label-defaults.js';

export interface InstallPreviewLabels {
  readonly flags: ContentFlagsGridLabels;
  readonly keyTrust: KeyTrustPromptLabels;
  readonly version: string;
  readonly publisher: string;
  readonly unknown: string;
  readonly source: string;
  readonly manifestUrl: string;
  readonly platforms: string;
  readonly languages: string;
  readonly capabilities: string;
  readonly capabilityLabel: (key: string) => string;
  readonly permissionLabel: (key: string) => string;
  readonly limitationText: (capability: string, restriction?: string) => string;
  readonly noneDeclared: string;
  readonly capabilityLimitations: string;
  readonly permissions: string;
  readonly networkDomains: string;
  readonly noNetworkAccess: string;
  readonly checksum: string;
  /** Checksum row copy keyed by the install preview's checksum status code. */
  readonly checksumStatus: (status: ExtensionInstallPreview['checksumStatus']) => string;
  readonly signature: string;
  /** Signature row copy keyed by verification status, key id and key-trust status. */
  readonly signatureText: (
    status: ExtensionInstallPreview['signatureStatus'],
    keyId: string,
    keyTrust: PublisherKeyTrustStatus | undefined,
  ) => string;
  readonly unknownKey: string;
  readonly contentFlagsTitle: string;
  readonly matureContentTitle: string;
  /** The localized mature-flag names joined for the warning sentence. */
  readonly matureContentBody: (flags: readonly string[]) => string;
  readonly reviewWarningsTitle: string;
  /** Display message for one install warning, keyed by its message key/code. */
  readonly warningText: (warning: ExtensionInstallWarning) => string;
}

function defaultChecksumStatus(status: ExtensionInstallPreview['checksumStatus']): string {
  return status === 'present_unverified' ? 'Present (unverified)' : 'Not provided';
}

function defaultSignatureText(
  status: ExtensionInstallPreview['signatureStatus'],
  keyId: string,
  keyTrust: PublisherKeyTrustStatus | undefined,
): string {
  if (status === 'present_unverified') return 'Unverified (present)';
  if (status !== 'verified') return 'Unverified (not provided)';
  const untrustedCustom =
    keyTrust !== undefined && keyTrust !== 'official' && keyTrust !== 'trusted-custom';
  return untrustedCustom
    ? `Signature valid (Ed25519, ${keyId}) · publisher key unverified`
    : `Verified (Ed25519, ${keyId})`;
}

export const DEFAULT_INSTALL_PREVIEW_LABELS: InstallPreviewLabels = {
  flags: DEFAULT_CONTENT_FLAGS_GRID_LABELS,
  keyTrust: DEFAULT_KEY_TRUST_PROMPT_LABELS,
  version: 'Version',
  publisher: 'Publisher',
  unknown: 'Unknown',
  source: 'Source',
  manifestUrl: 'Manifest URL',
  platforms: 'Platforms',
  languages: 'Languages',
  capabilities: 'Capabilities',
  capabilityLabel: defaultCapabilityLabel,
  permissionLabel: defaultPermissionLabel,
  limitationText: (capability, restriction) => `${capability}: ${restriction ?? 'not supported'}`,
  noneDeclared: 'None declared',
  capabilityLimitations: 'Capability limitations',
  permissions: 'Permissions',
  networkDomains: 'Network domains',
  noNetworkAccess: 'No network access',
  checksum: 'Checksum',
  checksumStatus: defaultChecksumStatus,
  signature: 'Signature',
  signatureText: defaultSignatureText,
  unknownKey: 'unknown key',
  contentFlagsTitle: 'Content flags',
  matureContentTitle: 'Mature content',
  matureContentBody: (flags) =>
    `This provider declares ${flags.join(', ')} content. Content from this provider may not be suitable for all readers.`,
  reviewWarningsTitle: 'Review warnings',
  warningText: (warning) => warning.message,
};

export interface InstallProviderDialogLabels {
  readonly preview: InstallPreviewLabels;
  readonly title: string;
  readonly description: string;
  readonly close: string;
  readonly manifestUrl: string;
  readonly installFailedTitle: string;
  readonly cancel: string;
  readonly confirmInstall: string;
  readonly fetching: string;
  readonly reviewManifest: string;
}

export const DEFAULT_INSTALL_PROVIDER_DIALOG_LABELS: InstallProviderDialogLabels = {
  preview: DEFAULT_INSTALL_PREVIEW_LABELS,
  title: 'Install provider',
  description:
    'Enter a manifest URL to review capabilities, permissions, and content flags before installing.',
  close: 'Close',
  manifestUrl: 'Manifest URL',
  installFailedTitle: 'Install failed',
  cancel: 'Cancel',
  confirmInstall: 'Confirm install',
  fetching: 'Fetching…',
  reviewManifest: 'Review manifest',
};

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
  /** Caller-supplied copy; each key falls back to the English default. */
  labels?: Partial<InstallProviderDialogLabels> | undefined;
}

const CONTENT_FLAGS = [
  { key: 'nsfw', label: 'nsfw' },
  { key: 'suggestive', label: 'suggestive' },
  { key: 'violence', label: 'violence' },
] as const;

function customKeyTrust(
  keyTrust: PublisherKeyTrustInfo | undefined,
): PublisherKeyTrustInfo | undefined {
  return keyTrust !== undefined && keyTrust.status !== 'official' ? keyTrust : undefined;
}

function PreviewKeyTrust({
  keyTrust,
  onTrustKey,
  labels,
}: {
  readonly keyTrust: PublisherKeyTrustInfo | undefined;
  readonly onTrustKey?: (trust: PublisherKeyTrustInfo) => void;
  readonly labels: KeyTrustPromptLabels;
}) {
  const custom = customKeyTrust(keyTrust);
  if (custom === undefined) return null;
  return (
    <KeyTrustPrompt
      trust={custom}
      {...(onTrustKey !== undefined ? { onTrustKey } : {})}
      labels={labels}
    />
  );
}

export function InstallPreviewPanel({
  preview,
  onTrustKey,
  labels,
}: {
  preview: ExtensionInstallPreview;
  onTrustKey?: (trust: PublisherKeyTrustInfo) => void;
  labels?: Partial<InstallPreviewLabels> | undefined;
}) {
  const copy = withLabelDefaults(DEFAULT_INSTALL_PREVIEW_LABELS, labels);
  const enabledCapabilities = Object.entries(preview.capabilities)
    .filter(([, enabled]) => enabled)
    .map(([key]) => copy.capabilityLabel(key));
  const limitations = formatCapabilityLimitations(preview.capabilityDetails, (key, restriction) =>
    copy.limitationText(copy.capabilityLabel(key), restriction),
  );
  // Older hosts can supply only the preformatted limitation list.
  const displayedLimitations = limitations.length ? limitations : preview.capabilityLimitations;
  const matureFlags = CONTENT_FLAGS.filter((flag) => preview.contentFlags[flag.key]).map(
    (flag) => copy.flags[flag.label],
  );
  const signatureKeyId = preview.signatureKeyId ?? copy.unknownKey;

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
          <dt className="text-muted-foreground">{copy.version}</dt>
          <dd>{preview.version}</dd>
        </div>
        <div>
          <dt className="text-muted-foreground">{copy.publisher}</dt>
          <dd>{preview.publisher ?? copy.unknown}</dd>
        </div>
        <div>
          <dt className="text-muted-foreground">{copy.source}</dt>
          <dd className="break-all">{preview.sourceUrl}</dd>
        </div>
        {preview.manifestUrl !== undefined ? (
          <div>
            <dt className="text-muted-foreground">{copy.manifestUrl}</dt>
            <dd className="break-all">{preview.manifestUrl}</dd>
          </div>
        ) : null}
        <div>
          <dt className="text-muted-foreground">{copy.platforms}</dt>
          <dd>{preview.platforms.join(', ')}</dd>
        </div>
        <div>
          <dt className="text-muted-foreground">{copy.languages}</dt>
          <dd>{preview.languages.join(', ') || '—'}</dd>
        </div>
        <div>
          <dt className="text-muted-foreground">{copy.capabilities}</dt>
          <dd>{enabledCapabilities.join(', ') || copy.noneDeclared}</dd>
        </div>
        {displayedLimitations.length > 0 ? (
          <div>
            <dt className="text-muted-foreground">{copy.capabilityLimitations}</dt>
            <dd>
              <ul className="list-disc pl-5">
                {displayedLimitations.map((limitation) => (
                  <li key={limitation}>{limitation}</li>
                ))}
              </ul>
            </dd>
          </div>
        ) : null}
        <div>
          <dt className="text-muted-foreground">{copy.permissions}</dt>
          <dd>{preview.permissions.map(copy.permissionLabel).join(', ') || copy.noneDeclared}</dd>
        </div>
        <div>
          <dt className="text-muted-foreground">{copy.networkDomains}</dt>
          <dd>
            {preview.domains.length === 0 ? (
              copy.noNetworkAccess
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
          <dt className="text-muted-foreground">{copy.checksum}</dt>
          <dd>{copy.checksumStatus(preview.checksumStatus)}</dd>
        </div>
        <div>
          <dt className="text-muted-foreground">{copy.signature}</dt>
          <dd data-testid="install-signature">
            {copy.signatureText(
              preview.signatureStatus,
              signatureKeyId,
              preview.signatureKeyTrust?.status,
            )}
          </dd>
        </div>
      </dl>
      <PreviewKeyTrust
        keyTrust={preview.signatureKeyTrust}
        {...(onTrustKey !== undefined ? { onTrustKey } : {})}
        labels={copy.keyTrust}
      />
      <div>
        <p className="mb-2 text-sm text-muted-foreground">{copy.contentFlagsTitle}</p>
        <ContentFlagsGrid flags={preview.contentFlags} labels={copy.flags} />
      </div>
      {matureFlags.length > 0 ? (
        <Alert variant="destructive">
          <AlertTitle>{copy.matureContentTitle}</AlertTitle>
          <AlertDescription>{copy.matureContentBody(matureFlags)}</AlertDescription>
        </Alert>
      ) : null}
      {preview.warnings.length > 0 ? (
        <Alert>
          <AlertTitle>{copy.reviewWarningsTitle}</AlertTitle>
          <AlertDescription>
            <ul className="list-disc pl-5">
              {preview.warnings.map((warning) => (
                <li key={warning.code}>{copy.warningText(warning)}</li>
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
  labels,
}: InstallProviderDialogProps) {
  const copy = withLabelDefaults(DEFAULT_INSTALL_PROVIDER_DIALOG_LABELS, labels);
  const awaitingConfirmation =
    session?.step === 'awaitingConfirmation' && session.preview !== undefined;
  const installing = session?.step === 'installing';

  return (
    <Dialog open={open} onOpenChange={onOpenChange} presentation="auto">
      <DialogContent size="lg" data-testid="install-provider-dialog" closeLabel={copy.close}>
        <DialogHeader>
          <DialogTitle>{copy.title}</DialogTitle>
          <DialogDescription>{copy.description}</DialogDescription>
        </DialogHeader>

        <DialogBody data-testid="install-provider-body">
          <div className="flex flex-col gap-4 py-1.5">
            <div className="flex flex-col gap-2">
              <Label htmlFor="manifest-url">{copy.manifestUrl}</Label>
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
                <AlertTitle>{copy.installFailedTitle}</AlertTitle>
                <AlertDescription>{errorMessage}</AlertDescription>
              </Alert>
            ) : null}

            {awaitingConfirmation ? (
              <>
                <InstallPreviewPanel
                  preview={session.preview!}
                  {...(onTrustKey !== undefined ? { onTrustKey } : {})}
                  labels={copy.preview}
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
            {copy.cancel}
          </Button>
          {awaitingConfirmation ? (
            <Button type="button" onClick={onConfirmInstall} disabled={isLoading || installing}>
              {copy.confirmInstall}
            </Button>
          ) : (
            <Button
              type="button"
              onClick={onFetchManifest}
              disabled={isLoading || manifestUrl.trim().length === 0}
            >
              {isLoading ? copy.fetching : copy.reviewManifest}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

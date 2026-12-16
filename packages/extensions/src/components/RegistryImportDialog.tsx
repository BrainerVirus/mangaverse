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
  Textarea,
} from '@app/design-system';
import type {
  ExtensionImportPreview,
  ExtensionListImportPreparation,
  PublisherKeyTrustInfo,
} from '../core/index.js';
import type { ExtensionInstallWarning } from '@app/shared';
import { useState } from 'react';

import {
  DEFAULT_INSTALL_PREVIEW_LABELS,
  InstallPreviewPanel,
  type InstallPreviewLabels,
} from './InstallProviderDialog.js';
import {
  DEFAULT_KEY_TRUST_PROMPT_LABELS,
  KeyTrustPrompt,
  type KeyTrustPromptLabels,
} from './KeyTrustPrompt.js';
import { withLabelDefaults } from './label-defaults.js';

export interface RegistryImportDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  jsonText: string;
  onJsonTextChange: (value: string) => void;
  url: string;
  onUrlChange: (value: string) => void;
  preview: ExtensionImportPreview | null;
  preparation: ExtensionListImportPreparation | null;
  isLoading: boolean;
  errorMessage: string | null;
  /** Explicit out-of-band key verification, separate from registry import confirmation. */
  onTrustKey?: (trust: PublisherKeyTrustInfo) => void;
  onPreviewText: () => void;
  onPreviewUrl: () => void;
  onConfirm: () => void;
  onCancel: () => void;
  /** Caller-supplied copy; each key falls back to the English default. */
  labels?: Partial<RegistryImportDialogLabels> | undefined;
}

export interface RegistryImportDialogLabels {
  readonly preview: InstallPreviewLabels;
  readonly keyTrust: KeyTrustPromptLabels;
  readonly title: string;
  readonly description: string;
  readonly close: string;
  readonly importFailedTitle: string;
  readonly fileReadFailedTitle: string;
  readonly fileReadError: string;
  readonly jsonLabel: string;
  readonly fileLabel: string;
  readonly urlLabel: string;
  readonly loading: string;
  readonly load: string;
  readonly skippedTitle: string;
  readonly registryFallbackName: string;
  readonly providerEntryCount: (count: number) => string;
  /** Signed registry entry badge keyed by publisher, key id, revision and key trust. */
  readonly signedEntry: (
    publisherId: string,
    keyId: string,
    revision: string,
    keyUnverified: boolean,
  ) => string;
  readonly unverifiedSignature: string;
  readonly unverifiedUnsigned: string;
  readonly registryOnly: string;
  readonly registryOnlyBody: string;
  readonly checkingManifests: string;
  readonly checkingManifestsBody: string;
  readonly providerInstallCount: (count: number) => string;
  readonly manifestsReadyBody: string;
  readonly registriesToSave: (names: readonly string[]) => string;
  readonly enabledAfterImport: string;
  readonly disabledAfterImport: string;
  readonly updatesFromTo: (from: string | undefined, to: string | undefined) => string;
  readonly cancel: string;
  readonly checking: string;
  readonly previewButton: string;
  readonly importRegistry: string;
  readonly importExtensions: string;
  /** Display message for one import warning, keyed by its message key/code. */
  readonly warningText: (warning: ExtensionInstallWarning) => string;
}

export const DEFAULT_REGISTRY_IMPORT_DIALOG_LABELS: RegistryImportDialogLabels = {
  preview: DEFAULT_INSTALL_PREVIEW_LABELS,
  keyTrust: DEFAULT_KEY_TRUST_PROMPT_LABELS,
  title: 'Import registry or extensions',
  description:
    'Paste a registry document, an exported extension list, a JSON file, or a URL. Everything is previewed before anything is saved, and no provider code runs on import.',
  close: 'Close',
  importFailedTitle: 'Import failed',
  fileReadFailedTitle: 'Could not read file',
  fileReadError: 'The selected file could not be read as text.',
  jsonLabel: 'Registry or extension JSON',
  fileLabel: 'JSON file',
  urlLabel: 'Document URL',
  loading: 'Loading…',
  load: 'Load',
  skippedTitle: 'Skipped or review',
  registryFallbackName: 'Registry',
  providerEntryCount: (count) => (count === 1 ? '1 provider entry' : `${count} provider entries`),
  signedEntry: (publisherId, keyId, revision, keyUnverified) =>
    `Signed · ${publisherId} · key ${keyId} · rev ${revision}${
      keyUnverified ? ' · key unverified' : ''
    }`,
  unverifiedSignature: 'Unverified (signature not verified)',
  unverifiedUnsigned: 'Unverified (unsigned)',
  registryOnly: 'Registry only',
  registryOnlyBody:
    "Saving stores this registry's name and URL. It adds no provider entries and installs no provider code.",
  checkingManifests: 'Checking provider manifests…',
  checkingManifestsBody: 'Fetching and validating each manifest before anything is saved.',
  providerInstallCount: (count) =>
    count === 1 ? '1 provider to install' : `${count} providers to install`,
  manifestsReadyBody:
    'Manifests were fetched and validated. Nothing is installed until you confirm.',
  registriesToSave: (names) => `Registries to save: ${names.join(', ')}`,
  enabledAfterImport: 'Enabled after import',
  disabledAfterImport: 'Disabled after import',
  updatesFromTo: (from, to) => `Updates ${from} → ${to}`,
  cancel: 'Cancel',
  checking: 'Checking…',
  previewButton: 'Preview',
  importRegistry: 'Import registry',
  importExtensions: 'Import extensions',
  warningText: (warning) => warning.message,
};

function WarningList({
  warnings,
  title,
  warningText,
}: {
  warnings: readonly ExtensionInstallWarning[];
  title: string;
  warningText: (warning: ExtensionInstallWarning) => string;
}) {
  if (warnings.length === 0) return null;
  return (
    <Alert>
      <AlertTitle>{title}</AlertTitle>
      <AlertDescription>
        <ul className="list-disc pl-5">
          {warnings.map((warning) => (
            <li key={`${warning.code}-${warning.message}`}>{warningText(warning)}</li>
          ))}
        </ul>
      </AlertDescription>
    </Alert>
  );
}

function uniqueKeyTrusts(
  entries: ExtensionImportPreview['entries'],
): readonly PublisherKeyTrustInfo[] {
  const byKey = new Map<string, PublisherKeyTrustInfo>();
  for (const entry of entries) {
    const trust = entry.verification?.keyTrust;
    if (trust === undefined) continue;
    byKey.set(`${trust.publisherId}/${trust.keyId}/${trust.fingerprint}`, trust);
  }
  return [...byKey.values()];
}

function RegistryPreview({
  preview,
  onTrustKey,
  isLoading,
  labels,
}: {
  preview: ExtensionImportPreview;
  onTrustKey?: (trust: PublisherKeyTrustInfo) => void;
  isLoading: boolean;
  labels: RegistryImportDialogLabels;
}) {
  const registry = preview.registries[0];
  const keyTrusts = uniqueKeyTrusts(preview.entries);
  return (
    <ListRow
      tone="outline"
      padding="md"
      className="flex flex-col gap-3"
      data-testid="registry-import-preview"
    >
      <div>
        <p className="font-medium">{registry?.name ?? labels.registryFallbackName}</p>
        <p className="break-all text-sm text-muted-foreground">{registry?.registryUrl}</p>
      </div>
      <p className="text-sm text-muted-foreground">
        {labels.providerEntryCount(preview.entries.length)}
      </p>
      {preview.entries.length > 0 ? (
        <ul className="flex flex-col gap-2 text-sm">
          {preview.entries.map((entry) => (
            <li key={entry.manifestUrl} className="flex flex-col gap-1">
              <span className="font-medium">{entry.name}</span>
              <span className="break-all text-muted-foreground">{entry.manifestUrl}</span>
              {entry.verification !== undefined ? (
                <Badge
                  variant={
                    entry.verification.keyTrust?.status === 'trusted-custom' ||
                    entry.verification.keyTrust?.status === 'official' ||
                    entry.verification.keyTrust === undefined
                      ? 'secondary'
                      : 'outline'
                  }
                  data-testid="registry-entry-verified"
                >
                  {labels.signedEntry(
                    entry.verification.publisherId,
                    entry.verification.keyId,
                    String(entry.verification.revision),
                    entry.verification.keyTrust !== undefined &&
                      entry.verification.keyTrust.status !== 'official' &&
                      entry.verification.keyTrust.status !== 'trusted-custom',
                  )}
                </Badge>
              ) : entry.descriptor !== undefined ? (
                <Badge variant="outline" data-testid="registry-entry-unverified">
                  {labels.unverifiedSignature}
                </Badge>
              ) : (
                <Badge variant="outline" data-testid="registry-entry-unverified">
                  {labels.unverifiedUnsigned}
                </Badge>
              )}
            </li>
          ))}
        </ul>
      ) : null}
      {keyTrusts.map((trust) => (
        <KeyTrustPrompt
          key={`${trust.publisherId}/${trust.keyId}/${trust.fingerprint}`}
          trust={trust}
          {...(onTrustKey !== undefined ? { onTrustKey } : {})}
          isBusy={isLoading}
          labels={labels.keyTrust}
        />
      ))}
      <WarningList
        title={labels.skippedTitle}
        warnings={preview.warnings}
        warningText={labels.warningText}
      />
      <div className="flex flex-wrap gap-2">
        <Badge variant="secondary">{labels.registryOnly}</Badge>
        <span className="text-sm text-muted-foreground">{labels.registryOnlyBody}</span>
      </div>
    </ListRow>
  );
}

function ExtensionListPreview({
  preview,
  preparation,
  labels,
}: {
  preview: ExtensionImportPreview;
  preparation: ExtensionListImportPreparation | null;
  labels: RegistryImportDialogLabels;
}) {
  const sessions = preparation?.sessions ?? [];
  const warnings = [
    ...preview.warnings,
    ...(preparation?.warnings.filter(
      (warning) => !preview.warnings.some((existing) => existing.message === warning.message),
    ) ?? []),
  ];

  return (
    <ListRow
      tone="outline"
      padding="md"
      className="flex flex-col gap-4"
      data-testid="extension-list-import-preview"
    >
      <div>
        <p className="font-medium">
          {preparation === null
            ? labels.checkingManifests
            : labels.providerInstallCount(sessions.length)}
        </p>
        <p className="text-sm text-muted-foreground">
          {preparation === null ? labels.checkingManifestsBody : labels.manifestsReadyBody}
        </p>
      </div>
      {preview.registries.length > 0 ? (
        <p className="text-sm text-muted-foreground">
          {labels.registriesToSave(preview.registries.map((registry) => registry.name))}
        </p>
      ) : null}
      {sessions.length > 0 ? (
        <ul className="flex flex-col gap-3">
          {sessions.map(({ entry, session }) => (
            <li key={entry.manifestUrl ?? entry.name} className="flex flex-col gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <Badge variant={entry.enabled ? 'default' : 'outline'}>
                  {entry.enabled ? labels.enabledAfterImport : labels.disabledAfterImport}
                </Badge>
                {entry.installedVersion !== undefined &&
                entry.installedVersion !== session.manifest?.version ? (
                  <span className="text-sm text-muted-foreground">
                    {labels.updatesFromTo(entry.installedVersion, session.manifest?.version)}
                  </span>
                ) : null}
              </div>
              {session.preview !== undefined ? (
                <InstallPreviewPanel preview={session.preview} labels={labels.preview} />
              ) : (
                <span className="font-medium">{entry.name}</span>
              )}
            </li>
          ))}
        </ul>
      ) : null}
      <WarningList
        title={labels.skippedTitle}
        warnings={warnings}
        warningText={labels.warningText}
      />
    </ListRow>
  );
}

function ImportFooter({
  preview,
  preparation,
  isLoading,
  jsonText,
  onPreviewText,
  onConfirm,
  onCancel,
  labels,
}: {
  preview: ExtensionImportPreview | null;
  preparation: ExtensionListImportPreparation | null;
  isLoading: boolean;
  jsonText: string;
  onPreviewText: () => void;
  onConfirm: () => void;
  onCancel: () => void;
  labels: RegistryImportDialogLabels;
}) {
  const isExtensionList = preview?.kind === 'extension-list';
  const confirmDisabled =
    isLoading || (isExtensionList && (preparation === null || preparation.sessions.length === 0));
  const confirmLabel =
    preview?.kind === 'registry' ? labels.importRegistry : labels.importExtensions;

  return (
    <DialogFooter>
      <Button type="button" variant="ghost" onClick={onCancel}>
        {labels.cancel}
      </Button>
      {preview !== null ? (
        <Button type="button" onClick={onConfirm} disabled={confirmDisabled}>
          {isLoading && isExtensionList ? labels.checking : confirmLabel}
        </Button>
      ) : (
        <Button
          type="button"
          onClick={onPreviewText}
          disabled={isLoading || jsonText.trim().length === 0}
        >
          {isLoading ? labels.checking : labels.previewButton}
        </Button>
      )}
    </DialogFooter>
  );
}

export function RegistryImportDialog({
  open,
  onOpenChange,
  jsonText,
  onJsonTextChange,
  url,
  onUrlChange,
  preview,
  preparation,
  isLoading,
  errorMessage,
  onTrustKey,
  onPreviewText,
  onPreviewUrl,
  onConfirm,
  onCancel,
  labels,
}: RegistryImportDialogProps) {
  const copy = withLabelDefaults(DEFAULT_REGISTRY_IMPORT_DIALOG_LABELS, labels);
  const [fileError, setFileError] = useState<string | null>(null);

  return (
    <Dialog open={open} onOpenChange={onOpenChange} presentation="auto">
      <DialogContent size="lg" data-testid="registry-import-dialog" closeLabel={copy.close}>
        <DialogHeader>
          <DialogTitle>{copy.title}</DialogTitle>
          <DialogDescription>{copy.description}</DialogDescription>
        </DialogHeader>

        <DialogBody data-testid="registry-import-body">
          <div className="flex flex-col gap-4 py-1.5">
            {errorMessage !== null ? (
              <Alert variant="destructive">
                <AlertTitle>{copy.importFailedTitle}</AlertTitle>
                <AlertDescription>{errorMessage}</AlertDescription>
              </Alert>
            ) : null}
            {fileError !== null ? (
              <Alert variant="destructive">
                <AlertTitle>{copy.fileReadFailedTitle}</AlertTitle>
                <AlertDescription>{fileError}</AlertDescription>
              </Alert>
            ) : null}

            <div className="grid gap-2">
              <Label htmlFor="registry-json">{copy.jsonLabel}</Label>
              <Textarea
                id="registry-json"
                value={jsonText}
                onChange={(event) => onJsonTextChange(event.target.value)}
                variant="mono"
                placeholder={
                  '{"name":"My registry","registryUrl":"https://example.com/index.json","entries":[]}'
                }
              />
            </div>

            <div className="grid gap-2">
              <Label htmlFor="registry-file">{copy.fileLabel}</Label>
              <Input
                id="registry-file"
                type="file"
                accept=".json,application/json"
                onChange={(event) => {
                  const file = event.target.files?.[0];
                  if (file === undefined) return;
                  setFileError(null);
                  void file
                    .text()
                    .then(onJsonTextChange)
                    .catch(() => setFileError(copy.fileReadError));
                }}
              />
            </div>

            <div className="grid gap-2">
              <Label htmlFor="registry-url">{copy.urlLabel}</Label>
              <div className="flex flex-wrap gap-2">
                <Input
                  id="registry-url"
                  type="url"
                  className="min-w-48 flex-1"
                  placeholder="https://example.com/registry.json"
                  value={url}
                  onChange={(event) => onUrlChange(event.target.value)}
                  disabled={isLoading}
                />
                <Button
                  type="button"
                  variant="outline"
                  onClick={onPreviewUrl}
                  disabled={isLoading || url.trim().length === 0}
                >
                  {isLoading ? copy.loading : copy.load}
                </Button>
              </div>
            </div>

            {preview?.kind === 'registry' ? (
              <RegistryPreview
                preview={preview}
                {...(onTrustKey !== undefined ? { onTrustKey } : {})}
                isLoading={isLoading}
                labels={copy}
              />
            ) : null}
            {preview?.kind === 'extension-list' ? (
              <ExtensionListPreview preview={preview} preparation={preparation} labels={copy} />
            ) : null}
          </div>
        </DialogBody>

        <ImportFooter
          preview={preview}
          preparation={preparation}
          isLoading={isLoading}
          jsonText={jsonText}
          onPreviewText={onPreviewText}
          onConfirm={onConfirm}
          onCancel={onCancel}
          labels={copy}
        />
      </DialogContent>
    </Dialog>
  );
}

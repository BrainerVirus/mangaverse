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

import { InstallPreviewPanel } from './InstallProviderDialog.js';
import { KeyTrustPrompt } from './KeyTrustPrompt.js';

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
}

function WarningList({ warnings }: { warnings: readonly ExtensionInstallWarning[] }) {
  if (warnings.length === 0) return null;
  return (
    <Alert>
      <AlertTitle>Skipped or review</AlertTitle>
      <AlertDescription>
        <ul className="list-disc pl-5">
          {warnings.map((warning) => (
            <li key={`${warning.code}-${warning.message}`}>{warning.message}</li>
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
}: {
  preview: ExtensionImportPreview;
  onTrustKey?: (trust: PublisherKeyTrustInfo) => void;
  isLoading: boolean;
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
        <p className="font-medium">{registry?.name ?? 'Registry'}</p>
        <p className="break-all text-sm text-muted-foreground">{registry?.registryUrl}</p>
      </div>
      <p className="text-sm text-muted-foreground">
        {preview.entries.length === 1
          ? '1 provider entry'
          : `${preview.entries.length} provider entries`}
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
                  Signed · {entry.verification.publisherId} · key {entry.verification.keyId} · rev{' '}
                  {entry.verification.revision}
                  {entry.verification.keyTrust !== undefined &&
                  entry.verification.keyTrust.status !== 'official' &&
                  entry.verification.keyTrust.status !== 'trusted-custom'
                    ? ' · key unverified'
                    : ''}
                </Badge>
              ) : entry.descriptor !== undefined ? (
                <Badge variant="outline" data-testid="registry-entry-unverified">
                  Unverified (signature not verified)
                </Badge>
              ) : (
                <Badge variant="outline" data-testid="registry-entry-unverified">
                  Unverified (unsigned)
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
        />
      ))}
      <WarningList warnings={preview.warnings} />
      <div className="flex flex-wrap gap-2">
        <Badge variant="secondary">Registry only</Badge>
        <span className="text-sm text-muted-foreground">
          Saving stores this registry&apos;s name and URL. It adds no provider entries and installs
          no provider code.
        </span>
      </div>
    </ListRow>
  );
}

function ExtensionListPreview({
  preview,
  preparation,
}: {
  preview: ExtensionImportPreview;
  preparation: ExtensionListImportPreparation | null;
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
            ? 'Checking provider manifests…'
            : sessions.length === 1
              ? '1 provider to install'
              : `${sessions.length} providers to install`}
        </p>
        <p className="text-sm text-muted-foreground">
          {preparation === null
            ? 'Fetching and validating each manifest before anything is saved.'
            : 'Manifests were fetched and validated. Nothing is installed until you confirm.'}
        </p>
      </div>
      {preview.registries.length > 0 ? (
        <p className="text-sm text-muted-foreground">
          Registries to save: {preview.registries.map((registry) => registry.name).join(', ')}
        </p>
      ) : null}
      {sessions.length > 0 ? (
        <ul className="flex flex-col gap-3">
          {sessions.map(({ entry, session }) => (
            <li key={entry.manifestUrl ?? entry.name} className="flex flex-col gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <Badge variant={entry.enabled ? 'default' : 'outline'}>
                  {entry.enabled ? 'Enabled after import' : 'Disabled after import'}
                </Badge>
                {entry.installedVersion !== undefined &&
                entry.installedVersion !== session.manifest?.version ? (
                  <span className="text-sm text-muted-foreground">
                    Updates {entry.installedVersion} → {session.manifest?.version}
                  </span>
                ) : null}
              </div>
              {session.preview !== undefined ? (
                <InstallPreviewPanel preview={session.preview} />
              ) : (
                <span className="font-medium">{entry.name}</span>
              )}
            </li>
          ))}
        </ul>
      ) : null}
      <WarningList warnings={warnings} />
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
}: {
  preview: ExtensionImportPreview | null;
  preparation: ExtensionListImportPreparation | null;
  isLoading: boolean;
  jsonText: string;
  onPreviewText: () => void;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const isExtensionList = preview?.kind === 'extension-list';
  const confirmDisabled =
    isLoading || (isExtensionList && (preparation === null || preparation.sessions.length === 0));
  const confirmLabel = preview?.kind === 'registry' ? 'Import registry' : 'Import extensions';

  return (
    <DialogFooter>
      <Button type="button" variant="ghost" onClick={onCancel}>
        Cancel
      </Button>
      {preview !== null ? (
        <Button type="button" onClick={onConfirm} disabled={confirmDisabled}>
          {isLoading && isExtensionList ? 'Checking…' : confirmLabel}
        </Button>
      ) : (
        <Button
          type="button"
          onClick={onPreviewText}
          disabled={isLoading || jsonText.trim().length === 0}
        >
          {isLoading ? 'Checking…' : 'Preview'}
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
}: RegistryImportDialogProps) {
  const [fileError, setFileError] = useState<string | null>(null);

  return (
    <Dialog open={open} onOpenChange={onOpenChange} presentation="auto">
      <DialogContent size="lg" data-testid="registry-import-dialog">
        <DialogHeader>
          <DialogTitle>Import registry or extensions</DialogTitle>
          <DialogDescription>
            Paste a registry document, an exported extension list, a JSON file, or a URL. Everything
            is previewed before anything is saved, and no provider code runs on import.
          </DialogDescription>
        </DialogHeader>

        <DialogBody data-testid="registry-import-body">
          <div className="flex flex-col gap-4 py-1.5">
            {errorMessage !== null ? (
              <Alert variant="destructive">
                <AlertTitle>Import failed</AlertTitle>
                <AlertDescription>{errorMessage}</AlertDescription>
              </Alert>
            ) : null}
            {fileError !== null ? (
              <Alert variant="destructive">
                <AlertTitle>Could not read file</AlertTitle>
                <AlertDescription>{fileError}</AlertDescription>
              </Alert>
            ) : null}

            <div className="grid gap-2">
              <Label htmlFor="registry-json">Registry or extension JSON</Label>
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
              <Label htmlFor="registry-file">JSON file</Label>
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
                    .catch(() => setFileError('The selected file could not be read as text.'));
                }}
              />
            </div>

            <div className="grid gap-2">
              <Label htmlFor="registry-url">Document URL</Label>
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
                  {isLoading ? 'Loading…' : 'Load'}
                </Button>
              </div>
            </div>

            {preview?.kind === 'registry' ? (
              <RegistryPreview
                preview={preview}
                {...(onTrustKey !== undefined ? { onTrustKey } : {})}
                isLoading={isLoading}
              />
            ) : null}
            {preview?.kind === 'extension-list' ? (
              <ExtensionListPreview preview={preview} preparation={preparation} />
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
        />
      </DialogContent>
    </Dialog>
  );
}

// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import type { ProviderContentFlags, ProviderManifest } from '@app/shared';
import type {
  ExtensionInstallPreview,
  ExtensionInstallSession,
  PublisherKeyTrustInfo,
} from '../../core/index.js';

import { InstallProviderDialog } from '../InstallProviderDialog.js';

const CUSTOM_FIRST_USE_KEY_TRUST: PublisherKeyTrustInfo = {
  publisherId: 'custom-publisher',
  keyId: 'custom-key-1',
  algorithm: 'Ed25519',
  publicKey: 'wxLvJ04ZMRNK568aFOSu2Py7lrzWr3sCO_-0smj1U9k',
  fingerprint: 'dBGrIDHriRriGJrsBWMU8WZCq_r46XoR5wWRt3sBxeo',
  displayFingerprint: 'dBGr IDHr iRri GJrs BWMU 8Q',
  status: 'first-use',
  trusted: false,
  firstSeenAt: '2026-06-01T00:00:00.000Z',
  record: {
    keyId: 'custom-key-1',
    publisherId: 'custom-publisher',
    algorithm: 'Ed25519',
    publicKey: 'wxLvJ04ZMRNK568aFOSu2Py7lrzWr3sCO_-0smj1U9k',
    status: 'active',
  },
};

function preview(
  contentFlags: ProviderManifest['contentFlags'],
  domains: readonly string[] = ['api.audit.example', '*.audit.example'],
): ExtensionInstallPreview {
  return {
    providerName: 'Audit Provider',
    providerId: 'audit-provider',
    version: '1.0.0',
    publisher: 'Audit Studio',
    sourceUrl: 'https://example.com/provider',
    manifestUrl: 'https://example.com/manifest.json',
    domains,
    platforms: ['web'],
    capabilities: { 'discovery.search': true },
    capabilityLimitations: [],
    permissions: ['network.http'],
    languages: ['en'],
    contentFlags,
    checksumStatus: 'absent',
    signatureStatus: 'absent',
    warnings: [],
  };
}

function session(value: ExtensionInstallPreview): ExtensionInstallSession {
  return { step: 'awaitingConfirmation', preview: value, warnings: [] };
}

function renderDialog(value: ExtensionInstallPreview) {
  return render(
    <InstallProviderDialog
      open
      onOpenChange={vi.fn<(open: boolean) => void>()}
      manifestUrl="https://example.com/manifest.json"
      onManifestUrlChange={vi.fn<(value: string) => void>()}
      session={session(value)}
      isLoading={false}
      errorMessage={null}
      onFetchManifest={vi.fn<() => void>()}
      onConfirmInstall={vi.fn<() => void>()}
      onCancel={vi.fn<() => void>()}
    />,
  );
}

describe('InstallProviderDialog content no-match notice', () => {
  it('renders the typed no-match notice beside the review without blocking confirm', () => {
    const onConfirmInstall = vi.fn<() => void>();
    render(
      <InstallProviderDialog
        open
        onOpenChange={vi.fn<(open: boolean) => void>()}
        manifestUrl="https://example.com/manifest.json"
        onManifestUrlChange={vi.fn<(value: string) => void>()}
        session={session(preview({ nsfw: false, suggestive: false, violence: false }))}
        isLoading={false}
        errorMessage={null}
        contentNoMatchNotice={<div data-testid="install-no-match">en, ja</div>}
        onFetchManifest={vi.fn<() => void>()}
        onConfirmInstall={onConfirmInstall}
        onCancel={vi.fn<() => void>()}
      />,
    );
    expect(screen.getByTestId('install-no-match')).toHaveTextContent('en, ja');
    screen.getByRole('button', { name: 'Confirm install' }).click();
    expect(onConfirmInstall).toHaveBeenCalledOnce();
  });
});

describe('InstallProviderDialog consent metadata', () => {
  it('shows the publisher, every declared flag, and a mature warning when all flags are true', () => {
    renderDialog(preview({ nsfw: true, suggestive: true, violence: true }));

    expect(screen.getByText('Audit Studio')).toBeInTheDocument();
    expect(screen.getByText('Version')).toBeInTheDocument();
    expect(screen.getByText('https://example.com/provider')).toBeInTheDocument();
    // The dialog's own field label plus the preview fact.
    expect(screen.getAllByText('Manifest URL')).toHaveLength(2);
    expect(screen.getByText('https://example.com/manifest.json')).toBeInTheDocument();
    expect(screen.getByText('Checksum')).toBeInTheDocument();
    expect(screen.getAllByText('Not provided')).toHaveLength(1);
    expect(screen.getByTestId('install-signature')).toHaveTextContent('Unverified (not provided)');
    expect(screen.getByText('Permissions')).toBeInTheDocument();
    expect(screen.getByText('Capabilities')).toBeInTheDocument();
    expect(screen.getByText('Languages')).toBeInTheDocument();
    expect(screen.getByText('Content flags')).toBeInTheDocument();
    expect(screen.getByText('NSFW')).toBeInTheDocument();
    expect(screen.getByText('Suggestive')).toBeInTheDocument();
    expect(screen.getByText('Violence')).toBeInTheDocument();
    expect(screen.getAllByText('Yes')).toHaveLength(3);
    expect(screen.queryByText('No')).not.toBeInTheDocument();
    expect(screen.getByText('Mature content')).toBeInTheDocument();
    expect(screen.getByText(/NSFW, Suggestive, Violence content/)).toBeInTheDocument();
  });

  it('shows all flags as false without a mature warning for a clean manifest', () => {
    renderDialog(preview({ nsfw: false, suggestive: false, violence: false }));

    expect(screen.getByText('Audit Studio')).toBeInTheDocument();
    expect(screen.getAllByText('No')).toHaveLength(3);
    expect(screen.queryByText('Yes')).not.toBeInTheDocument();
    expect(screen.queryByText('Mature content')).not.toBeInTheDocument();
  });

  it('renders a consent row for every ProviderContentFlags key', () => {
    // Annotated with the full interface: a new flag key breaks this line at typecheck,
    // then the count assertion fails until the consent preview renders it.
    const allFlagsTrue: ProviderContentFlags = { nsfw: true, suggestive: true, violence: true };
    renderDialog(preview(allFlagsTrue));

    expect(screen.getAllByText('Yes')).toHaveLength(Object.keys(allFlagsTrue).length);
  });

  it('lists every declared network domain before install', () => {
    renderDialog(preview({ nsfw: false, suggestive: false, violence: false }));

    expect(screen.getByText('Network domains')).toBeInTheDocument();
    expect(screen.getByText('api.audit.example')).toBeInTheDocument();
    expect(screen.getByText('*.audit.example')).toBeInTheDocument();
  });

  it('says No network access when the manifest declares no domains', () => {
    renderDialog(preview({ nsfw: false, suggestive: false, violence: false }, []));

    expect(screen.getByText('No network access')).toBeInTheDocument();
  });

  it('shows verified Ed25519 publisher proof when a signed descriptor was verified', () => {
    const value = {
      ...preview({ nsfw: false, suggestive: false, violence: false }),
      signatureStatus: 'verified' as const,
      signaturePublisher: 'mangaverse',
      signatureKeyId: 'mangaverse-slice13-reference',
      signatureRevision: 1,
    };
    renderDialog(value);
    expect(screen.getByTestId('install-signature')).toHaveTextContent(
      'Verified (Ed25519, mangaverse-slice13-reference)',
    );
    expect(screen.queryByTestId('key-trust-prompt')).not.toBeInTheDocument();
  });

  it('shows a custom untrusted key fingerprint and keeps trust separate from install', () => {
    const onTrustKey = vi.fn<(trust: PublisherKeyTrustInfo) => void>();
    const onConfirmInstall = vi.fn<() => void>();
    const custom = {
      ...preview({ nsfw: false, suggestive: false, violence: false }),
      signatureStatus: 'verified' as const,
      signaturePublisher: 'custom-publisher',
      signatureKeyId: 'custom-key-1',
      signatureRevision: 1,
      signatureKeyTrust: CUSTOM_FIRST_USE_KEY_TRUST,
    };
    render(
      <InstallProviderDialog
        open
        onOpenChange={vi.fn<(open: boolean) => void>()}
        manifestUrl="https://example.com/manifest.json"
        onManifestUrlChange={vi.fn<(value: string) => void>()}
        session={session(custom)}
        isLoading={false}
        errorMessage={null}
        onTrustKey={onTrustKey}
        onFetchManifest={vi.fn<() => void>()}
        onConfirmInstall={onConfirmInstall}
        onCancel={vi.fn<() => void>()}
      />,
    );
    expect(screen.getByTestId('install-signature')).toHaveTextContent('publisher key unverified');
    expect(screen.getByTestId('key-trust-fingerprint')).toHaveTextContent(
      'dBGr IDHr iRri GJrs BWMU 8Q',
    );
    screen.getByRole('button', { name: 'Trust this key' }).click();
    expect(onTrustKey).toHaveBeenCalledExactlyOnceWith(CUSTOM_FIRST_USE_KEY_TRUST);
    expect(onConfirmInstall).not.toHaveBeenCalled();
  });
});

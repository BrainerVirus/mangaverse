// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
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
  it('Given no catalog, When reviewing a manifest, Then consent details use English labels', () => {
    renderDialog({
      ...preview({ nsfw: false, suggestive: false, violence: false }),
      capabilityDetails: [
        { key: 'discovery.latest', supported: false, knownRestrictions: ['Publisher note'] },
      ],
      capabilityLimitations: [
        'discovery.latest: not supported',
        'discovery.latest: Publisher note',
      ],
    });
    const dialog = within(screen.getByTestId('install-provider-dialog'));
    expect(dialog.getByText('Search')).toBeVisible();
    expect(dialog.getByText('HTTP network')).toBeVisible();
    expect(dialog.getByText('Latest updates: not supported')).toBeVisible();
    expect(dialog.getByText('Latest updates: Publisher note')).toBeVisible();
  });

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

describe('InstallProviderDialog review states', () => {
  it('Given an unverified signature and minimal metadata, Then the review labels every empty or unverified field', () => {
    renderDialog({
      providerName: 'Audit Provider',
      providerId: 'audit-provider',
      version: '1.0.0',
      sourceUrl: 'https://example.com/provider',
      domains: [],
      platforms: [],
      capabilities: {},
      capabilityLimitations: ['Pagination is not supported.'],
      permissions: [],
      languages: [],
      contentFlags: { nsfw: false, suggestive: false, violence: false },
      checksumStatus: 'present_unverified',
      signatureStatus: 'present_unverified',
      warnings: [
        {
          code: 'extensions.core.review.source',
          message: 'Review this source before installing.',
          severity: 'warning',
        },
      ],
    });

    const dialog = screen.getByTestId('install-provider-dialog');
    expect(within(dialog).getByText('Unknown')).toBeInTheDocument();
    expect(within(dialog).getByText('—')).toBeInTheDocument();
    expect(within(dialog).getAllByText('None declared')).toHaveLength(2);
    expect(within(dialog).getByText('Pagination is not supported.')).toBeInTheDocument();
    expect(within(dialog).getByText('Present (unverified)')).toBeInTheDocument();
    expect(screen.getByTestId('install-signature')).toHaveTextContent('Unverified (present)');
    expect(within(dialog).getByText('Review warnings')).toBeInTheDocument();
    expect(within(dialog).getByText('Review this source before installing.')).toBeInTheDocument();
    expect(within(dialog).getAllByText('Manifest URL')).toHaveLength(1);
  });

  it('Given a verified signature without a key id, Then the signature names an unknown key', () => {
    renderDialog({
      ...preview({ nsfw: false, suggestive: false, violence: false }),
      signatureStatus: 'verified',
      signaturePublisher: 'mangaverse',
      signatureRevision: 1,
    });

    expect(screen.getByTestId('install-signature')).toHaveTextContent(
      'Verified (Ed25519, unknown key)',
    );
  });

  it('Given custom key trust without a trust handler, Then the prompt is informational only', () => {
    const onConfirmInstall = vi.fn<() => void>();
    render(
      <InstallProviderDialog
        open
        onOpenChange={vi.fn<(open: boolean) => void>()}
        manifestUrl="https://example.com/manifest.json"
        onManifestUrlChange={vi.fn<(value: string) => void>()}
        session={session({
          ...preview({ nsfw: false, suggestive: false, violence: false }),
          signatureStatus: 'verified',
          signatureKeyId: 'custom-key-1',
          signatureKeyTrust: CUSTOM_FIRST_USE_KEY_TRUST,
        })}
        isLoading={false}
        errorMessage={null}
        onFetchManifest={vi.fn<() => void>()}
        onConfirmInstall={onConfirmInstall}
        onCancel={vi.fn<() => void>()}
      />,
    );

    expect(screen.getByTestId('key-trust-prompt')).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Trust this key' })).not.toBeInTheDocument();
    screen.getByRole('button', { name: 'Confirm install' }).click();
    expect(onConfirmInstall).toHaveBeenCalledOnce();
  });
});

describe('InstallProviderDialog manifest fetch flow', () => {
  const baseProps = {
    open: true,
    onOpenChange: vi.fn<(open: boolean) => void>(),
    onManifestUrlChange: vi.fn<(value: string) => void>(),
    session: null,
    errorMessage: null as string | null,
  };

  it('Given an empty URL, Then Review manifest stays disabled and typing reports the change', async () => {
    const user = userEvent.setup();
    const onFetchManifest = vi.fn<() => void>();
    const onCancel = vi.fn<() => void>();
    const onManifestUrlChange = vi.fn<(value: string) => void>();
    render(
      <InstallProviderDialog
        {...baseProps}
        manifestUrl="   "
        onManifestUrlChange={onManifestUrlChange}
        onFetchManifest={onFetchManifest}
        onConfirmInstall={vi.fn<() => void>()}
        onCancel={onCancel}
        isLoading={false}
      />,
    );

    expect(screen.getByRole('button', { name: 'Review manifest' })).toBeDisabled();
    await user.type(screen.getByLabelText('Manifest URL'), 'x');
    expect(onManifestUrlChange).toHaveBeenCalledWith('x');
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(onFetchManifest).not.toHaveBeenCalled();
  });

  it('Given a manifest URL and no session, Then Review manifest requests the fetch', async () => {
    const user = userEvent.setup();
    const onFetchManifest = vi.fn<() => void>();
    render(
      <InstallProviderDialog
        {...baseProps}
        manifestUrl="https://example.com/manifest.json"
        onFetchManifest={onFetchManifest}
        onConfirmInstall={vi.fn<() => void>()}
        onCancel={vi.fn<() => void>()}
        isLoading={false}
      />,
    );

    await user.click(screen.getByRole('button', { name: 'Review manifest' }));
    expect(onFetchManifest).toHaveBeenCalledTimes(1);
  });

  it('Given a failed fetch, Then the error is shown while loading locks the input and buttons', async () => {
    const { rerender } = render(
      <InstallProviderDialog
        {...baseProps}
        manifestUrl="https://example.com/manifest.json"
        onFetchManifest={vi.fn<() => void>()}
        onConfirmInstall={vi.fn<() => void>()}
        onCancel={vi.fn<() => void>()}
        isLoading={false}
        errorMessage="Manifest URL is invalid."
      />,
    );

    expect(screen.getByText('Install failed')).toBeInTheDocument();
    expect(screen.getByText('Manifest URL is invalid.')).toBeInTheDocument();

    rerender(
      <InstallProviderDialog
        {...baseProps}
        manifestUrl="https://example.com/manifest.json"
        onFetchManifest={vi.fn<() => void>()}
        onConfirmInstall={vi.fn<() => void>()}
        onCancel={vi.fn<() => void>()}
        isLoading
        errorMessage={null}
      />,
    );

    expect(screen.getByLabelText('Manifest URL')).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Fetching…' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeDisabled();
  });

  it('Given an installing session, Then the input and Cancel stay locked', () => {
    render(
      <InstallProviderDialog
        {...baseProps}
        session={{ step: 'installing', warnings: [] }}
        manifestUrl="https://example.com/manifest.json"
        onFetchManifest={vi.fn<() => void>()}
        onConfirmInstall={vi.fn<() => void>()}
        onCancel={vi.fn<() => void>()}
        isLoading={false}
      />,
    );

    expect(screen.getByLabelText('Manifest URL')).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeDisabled();
  });
});

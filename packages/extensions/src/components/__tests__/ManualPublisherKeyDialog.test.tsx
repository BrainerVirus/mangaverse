/**
 * @vitest-environment jsdom
 */
import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { AppError } from '@app/shared';
import type { ManualPublisherKeyPreview, PublisherKeyTrustInfo } from '../../core/index.js';

import { ManualPublisherKeyDialog } from '../ManualPublisherKeyDialog.js';

const PUBLIC_KEY = 'wxLvJ04ZMRNK568aFOSu2Py7lrzWr3sCO_-0smj1U9k';
const FULL_FINGERPRINT = 'dBGrIDHriRriGJrsBWMU8WZCq_r46XoR5wWRt3sBxeo';
const OTHER_FINGERPRINT = 'c2Vjb25kLWtleS1maW5nZXJwcmludC1kZW1vLTEyMzQ';

const CUSTOM_FIRST_USE_TRUST: PublisherKeyTrustInfo = {
  publisherId: 'custom-publisher',
  keyId: 'custom-key-1',
  algorithm: 'Ed25519',
  publicKey: PUBLIC_KEY,
  fingerprint: FULL_FINGERPRINT,
  displayFingerprint: 'dBGr IDHr iRri GJrs BWMU 8Q',
  status: 'first-use',
  trusted: false,
  record: {
    keyId: 'custom-key-1',
    publisherId: 'custom-publisher',
    algorithm: 'Ed25519',
    publicKey: PUBLIC_KEY,
    status: 'active',
  },
};

const PREVIEW: ManualPublisherKeyPreview = {
  input: {
    publisherId: 'custom-publisher',
    keyId: 'custom-key-1',
    publicKey: PUBLIC_KEY,
  },
  record: CUSTOM_FIRST_USE_TRUST.record,
  fingerprint: FULL_FINGERPRINT,
  displayFingerprint: 'dBGr IDHr iRri GJrs BWMU 8Q',
  trust: CUSTOM_FIRST_USE_TRUST,
  official: false,
  alreadyTrusted: false,
  recorded: false,
};

const OFFICIAL_TRUST: PublisherKeyTrustInfo = {
  ...CUSTOM_FIRST_USE_TRUST,
  publisherId: 'mangaverse',
  keyId: 'mangaverse-slice13-reference',
  status: 'official',
  trusted: true,
  record: {
    ...CUSTOM_FIRST_USE_TRUST.record,
    publisherId: 'mangaverse',
    keyId: 'mangaverse-slice13-reference',
  },
};

const OFFICIAL_PREVIEW: ManualPublisherKeyPreview = {
  ...PREVIEW,
  input: {
    publisherId: 'mangaverse',
    keyId: 'mangaverse-slice13-reference',
    publicKey: PUBLIC_KEY,
  },
  record: OFFICIAL_TRUST.record,
  trust: OFFICIAL_TRUST,
  official: true,
  alreadyTrusted: true,
  recorded: true,
};

const TRUSTED_TRUST: PublisherKeyTrustInfo = {
  ...CUSTOM_FIRST_USE_TRUST,
  status: 'trusted-custom',
  trusted: true,
  verifiedAt: '2026-06-01T00:00:05.000Z',
};

function substitutionError(details: Readonly<Record<string, string>>): AppError {
  return {
    code: 'extensions.catalog.key_substitution',
    message:
      'The publisher key does not match the pinned fingerprint. Possible key substitution (man-in-the-middle); the key was refused.',
    details,
  };
}

function renderDialog(overrides: Partial<Parameters<typeof ManualPublisherKeyDialog>[0]> = {}) {
  const onPreview = vi.fn<(input: ManualPublisherKeyPreview['input']) => void>();
  const onTrustKey = vi.fn<(preview: ManualPublisherKeyPreview) => void>();
  const onOpenChange = vi.fn<(open: boolean) => void>();
  const onReset = vi.fn<() => void>();
  render(
    <ManualPublisherKeyDialog
      open
      onOpenChange={onOpenChange}
      preview={null}
      trusted={null}
      isLoading={false}
      error={null}
      onPreview={onPreview}
      onTrustKey={onTrustKey}
      onReset={onReset}
      {...overrides}
    />,
  );
  return { onPreview, onTrustKey, onOpenChange, onReset };
}

describe('ManualPublisherKeyDialog', () => {
  it('Given typed fields, When Show fingerprint is pressed, Then the exact fields are previewed without trusting or writing', async () => {
    const user = userEvent.setup();
    const { onPreview, onTrustKey, onOpenChange } = renderDialog();

    await user.type(screen.getByLabelText('Publisher ID'), 'custom-publisher');
    await user.type(screen.getByLabelText('Key ID'), 'custom-key-1');
    await user.type(screen.getByLabelText(/Public key/), PUBLIC_KEY);
    expect(onPreview).not.toHaveBeenCalled();
    expect(onTrustKey).not.toHaveBeenCalled();

    await user.click(screen.getByRole('button', { name: 'Show fingerprint' }));

    expect(onPreview).toHaveBeenCalledExactlyOnceWith({
      publisherId: 'custom-publisher',
      keyId: 'custom-key-1',
      publicKey: PUBLIC_KEY,
    });
    expect(onTrustKey).not.toHaveBeenCalled();
    expect(onOpenChange).not.toHaveBeenCalled();
  });

  it('Given a preview, Then the fingerprint shows before any trust confirmation and Trust passes the exact preview fingerprint', async () => {
    const user = userEvent.setup();
    const { onTrustKey, onPreview } = renderDialog({ preview: PREVIEW });

    expect(screen.getByTestId('key-trust-fingerprint')).toHaveTextContent(
      'dBGr IDHr iRri GJrs BWMU 8Q',
    );
    expect(screen.getByTestId('key-trust-status')).toHaveTextContent('Not yet trusted');
    expect(screen.getByText(/Nothing is recorded or trusted until you confirm/)).toBeVisible();
    expect(screen.getByLabelText('Publisher ID')).toBeDisabled();
    expect(screen.getByLabelText(/Public key/)).toBeDisabled();

    await user.click(screen.getByRole('button', { name: 'Trust this key' }));

    expect(onTrustKey).toHaveBeenCalledExactlyOnceWith(PREVIEW);
    expect(onTrustKey.mock.calls[0]![0].fingerprint).toBe(FULL_FINGERPRINT);
    expect(onPreview).not.toHaveBeenCalled();
  });

  it('Given an official-root preview, Then it shows Official with no trust prompt or trust action', () => {
    renderDialog({ preview: OFFICIAL_PREVIEW });

    expect(screen.getByTestId('manual-key-official')).toHaveTextContent('Official');
    expect(screen.getByTestId('manual-key-official')).toHaveTextContent(
      'No trust record is written',
    );
    expect(screen.getByTestId('key-trust-fingerprint')).toHaveTextContent(
      'dBGr IDHr iRri GJrs BWMU 8Q',
    );
    expect(screen.queryByRole('button', { name: 'Trust this key' })).not.toBeInTheDocument();
    expect(screen.queryByTestId('key-trust-prompt')).not.toBeInTheDocument();
  });

  it('Given a trusted result or already-trusted preview, Then Trusted shows without a duplicate prompt', () => {
    renderDialog({ preview: PREVIEW, trusted: TRUSTED_TRUST });

    expect(screen.getByTestId('key-trust-status')).toHaveTextContent('Trusted');
    expect(screen.getByText(/trusted after explicit out-of-band/)).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Trust this key' })).not.toBeInTheDocument();
  });

  it('Given an already trusted re-entry preview, Then status Trusted shows and no Trust button appears', () => {
    const already = {
      ...PREVIEW,
      trust: TRUSTED_TRUST,
      alreadyTrusted: true,
      recorded: true,
    } satisfies ManualPublisherKeyPreview;
    renderDialog({ preview: already });

    expect(screen.getByTestId('key-trust-status')).toHaveTextContent('Trusted');
    expect(screen.queryByRole('button', { name: 'Trust this key' })).not.toBeInTheDocument();
  });

  it('Given a key-substitution error, Then the MITM copy and both fingerprints are shown', () => {
    renderDialog({
      error: substitutionError({
        keyId: 'custom-key-1',
        publisherId: 'custom-publisher',
        pinnedFingerprint: FULL_FINGERPRINT,
        presentedFingerprint: OTHER_FINGERPRINT,
      }),
    });

    expect(screen.getByTestId('manual-key-error')).toHaveTextContent(
      'Possible key substitution (man-in-the-middle)',
    );
    expect(screen.getByTestId('manual-key-error')).toHaveTextContent(
      'Possible key substitution (man-in-the-middle); the key was refused.',
    );
    expect(screen.getByTestId('manual-key-pinned-fingerprint')).toHaveTextContent(FULL_FINGERPRINT);
    expect(screen.getByTestId('manual-key-presented-fingerprint')).toHaveTextContent(
      OTHER_FINGERPRINT,
    );
    expect(screen.getByText('Pinned key fingerprint')).toBeVisible();
    expect(screen.getByText('Entered key fingerprint')).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Trust this key' })).not.toBeInTheDocument();
  });

  it('Given an official-key substitution error, Then the official and entered fingerprints are shown', () => {
    renderDialog({
      error: substitutionError({
        keyId: 'mangaverse-slice13-reference',
        publisherId: 'mangaverse',
        officialFingerprint: FULL_FINGERPRINT,
        presentedFingerprint: OTHER_FINGERPRINT,
      }),
    });

    expect(screen.getByText('Official key fingerprint')).toBeVisible();
    expect(screen.getByTestId('manual-key-pinned-fingerprint')).toHaveTextContent(FULL_FINGERPRINT);
    expect(screen.getByTestId('manual-key-presented-fingerprint')).toHaveTextContent(
      OTHER_FINGERPRINT,
    );
  });

  it('Given a fingerprint-mismatch error, Then confirmed and presented fingerprints are shown', () => {
    renderDialog({
      error: {
        code: 'extensions.catalog.key_fingerprint_mismatch',
        message: 'The confirmed fingerprint does not match the presented publisher key.',
        details: {
          confirmedFingerprint: FULL_FINGERPRINT.toUpperCase(),
          presentedFingerprint: FULL_FINGERPRINT,
        },
      },
    });

    expect(screen.getByTestId('manual-key-error')).toHaveTextContent('Fingerprint mismatch');
    expect(screen.getByText('Confirmed key fingerprint')).toBeVisible();
    expect(screen.getByTestId('manual-key-pinned-fingerprint')).toHaveTextContent(
      FULL_FINGERPRINT.toUpperCase(),
    );
    expect(screen.getByTestId('manual-key-presented-fingerprint')).toHaveTextContent(
      FULL_FINGERPRINT,
    );
  });

  it('Given an invalid or private-key refusal, Then the typed message shows and fields stay editable', () => {
    renderDialog({
      error: {
        code: 'extensions.catalog.publisher_key_invalid',
        message:
          'Private key material is never accepted or stored. Enter only a publisher public key.',
        details: { reason: 'private_key_material' },
      },
    });

    expect(screen.getByTestId('manual-key-error')).toHaveTextContent('Invalid publisher key');
    expect(screen.getByTestId('manual-key-error')).toHaveTextContent(
      'Private key material is never accepted or stored.',
    );
    expect(screen.getByLabelText('Publisher ID')).toBeEnabled();
    expect(screen.queryByRole('button', { name: 'Trust this key' })).not.toBeInTheDocument();
  });

  it('Given a trust error after preview, Then the error and Start over show without a trust retry loop', async () => {
    const user = userEvent.setup();
    const { onReset, onTrustKey } = renderDialog({
      preview: PREVIEW,
      error: substitutionError({
        pinnedFingerprint: FULL_FINGERPRINT,
        presentedFingerprint: OTHER_FINGERPRINT,
      }),
    });

    expect(screen.getByTestId('manual-key-error')).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Trust this key' })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Start over' }));
    expect(onReset).toHaveBeenCalledTimes(1);
    expect(onTrustKey).not.toHaveBeenCalled();
  });

  it('Given a revocation refusal, Then the revoked title and message show', () => {
    renderDialog({
      error: {
        code: 'extensions.catalog.key_revoked',
        message: 'The publisher key has been revoked.',
        details: { keyId: 'custom-key-1' },
      },
    });

    expect(screen.getByTestId('manual-key-error')).toHaveTextContent('Publisher key revoked');
    expect(screen.getByTestId('manual-key-error')).toHaveTextContent('revoked');
  });

  it('Given a key conflict, Then the conflict title is shown', () => {
    renderDialog({
      error: {
        code: 'extensions.catalog.key_conflict',
        message: 'This key id is already pinned to another publisher.',
        details: { keyId: 'custom-key-1' },
      },
    });

    expect(screen.getByTestId('manual-key-error')).toHaveTextContent('Publisher key conflict');
    expect(screen.getByTestId('manual-key-error')).toHaveTextContent(
      'This key id is already pinned to another publisher.',
    );
  });

  it('Given an unrecognized trust error, Then the fallback title is shown', () => {
    renderDialog({
      error: {
        code: 'extensions.catalog.store_unavailable',
        message: 'The trust store could not be read.',
      },
    });

    expect(screen.getByTestId('manual-key-error')).toHaveTextContent(
      'Could not trust publisher key',
    );
    expect(screen.getByTestId('manual-key-error')).toHaveTextContent(
      'The trust store could not be read.',
    );
  });

  it('Given dismiss or cancel, Then nothing is trusted and the dialog closes', async () => {
    const user = userEvent.setup();
    const { onOpenChange, onTrustKey } = renderDialog();

    await user.click(screen.getByRole('button', { name: 'Cancel' }));

    expect(onOpenChange).toHaveBeenCalledExactlyOnceWith(false);
    expect(onTrustKey).not.toHaveBeenCalled();
  });

  it('Given loading, Then inputs and actions stay disabled', () => {
    renderDialog({ isLoading: true });

    expect(screen.getByLabelText('Publisher ID')).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Computing…' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeDisabled();
  });
});

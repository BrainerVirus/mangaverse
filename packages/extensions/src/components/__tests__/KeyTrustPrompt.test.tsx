// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { PublisherKeyTrustInfo } from '../../core/index.js';

import { KeyTrustPrompt } from '../KeyTrustPrompt.js';

const FIRST_USE: PublisherKeyTrustInfo = {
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

const PINNED_UNVERIFIED: PublisherKeyTrustInfo = {
  ...FIRST_USE,
  status: 'pinned-unverified',
  rotatedFromKeyId: 'old-key-0',
};

const TRUSTED_CUSTOM: PublisherKeyTrustInfo = {
  ...FIRST_USE,
  status: 'trusted-custom',
  trusted: true,
  verifiedAt: '2026-06-01T00:00:05.000Z',
};

const OFFICIAL: PublisherKeyTrustInfo = {
  ...FIRST_USE,
  status: 'official',
  trusted: true,
};

describe('KeyTrustPrompt', () => {
  it('Given a pinned unverified key with a rotation, Then it explains the pin and shows the rotation source', () => {
    render(<KeyTrustPrompt trust={PINNED_UNVERIFIED} />);

    expect(screen.getByTestId('key-trust-status')).toHaveTextContent('Pinned (unverified)');
    expect(
      screen.getByText(
        'This fingerprint matches the saved pin, but the key has not been verified out of band.',
      ),
    ).toBeVisible();
    expect(screen.getByTestId('key-trust-rotation')).toHaveTextContent(
      'Signed rotation from key old-key-0.',
    );
    expect(screen.queryByRole('button', { name: 'Trust this key' })).not.toBeInTheDocument();
  });

  it('Given a first-use key, Then recorded pins describe continuity while a fresh preview says nothing is recorded yet', () => {
    const { rerender } = render(<KeyTrustPrompt trust={FIRST_USE} onTrustKey={() => {}} />);

    expect(screen.getByTestId('key-trust-status')).toHaveTextContent('First use (unverified)');
    expect(
      screen.getByText(
        'First use: this fingerprint was recorded as an unverified continuity pin. A first-use pin ensures continuity, not authorship.',
      ),
    ).toBeVisible();
    expect(screen.getByText('Compare the fingerprint out of band')).toBeVisible();

    rerender(<KeyTrustPrompt trust={FIRST_USE} onTrustKey={() => {}} recorded={false} />);

    expect(screen.getByTestId('key-trust-status')).toHaveTextContent('Not yet trusted');
    expect(
      screen.getByText(
        'This fingerprint is computed from the key you entered. Nothing is recorded or trusted until you confirm out of band.',
      ),
    ).toBeVisible();
  });

  it('Given a custom key trust handler, Then Trust passes the exact key and respects busy state', async () => {
    const user = userEvent.setup({ delay: null });
    const onTrustKey = vi.fn<(trust: PublisherKeyTrustInfo) => void>();
    const { rerender } = render(<KeyTrustPrompt trust={FIRST_USE} onTrustKey={onTrustKey} />);

    await user.click(screen.getByRole('button', { name: 'Trust this key' }));
    expect(onTrustKey).toHaveBeenCalledExactlyOnceWith(FIRST_USE);

    rerender(<KeyTrustPrompt trust={FIRST_USE} onTrustKey={onTrustKey} isBusy />);
    expect(screen.getByRole('button', { name: 'Trust this key' })).toBeDisabled();
  });

  it('Given an already trusted custom key, Then no comparison alert or trust action remains', () => {
    render(<KeyTrustPrompt trust={TRUSTED_CUSTOM} onTrustKey={() => {}} />);

    expect(screen.getByTestId('key-trust-status')).toHaveTextContent('Trusted');
    expect(
      screen.getByText(
        'This publisher key is trusted after explicit out-of-band fingerprint verification.',
      ),
    ).toBeVisible();
    expect(screen.queryByText('Compare the fingerprint out of band')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Trust this key' })).not.toBeInTheDocument();
    expect(screen.queryByTestId('key-trust-rotation')).not.toBeInTheDocument();
  });

  it('Given the official trust root, Then the prompt renders nothing', () => {
    const { container } = render(<KeyTrustPrompt trust={OFFICIAL} onTrustKey={() => {}} />);
    expect(container).toBeEmptyDOMElement();
  });
});

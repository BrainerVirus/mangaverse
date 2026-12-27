/**
 * @vitest-environment jsdom
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactElement } from 'react';

const CONFIG = { url: 'https://sync.example', anonKey: 'anon-key' };
const DB = { id: 'fake-db' } as never;
const SAMPLE_RECOVERY = 'AB12-CD34-EF56-GH78-JK90-MN12-PQ34';
const SAMPLE_TRANSFER = 'mv1-AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA';

const mocks = vi.hoisted(() => ({
  loadAccountKeyOverview: vi.fn<(...args: never[]) => Promise<unknown>>(),
  setUpAccountEncryption: vi.fn<(...args: never[]) => Promise<unknown>>(),
  openAccountWithRecoveryCode: vi.fn<(...args: never[]) => Promise<unknown>>(),
  createAccountTransferCode: vi.fn<(...args: never[]) => Promise<unknown>>(),
  revokeAccountTransferCode: vi.fn<(...args: never[]) => Promise<unknown>>(),
  openAccountWithTransferCode: vi.fn<(...args: never[]) => Promise<unknown>>(),
  startOverAccountEncryption: vi.fn<(...args: never[]) => Promise<unknown>>(),
  cancelAccountStartOver: vi.fn<(...args: never[]) => Promise<unknown>>(),
  changeAccountEncryptionKey: vi.fn<(...args: never[]) => Promise<unknown>>(),
  copySecretToClipboard: vi.fn<(secret: string) => Promise<boolean>>(),
  downloadRecoveryCodeFile: vi.fn<(code: string, note: string) => boolean>(),
}));

vi.mock('../actions.js', () => ({
  loadAccountKeyOverview: mocks.loadAccountKeyOverview,
  setUpAccountEncryption: mocks.setUpAccountEncryption,
  openAccountWithRecoveryCode: mocks.openAccountWithRecoveryCode,
  createAccountTransferCode: mocks.createAccountTransferCode,
  revokeAccountTransferCode: mocks.revokeAccountTransferCode,
  openAccountWithTransferCode: mocks.openAccountWithTransferCode,
  startOverAccountEncryption: mocks.startOverAccountEncryption,
  cancelAccountStartOver: mocks.cancelAccountStartOver,
  changeAccountEncryptionKey: mocks.changeAccountEncryptionKey,
  copySecretToClipboard: mocks.copySecretToClipboard,
  downloadRecoveryCodeFile: mocks.downloadRecoveryCodeFile,
}));

import { AccountEncryptionSection } from '../components/AccountEncryptionSection.js';
import { OpenAccountDataPanel } from '../components/OpenAccountDataPanel.js';
import { ProtectAccountStep } from '../components/ProtectAccountStep.js';
import { RecoveryCodeGate } from '../components/RecoveryCodeGate.js';

function renderWithQuery(ui: ReactElement) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(<QueryClientProvider client={client}>{ui}</QueryClientProvider>);
}

function assertNoPasskeyUi() {
  expect(screen.queryByRole('button', { name: /passkey/i })).toBeNull();
  expect(screen.queryByText(/passkey/i)).toBeNull();
}

beforeEach(() => {
  mocks.loadAccountKeyOverview.mockReset();
  mocks.setUpAccountEncryption.mockReset();
  mocks.openAccountWithRecoveryCode.mockReset();
  mocks.createAccountTransferCode.mockReset();
  mocks.revokeAccountTransferCode.mockReset();
  mocks.openAccountWithTransferCode.mockReset();
  mocks.startOverAccountEncryption.mockReset();
  mocks.cancelAccountStartOver.mockReset();
  mocks.changeAccountEncryptionKey.mockReset();
  mocks.copySecretToClipboard.mockReset().mockResolvedValue(true);
  mocks.downloadRecoveryCodeFile.mockReset().mockReturnValue(true);
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('RecoveryCodeGate and ProtectAccountStep', () => {
  it('requires checking "I saved this recovery code" before continuing, supports copy/download, uses truthful wording, and renders no passkey button', async () => {
    const user = userEvent.setup();
    const onContinue = vi.fn<() => void>();
    renderWithQuery(
      <RecoveryCodeGate
        recoveryCode={SAMPLE_RECOVERY}
        heading="Save your recovery code"
        onContinue={onContinue}
      />,
    );

    expect(screen.getByTestId('recovery-code-value')).toHaveTextContent(SAMPLE_RECOVERY);
    expect(
      screen.getByText(/Nobody else can read your library, history, or settings/),
    ).toBeVisible();
    expect(screen.queryByText(/nobody can see anything/i)).toBeNull();
    assertNoPasskeyUi();

    const continueButton = screen.getByRole('button', { name: 'Continue' });
    expect(continueButton).toBeDisabled();

    await user.click(screen.getByRole('button', { name: 'Copy code' }));
    expect(mocks.copySecretToClipboard).toHaveBeenCalledWith(SAMPLE_RECOVERY);
    expect(await screen.findByRole('button', { name: 'Copied' })).toBeVisible();

    await user.click(screen.getByRole('button', { name: 'Download (.txt)' }));
    expect(mocks.downloadRecoveryCodeFile).toHaveBeenCalledWith(
      SAMPLE_RECOVERY,
      expect.stringContaining('Nobody else can read your library, history, or settings'),
    );
    expect(screen.getByRole('button', { name: 'Downloaded (.txt)' })).toBeVisible();

    // Still disabled until the explicit checkbox is ticked.
    expect(continueButton).toBeDisabled();

    await user.click(screen.getByRole('checkbox', { name: 'I saved this recovery code' }));
    expect(continueButton).toBeEnabled();

    await user.click(continueButton);
    expect(onContinue).toHaveBeenCalledTimes(1);
  });

  it('creates an encryption key in ProtectAccountStep and gates continuation on recovery confirmation', async () => {
    const user = userEvent.setup();
    const onComplete = vi.fn<() => void>();
    mocks.setUpAccountEncryption.mockResolvedValue({
      kind: 'ready',
      recoveryCode: SAMPLE_RECOVERY,
    });
    renderWithQuery(<ProtectAccountStep db={DB} config={CONFIG} onComplete={onComplete} />);

    assertNoPasskeyUi();
    await user.click(screen.getByRole('button', { name: 'Create recovery code' }));

    expect(await screen.findByTestId('recovery-code-value')).toHaveTextContent(SAMPLE_RECOVERY);
    assertNoPasskeyUi();

    const continueButton = screen.getByRole('button', { name: 'Continue' });
    expect(continueButton).toBeDisabled();
    await user.click(screen.getByRole('checkbox', { name: 'I saved this recovery code' }));
    await user.click(continueButton);
    expect(onComplete).toHaveBeenCalledTimes(1);
  });
});

describe('OpenAccountDataPanel', () => {
  it('opens data with a one-time transfer code and shows no passkey button', async () => {
    const user = userEvent.setup();
    const onOpened = vi.fn<() => void>();
    mocks.openAccountWithTransferCode.mockResolvedValue({ kind: 'opened' });
    renderWithQuery(<OpenAccountDataPanel db={DB} config={CONFIG} onOpened={onOpened} />);

    assertNoPasskeyUi();
    await user.type(screen.getByLabelText('One-time device code'), SAMPLE_TRANSFER);
    await user.click(screen.getByRole('button', { name: 'Open with device code' }));

    await waitFor(() =>
      expect(mocks.openAccountWithTransferCode).toHaveBeenCalledWith(DB, CONFIG, SAMPLE_TRANSFER),
    );
    expect(onOpened).toHaveBeenCalledTimes(1);
  });

  it('shows inline errors for invalid recovery codes and succeeds once corrected', async () => {
    const user = userEvent.setup();
    const onOpened = vi.fn<() => void>();
    mocks.openAccountWithRecoveryCode
      .mockResolvedValueOnce({ kind: 'refused', reason: 'code' })
      .mockResolvedValueOnce({ kind: 'opened' });
    renderWithQuery(<OpenAccountDataPanel db={DB} config={CONFIG} onOpened={onOpened} />);

    await user.click(screen.getByRole('tab', { name: 'Recovery code' }));
    const input = await screen.findByRole('textbox', { name: 'Recovery code' });
    await user.type(input, 'BAD-CODE');
    await user.click(screen.getByRole('button', { name: 'Open with recovery code' }));

    expect(await screen.findByRole('alert')).toHaveTextContent(/didn’t work/i);
    expect(onOpened).not.toHaveBeenCalled();

    await user.clear(input);
    await user.type(input, SAMPLE_RECOVERY);
    await user.click(screen.getByRole('button', { name: 'Open with recovery code' }));

    await waitFor(() => expect(onOpened).toHaveBeenCalledTimes(1));
  });

  it('runs start over behind a 7-day confirmation dialog and requires saving the new recovery code', async () => {
    const user = userEvent.setup();
    const onOpened = vi.fn<() => void>();
    mocks.startOverAccountEncryption.mockResolvedValue({
      kind: 'ready',
      recoveryCode: SAMPLE_RECOVERY,
      keyNo: 2,
    });
    renderWithQuery(<OpenAccountDataPanel db={DB} config={CONFIG} onOpened={onOpened} />);

    await user.click(screen.getByRole('button', { name: 'Start over…' }));
    const dialog = await screen.findByRole('alertdialog');
    expect(dialog).toHaveTextContent(/7 days/i);

    await user.click(screen.getByRole('button', { name: 'Start over' }));
    expect(await screen.findByTestId('recovery-code-value')).toHaveTextContent(SAMPLE_RECOVERY);
    expect(screen.getByRole('button', { name: 'Continue' })).toBeDisabled();

    await user.click(screen.getByRole('checkbox', { name: 'I saved this recovery code' }));
    await user.click(screen.getByRole('button', { name: 'Continue' }));
    expect(onOpened).toHaveBeenCalledTimes(1);
  });

  it('shows the cancel start-over banner when this device holds a waiting copy key and restores on click', async () => {
    const user = userEvent.setup();
    const onOpened = vi.fn<() => void>();
    mocks.cancelAccountStartOver.mockResolvedValue({ kind: 'restored', keyNo: 1 });
    renderWithQuery(
      <OpenAccountDataPanel
        db={DB}
        config={CONFIG}
        waitingCopies={[{ keyNo: 1, deleteAfter: '2027-01-02T00:00:00Z', canCancel: true }]}
        onOpened={onOpened}
      />,
    );

    expect(screen.getByText('Another device started your account over')).toBeVisible();
    await user.click(screen.getByRole('button', { name: 'Restore previous data' }));
    await waitFor(() => expect(mocks.cancelAccountStartOver).toHaveBeenCalledWith(DB, CONFIG));
    expect(onOpened).toHaveBeenCalledTimes(1);
  });
});

describe('AccountEncryptionSection (Settings → Sync)', () => {
  it('offers Add a device, New recovery code, and Change encryption key with no passkey button', async () => {
    const user = userEvent.setup();
    mocks.loadAccountKeyOverview.mockResolvedValue({
      kind: 'ready',
      overview: {
        hasServerKey: true,
        serverKeyNo: 1,
        hasKey: true,
        keyNeeded: false,
        sealed: true,
        waitingCopies: [],
      },
    });
    mocks.createAccountTransferCode.mockResolvedValue({
      kind: 'ready',
      code: SAMPLE_TRANSFER,
      slotId: '11111111-1111-4111-8111-111111111111',
      expiresAt: new Date(Date.now() + 5 * 60_000).toISOString(),
    });
    mocks.revokeAccountTransferCode.mockResolvedValue({ kind: 'revoked', deleted: true });
    mocks.setUpAccountEncryption.mockResolvedValue({
      kind: 'ready',
      recoveryCode: SAMPLE_RECOVERY,
    });
    mocks.changeAccountEncryptionKey.mockResolvedValue({
      kind: 'ready',
      recoveryCode: SAMPLE_RECOVERY,
      keyNo: 2,
    });

    renderWithQuery(<AccountEncryptionSection db={DB} config={CONFIG} keyNeededLocally={false} />);

    expect(await screen.findByRole('heading', { name: 'Account encryption' })).toBeVisible();
    assertNoPasskeyUi();

    // Add a device flow: generate + copy + revoke
    await user.click(screen.getByRole('button', { name: 'Add a device' }));
    expect(await screen.findByTestId('transfer-code-value')).toHaveTextContent(SAMPLE_TRANSFER);
    await user.click(screen.getByRole('button', { name: 'Copy code' }));
    expect(mocks.copySecretToClipboard).toHaveBeenCalledWith(SAMPLE_TRANSFER);
    await user.click(screen.getByRole('button', { name: 'Cancel code' }));
    await waitFor(() =>
      expect(mocks.revokeAccountTransferCode).toHaveBeenCalledWith(
        DB,
        CONFIG,
        '11111111-1111-4111-8111-111111111111',
      ),
    );
    await user.click(screen.getByRole('button', { name: 'Done' }));

    // New recovery code -> required save gate
    await user.click(screen.getByRole('button', { name: 'New recovery code' }));
    expect(await screen.findByTestId('recovery-code-value')).toHaveTextContent(SAMPLE_RECOVERY);
    expect(screen.getByRole('button', { name: 'Continue' })).toBeDisabled();
    await user.click(screen.getByRole('checkbox', { name: 'I saved this recovery code' }));
    await user.click(screen.getByRole('button', { name: 'Continue' }));
    await waitFor(() => expect(screen.queryByTestId('recovery-code-value')).toBeNull());

    // Change encryption key -> confirm alertdialog -> required recovery code gate
    await user.click(screen.getByRole('button', { name: 'Change encryption key…' }));
    expect(await screen.findByRole('alertdialog')).toHaveAccessibleName('Change encryption key?');
    fireEvent.click(screen.getByRole('button', { name: 'Change encryption key' }));
    expect(await screen.findByTestId('recovery-code-value')).toHaveTextContent(SAMPLE_RECOVERY);
    await user.click(screen.getByRole('checkbox', { name: 'I saved this recovery code' }));
    await user.click(screen.getByRole('button', { name: 'Continue' }));
    await waitFor(() => expect(mocks.changeAccountEncryptionKey).toHaveBeenCalledWith(DB, CONFIG));
  });
});

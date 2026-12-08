/**
 * @vitest-environment jsdom
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import type * as CopyDetailsModule from '../../lib/copy-details.js';

const { copyTextMock } = vi.hoisted(() => ({
  copyTextMock: vi.fn<() => Promise<boolean>>(async () => true),
}));

vi.mock('../../lib/copy-details.js', async (importOriginal) => {
  const actual = await importOriginal<typeof CopyDetailsModule>();
  return { ...actual, copyText: copyTextMock };
});

import { ProviderFailureDetailsSheet } from '../ProviderFailureDetailsSheet.js';
import {
  closeProviderFailureDetails,
  openProviderFailureDetails,
} from '../../lib/provider-failure-details.js';

const DETAILS = {
  providerName: 'MangaDex',
  message: "Can't reach the source. Your network or DNS may be blocking it.",
  details: 'Cause: dns · Code: provider-unavailable',
};

function Harness() {
  return (
    <>
      <button type="button" onClick={() => openProviderFailureDetails(DETAILS)}>
        Show failure details
      </button>
      <ProviderFailureDetailsSheet />
    </>
  );
}

afterEach(() => {
  closeProviderFailureDetails();
  copyTextMock.mockClear();
});

describe('ProviderFailureDetailsSheet', () => {
  it('Given a background failure, When Details opens, Then it shows the cause and copies the redacted summary', async () => {
    const user = userEvent.setup();
    render(<Harness />);

    await user.click(screen.getByRole('button', { name: 'Show failure details' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('Provider unreachable')).toBeInTheDocument();
    expect(within(dialog).getByText('MangaDex could not be reached.')).toBeInTheDocument();
    expect(within(dialog).getByText(DETAILS.message)).toBeInTheDocument();
    expect(within(dialog).getByText(DETAILS.details)).toBeInTheDocument();

    await user.click(within(dialog).getByRole('button', { name: 'Copy' }));
    expect(copyTextMock).toHaveBeenCalledWith(DETAILS.details);
    expect(await within(dialog).findByText('Copied')).toBeInTheDocument();
  });

  it('Given the sheet is open, When Close is pressed, Then the sheet closes and focus returns to the trigger', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    const trigger = screen.getByRole('button', { name: 'Show failure details' });

    await user.click(trigger);
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: 'Close' }));

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(trigger).toHaveFocus();
  });
});

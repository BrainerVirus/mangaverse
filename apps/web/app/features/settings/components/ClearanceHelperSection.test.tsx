/**
 * @vitest-environment jsdom
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ClearanceHelperSettings } from '@app/shared';
import { ClearanceHelperSection } from './ClearanceHelperSection.js';

function renderSection(
  props: {
    saved?: ClearanceHelperSettings;
    saving?: boolean;
    saveError?: boolean;
  } = {},
) {
  const onApply = vi.fn<(settings: ClearanceHelperSettings) => void>();
  const onRetryApply = vi.fn<() => void>();
  render(
    <ClearanceHelperSection
      saved={props.saved ?? { clearanceHelperUrl: '' }}
      saving={props.saving ?? false}
      saveError={props.saveError ?? false}
      onApply={onApply}
      onRetryApply={onRetryApply}
    />,
  );
  return { onApply, onRetryApply };
}

const applyButton = () => screen.getByRole('button', { name: 'Save helper URL' });

afterEach(() => {
  cleanup();
});

describe('ClearanceHelperSection', () => {
  it('shows the off status and disables apply until a changed valid URL is entered', async () => {
    const { onApply } = renderSection();

    expect(
      screen.getByText('Clearance helper is off. Verification uses the built-in desktop window.'),
    ).toBeVisible();
    expect(applyButton()).toBeDisabled();
    expect(screen.queryByRole('button', { name: 'Disable helper' })).toBeNull();

    const input = screen.getByLabelText('Helper URL');
    fireEvent.change(input, { target: { value: 'http://helper.example:8191' } });
    expect(applyButton()).toBeDisabled();
    expect(input).toHaveAttribute('aria-invalid', 'true');
    expect(screen.getByText(/loopback http URL/)).toBeVisible();

    fireEvent.change(input, { target: { value: '  http://127.0.0.1:8191/  ' } });
    await waitFor(() => expect(applyButton()).toBeEnabled());
    fireEvent.click(applyButton());
    expect(onApply).toHaveBeenCalledWith({ clearanceHelperUrl: 'http://127.0.0.1:8191' });
  });

  it('reports active status, disable action, saving and retry states', async () => {
    const user = userEvent.setup();
    const { onApply } = renderSection({
      saved: { clearanceHelperUrl: 'https://helper.example/base' },
      saving: true,
      saveError: true,
    });

    expect(screen.getByText('Applying helper setting…')).toBeVisible();
    expect(screen.getByLabelText('Helper URL')).toBeDisabled();
    expect(applyButton()).toBeDisabled();
    const disable = screen.getByRole('button', { name: 'Disable helper' });
    expect(disable).toBeDisabled();

    cleanup();
    const failing = renderSection({
      saved: { clearanceHelperUrl: 'https://helper.example/base' },
      saveError: true,
    });
    expect(screen.getByRole('button', { name: /Retry/i })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Retry/i }));
    expect(failing.onRetryApply).toHaveBeenCalledTimes(1);

    cleanup();
    const fresh = renderSection({
      saved: { clearanceHelperUrl: 'https://helper.example/base' },
    });
    expect(screen.getByText('Clearance helper active.')).toBeVisible();
    expect(applyButton()).toBeDisabled();
    await user.click(screen.getByRole('button', { name: 'Disable helper' }));
    expect(fresh.onApply).toHaveBeenCalledWith({ clearanceHelperUrl: '' });
    expect(onApply).not.toHaveBeenCalled();
  });
});

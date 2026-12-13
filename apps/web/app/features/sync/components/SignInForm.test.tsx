/**
 * @vitest-environment jsdom
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { SignInForm } from './SignInForm.js';

afterEach(() => {
  cleanup();
});

type SubmitInput = { email: string; code: string };

function codeStepProps(overrides: { onSubmit?: (input: SubmitInput) => void } = {}) {
  return {
    isRequesting: false,
    isSubmitting: false,
    error: null,
    onRequestCode: () => {},
    onSubmit: overrides.onSubmit ?? (() => {}),
    onEditEmail: () => {},
  };
}

function slots(container: HTMLElement): HTMLElement[] {
  return [...container.querySelectorAll<HTMLElement>('[data-slot="otp-input-slot"]')];
}

describe('SignInForm', () => {
  it('states that sign-up is not available and sends a code for the trimmed email', () => {
    const onRequestCode = vi.fn<(email: string) => void>();
    render(
      <SignInForm
        isRequesting={false}
        isSubmitting={false}
        codeSent={false}
        error={null}
        onRequestCode={onRequestCode}
        onSubmit={() => {}}
        onEditEmail={() => {}}
      />,
    );
    expect(screen.getByText(/There is no public sign-up/)).toBeVisible();
    const send = screen.getByRole('button', { name: 'Send code' });
    expect(send).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Email'), { target: { value: ' reader@test ' } });
    expect(send).toBeEnabled();
    fireEvent.click(send);
    expect(onRequestCode).toHaveBeenCalledWith('reader@test');
  });

  it('shows a custom format error instead of requesting a code for a malformed email', () => {
    const onRequestCode = vi.fn<(email: string) => void>();
    render(
      <SignInForm
        isRequesting={false}
        isSubmitting={false}
        codeSent={false}
        error={null}
        onRequestCode={onRequestCode}
        onSubmit={() => {}}
        onEditEmail={() => {}}
      />,
    );
    const email = screen.getByLabelText('Email');
    fireEvent.change(email, { target: { value: 'not-an-email' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send code' }));

    expect(onRequestCode).not.toHaveBeenCalled();
    expect(screen.getByText('Enter a valid email address, like name@example.com.')).toBeVisible();
    expect(email).toHaveAttribute('aria-invalid', 'true');
    expect(email).toHaveAttribute('aria-describedby', 'sync-email-error');

    // Fixing the address clears the error and lets the request through.
    fireEvent.change(email, { target: { value: 'reader@test.example' } });
    expect(email).not.toHaveAttribute('aria-invalid');
    fireEvent.click(screen.getByRole('button', { name: 'Send code' }));
    expect(onRequestCode).toHaveBeenCalledWith('reader@test.example');
  });

  it('sends only one code request for a fast double tap before the parent goes busy', () => {
    const onRequestCode = vi.fn<(email: string) => void>();
    const props = {
      isSubmitting: false,
      codeSent: false,
      error: null,
      onRequestCode,
      onSubmit: () => {},
      onEditEmail: () => {},
    };
    const { rerender } = render(<SignInForm {...props} isRequesting={false} />);
    fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'reader@test' } });
    const send = screen.getByRole('button', { name: 'Send code' });

    fireEvent.click(send);
    fireEvent.click(send);
    expect(onRequestCode).toHaveBeenCalledTimes(1);

    rerender(<SignInForm {...props} isRequesting />);
    rerender(<SignInForm {...props} isRequesting={false} />);
    fireEvent.click(screen.getByRole('button', { name: 'Send code' }));
    expect(onRequestCode).toHaveBeenCalledTimes(2);
  });

  it('replaces the invite note with the sent status and keeps one primary action on the code step', () => {
    render(<SignInForm {...codeStepProps()} codeSent />);

    expect(screen.queryByText(/There is no public sign-up/)).toBeNull();
    expect(screen.getByRole('status')).toHaveTextContent(/If that email has an account/);
    const submits = screen
      .getAllByRole('button')
      .filter((button) => button.getAttribute('type') === 'submit');
    expect(submits.map((button) => button.textContent)).toEqual(['Verify code']);
    expect(screen.getByRole('button', { name: 'Resend code' })).toHaveAttribute('type', 'button');
    expect(screen.getByRole('button', { name: 'Use a different email' })).toHaveAttribute(
      'type',
      'button',
    );
  });

  it('asks for a one-time code in six slots that autofill can fill', () => {
    const { container } = render(<SignInForm {...codeStepProps()} codeSent />);
    const input = screen.getByLabelText('One-time code');

    expect(input).toHaveAttribute('autocomplete', 'one-time-code');
    expect(input).toHaveAttribute('inputmode', 'numeric');
    expect(input).toHaveAttribute('maxlength', '6');
    expect(slots(container)).toHaveLength(6);
  });

  it('submits the code only once for a fast double tap', async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn<(input: SubmitInput) => void>();
    const props = codeStepProps({ onSubmit });
    const { rerender } = render(<SignInForm {...props} codeSent />);
    await user.click(screen.getByLabelText('One-time code'));
    await user.paste('123456');
    const verify = screen.getByRole('button', { name: 'Verify code' });

    fireEvent.click(verify);
    fireEvent.click(verify);
    expect(onSubmit).toHaveBeenCalledTimes(1);

    rerender(<SignInForm {...props} codeSent isSubmitting />);
    rerender(<SignInForm {...props} codeSent isSubmitting={false} />);
    fireEvent.click(screen.getByRole('button', { name: 'Verify code' }));
    expect(onSubmit).toHaveBeenCalledTimes(2);
  });

  it('asks for the code with neutral copy and verifies a pasted code with spacing', async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn<(input: SubmitInput) => void>();
    const props = codeStepProps({ onSubmit });
    const { rerender, container } = render(<SignInForm {...props} codeSent={false} />);
    fireEvent.change(screen.getByLabelText('Email'), { target: { value: ' reader@test ' } });
    rerender(<SignInForm {...props} codeSent />);

    expect(screen.getByText(/If that email has an account/)).toBeVisible();
    const verify = screen.getByRole('button', { name: 'Verify code' });
    expect(verify).toBeDisabled();

    await user.click(screen.getByLabelText('One-time code'));
    await user.paste(' 123 456 ');
    expect(screen.getByLabelText('One-time code')).toHaveValue('123456');
    expect(
      slots(container)
        .map((slot) => slot.textContent)
        .join(''),
    ).toBe('123456');
    await user.click(verify);

    expect(onSubmit).toHaveBeenCalledWith({ email: 'reader@test', code: '123456' });
  });

  it('cannot verify a partial code by button or by Enter', async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn<(input: SubmitInput) => void>();
    render(<SignInForm {...codeStepProps({ onSubmit })} codeSent />);
    const input = screen.getByLabelText('One-time code');
    const verify = screen.getByRole('button', { name: 'Verify code' });

    await user.type(input, '12345');
    expect(input).toHaveValue('12345');
    expect(verify).toBeDisabled();
    await user.keyboard('{Enter}');
    fireEvent.submit(input.closest('form')!);
    expect(onSubmit).not.toHaveBeenCalled();

    await user.keyboard('6');
    expect(verify).toBeEnabled();
    await user.keyboard('{Enter}');
    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(onSubmit).toHaveBeenCalledWith({ email: '', code: '123456' });
  });

  it('drops letters typed into the code', async () => {
    const user = userEvent.setup();
    render(<SignInForm {...codeStepProps()} codeSent />);
    const input = screen.getByLabelText('One-time code');

    await user.type(input, '1a2b3c');
    expect(input).toHaveValue('123');
    expect(screen.getByRole('button', { name: 'Verify code' })).toBeDisabled();
  });

  it('offers resend and a different email without revealing whether the account exists', () => {
    const onRequestCode = vi.fn<(email: string) => void>();
    const onEditEmail = vi.fn<() => void>();
    const props = {
      isRequesting: false,
      isSubmitting: false,
      error: null,
      onRequestCode,
      onSubmit: () => {},
      onEditEmail,
    };
    const { rerender } = render(<SignInForm {...props} codeSent={false} />);
    fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'reader@test' } });
    rerender(<SignInForm {...props} codeSent />);

    fireEvent.click(screen.getByRole('button', { name: 'Resend code' }));
    expect(onRequestCode).toHaveBeenCalledWith('reader@test');
    fireEvent.click(screen.getByRole('button', { name: 'Use a different email' }));
    expect(onEditEmail).toHaveBeenCalled();
  });

  it('shows a validation error inline and ties it to the code field', () => {
    render(
      <SignInForm
        isRequesting={false}
        isSubmitting={false}
        codeSent
        error="That code is not valid or has expired. Request a new code."
        onRequestCode={() => {}}
        onSubmit={() => {}}
        onEditEmail={() => {}}
      />,
    );
    const alert = screen.getByRole('alert');
    expect(alert).toHaveTextContent('That code is not valid or has expired. Request a new code.');
    expect(screen.getByLabelText('One-time code')).toHaveAttribute('aria-describedby', alert.id);
  });

  it('disables the code field while a request is in flight', () => {
    render(<SignInForm {...codeStepProps()} isSubmitting codeSent />);
    expect(screen.getByLabelText('One-time code')).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Verifying…' })).toBeDisabled();
  });

  it('shows every known server failure verbatim and passes unknown ones through untouched', () => {
    const known = [
      'Enter your email address.',
      'Could not reach the sync service. Check your connection.',
      'Too many sign-in emails were requested. Wait up to an hour and try again.',
      'Too many attempts. Wait a moment and try again.',
      'That code is not valid or has expired. Request a new code.',
      'Enter your email and the code you were sent.',
      'The sync service returned an unexpected sign-in response.',
      'This account is not set up for sync. Ask the project owner to provision it.',
      'Something entirely new from the server.',
    ];
    for (const message of known) {
      render(<SignInForm {...codeStepProps()} codeSent error={message} />);
      expect(screen.getByRole('alert')).toHaveTextContent(message);
      cleanup();
    }
  });

  it('rewrites HTTP status failures with the actual status code', () => {
    const { rerender } = render(
      <SignInForm {...codeStepProps()} codeSent error="Sign-in failed (HTTP 403)." />,
    );
    expect(screen.getByRole('alert')).toHaveTextContent('Sign-in failed (HTTP 403).');

    rerender(
      <SignInForm {...codeStepProps()} codeSent error="Could not send a code (HTTP 500)." />,
    );
    expect(screen.getByRole('alert')).toHaveTextContent('Could not send a code (HTTP 500).');

    rerender(<SignInForm {...codeStepProps()} codeSent error="Sign-in failed (HTTP 4030)." />);
    expect(screen.getByRole('alert')).toHaveTextContent('Sign-in failed (HTTP 4030).');
  });
});

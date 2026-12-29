/**
 * @vitest-environment jsdom
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { SignInForm } from './SignInForm.js';

afterEach(() => {
  cleanup();
});

type SubmitInput = { email: string; code: string };
type RequestCode = (email: string) => void;

function slots(container: HTMLElement): HTMLElement[] {
  return [...container.querySelectorAll<HTMLElement>('[data-slot="otp-input-slot"]')];
}

function baseProps(overrides: Partial<React.ComponentProps<typeof SignInForm>> = {}) {
  return {
    isRequesting: false,
    isSubmitting: false,
    codeSent: false,
    error: null as string | null,
    onRequestCode: () => {},
    onSubmit: () => {},
    onEditEmail: () => {},
    ...overrides,
  };
}

function gateCodeProps(overrides: Partial<React.ComponentProps<typeof SignInForm>> = {}) {
  return baseProps({ variant: 'gate', codeSent: true, ...overrides });
}

describe('SignInForm gate service failure', () => {
  it.each([
    'Could not send a code (HTTP 503).',
    'Could not reach the sync service. Check your connection.',
  ])('titles the alert and turns the primary into Try again for "%s"', (error) => {
    render(<SignInForm {...baseProps({ variant: 'gate', error })} />);
    const alert = screen.getByRole('alert');
    expect(alert).toHaveTextContent("Couldn't reach the sign-in service");
    expect(alert).toHaveTextContent('Check your connection, then try again. Nothing was sent.');
    expect(alert).not.toHaveTextContent('HTTP');
    expect(alert).toHaveFocus();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeEnabled();
    expect(screen.queryByRole('button', { name: 'Email me a code' })).toBeNull();
  });

  it('keeps rate-limit failures untitled with the usual primary', () => {
    render(
      <SignInForm
        {...baseProps({
          variant: 'gate',
          error: 'Too many attempts. Wait a moment and try again.',
        })}
      />,
    );
    expect(screen.getByRole('alert')).not.toHaveTextContent("Couldn't reach");
    expect(screen.getByRole('button', { name: 'Email me a code' })).toBeVisible();
  });
});

describe('SignInForm email step', () => {
  it('states that sign-up is not available and sends a code for the trimmed email', () => {
    const onRequestCode = vi.fn<RequestCode>();
    render(<SignInForm {...baseProps({ onRequestCode })} />);

    expect(screen.getByText(/There is no public sign-up/)).toBeVisible();
    const email = screen.getByLabelText('Email');
    expect(email).toHaveAttribute('type', 'email');
    expect(email).toHaveAttribute('autocomplete', 'email');
    expect(email).toHaveAttribute('inputmode', 'email');
    expect(email).toHaveAttribute('enterkeyhint', 'send');
    expect(email).toHaveClass('text-base', 'md:pointer-fine:text-sm');
    expect(email).not.toHaveClass('text-sm');
    const send = screen.getByRole('button', { name: 'Send code' });
    expect(send).toBeDisabled();
    fireEvent.change(email, { target: { value: ' reader@test ' } });
    expect(send).toBeEnabled();
    fireEvent.click(send);
    expect(onRequestCode).toHaveBeenCalledWith('reader@test');
  });

  it('submits the email step with the form submit and reports aria-busy while sending', () => {
    const onRequestCode = vi.fn<RequestCode>();
    const { rerender } = render(<SignInForm {...baseProps({ variant: 'gate', onRequestCode })} />);
    const email = screen.getByLabelText('Email');
    fireEvent.change(email, { target: { value: 'reader@test' } });
    fireEvent.submit(email.closest('form')!);
    expect(onRequestCode).toHaveBeenCalledTimes(1);
    expect(onRequestCode).toHaveBeenCalledWith('reader@test');

    rerender(<SignInForm {...baseProps({ variant: 'gate', onRequestCode, isRequesting: true })} />);
    const sending = screen.getByRole('button', { name: /Sending…/ });
    expect(sending).toBeDisabled();
    expect(sending).toHaveAttribute('aria-busy', 'true');
  });

  it('shows a custom format error instead of requesting a code for a malformed email', () => {
    const onRequestCode = vi.fn<RequestCode>();
    render(<SignInForm {...baseProps({ onRequestCode })} />);
    const email = screen.getByLabelText('Email');
    fireEvent.change(email, { target: { value: 'not-an-email' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send code' }));

    expect(onRequestCode).not.toHaveBeenCalled();
    expect(screen.getByText('Enter a valid email address, like name@example.com.')).toBeVisible();
    expect(email).toHaveAttribute('aria-invalid', 'true');
    expect(email).toHaveAttribute('aria-describedby', 'sync-email-error');
    expect(email).toHaveFocus();

    // Fixing the address clears the error and lets the request through.
    fireEvent.change(email, { target: { value: 'reader@test.example' } });
    expect(email).not.toHaveAttribute('aria-invalid');
    fireEvent.click(screen.getByRole('button', { name: 'Send code' }));
    expect(onRequestCode).toHaveBeenCalledWith('reader@test.example');
  });

  it('sends only one code request for a fast double tap before the parent goes busy', () => {
    const onRequestCode = vi.fn<RequestCode>();
    const props = baseProps({ onRequestCode });
    const { rerender } = render(<SignInForm {...props} />);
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

  it.each(['resolves', 'rejects'] as const)(
    'unblocks verify and resend when the request %s before the parent ever renders busy',
    async (outcome) => {
      const onRequestCode = vi.fn<(email: string) => Promise<void>>(() =>
        outcome === 'resolves' ? Promise.resolve() : Promise.reject(new Error('offline')),
      );
      const onSubmit = vi.fn<(input: SubmitInput) => void>();
      const props = baseProps({ variant: 'gate', onRequestCode, onSubmit });
      const { rerender } = render(<SignInForm {...props} />);
      fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'reader@test' } });
      const send = screen.getByRole('button', { name: 'Email me a code' });
      fireEvent.click(send);
      fireEvent.click(send);
      expect(onRequestCode).toHaveBeenCalledTimes(1);

      // `isRequesting` never turned true: the answer beat the parent's render.
      rerender(<SignInForm {...props} codeSent />);
      expect(await screen.findByRole('button', { name: 'Resend code' })).toBeVisible();
      await waitFor(() =>
        expect(screen.getByRole('button', { name: 'Resend code' })).toBeEnabled(),
      );
      await userEvent.type(screen.getByRole('textbox'), '123456');
      expect(onSubmit).toHaveBeenCalledWith({ email: 'reader@test', code: '123456' });
    },
  );

  it('renders the gate step header, invite hint and full-width primary without unrequested focus', () => {
    render(<SignInForm {...baseProps({ variant: 'gate', autoFocusEmail: false })} />);
    expect(screen.getByRole('heading', { level: 2, name: 'Sign in to sync' })).toBeVisible();
    expect(screen.getByText(/Enter your invite email and we’ll send a 6-digit code/)).toBeVisible();
    expect(screen.getByText(/no public sign-up/)).toBeVisible();
    expect(screen.getByText('Invite-only: use the address your invite went to.')).toBeVisible();
    expect(screen.queryByText(/Sync is invite-only\. Enter your email/)).toBeNull();
    const email = screen.getByLabelText('Email');
    expect(email).toHaveAttribute('aria-describedby', 'sync-email-hint');
    expect(email).not.toHaveFocus();
    // The primary button is full width in the gate layout.
    expect(screen.getByRole('button', { name: 'Email me a code' })).toHaveClass('w-full', 'h-11');
  });

  it('keeps the gate primary enabled and answers an empty submit with the inline error', () => {
    const onRequestCode = vi.fn<RequestCode>();
    render(<SignInForm {...baseProps({ variant: 'gate', onRequestCode })} />);
    const email = screen.getByLabelText('Email');
    expect(email).toHaveAttribute('placeholder', 'you@example.com');
    expect(email).toHaveClass('h-11');
    const send = screen.getByRole('button', { name: 'Email me a code' });
    expect(send).toBeEnabled();
    fireEvent.click(send);
    expect(onRequestCode).not.toHaveBeenCalled();
    expect(screen.getByText('Enter a valid email address, like name@example.com.')).toBeVisible();
    expect(email).toHaveAttribute('aria-invalid', 'true');
    expect(email).toHaveFocus();
  });

  it('focuses the email field when the gate opens at the visitor request', () => {
    render(<SignInForm {...baseProps({ variant: 'gate', autoFocusEmail: true })} />);
    expect(screen.getByLabelText('Email')).toHaveFocus();
  });

  it('shows a server error as a destructive compact alert tied to the email field and focused', () => {
    const { rerender } = render(<SignInForm {...baseProps({ variant: 'gate' })} />);
    rerender(
      <SignInForm
        {...baseProps({
          variant: 'gate',
          error: 'Could not reach the sync service. Check your connection.',
        })}
      />,
    );
    const alert = screen.getByRole('alert');
    expect(alert).toHaveTextContent("Couldn't reach the sign-in service");
    expect(alert).toHaveFocus();
    expect(screen.getByLabelText('Email')).toHaveAttribute(
      'aria-describedby',
      expect.stringContaining('sync-signin-error'),
    );
  });
});

describe('SignInForm code step', () => {
  it('keeps Settings own intro and neutral sent copy, and puts Verify first after the code', () => {
    const { rerender } = render(<SignInForm {...baseProps()} />);
    expect(screen.getByText(/There is no public sign-up/)).toBeVisible();
    rerender(<SignInForm {...baseProps({ codeSent: true })} />);
    expect(screen.queryByText(/There is no public sign-up/)).toBeNull();
    expect(screen.getByRole('status')).toHaveTextContent(/If that email has an account/);
    const verify = screen.getByRole('button', { name: 'Verify code' });
    const change = screen.getByRole('button', { name: 'Use a different email' });
    const resend = screen.getByRole('button', { name: 'Resend code' });
    expect(verify).toHaveAttribute('type', 'submit');
    expect(change).toHaveAttribute('type', 'button');
    expect(resend).toHaveAttribute('type', 'button');
    // Verify is the first action in DOM order; the recovery row follows with the
    // secondary email change before the ghost resend.
    expect(verify.compareDocumentPosition(change) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(change.compareDocumentPosition(resend) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    const submits = screen
      .getAllByRole('button')
      .filter((button) => button.getAttribute('type') === 'submit');
    expect(submits.map((button) => button.textContent)).toEqual(['Verify code']);
  });

  it('renders the gate code step header, neutral output, full-width primary, recovery grid and helper', () => {
    render(<SignInForm {...gateCodeProps()} />);

    expect(screen.getByRole('heading', { level: 2, name: 'Check your email' })).toBeVisible();
    const sent = screen.getByRole('status');
    expect(sent).toHaveTextContent('If that email has an account, a one-time code is on its way');
    expect(screen.getByText('It expires in 10 minutes.')).toBeVisible();
    const verify = screen.getByRole('button', { name: 'Verify code' });
    expect(verify).toHaveClass('w-full', 'h-11');
    expect(verify).toHaveAttribute('type', 'submit');
    const change = screen.getByRole('button', { name: 'Use a different email' });
    const resend = screen.getByRole('button', { name: 'Resend code' });
    expect(change.parentElement).toHaveClass('@sm:grid-cols-2');
    expect(resend).toHaveAttribute('type', 'button');
    expect(change.compareDocumentPosition(resend) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('asks for a one-time code in six slots that autofill can fill', () => {
    const { container } = render(<SignInForm {...gateCodeProps()} />);
    const input = screen.getByLabelText('One-time code');

    expect(input).toHaveAttribute('autocomplete', 'one-time-code');
    expect(input).toHaveAttribute('inputmode', 'numeric');
    expect(input).toHaveAttribute('maxlength', '6');
    expect(input).toHaveAttribute('aria-describedby', 'sync-otp-help');
    expect(slots(container)).toHaveLength(6);
  });

  it('moves focus to the code input when the code step opens and back to the email on edit', async () => {
    const user = userEvent.setup();
    const onRequestCode = vi.fn<RequestCode>();
    const onEditEmail = vi.fn<() => void>();
    const selectSpy = vi.spyOn(HTMLInputElement.prototype, 'select');
    const props = baseProps({ variant: 'gate', onRequestCode, onEditEmail });
    const { rerender } = render(<SignInForm {...props} />);
    const email = screen.getByLabelText('Email');
    await user.type(email, 'reader@test');
    fireEvent.click(screen.getByRole('button', { name: 'Email me a code' }));
    expect(onRequestCode).toHaveBeenCalledWith('reader@test');

    rerender(<SignInForm {...props} codeSent />);
    const code = screen.getByLabelText('One-time code');
    expect(code).toHaveFocus();

    fireEvent.click(screen.getByRole('button', { name: 'Use a different email' }));
    expect(onEditEmail).toHaveBeenCalledTimes(1);
    rerender(<SignInForm {...props} codeSent={false} />);
    const returned = screen.getByLabelText('Email');
    expect(returned).toHaveFocus();
    expect(returned).toHaveValue('reader@test');
    expect(selectSpy).toHaveBeenCalled();
  });

  it('pastes a full code and submits it once without pressing Verify', async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn<(input: SubmitInput) => void>();
    const props = gateCodeProps({ onSubmit });
    const { rerender } = render(<SignInForm {...props} />);
    const input = screen.getByLabelText('One-time code');
    await user.click(input);
    await user.paste(' 123 456 ');

    expect(input).toHaveValue('123456');
    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(onSubmit).toHaveBeenCalledWith({ email: '', code: '123456' });
    expect(screen.getByRole('button', { name: 'Verify code' })).toBeDisabled();

    // A second submit while the first is in flight is ignored; when the mutation settles
    // the guard resets and an explicit retry is allowed.
    fireEvent.submit(input.closest('form')!);
    expect(onSubmit).toHaveBeenCalledTimes(1);
    rerender(<SignInForm {...props} isSubmitting />);
    expect(screen.getByRole('button', { name: /Verifying…/ })).toHaveAttribute('aria-busy', 'true');
    rerender(<SignInForm {...props} isSubmitting={false} />);
    fireEvent.click(screen.getByRole('button', { name: 'Verify code' }));
    expect(onSubmit).toHaveBeenCalledTimes(2);
  });

  it('cannot verify a partial code by button or Enter, and completes once the last digit fills it', async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn<(input: SubmitInput) => void>();
    render(<SignInForm {...gateCodeProps({ onSubmit })} />);
    const input = screen.getByLabelText('One-time code');
    const verify = screen.getByRole('button', { name: 'Verify code' });

    await user.click(input);
    await user.type(input, '12345');
    expect(input).toHaveValue('12345');
    expect(verify).toBeDisabled();
    await user.keyboard('{Enter}');
    fireEvent.submit(input.closest('form')!);
    expect(onSubmit).not.toHaveBeenCalled();

    await user.keyboard('6');
    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(onSubmit).toHaveBeenCalledWith({ email: '', code: '123456' });
    // The commit submit is in flight, so Verify stays disabled until the request settles.
    expect(verify).toBeDisabled();
  });

  it('submits a full code with Enter after a failed attempt', async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn<(input: SubmitInput) => void>();
    const props = gateCodeProps({ onSubmit });
    const { rerender } = render(<SignInForm {...props} />);
    const input = screen.getByLabelText('One-time code');
    await user.click(input);
    await user.paste('123456');
    expect(onSubmit).toHaveBeenCalledTimes(1);

    rerender(<SignInForm {...props} isSubmitting />);
    rerender(<SignInForm {...props} isSubmitting={false} />);
    await user.click(input);
    await user.keyboard('{Enter}');
    expect(onSubmit).toHaveBeenCalledTimes(2);
    expect(onSubmit).toHaveBeenLastCalledWith({ email: '', code: '123456' });
  });

  it('drops letters typed into the code', async () => {
    const user = userEvent.setup();
    render(<SignInForm {...gateCodeProps()} />);
    const input = screen.getByLabelText('One-time code');

    await user.type(input, '1a2b3c');
    expect(input).toHaveValue('123');
    expect(screen.getByRole('button', { name: 'Verify code' })).toBeDisabled();
  });

  it('offers resend and a different email after a neutral request', () => {
    const onRequestCode = vi.fn<RequestCode>();
    const onEditEmail = vi.fn<() => void>();
    const props = baseProps({ variant: 'gate', onRequestCode, onEditEmail });
    const { rerender } = render(<SignInForm {...props} />);
    fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'reader@test' } });
    rerender(<SignInForm {...props} codeSent />);

    fireEvent.click(screen.getByRole('button', { name: 'Resend code' }));
    expect(onRequestCode).toHaveBeenCalledWith('reader@test');
    fireEvent.click(screen.getByRole('button', { name: 'Use a different email' }));
    expect(onEditEmail).toHaveBeenCalled();
  });

  it('shows a rejected code as an alert, marks the OTP invalid and moves focus to the alert', () => {
    const { container, rerender } = render(<SignInForm {...gateCodeProps()} />);
    rerender(
      <SignInForm
        {...gateCodeProps({ error: 'That code is not valid or has expired. Request a new code.' })}
      />,
    );
    const alert = screen.getByRole('alert');
    expect(alert).toHaveTextContent('That code is not valid or has expired. Request a new code.');
    expect(alert).toHaveFocus();
    const input = screen.getByLabelText('One-time code');
    expect(input).toHaveAttribute('aria-invalid', 'true');
    expect(input).toHaveAttribute('aria-describedby', `sync-otp-help ${alert.id}`);
    for (const slot of slots(container)) {
      expect(slot).toHaveClass('border-destructive');
      // Filled/active/complete slot styles carry more specificity; each is overridden.
      expect(slot).toHaveClass('data-filled:border-destructive');
      expect(slot).toHaveClass('group-data-complete/otp:border-destructive');
    }
  });

  it('disables the code field while a request is in flight', () => {
    render(<SignInForm {...gateCodeProps({ isSubmitting: true })} />);
    expect(screen.getByLabelText('One-time code')).toBeDisabled();
    const verifying = screen.getByRole('button', { name: /Verifying…/ });
    expect(verifying).toBeDisabled();
    expect(verifying).toHaveAttribute('aria-busy', 'true');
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
      render(<SignInForm {...gateCodeProps({ error: message })} />);
      expect(screen.getByRole('alert')).toHaveTextContent(message);
      cleanup();
    }
  });

  it('rewrites HTTP status failures with the actual status code', () => {
    const props = gateCodeProps();
    const { rerender } = render(<SignInForm {...props} error="Sign-in failed (HTTP 403)." />);
    expect(screen.getByRole('alert')).toHaveTextContent('Sign-in failed (HTTP 403).');

    rerender(<SignInForm {...props} error="Could not send a code (HTTP 500)." />);
    expect(screen.getByRole('alert')).toHaveTextContent('Could not send a code (HTTP 500).');

    rerender(<SignInForm {...props} error="Sign-in failed (HTTP 4030)." />);
    expect(screen.getByRole('alert')).toHaveTextContent('Sign-in failed (HTTP 4030).');
  });
});

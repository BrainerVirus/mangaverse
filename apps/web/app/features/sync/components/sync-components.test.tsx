/**
 * @vitest-environment jsdom
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { SyncSettingsSection } from './SyncSettingsSection.js';
import { SignInForm } from './SignInForm.js';
import { UploadPreviewDialog } from './UploadPreviewDialog.js';
import type { PendingSignIn, SignInChoice } from '../actions.js';

afterEach(() => {
  cleanup();
});

const PENDING: PendingSignIn = {
  email: 'reader@example.test',
  generation: 0,
  mode: 'first',
  previousEmail: null,
  previousAccountId: null,
  counts: {
    identities: 3,
    mappings: 3,
    libraryEntries: 2,
    categories: 1,
    memberships: 2,
    chapterReadStates: 5,
    readerPreferences: 1,
    themePreferences: 1,
    themes: 0,
    appSettings: 2,
  },
};

function renderSection() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <SyncSettingsSection db={null} dbReady={false} />
    </QueryClientProvider>,
  );
}

describe('SyncSettingsSection', () => {
  it('says sync is not configured when the build has no Supabase config', () => {
    renderSection();
    expect(screen.getByRole('heading', { name: 'Sync' })).toBeVisible();
    expect(screen.getByText(/Sync isn’t configured in this build/)).toBeVisible();
    expect(screen.getByText(/works fully offline and without an account/)).toBeVisible();
  });
});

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

    // Once the parent reports busy and settles again, a fresh request is allowed.
    rerender(<SignInForm {...props} isRequesting />);
    rerender(<SignInForm {...props} isRequesting={false} />);
    fireEvent.click(screen.getByRole('button', { name: 'Send code' }));
    expect(onRequestCode).toHaveBeenCalledTimes(2);
  });

  it('submits the code only once for a fast double tap', () => {
    const onSubmit = vi.fn<(input: { email: string; code: string }) => void>();
    const props = {
      isRequesting: false,
      isSubmitting: false,
      error: null,
      onRequestCode: () => {},
      onSubmit,
      onEditEmail: () => {},
    };
    const { rerender } = render(<SignInForm {...props} codeSent />);
    fireEvent.change(screen.getByLabelText('One-time code'), { target: { value: '123456' } });
    const verify = screen.getByRole('button', { name: 'Verify code' });

    fireEvent.click(verify);
    fireEvent.click(verify);
    expect(onSubmit).toHaveBeenCalledTimes(1);

    rerender(<SignInForm {...props} codeSent isSubmitting />);
    rerender(<SignInForm {...props} codeSent isSubmitting={false} />);
    fireEvent.click(screen.getByRole('button', { name: 'Verify code' }));
    expect(onSubmit).toHaveBeenCalledTimes(2);
  });

  it('asks for the code with neutral copy once a code was requested', () => {
    const onSubmit = vi.fn<(input: { email: string; code: string }) => void>();
    const props = {
      isRequesting: false,
      isSubmitting: false,
      error: null,
      onRequestCode: () => {},
      onSubmit,
      onEditEmail: () => {},
    };
    const { rerender } = render(<SignInForm {...props} codeSent={false} />);
    fireEvent.change(screen.getByLabelText('Email'), { target: { value: ' reader@test ' } });
    rerender(<SignInForm {...props} codeSent />);

    expect(screen.getByText(/If that email has an account/)).toBeVisible();
    const verify = screen.getByRole('button', { name: 'Verify code' });
    expect(verify).toBeDisabled();

    fireEvent.change(screen.getByLabelText('One-time code'), { target: { value: ' 123456 ' } });
    fireEvent.click(verify);

    expect(onSubmit).toHaveBeenCalledWith({ email: 'reader@test', code: '123456' });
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

  it('shows a validation error inline', () => {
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
    expect(screen.getByRole('alert')).toHaveTextContent(
      'That code is not valid or has expired. Request a new code.',
    );
  });
});

describe('UploadPreviewDialog', () => {
  it('lists the rows that will upload and offers upload or keep-local', () => {
    const onChoose = vi.fn<(choice: SignInChoice) => void>();
    render(
      <UploadPreviewDialog
        pending={PENDING}
        isSubmitting={false}
        error={null}
        onCancel={() => {}}
        onChoose={onChoose}
      />,
    );

    expect(screen.getByRole('dialog')).toHaveAccessibleName(/Upload this device’s library/);
    expect(screen.getByText('Reading progress')).toBeVisible();
    expect(screen.getByText('5')).toBeVisible();
    expect(screen.getByText(/The project owner can read what syncs/)).toBeVisible();

    fireEvent.click(screen.getByRole('button', { name: 'Keep local only' }));
    expect(onChoose).toHaveBeenCalledWith('keep');
    fireEvent.click(screen.getByRole('button', { name: /Upload to reader@example.test/ }));
    expect(onChoose).toHaveBeenCalledWith('upload');
  });

  it('asks what to do with a different account instead of uploading silently', () => {
    const onChoose = vi.fn<(choice: SignInChoice) => void>();
    render(
      <UploadPreviewDialog
        pending={{ ...PENDING, mode: 'second-account', previousEmail: 'old@example.test' }}
        isSubmitting={false}
        error={null}
        onCancel={() => {}}
        onChoose={onChoose}
      />,
    );

    expect(screen.getByRole('dialog')).toHaveAccessibleName(/different account/);
    expect(screen.getByText(/last used with old@example.test/)).toBeVisible();
    expect(screen.getByText(/The library stays/)).toBeVisible();

    fireEvent.click(screen.getByRole('button', { name: 'Remove local data' }));
    expect(onChoose).toHaveBeenCalledWith('remove-previous');
  });
});

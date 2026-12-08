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
  auth: {
    userId: '11111111-1111-4111-8111-111111111111',
    email: 'reader@example.test',
    accessToken: 'access',
    refreshToken: 'refresh',
    expiresAt: 1,
    uploadLocalData: true,
  },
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
  it('states that sign-up is not available and submits the trimmed values', () => {
    const onSubmit = vi.fn<(input: { email: string; code: string }) => void>();
    render(<SignInForm isSubmitting={false} error={null} onSubmit={onSubmit} />);

    expect(screen.getByText(/There is no public sign-up/)).toBeVisible();
    const submit = screen.getByRole('button', { name: 'Sign in' });
    expect(submit).toBeDisabled();

    fireEvent.change(screen.getByLabelText('Email'), { target: { value: ' reader@test ' } });
    fireEvent.change(screen.getByLabelText('Invite code'), { target: { value: ' code-1 ' } });
    expect(submit).toBeEnabled();
    fireEvent.click(submit);

    expect(onSubmit).toHaveBeenCalledWith({ email: 'reader@test', code: 'code-1' });
  });

  it('shows an authentication error inline', () => {
    render(
      <SignInForm
        isSubmitting={false}
        error="That invite code is not valid."
        onSubmit={() => {}}
      />,
    );
    expect(screen.getByRole('alert')).toHaveTextContent('That invite code is not valid.');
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

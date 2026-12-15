/**
 * @vitest-environment jsdom
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { SyncSettingsSection } from './SyncSettingsSection.js';
import { UploadPreviewDialog } from './UploadPreviewDialog.js';
import type { PendingSignIn, SignInChoice } from '../actions.js';

afterEach(() => {
  cleanup();
});

const PENDING: PendingSignIn = {
  previewId: crypto.randomUUID(),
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
    providerSettings: 1,
  },
};

function renderSection(surface?: 'card' | 'plain') {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <SyncSettingsSection db={null} dbReady={false} {...(surface ? { surface } : {})} />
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

  it('frames the section as a settings card with its description by default', () => {
    renderSection();
    expect(screen.getByText(/Copy library metadata and reading progress/)).toBeVisible();
  });

  it('renders plain unframed content on the landing, without the card description or a second Sync heading', () => {
    // The landing's sign-in Card owns the heading now (proposal §3.5), so the
    // plain surface carries no title of its own.
    renderSection('plain');
    expect(screen.queryByRole('heading', { name: 'Sync' })).toBeNull();
    expect(screen.queryByText(/Copy library metadata and reading progress/)).toBeNull();
    expect(screen.getByText(/Sync isn’t configured in this build/)).toBeVisible();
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

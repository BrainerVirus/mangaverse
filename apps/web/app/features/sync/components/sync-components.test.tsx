/**
 * @vitest-environment jsdom
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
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

const LONG_EMAIL = 'mika.tanabe.reading-list+mangaverse-sync@very-long-example-mailhost.co.jp';

function renderSection(surface?: 'card' | 'plain', isDesktop?: boolean) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <SyncSettingsSection
        db={null}
        dbReady={false}
        {...(surface ? { surface } : {})}
        {...(isDesktop === undefined ? {} : { isDesktop })}
      />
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

  it('omits the optional-sync description on web and shows it on desktop', () => {
    renderSection();
    expect(screen.queryByText(/Copy library metadata and reading progress/)).toBeNull();
    cleanup();
    renderSection('card', true);
    expect(screen.getByText(/Copy library metadata and reading progress/)).toBeVisible();
  });

  it('renders plain unframed content on the landing, without the card description or a second Sync heading', () => {
    renderSection('plain');
    expect(screen.queryByRole('heading', { name: 'Sync' })).toBeNull();
    expect(screen.queryByText(/Copy library metadata and reading progress/)).toBeNull();
    expect(screen.getByText(/Sync isn’t configured in this build/)).toBeVisible();
  });

  it('stacks the unavailable message and its retry button in the shared 16px rhythm', () => {
    const { container } = renderSection();
    const body = container.querySelector('[data-slot="sync-body"]');
    expect(body).toHaveClass('flex', 'flex-col', 'gap-4');
    expect(body?.children[0]?.tagName).toBe('P');
  });
});

describe('UploadPreviewDialog', () => {
  it('on desktop, lists the rows that will upload and offers Upload library or Keep local only', () => {
    const onChoose = vi.fn<(choice: SignInChoice) => void>();
    render(
      <UploadPreviewDialog
        pending={PENDING}
        isSubmitting={false}
        error={null}
        isDesktop
        onCancel={() => {}}
        onChoose={onChoose}
      />,
    );

    expect(screen.getByRole('dialog')).toHaveAccessibleName(/Upload this device’s library/);
    expect(screen.getByText(/These rows will be added to reader@example\.test/)).toBeVisible();
    expect(screen.getByText('Reading progress')).toBeVisible();
    expect(screen.getByText('5')).toBeVisible();
    expect(screen.getByText(/The project owner can read what syncs/)).toBeVisible();

    const footer = document.querySelector('[data-slot="dialog-footer"]')!;
    const buttons = within(footer as HTMLElement).getAllByRole('button');
    expect(buttons.map((button) => button.textContent)).toEqual([
      'Cancel',
      'Keep local only',
      'Upload library',
    ]);
    expect(buttons[0]).toHaveClass('hover:bg-accent');
    expect(buttons[1]).toHaveClass('bg-secondary');
    expect(buttons[2]).toHaveClass('bg-primary');

    fireEvent.click(screen.getByRole('button', { name: 'Keep local only' }));
    expect(onChoose).toHaveBeenCalledWith('keep');
    fireEvent.click(screen.getByRole('button', { name: 'Upload library' }));
    expect(onChoose).toHaveBeenCalledWith('upload');
  });

  it('on web, omits Keep local only and desktop privacy notices', () => {
    const onChoose = vi.fn<(choice: SignInChoice) => void>();
    render(
      <UploadPreviewDialog
        pending={PENDING}
        isSubmitting={false}
        error={null}
        isDesktop={false}
        onCancel={() => {}}
        onChoose={onChoose}
      />,
    );

    expect(screen.queryByText(/The project owner can read what syncs/)).toBeNull();
    expect(screen.queryByRole('button', { name: 'Keep local only' })).toBeNull();
    const footer = document.querySelector('[data-slot="dialog-footer"]')!;
    expect(
      within(footer as HTMLElement)
        .getAllByRole('button')
        .map((button) => button.textContent),
    ).toEqual(['Cancel', 'Upload library']);
  });

  it('shows the desktop privacy notice when isDesktop is true and hides it when false', () => {
    const { rerender } = render(
      <UploadPreviewDialog
        pending={PENDING}
        isSubmitting={false}
        error={null}
        isDesktop
        onCancel={() => {}}
        onChoose={() => {}}
      />,
    );
    expect(screen.getByText(/The project owner can read what syncs/)).toBeVisible();

    rerender(
      <UploadPreviewDialog
        pending={PENDING}
        isSubmitting={false}
        error={null}
        isDesktop={false}
        onCancel={() => {}}
        onChoose={() => {}}
      />,
    );
    expect(screen.queryByText(/The project owner can read what syncs/)).toBeNull();
  });

  it('wraps a very long account email in the description, never in a footer button label', () => {
    render(
      <UploadPreviewDialog
        pending={{ ...PENDING, email: LONG_EMAIL }}
        isSubmitting={false}
        error={null}
        onCancel={() => {}}
        onChoose={() => {}}
      />,
    );

    const description = screen.getByText((content) => content.includes(LONG_EMAIL));
    expect(description).toHaveClass('wrap-anywhere');
    const footer = document.querySelector('[data-slot="dialog-footer"]')!;
    expect(footer).toHaveTextContent('Upload library');
    expect(footer.textContent).not.toContain(LONG_EMAIL);
    expect(screen.getByRole('button', { name: 'Upload library' })).toBeVisible();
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
    expect(screen.getByText(/last used with old@example\.test/)).toBeVisible();
    expect(screen.getByText(/The library stays/)).toBeVisible();
    const footer = document.querySelector('[data-slot="dialog-footer"]')!;
    expect(
      within(footer as HTMLElement)
        .getAllByRole('button')
        .map((button) => button.textContent),
    ).toEqual(['Cancel', 'Keep unsynced', 'Remove local data', 'Upload library']);
    expect(screen.getByRole('button', { name: 'Remove local data' })).toHaveClass('bg-destructive');

    fireEvent.click(screen.getByRole('button', { name: 'Remove local data' }));
    expect(onChoose).toHaveBeenCalledWith('remove-previous');
    fireEvent.click(screen.getByRole('button', { name: 'Keep unsynced' }));
    expect(onChoose).toHaveBeenCalledWith('keep');
  });

  it('shows completion errors as a destructive alert and labels pending actions Connecting…', () => {
    const { rerender } = render(
      <UploadPreviewDialog
        pending={PENDING}
        isSubmitting={false}
        error={null}
        onCancel={() => {}}
        onChoose={() => {}}
      />,
    );
    rerender(
      <UploadPreviewDialog
        pending={PENDING}
        isSubmitting={false}
        error="Server refused the upload."
        onCancel={() => {}}
        onChoose={() => {}}
      />,
    );
    const alert = screen.getByRole('alert');
    expect(alert).toHaveTextContent('Server refused the upload.');
    expect(alert).toHaveAttribute('data-alert', '');

    rerender(
      <UploadPreviewDialog
        pending={PENDING}
        isSubmitting
        error={null}
        isDesktop
        onCancel={() => {}}
        onChoose={() => {}}
      />,
    );
    const connecting = screen.getByRole('button', { name: 'Connecting…' });
    expect(connecting).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Keep local only' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeDisabled();
  });
});

/**
 * @vitest-environment jsdom
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const CONFIG = { url: 'https://sync.example', anonKey: 'anon-key' } as never;
const DB = { id: 'fake-db' } as never;

const EMPTY_OVERVIEW = {
  configured: true,
  available: true,
  signedIn: false,
  email: null,
  lastSyncedAt: null,
  pending: 0,
  generationStopped: false,
  uploadLocalData: true,
};

const mocks = vi.hoisted(() => ({
  onFailure: vi.fn<(error: unknown, options: unknown) => void>(),
  config: null as unknown,
  overview: null as unknown,
  loadSyncOverview: vi.fn<(...args: never[]) => Promise<unknown>>(),
  requestSignInCode: vi.fn<(...args: never[]) => Promise<unknown>>(),
  startSignIn: vi.fn<(...args: never[]) => Promise<unknown>>(),
  completeSignIn: vi.fn<(...args: never[]) => Promise<unknown>>(),
  cancelSignIn: vi.fn<(...args: never[]) => Promise<unknown>>(async () => undefined),
  runSyncNow: vi.fn<(...args: never[]) => Promise<unknown>>(),
  deleteMySyncData: vi.fn<(...args: never[]) => Promise<unknown>>(),
  signOut: vi.fn<(db: unknown) => Promise<void>>(async () => undefined),
  removeLocalSyncData: vi.fn<(db: unknown) => Promise<void>>(async () => undefined),
  uploadAfterGenerationStop: vi.fn<(...args: never[]) => Promise<unknown>>(),
}));

vi.mock('@/lib/app-feedback', () => ({ feedback: { onFailure: mocks.onFailure } }));

vi.mock('../../actions.js', () => ({
  requestSignInCode: mocks.requestSignInCode,
  startSignIn: mocks.startSignIn,
  completeSignIn: mocks.completeSignIn,
  cancelSignIn: mocks.cancelSignIn,
  runSyncNow: mocks.runSyncNow,
  deleteMySyncData: mocks.deleteMySyncData,
  signOut: mocks.signOut,
  removeLocalSyncData: mocks.removeLocalSyncData,
  uploadAfterGenerationStop: mocks.uploadAfterGenerationStop,
}));

vi.mock('../../config.js', () => ({
  readSyncConfig: () => mocks.config,
}));

vi.mock('../../status.js', () => ({
  loadSyncOverview: mocks.loadSyncOverview,
  EMPTY_SYNC_OVERVIEW: {
    configured: false,
    available: false,
    signedIn: false,
    email: null,
    lastSyncedAt: null,
    pending: 0,
    generationStopped: false,
    uploadLocalData: true,
  },
}));

import { SyncSettingsSection } from '../SyncSettingsSection.js';
import type { PendingSignIn } from '../../actions.js';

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
    providerSettings: 1,
  },
};

const signedInOverview = (overrides: Record<string, unknown> = {}) => ({
  ...EMPTY_OVERVIEW,
  signedIn: true,
  email: 'reader@example.test',
  lastSyncedAt: new Date(Date.now() - 30_000).toISOString(),
  pending: 3,
  ...overrides,
});

function renderSection(
  props: { db?: unknown; dbReady?: boolean; surface?: 'card' | 'plain'; isDesktop?: boolean } = {},
) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  const invalidate = vi.spyOn(client, 'invalidateQueries');
  const utils = render(
    <QueryClientProvider client={client}>
      <SyncSettingsSection
        db={(props.db === undefined ? DB : props.db) as never}
        dbReady={props.dbReady ?? true}
        {...(props.surface === undefined ? {} : { surface: props.surface })}
        {...(props.isDesktop === undefined ? {} : { isDesktop: props.isDesktop })}
      />
    </QueryClientProvider>,
  );
  return { ...utils, client, invalidate };
}

async function requestCode(email = 'reader@example.test') {
  fireEvent.change(screen.getByLabelText('Email'), { target: { value: email } });
  fireEvent.click(screen.getByRole('button', { name: 'Send code' }));
  await screen.findByLabelText('One-time code');
}

async function verifyCode(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByLabelText('One-time code'));
  // Pasting a full code commits it: the single-flight form submits on value commit.
  await user.paste('123456');
}

beforeEach(() => {
  mocks.config = CONFIG;
  mocks.overview = EMPTY_OVERVIEW;
  mocks.loadSyncOverview.mockReset().mockImplementation(async () => mocks.overview);
  // Resolve on a macrotask, like a real round trip: the form's single-flight
  // latch resets on the busy true→false render transition, which an instantly
  // resolved mock would skip.
  mocks.requestSignInCode.mockReset().mockImplementation(async () => {
    await new Promise((resolve) => setTimeout(resolve, 10));
    return { kind: 'sent' };
  });
  mocks.startSignIn.mockReset();
  mocks.completeSignIn.mockReset();
  mocks.runSyncNow.mockReset();
  mocks.deleteMySyncData.mockReset();
  mocks.signOut.mockReset();
  mocks.removeLocalSyncData.mockReset();
  mocks.uploadAfterGenerationStop
    .mockReset()
    .mockResolvedValue({ kind: 'synced', pushed: 1, pulled: 0, pending: 0 });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('SyncSettingsSection availability gates', () => {
  it('Given a configured build but no ready db, Then it explains status loads with the library and never queries', async () => {
    renderSection({ db: null, dbReady: false });

    expect(await screen.findByText(/Sync status loads with your library/)).toBeVisible();
    expect(mocks.loadSyncOverview).not.toHaveBeenCalled();
  });

  it('Given a ready db but not-ready flag, Then it still shows the loading explanation', async () => {
    renderSection({ dbReady: false });

    expect(await screen.findByText(/Sync status loads with your library/)).toBeVisible();
    expect(mocks.loadSyncOverview).not.toHaveBeenCalled();
  });

  it('Given the overview is still loading, Then the loading explanation shows until it settles', async () => {
    let release!: (value: unknown) => void;
    mocks.loadSyncOverview.mockImplementation(() => new Promise((resolve) => (release = resolve)));
    renderSection();

    expect(await screen.findByText(/Sync status loads with your library/)).toBeVisible();

    release(EMPTY_OVERVIEW);
    expect(await screen.findByLabelText('Email')).toBeVisible();
    expect(mocks.loadSyncOverview).toHaveBeenCalledWith(DB, true);
  });

  it('Given an unavailable overview, Then it explains sync needs the local database', async () => {
    mocks.overview = { ...EMPTY_OVERVIEW, available: false };
    renderSection();

    expect(await screen.findByText(/Sync needs this device’s local database/)).toBeVisible();
  });
});

describe('SyncSettingsSection sign-in flow', () => {
  it('sends a code for the trimmed email and moves to the code step', async () => {
    renderSection();
    await screen.findByLabelText('Email');

    await requestCode(' reader@example.test ');

    expect(mocks.requestSignInCode).toHaveBeenCalledWith(DB, CONFIG, 'reader@example.test');
    expect(screen.getByText(/one-time code is on its way to reader@example.test/)).toBeVisible();
  });

  it('a failed code request shows its message and stays on the email step', async () => {
    mocks.requestSignInCode.mockResolvedValue({
      kind: 'error',
      message: 'Too many sign-in emails were requested. Wait up to an hour and try again.',
    });
    renderSection();
    await screen.findByLabelText('Email');
    fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'reader@example.test' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send code' }));

    expect(await screen.findByText(/Too many sign-in emails were requested/)).toBeVisible();
    expect(screen.queryByLabelText('One-time code')).toBeNull();
  });

  it('a rejected code shows the invalid-code message and opens no preview', async () => {
    const user = userEvent.setup();
    mocks.startSignIn.mockResolvedValue({
      kind: 'error',
      message: 'That code is not valid or has expired. Request a new code.',
    });
    renderSection();
    await screen.findByLabelText('Email');
    await requestCode();
    await verifyCode(user);

    expect(mocks.startSignIn).toHaveBeenCalledWith(DB, CONFIG, {
      email: 'reader@example.test',
      code: '123456',
    });
    expect(await screen.findByText(/That code is not valid or has expired/)).toBeVisible();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('completing with upload signs in, closes the preview and shows the status panel', async () => {
    const user = userEvent.setup();
    mocks.startSignIn.mockResolvedValue({ kind: 'ready', pending: PENDING });
    mocks.completeSignIn.mockImplementation(async () => {
      mocks.overview = signedInOverview();
      return { kind: 'signed-in', sync: { kind: 'synced', pushed: 3, pulled: 0, pending: 0 } };
    });
    renderSection();
    await screen.findByLabelText('Email');
    await requestCode();
    await verifyCode(user);

    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveAccessibleName(/Upload this device’s library/);
    fireEvent.click(screen.getByRole('button', { name: 'Upload library' }));

    await waitFor(() =>
      expect(mocks.completeSignIn).toHaveBeenCalledWith(DB, CONFIG, PENDING, 'upload'),
    );
    expect(await screen.findByRole('button', { name: 'Sync now' })).toBeVisible();
    expect(screen.getByText('reader@example.test')).toBeVisible();
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('a failed completion keeps the preview open with its error; choosing again can succeed', async () => {
    const user = userEvent.setup();
    mocks.startSignIn.mockResolvedValue({ kind: 'ready', pending: PENDING });
    mocks.completeSignIn
      .mockResolvedValueOnce({ kind: 'error', message: 'Server refused the upload.' })
      .mockImplementation(async () => {
        mocks.overview = signedInOverview();
        return { kind: 'signed-in', sync: { kind: 'synced', pushed: 0, pulled: 0, pending: 0 } };
      });
    renderSection();
    await screen.findByLabelText('Email');
    await requestCode();
    await verifyCode(user);
    await screen.findByRole('dialog');

    fireEvent.click(screen.getByRole('button', { name: 'Keep local only' }));
    expect(await screen.findByText('Server refused the upload.')).toBeVisible();
    expect(screen.getByRole('dialog')).toBeVisible();

    fireEvent.click(screen.getByRole('button', { name: 'Keep local only' }));
    await waitFor(() =>
      expect(mocks.completeSignIn).toHaveBeenLastCalledWith(DB, CONFIG, PENDING, 'keep'),
    );
    expect(await screen.findByRole('button', { name: 'Sync now' })).toBeVisible();
  });

  it('cancelling the preview returns to the code step without completing sign-in', async () => {
    const user = userEvent.setup();
    mocks.startSignIn.mockResolvedValue({ kind: 'ready', pending: PENDING });
    renderSection();
    await screen.findByLabelText('Email');
    await requestCode();
    await verifyCode(user);
    await screen.findByRole('dialog');

    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(mocks.completeSignIn).not.toHaveBeenCalled();
    expect(screen.getByLabelText('One-time code')).toBeVisible();
  });

  it('resending and editing the email from the code step reset the flow', async () => {
    renderSection();
    await screen.findByLabelText('Email');
    await requestCode();

    fireEvent.click(screen.getByRole('button', { name: 'Resend code' }));
    await waitFor(() => expect(mocks.requestSignInCode).toHaveBeenCalledTimes(2));
    // The resend round trip settles (button enabled again) before editing:
    // editing mid-flight would be overtaken by the resend's success handler.
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Use a different email' })).toBeEnabled(),
    );

    fireEvent.click(screen.getByRole('button', { name: 'Use a different email' }));
    expect(await screen.findByLabelText('Email')).toBeVisible();
    expect(screen.queryByLabelText('One-time code')).toBeNull();
  });
});

describe('SyncSettingsSection signed-in panel', () => {
  beforeEach(() => {
    mocks.overview = signedInOverview();
  });

  it('shows the account, last sync and waiting count', async () => {
    renderSection();

    expect(await screen.findByText('reader@example.test')).toBeVisible();
    expect(screen.getByText('Just now')).toBeVisible();
    expect(screen.getByText('3 changes waiting')).toBeVisible();
  });

  it('stacks the status panel and signed-in devices panel with the 16px section rhythm', async () => {
    renderSection();
    await screen.findByRole('button', { name: 'Sync now' });

    const heading = screen.getByRole('heading', { name: 'Signed-in devices' });
    const body = heading.closest('[data-slot="sync-body"]');
    expect(body).toHaveClass('flex', 'flex-col', 'gap-4');
    const statusRoot = screen
      .getByRole('button', { name: 'Sync now' })
      .closest('div.flex.flex-col.gap-3');
    const devicesRoot = heading.closest('div.flex.flex-col.gap-3');
    expect(statusRoot?.parentElement).toBe(body);
    expect(devicesRoot?.parentElement).toBe(body);
    expect(statusRoot).not.toBe(devicesRoot);
  });

  it('sync now reports uploaded and downloaded counts', async () => {
    mocks.runSyncNow.mockResolvedValue({ kind: 'synced', pushed: 2, pulled: 1, pending: 0 });
    renderSection();
    await screen.findByRole('button', { name: 'Sync now' });

    fireEvent.click(screen.getByRole('button', { name: 'Sync now' }));

    expect(await screen.findByText('Synced: 2 uploaded, 1 downloaded.')).toBeVisible();
    expect(mocks.runSyncNow).toHaveBeenCalledWith(DB, CONFIG);
  });

  it('an up-to-date sync says so instead of reporting zeroes', async () => {
    mocks.runSyncNow.mockResolvedValue({ kind: 'synced', pushed: 0, pulled: 0, pending: 0 });
    renderSection();
    await screen.findByRole('button', { name: 'Sync now' });

    fireEvent.click(screen.getByRole('button', { name: 'Sync now' }));

    expect(await screen.findByText('Already up to date.')).toBeVisible();
  });

  it('a failed sync shows its message as an alert', async () => {
    mocks.runSyncNow.mockResolvedValue({ kind: 'failed', message: 'Server exploded.' });
    renderSection();
    await screen.findByRole('button', { name: 'Sync now' });

    fireEvent.click(screen.getByRole('button', { name: 'Sync now' }));

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Server exploded.');
  });

  it('a signed-out sync outcome shows its message', async () => {
    mocks.runSyncNow.mockResolvedValue({
      kind: 'signed-out',
      reason: 'session-expired',
      message: 'Your session has expired. Sign in again.',
    });
    renderSection();
    await screen.findByRole('button', { name: 'Sync now' });

    fireEvent.click(screen.getByRole('button', { name: 'Sync now' }));

    expect(await screen.findByText('Your session has expired. Sign in again.')).toBeVisible();
  });

  it('a stopped sync outcome shows no status line', async () => {
    mocks.runSyncNow.mockResolvedValue({ kind: 'stopped', reason: 'generation', pending: 4 });
    renderSection();
    await screen.findByRole('button', { name: 'Sync now' });

    fireEvent.click(screen.getByRole('button', { name: 'Sync now' }));
    await waitFor(() => expect(mocks.runSyncNow).toHaveBeenCalledTimes(1));

    expect(screen.queryByText(/Synced:/)).toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('warns when sign out fails to clear the device key', async () => {
    const error = new Error('clear failed');
    mocks.signOut.mockRejectedValueOnce(error);
    renderSection();
    fireEvent.click(await screen.findByRole('button', { name: 'Sign out' }));
    await waitFor(() =>
      expect(mocks.onFailure).toHaveBeenCalledWith(
        error,
        expect.objectContaining({
          feedback: { surface: 'toast', message: expect.stringContaining('sync key') },
        }),
      ),
    );
  });

  it('sign out runs the action for this db', async () => {
    renderSection();
    await screen.findByRole('button', { name: 'Sign out' });

    fireEvent.click(screen.getByRole('button', { name: 'Sign out' }));

    expect(mocks.signOut).toHaveBeenCalledWith(DB);
  });

  it('a generation-stopped account offers uploading again and disables sync now', async () => {
    mocks.overview = signedInOverview({ generationStopped: true });
    renderSection();

    expect(await screen.findByText('Sync stopped')).toBeVisible();
    expect(screen.getByRole('button', { name: 'Sync now' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Upload this device’s library' }));
    await waitFor(() => expect(mocks.uploadAfterGenerationStop).toHaveBeenCalledWith(DB, CONFIG));
  });

  it('only desktop explains that the existing library was kept local', async () => {
    mocks.overview = signedInOverview({ uploadLocalData: false });
    renderSection();
    await screen.findByRole('button', { name: 'Sync now' });
    expect(screen.queryByText(/kept out of the account/)).toBeNull();
    cleanup();
    renderSection({ isDesktop: true });

    expect(await screen.findByText(/kept out of the account/)).toBeVisible();
  });

  it('omits explanatory sync notices on web and keeps them on desktop', async () => {
    mocks.overview = signedInOverview({ encrypted: true });
    renderSection();
    await screen.findByRole('button', { name: 'Sync now' });
    expect(screen.queryByText(/Page images and reading history stay on this device/)).toBeNull();
    expect(screen.queryByText(/What syncs is encrypted/)).toBeNull();
    expect(screen.queryByText(/Copy library metadata and reading progress/)).toBeNull();

    cleanup();
    renderSection({ isDesktop: true });
    await screen.findByRole('button', { name: 'Sync now' });
    expect(screen.getByText(/What syncs is encrypted/)).toBeVisible();
    expect(screen.getByText(/Copy library metadata and reading progress/)).toBeVisible();

    cleanup();
    mocks.overview = signedInOverview({ encrypted: false });
    renderSection({ isDesktop: true });
    await screen.findByRole('button', { name: 'Sync now' });
    expect(screen.getByText(/The project owner can read what syncs/)).toBeVisible();
  });

  it('shows a calm storage-full notice when sync fails with storage-full while keeping controls usable', async () => {
    mocks.overview = signedInOverview();
    mocks.runSyncNow.mockResolvedValue({
      kind: 'failed',
      code: 'storage-full',
      message: 'raw fallback message',
    });
    renderSection();
    const syncButton = await screen.findByRole('button', { name: 'Sync now' });

    fireEvent.click(syncButton);

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(/account cloud storage is full/i);
    expect(alert).toHaveTextContent(/local reading and saving still work/i);
    expect(screen.getByRole('button', { name: 'Delete my sync data…' })).toBeEnabled();
  });

  it('shows a localized update-needed message when sync fails with update-needed (SG006)', async () => {
    mocks.overview = signedInOverview();
    mocks.runSyncNow.mockResolvedValue({
      kind: 'failed',
      code: 'update-needed',
      message: 'raw fallback message',
    });
    renderSection();
    const syncButton = await screen.findByRole('button', { name: 'Sync now' });

    fireEvent.click(syncButton);

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(/end-to-end encryption/i);
    expect(alert).toHaveTextContent(/Update MangaVerse/i);
  });
});

describe('SyncSettingsSection delete and remove dialogs', () => {
  beforeEach(() => {
    mocks.overview = signedInOverview();
  });

  it('deleting sync data asks first, deletes, and closes on success', async () => {
    mocks.deleteMySyncData.mockResolvedValue({ kind: 'deleted', generation: 3 });
    renderSection();
    await screen.findByRole('button', { name: 'Sync now' });

    fireEvent.click(screen.getByRole('button', { name: 'Delete my sync data…' }));
    expect(await screen.findByRole('alertdialog')).toHaveAccessibleName('Delete my sync data?');
    fireEvent.click(screen.getByRole('button', { name: 'Delete sync data' }));

    await waitFor(() => expect(mocks.deleteMySyncData).toHaveBeenCalledWith(DB, CONFIG));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
  });

  it('a failed delete keeps the dialog open with its error', async () => {
    mocks.deleteMySyncData.mockResolvedValue({ kind: 'error', message: 'Delete failed.' });
    renderSection();
    await screen.findByRole('button', { name: 'Sync now' });

    fireEvent.click(screen.getByRole('button', { name: 'Delete my sync data…' }));
    await screen.findByRole('alertdialog');
    fireEvent.click(screen.getByRole('button', { name: 'Delete sync data' }));

    expect(await screen.findByText('Delete failed.')).toBeVisible();
    expect(screen.getByRole('alertdialog')).toBeVisible();
  });

  it('a rejected delete surfaces a cleanup failure and keeps the dialog open with an error', async () => {
    mocks.deleteMySyncData.mockRejectedValue(new Error('key store failed'));
    renderSection();
    await screen.findByRole('button', { name: 'Sync now' });

    fireEvent.click(screen.getByRole('button', { name: 'Delete my sync data…' }));
    await screen.findByRole('alertdialog');
    fireEvent.click(screen.getByRole('button', { name: 'Delete sync data' }));

    await waitFor(() =>
      expect(mocks.onFailure).toHaveBeenCalledWith(
        expect.any(Error),
        expect.objectContaining({
          source: 'sync.delete',
          feedback: expect.objectContaining({ surface: 'toast' }),
        }),
      ),
    );
    expect(screen.getByRole('alertdialog')).toBeVisible();
    expect(screen.getByRole('alert')).toHaveTextContent(/sync key/i);
  });

  it('cancelling the delete dialog deletes nothing', async () => {
    renderSection();
    await screen.findByRole('button', { name: 'Sync now' });

    fireEvent.click(screen.getByRole('button', { name: 'Delete my sync data…' }));
    await screen.findByRole('alertdialog');
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));

    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    expect(mocks.deleteMySyncData).not.toHaveBeenCalled();
  });

  it('removing local sync data asks first, removes bookkeeping and closes', async () => {
    renderSection();
    await screen.findByRole('button', { name: 'Sync now' });

    fireEvent.click(screen.getByRole('button', { name: 'Remove local data…' }));
    expect(await screen.findByRole('alertdialog')).toHaveAccessibleName('Remove local data?');
    fireEvent.click(screen.getByRole('button', { name: 'Remove local data' }));

    expect(mocks.removeLocalSyncData).toHaveBeenCalledWith(DB);
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
  });

  it('cancelling the remove dialog removes nothing', async () => {
    renderSection();
    await screen.findByRole('button', { name: 'Sync now' });

    fireEvent.click(screen.getByRole('button', { name: 'Remove local data…' }));
    await screen.findByRole('alertdialog');
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));

    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    expect(mocks.removeLocalSyncData).not.toHaveBeenCalled();
  });
});

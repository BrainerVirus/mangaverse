/**
 * @vitest-environment jsdom
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type * as AccountActions from '../../account/actions.js';
import type { PendingSignIn } from '../actions.js';
import { SignInGate } from './SignInGate.js';

const CONFIG = { url: 'https://sync.example', anonKey: 'anon-key' };
const DB = { id: 'fake-db' } as never;
const EMPTY_OVERVIEW = {
  configured: true,
  available: true,
  signedIn: false,
  accountId: null,
  lastAccountId: null,
  email: null,
  lastSyncedAt: null,
  pending: 0,
  generationStopped: false,
  uploadLocalData: true,
};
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

const mocks = vi.hoisted(() => ({
  loadSyncOverview: vi.fn<(...args: never[]) => Promise<unknown>>(),
  loadAccountKeyOverview: vi.fn<(...args: never[]) => Promise<unknown>>(),
  requestSignInCode: vi.fn<(...args: never[]) => Promise<unknown>>(),
  startSignIn: vi.fn<(...args: never[]) => Promise<unknown>>(),
  completeSignIn: vi.fn<(...args: never[]) => Promise<unknown>>(),
  cancelSignIn: vi.fn<(...args: never[]) => Promise<unknown>>(async () => undefined),
}));

vi.mock('../../account/actions.js', async (importOriginal) => {
  const actual = await importOriginal<typeof AccountActions>();
  return {
    ...actual,
    loadAccountKeyOverview: mocks.loadAccountKeyOverview,
  };
});

vi.mock('../actions.js', () => ({
  requestSignInCode: mocks.requestSignInCode,
  startSignIn: mocks.startSignIn,
  completeSignIn: mocks.completeSignIn,
  cancelSignIn: mocks.cancelSignIn,
}));

vi.mock('../config.js', () => ({
  readSyncConfig: () => CONFIG,
}));

vi.mock('../status.js', () => ({
  loadSyncOverview: mocks.loadSyncOverview,
  EMPTY_SYNC_OVERVIEW: {
    configured: false,
    available: false,
    signedIn: false,
    accountId: null,
    lastAccountId: null,
    email: null,
    lastSyncedAt: null,
    pending: 0,
    generationStopped: false,
    uploadLocalData: true,
  },
}));

function renderGate(props: Partial<React.ComponentProps<typeof SignInGate>> = {}) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>
      <SignInGate db={DB} dbReady {...props} />
    </QueryClientProvider>,
  );
}

const settle = async <T,>(value: T): Promise<T> => {
  await new Promise((resolve) => setTimeout(resolve, 10));
  return value;
};

beforeEach(() => {
  mocks.loadSyncOverview.mockReset().mockResolvedValue(EMPTY_OVERVIEW);
  mocks.loadAccountKeyOverview.mockReset().mockResolvedValue({
    kind: 'ready',
    overview: {
      supported: true,
      sealed: true,
      hasServerKey: true,
      serverKeyNo: 1,
      hasLocalKey: false,
      localKeyNo: null,
      keyNeeded: true,
      hasReadableData: false,
      canSetUpKey: false,
      waitingCopies: [],
    },
  });
  mocks.requestSignInCode.mockReset().mockImplementation(async () => settle({ kind: 'sent' }));
  mocks.startSignIn.mockReset();
  mocks.completeSignIn.mockReset();
  mocks.cancelSignIn.mockReset().mockResolvedValue(undefined);
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('SignInGate states', () => {
  it('while the database is not ready, shows the form-shaped skeleton and a hidden polite status', () => {
    renderGate({ dbReady: false });

    const status = screen.getByRole('status');
    expect(status).toHaveTextContent('Opening sign-in…');
    expect(status).toHaveClass('sr-only');
    expect(document.querySelectorAll('.animate-pulse').length).toBeGreaterThan(0);
    expect(screen.queryByLabelText('Email')).toBeNull();
    expect(screen.queryByText(/Sync status/)).toBeNull();
    expect(screen.queryByText(/Sync isn’t configured/)).toBeNull();
  });

  it('shows a destructive alert with Retry when the database failed to open', () => {
    const onRetryDb = vi.fn<() => void>();
    renderGate({ dbReady: false, dbFailed: true, onRetryDb });

    expect(screen.getByRole('alert')).toHaveTextContent('Couldn’t open your library to sign in.');
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(onRetryDb).toHaveBeenCalledTimes(1);
    expect(screen.queryByLabelText('Email')).toBeNull();
  });

  it('shows a destructive alert with Retry when the overview failed to load, and recovers on retry', async () => {
    mocks.loadSyncOverview
      .mockRejectedValueOnce(new Error('boom'))
      .mockResolvedValue(EMPTY_OVERVIEW);
    renderGate();

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Could not load sync status. Try again.',
    );
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(await screen.findByLabelText('Email')).toBeVisible();
    expect(mocks.loadSyncOverview).toHaveBeenCalledTimes(2);
  });

  it('a signed-in session only says it is opening the app, never Sync panels', async () => {
    mocks.loadSyncOverview.mockResolvedValue({
      ...EMPTY_OVERVIEW,
      signedIn: true,
      accountId: 'account-1',
      email: 'reader@example.test',
    });
    renderGate();

    expect(await screen.findByText('Signed in. Opening MangaVerse…')).toBeVisible();
    expect(screen.getByRole('status')).toHaveTextContent('Signed in. Opening MangaVerse…');
    expect(screen.queryByLabelText('Email')).toBeNull();
    expect(screen.queryByText('Sync status')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Sync now' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Sign out' })).toBeNull();
  });

  it('a signed-in session that needs its encryption key renders Open your data with no passkey button', async () => {
    mocks.loadSyncOverview.mockResolvedValue({
      ...EMPTY_OVERVIEW,
      signedIn: true,
      keyNeeded: true,
      accountId: 'account-1',
      email: 'reader@example.test',
    });
    renderGate();

    expect(await screen.findByRole('heading', { name: 'Open your data' })).toBeVisible();
    expect(screen.getByRole('tab', { name: 'Another open device' })).toBeVisible();
    expect(screen.getByRole('tab', { name: 'Recovery code' })).toBeVisible();
    expect(screen.queryByRole('button', { name: /passkey/i })).toBeNull();
    expect(screen.queryByText(/passkey/i)).toBeNull();
  });

  it('focuses the email field only when the visitor opened the panel', async () => {
    renderGate({ autoFocusEmail: false });
    expect(await screen.findByLabelText('Email')).not.toHaveFocus();
    cleanup();

    const client = new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
    });
    render(
      <QueryClientProvider client={client}>
        <SignInGate db={DB} dbReady autoFocusEmail />
      </QueryClientProvider>,
    );
    expect(await screen.findByLabelText('Email')).toHaveFocus();
  });
});

describe('SignInGate focused sign-in flow', () => {
  it('runs email → code with the focused layout, paste submit and upload preview, then says it opens the app', async () => {
    const user = userEvent.setup();
    let signedIn = false;
    mocks.loadSyncOverview.mockImplementation(async () => ({
      ...EMPTY_OVERVIEW,
      signedIn,
      email: signedIn ? 'reader@example.test' : null,
    }));
    mocks.startSignIn.mockImplementation(async () => settle({ kind: 'ready', pending: PENDING }));
    mocks.completeSignIn.mockImplementation(async () => {
      await new Promise((resolve) => setTimeout(resolve, 10));
      signedIn = true;
      return { kind: 'signed-in', sync: { kind: 'synced', pushed: 0, pulled: 0, pending: 0 } };
    });
    renderGate();

    expect(await screen.findByRole('heading', { level: 2, name: 'Sign in to sync' })).toBeVisible();
    expect(screen.getByText(/Enter your invite email/)).toBeVisible();
    await user.type(screen.getByLabelText('Email'), ' reader@example.test ');
    await user.click(screen.getByRole('button', { name: 'Email me a code' }));
    expect(mocks.requestSignInCode).toHaveBeenCalledWith(DB, CONFIG, 'reader@example.test');

    expect(
      await screen.findByRole('heading', { level: 2, name: 'Check your email' }),
    ).toBeVisible();
    const code = screen.getByLabelText('One-time code');
    expect(code).toHaveFocus();
    const verify = screen.getByRole('button', { name: 'Verify code' });
    const change = screen.getByRole('button', { name: 'Use a different email' });
    expect(verify.compareDocumentPosition(change) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.getByText('It expires in 10 minutes.')).toBeVisible();

    await user.click(code);
    await user.paste('123456');
    expect(mocks.startSignIn).toHaveBeenCalledTimes(1);
    expect(mocks.startSignIn).toHaveBeenCalledWith(DB, CONFIG, {
      email: 'reader@example.test',
      code: '123456',
    });

    const preview = await screen.findByRole('dialog');
    expect(preview).toHaveAccessibleName(/Upload this device’s library/);
    expect(preview).toHaveTextContent('reader@example.test');
    const upload = screen.getByRole('button', { name: 'Upload library' });
    expect(upload).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Keep local only' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeVisible();

    await user.click(upload);
    await waitFor(() =>
      expect(mocks.completeSignIn).toHaveBeenCalledWith(DB, CONFIG, PENDING, 'upload'),
    );
    expect(await screen.findByText('Signed in. Opening MangaVerse…')).toBeVisible();
    expect(screen.getByRole('status')).toHaveTextContent('Signed in. Opening MangaVerse…');
    expect(screen.queryByText('Sync status')).toBeNull();
  });

  it('on hosted web with an empty device, completes sign-in automatically without showing the upload-local prompt', async () => {
    const user = userEvent.setup();
    let signedIn = false;
    const emptyPending: PendingSignIn = {
      ...PENDING,
      counts: {
        identities: 0,
        mappings: 0,
        libraryEntries: 0,
        categories: 0,
        memberships: 0,
        chapterReadStates: 0,
        readerPreferences: 0,
        themePreferences: 0,
        themes: 0,
        appSettings: 0,
        providerSettings: 0,
      },
    };
    mocks.loadSyncOverview.mockImplementation(async () => ({
      ...EMPTY_OVERVIEW,
      signedIn,
      email: signedIn ? 'reader@example.test' : null,
    }));
    mocks.startSignIn.mockImplementation(async () =>
      settle({ kind: 'ready', pending: emptyPending }),
    );
    mocks.completeSignIn.mockImplementation(async () => {
      signedIn = true;
      return { kind: 'signed-in', sync: { kind: 'synced', pushed: 0, pulled: 0, pending: 0 } };
    });
    renderGate();

    await user.type(await screen.findByLabelText('Email'), 'reader@example.test');
    await user.click(screen.getByRole('button', { name: 'Email me a code' }));
    const code = await screen.findByLabelText('One-time code');
    await user.click(code);
    await user.paste('123456');

    await waitFor(() =>
      expect(mocks.completeSignIn).toHaveBeenCalledWith(DB, CONFIG, emptyPending, 'upload'),
    );
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(await screen.findByText('Signed in. Opening MangaVerse…')).toBeVisible();
  });

  it('shows the code error with an invalid OTP and can go back to the email step', async () => {
    const user = userEvent.setup();
    mocks.startSignIn.mockImplementation(async () =>
      settle({
        kind: 'error',
        message: 'That code is not valid or has expired. Request a new code.',
      }),
    );
    renderGate();
    await user.type(await screen.findByLabelText('Email'), 'reader@example.test');
    await user.click(screen.getByRole('button', { name: 'Email me a code' }));
    const code = await screen.findByLabelText('One-time code');
    await user.click(code);
    await user.paste('000000');

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'That code is not valid or has expired. Request a new code.',
    );
    expect(code).toHaveAttribute('aria-invalid', 'true');
    expect(screen.getByRole('button', { name: 'Resend code' })).toBeEnabled();

    await user.click(screen.getByRole('button', { name: 'Use a different email' }));
    const email = await screen.findByLabelText('Email');
    expect(email).toHaveValue('reader@example.test');
    expect(email).toHaveFocus();
  });
});

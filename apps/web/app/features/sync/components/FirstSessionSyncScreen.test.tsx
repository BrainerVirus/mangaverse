/**
 * @vitest-environment jsdom
 */
import '@testing-library/jest-dom/vitest';
import { StrictMode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { activateLocale } from '@/i18n/runtime';
import type { SyncOverview } from '../status.js';
import { FirstSessionSyncHost, FirstSessionSyncScreen } from './FirstSessionSyncScreen.js';

const mockState = vi.hoisted(() => ({
  pathname: '/library',
  overview: {
    configured: true,
    available: true,
    signedIn: true,
    accountId: 'acc-1',
    lastAccountId: 'acc-1',
    email: 'reader@example.com',
    lastSyncedAt: null,
    pending: 0,
    hasUnsentEdits: false,
    generationStopped: false,
    keyNeeded: false,
    keySetupNeeded: false,
    encrypted: false,
    uploadLocalData: true,
  } as SyncOverview,
  runSyncNow:
    vi.fn<() => Promise<{ kind: string; message?: string; pushed?: number; pulled?: number }>>(),
}));

vi.mock('@tanstack/react-router', () => ({
  useLocation: (opts?: { select?: (loc: { pathname: string }) => string }) =>
    opts?.select ? opts.select({ pathname: mockState.pathname }) : { pathname: mockState.pathname },
}));

vi.mock('@/lib/use-active-pet.js', () => ({
  useActivePet: () => 'sumi',
}));

vi.mock('@/providers/local-db-provider.js', () => ({
  useLocalDb: () => ({}),
  useLocalDbStatus: () => 'ready',
}));

vi.mock('../config.js', () => ({
  readSyncConfig: () => ({ url: 'https://sync.example', anonKey: 'anon' }),
}));

vi.mock('../status.js', () => ({
  loadSyncOverview: () => Promise.resolve(mockState.overview),
}));

vi.mock('../actions.js', () => ({
  runSyncNow: () => mockState.runSyncNow(),
}));

beforeAll(() => activateLocale('en'));
afterEach(() => {
  cleanup();
  window.localStorage.clear();
  mockState.pathname = '/library';
  mockState.runSyncNow.mockReset();
});

function renderHost(strict = false) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const node = (
    <QueryClientProvider client={client}>
      <FirstSessionSyncHost />
    </QueryClientProvider>
  );
  return { client, ...render(strict ? <StrictMode>{node}</StrictMode> : node) };
}

describe('FirstSessionSyncScreen', () => {
  it('renders the blocking syncing screen with progress bar and no confetti yet', () => {
    render(<FirstSessionSyncScreen phase="syncing" onContinue={vi.fn<() => void>()} />);

    expect(screen.getByRole('dialog', { name: 'Syncing your library…' })).toBeInTheDocument();
    expect(screen.getByRole('progressbar', { name: 'Sync progress' })).toBeInTheDocument();
    expect(screen.queryByTestId('first-sync-confetti')).toBeNull();
  });

  it('celebrates completion with 12 confetti pieces and invokes onContinue when Start reading is clicked', async () => {
    const user = userEvent.setup();
    const onContinue = vi.fn<() => void>();
    render(<FirstSessionSyncScreen phase="done" onContinue={onContinue} />);

    expect(screen.getByRole('dialog', { name: 'All synced!' })).toBeInTheDocument();
    const confetti = screen.getByTestId('first-sync-confetti');
    expect(confetti.querySelectorAll('span')).toHaveLength(12);
    await user.click(screen.getByRole('button', { name: 'Start reading' }));
    expect(onContinue).toHaveBeenCalledOnce();
  });

  it('offers Retry sync and Continue to app on failure so offline readers are never trapped', async () => {
    const user = userEvent.setup();
    const onRetry = vi.fn<() => void>();
    const onContinue = vi.fn<() => void>();
    render(
      <FirstSessionSyncScreen
        phase="error"
        errorMessage="No internet connection"
        onRetry={onRetry}
        onContinue={onContinue}
      />,
    );

    expect(screen.getByText('No internet connection')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Retry sync' }));
    expect(onRetry).toHaveBeenCalledOnce();
    await user.click(screen.getByRole('button', { name: 'Continue to app' }));
    expect(onContinue).toHaveBeenCalledOnce();
  });
});

describe('FirstSessionSyncHost', () => {
  it('completes under StrictMode, defers marking completion until dismissal, and persists it', async () => {
    const user = userEvent.setup();
    mockState.runSyncNow.mockResolvedValue({ kind: 'synced', pushed: 1, pulled: 2 });

    renderHost(true);

    expect(await screen.findByRole('dialog', { name: 'All synced!' })).toBeInTheDocument();
    // Completion flag is written only when the celebration dismisses so follow-up prompts do not overlap.
    expect(window.localStorage.getItem('mangaverse.first-sync-done.acc-1')).toBeNull();

    await user.click(screen.getByRole('button', { name: 'Start reading' }));
    await waitFor(() => {
      expect(screen.queryByTestId('first-session-sync')).toBeNull();
    });
    expect(window.localStorage.getItem('mangaverse.first-sync-done.acc-1')).toBe('1');
  });

  it('dismisses without celebrating or persisting when runSyncNow reports signed-out', async () => {
    mockState.runSyncNow.mockResolvedValue({ kind: 'signed-out' });

    renderHost();

    await waitFor(() => {
      expect(mockState.runSyncNow).toHaveBeenCalled();
    });
    await act(async () => {
      await Promise.resolve();
    });
    expect(screen.queryByRole('dialog', { name: 'All synced!' })).toBeNull();
    expect(window.localStorage.getItem('mangaverse.first-sync-done.acc-1')).toBeNull();
  });

  it('recovers from an initial sync error via Retry sync', async () => {
    const user = userEvent.setup();
    mockState.runSyncNow
      .mockResolvedValueOnce({ kind: 'failed', message: 'Offline right now' })
      .mockResolvedValueOnce({ kind: 'synced', pushed: 0, pulled: 1 });

    renderHost();

    expect(await screen.findByText('Offline right now')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Retry sync' }));
    expect(await screen.findByRole('dialog', { name: 'All synced!' })).toBeInTheDocument();
  });
});

/**
 * @vitest-environment jsdom
 */
import '@testing-library/jest-dom/vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { activateLocale } from '@/i18n/runtime';
import type { SyncOverview } from '../status.js';
import { SyncSetupPromptHost } from './SyncSetupPromptHost.js';

const mockState = vi.hoisted(() => ({
  pathname: '/library',
  navigate: vi.fn<(opts: { to: string }) => Promise<void>>(async () => undefined),
  overview: {
    configured: true,
    available: true,
    signedIn: true,
    accountId: 'acc-2',
    lastAccountId: 'acc-2',
    email: 'reader@example.com',
    lastSyncedAt: '2027-01-02T00:00:00Z',
    pending: 0,
    hasUnsentEdits: false,
    generationStopped: false,
    keyNeeded: false,
    keySetupNeeded: true,
    encrypted: false,
    uploadLocalData: true,
  } as SyncOverview,
}));

vi.mock('@tanstack/react-router', () => ({
  useLocation: (opts?: { select?: (loc: { pathname: string }) => string }) =>
    opts?.select ? opts.select({ pathname: mockState.pathname }) : { pathname: mockState.pathname },
  useNavigate: () => mockState.navigate,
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

beforeAll(() => activateLocale('en'));
afterEach(() => {
  cleanup();
  window.localStorage.clear();
  mockState.pathname = '/library';
  mockState.overview = {
    ...mockState.overview,
    signedIn: true,
    accountId: 'acc-2',
    keySetupNeeded: true,
  };
  mockState.navigate.mockReset();
});

function renderPromptHost(
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } }),
) {
  return {
    client,
    ...render(
      <QueryClientProvider client={client}>
        <SyncSetupPromptHost />
      </QueryClientProvider>,
    ),
  };
}

describe('SyncSetupPromptHost', () => {
  it('waits until first-session sync finishes, prompts once on /library, and routes to /profile', async () => {
    const user = userEvent.setup();

    // Before first-session sync is marked done, the prompt stays closed.
    const first = renderPromptHost();
    await waitFor(() => {
      expect(screen.queryByTestId('sync-setup-prompt')).toBeNull();
    });
    first.unmount();

    // Once first-session sync completes, the protect-account prompt opens and routes to /profile.
    window.localStorage.setItem('mangaverse.first-sync-done.acc-2', '1');
    renderPromptHost();

    expect(await screen.findByText('Finish setting up sync')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Configure sync' }));

    expect(mockState.navigate).toHaveBeenCalledWith({ to: '/profile' });
    expect(window.localStorage.getItem('mangaverse.sync-prompt-seen.account-acc-2')).toBe('1');
  });

  it('persists dismissal via Not now and stays closed on non-home routes and signed-out sessions', async () => {
    const user = userEvent.setup();
    window.localStorage.setItem('mangaverse.first-sync-done.acc-2', '1');

    // Never interrupts search or utility pages.
    mockState.pathname = '/search';
    const onSearch = renderPromptHost();
    await waitFor(() => {
      expect(screen.queryByTestId('sync-setup-prompt')).toBeNull();
    });
    onSearch.unmount();

    // Never interrupts signed-out local-only desktop sessions.
    mockState.pathname = '/library';
    mockState.overview = { ...mockState.overview, signedIn: false, accountId: null };
    const signedOut = renderPromptHost();
    await waitFor(() => {
      expect(screen.queryByTestId('sync-setup-prompt')).toBeNull();
    });
    signedOut.unmount();

    // Dismissing via Not now persists so the reminder never repeats.
    mockState.overview = { ...mockState.overview, signedIn: true, accountId: 'acc-2' };
    renderPromptHost();
    expect(await screen.findByText('Finish setting up sync')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Not now' }));
    await waitFor(() => {
      expect(screen.queryByTestId('sync-setup-prompt')).toBeNull();
    });
    expect(window.localStorage.getItem('mangaverse.sync-prompt-seen.account-acc-2')).toBe('1');
  });

  it('closes immediately when navigating away from home routes even with warm query data', async () => {
    window.localStorage.setItem('mangaverse.first-sync-done.acc-2', '1');
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const view = renderPromptHost(client);

    expect(await screen.findByText('Finish setting up sync')).toBeInTheDocument();

    mockState.pathname = '/search';
    view.rerender(
      <QueryClientProvider client={client}>
        <SyncSetupPromptHost />
      </QueryClientProvider>,
    );

    expect(screen.queryByTestId('sync-setup-prompt')).toBeNull();
  });
});

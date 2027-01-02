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
  isDesktop: true,
  navigate: vi.fn<(opts: { to: string }) => Promise<void>>(async () => undefined),
  overview: {
    configured: true,
    available: true,
    signedIn: false,
    accountId: null,
    lastAccountId: null,
    email: null,
    lastSyncedAt: null,
    pending: 0,
    hasUnsentEdits: false,
    generationStopped: false,
    keyNeeded: false,
    keySetupNeeded: false,
    encrypted: false,
    uploadLocalData: false,
  } as SyncOverview,
}));

vi.mock('@tanstack/react-router', () => ({
  useLocation: (opts?: { select?: (loc: { pathname: string }) => string }) =>
    opts?.select ? opts.select({ pathname: mockState.pathname }) : { pathname: mockState.pathname },
  useNavigate: () => mockState.navigate,
}));

vi.mock('@/features/diagnostics/create-app-platform-adapter.js', () => ({
  hasDesktopBridge: () => mockState.isDesktop,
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
  mockState.isDesktop = true;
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
  it('shows once for a signed-out desktop reader and persists dismissal so it never repeats', async () => {
    const user = userEvent.setup();
    renderPromptHost();

    expect(await screen.findByText('Sync your shelf across devices?')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Not now' }));

    await waitFor(() => {
      expect(screen.queryByTestId('sync-setup-prompt')).toBeNull();
    });
    expect(window.localStorage.getItem('mangaverse.sync-prompt-seen.desktop-device')).toBe('1');
  });

  it('waits until first-session sync finishes before prompting to protect an unsealed account, and routes to /profile', async () => {
    const user = userEvent.setup();
    mockState.isDesktop = false;
    mockState.overview = {
      ...mockState.overview,
      signedIn: true,
      accountId: 'acc-2',
      keySetupNeeded: true,
    };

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
});

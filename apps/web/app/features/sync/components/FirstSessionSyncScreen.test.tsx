/**
 * @vitest-environment jsdom
 */
import '@testing-library/jest-dom/vitest';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { activateLocale } from '@/i18n/runtime';
import { FirstSessionSyncScreen } from './FirstSessionSyncScreen.js';

vi.mock('@/lib/use-active-pet.js', () => ({
  useActivePet: () => 'sumi',
}));

beforeAll(() => activateLocale('en'));
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('FirstSessionSyncScreen', () => {
  it('renders the blocking syncing screen with progress bar and no confetti yet', () => {
    render(<FirstSessionSyncScreen phase="syncing" onContinue={vi.fn<() => void>()} />);

    expect(screen.getByRole('dialog', { name: 'Syncing your library…' })).toBeInTheDocument();
    expect(screen.getByRole('progressbar', { name: 'Sync progress' })).toBeInTheDocument();
    expect(screen.queryByTestId('first-sync-confetti')).toBeNull();
  });

  it('celebrates completion with confetti and invokes onContinue when Start reading is clicked', async () => {
    const user = userEvent.setup();
    const onContinue = vi.fn<() => void>();
    render(<FirstSessionSyncScreen phase="done" onContinue={onContinue} />);

    expect(screen.getByRole('dialog', { name: 'All synced!' })).toBeInTheDocument();
    expect(screen.getByTestId('first-sync-confetti')).toBeInTheDocument();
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

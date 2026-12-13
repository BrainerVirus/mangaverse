/**
 * @vitest-environment jsdom
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

const mocks = vi.hoisted(() => ({
  state: { kind: 'none', dismissed: false } as { kind: string; dismissed: boolean },
  listeners: new Set<() => void>(),
  dismissInstallGuidance: vi.fn<() => void>(),
  promptInstall: vi.fn<() => Promise<void>>(),
}));

vi.mock('../../lib/install-guidance.js', () => ({
  getInstallGuidance: () => mocks.state,
  getServerInstallGuidance: () => ({ kind: 'none', dismissed: false }),
  subscribeToInstallGuidance: (listener: () => void) => {
    mocks.listeners.add(listener);
    return () => mocks.listeners.delete(listener);
  },
  dismissInstallGuidance: mocks.dismissInstallGuidance,
  promptInstall: mocks.promptInstall,
}));

import { InstallGuidance } from '../InstallGuidance.js';

function emit() {
  for (const listener of [...mocks.listeners]) listener();
}

beforeEach(() => {
  mocks.state = { kind: 'none', dismissed: false };
  mocks.listeners.clear();
  mocks.dismissInstallGuidance.mockReset().mockImplementation(() => {
    mocks.state = { ...mocks.state, dismissed: true };
    emit();
  });
  mocks.promptInstall.mockReset().mockResolvedValue(undefined);
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('InstallGuidance', () => {
  it('renders nothing when guidance kind is none or the user dismissed it', async () => {
    const { container, rerender } = render(<InstallGuidance />);
    expect(container).toBeEmptyDOMElement();

    mocks.state = { kind: 'ios', dismissed: true };
    rerender(<InstallGuidance />);
    // Still subscribed through the external store; emit so React re-reads.
    emit();
    expect(await screen.queryByText('Add MangaVerse to your Home Screen')).toBeNull();
    expect(container).toBeEmptyDOMElement();
  });

  it('iOS: explains the seven-day storage limit and opens the three-step sheet', async () => {
    mocks.state = { kind: 'ios', dismissed: false };
    render(<InstallGuidance />);

    expect(screen.getByText('Add MangaVerse to your Home Screen')).toBeVisible();
    expect(screen.getByText(/deleted after 7 days without a visit/)).toBeVisible();

    const trigger = screen.getByRole('button', { name: 'Add to Home Screen' });
    fireEvent.click(trigger);

    expect(await screen.findByRole('dialog')).toBeVisible();
    expect(screen.getByText('Three quick steps in Safari.')).toBeVisible();
    for (const [step, label] of [
      [1, 'Tap the Share button'],
      [2, 'Choose "Add to Home Screen"'],
      [3, 'Open MangaVerse from your Home Screen'],
    ] as const) {
      expect(screen.getByText(`Step ${step}`)).toBeVisible();
      expect(screen.getByText(label)).toBeVisible();
    }
  });

  it('iOS: dismissing hides the banner through the guidance store', async () => {
    mocks.state = { kind: 'ios', dismissed: false };
    render(<InstallGuidance />);

    fireEvent.click(screen.getByRole('button', { name: 'Not now' }));

    expect(mocks.dismissInstallGuidance).toHaveBeenCalledTimes(1);
    await waitFor(() =>
      expect(screen.queryByText('Add MangaVerse to your Home Screen')).toBeNull(),
    );
  });

  it('prompt kind: Install runs the browser prompt and Not now dismisses', async () => {
    mocks.state = { kind: 'prompt', dismissed: false };
    render(<InstallGuidance />);

    expect(screen.getByText('Install MangaVerse')).toBeVisible();
    expect(
      screen.getByText('For full-screen reading, and to keep your library safe.'),
    ).toBeVisible();

    fireEvent.click(screen.getByRole('button', { name: 'Install' }));
    expect(mocks.promptInstall).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: 'Not now' }));
    expect(mocks.dismissInstallGuidance).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(screen.queryByText('Install MangaVerse')).toBeNull());
  });
});

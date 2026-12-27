/**
 * @vitest-environment jsdom
 */
import '@testing-library/jest-dom/vitest';
import type * as MotionModule from '@app/design-system/motion';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { activateLocale } from '@/i18n/runtime.js';

const mocks = vi.hoisted(() => ({
  state: 'idle' as 'idle' | 'waiting' | 'applying',
  listeners: new Set<() => void>(),
  applyUpdate: vi.fn<() => void>(),
  dismissUpdate: vi.fn<() => void>(),
  reducedMotion: false,
}));

vi.mock('@/lib/service-worker.js', () => ({
  getUpdateState: () => mocks.state,
  subscribeToUpdateState: (listener: () => void) => {
    mocks.listeners.add(listener);
    return () => {
      mocks.listeners.delete(listener);
    };
  },
  applyUpdate: () => mocks.applyUpdate(),
  dismissUpdate: () => mocks.dismissUpdate(),
}));

vi.mock('@app/design-system/motion', async (importOriginal) => ({
  ...(await importOriginal<typeof MotionModule>()),
  useReducedMotion: () => mocks.reducedMotion,
}));

import { UpdatePrompt } from '../UpdatePrompt.js';

beforeAll(() => activateLocale('en'));

beforeEach(() => {
  mocks.state = 'idle';
  mocks.reducedMotion = false;
  mocks.listeners.clear();
  vi.clearAllMocks();
});

afterEach(() => {
  cleanup();
});

describe('UpdatePrompt', () => {
  it('renders nothing while idle', () => {
    render(<UpdatePrompt />);
    expect(screen.queryByTestId('update-prompt')).toBeNull();
  });

  it('offers Update now and Later when an update is waiting', async () => {
    mocks.state = 'waiting';
    render(<UpdatePrompt />);

    const prompt = screen.getByTestId('update-prompt');
    expect(prompt.querySelector('[data-alert]')).not.toBeNull();
    expect(prompt.querySelector('[data-alert-title]')).toHaveTextContent('A new version is ready');
    expect(prompt).toHaveTextContent('The reader stays on this chapter until you update.');

    await userEvent.click(screen.getByRole('button', { name: 'Update now' }));
    expect(mocks.applyUpdate).toHaveBeenCalledOnce();

    await userEvent.click(screen.getByRole('button', { name: 'Later' }));
    expect(mocks.dismissUpdate).toHaveBeenCalledOnce();
  });

  it('shows the applying loading state and disables actions while updating', () => {
    mocks.state = 'applying';
    mocks.reducedMotion = true;
    render(<UpdatePrompt />);

    const updateButton = screen.getByRole('button', { name: 'Updating…' });
    expect(updateButton).toBeDisabled();
    expect(updateButton).toHaveAttribute('aria-busy', 'true');
    expect(screen.getByRole('button', { name: 'Later' })).toBeDisabled();
  });
});

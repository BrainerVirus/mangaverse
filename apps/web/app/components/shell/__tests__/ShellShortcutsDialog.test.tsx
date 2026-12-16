import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { useShortcutsHelpStore } from '@/stores/useShortcutsHelpStore';
import { ShellShortcutsDialog } from '../ShellShortcutsDialog.js';

describe('ShellShortcutsDialog', () => {
  beforeEach(() => {
    useShortcutsHelpStore.setState({ isOpen: false, pending: false });
  });
  afterEach(() => {
    useShortcutsHelpStore.setState({ isOpen: false, pending: false });
  });

  it('Given it is open, Then it lists the shell shortcuts with Kbd hints', async () => {
    await act(async () => {
      render(<ShellShortcutsDialog />);
      useShortcutsHelpStore.getState().open();
    });
    const dialog = await screen.findByRole('dialog', { name: 'Keyboard shortcuts' });
    expect(within(dialog).getByText('Shell')).toBeVisible();
    for (const label of [
      'Open command palette',
      'Go to Search',
      'Go to Library',
      'Go to Discover',
      'Go to Settings',
      'Open keyboard shortcuts',
      'Close this dialog',
    ]) {
      expect(within(dialog).getByText(label)).toBeVisible();
    }
    const kbds = dialog.querySelectorAll('[data-slot="kbd"]');
    expect(kbds.length).toBeGreaterThanOrEqual(8);
    const visibleKeys = [...kbds].map(
      (kbd) => kbd.querySelector('[aria-hidden="true"]')?.textContent ?? kbd.textContent,
    );
    expect(visibleKeys.some((key) => key === '⌘K' || key === 'Ctrl+K')).toBe(true);
    expect(visibleKeys).toEqual(expect.arrayContaining(['/', 'G', 'L', 'D', 'S', '?', 'Esc']));
  });

  it('Given an open dialog, When Escape or Close is pressed, Then it closes and focus returns to the trigger', async () => {
    const trigger = document.createElement('button');
    trigger.textContent = 'Trigger';
    document.body.appendChild(trigger);
    trigger.focus();
    render(<ShellShortcutsDialog />);
    await act(async () => {
      useShortcutsHelpStore.getState().open();
    });
    const dialog = await screen.findByRole('dialog', { name: 'Keyboard shortcuts' });
    expect(dialog).toBeVisible();

    fireEvent.keyDown(document.activeElement ?? dialog, { key: 'Escape' });
    await waitFor(() => expect(useShortcutsHelpStore.getState().isOpen).toBe(false));
    await waitFor(() =>
      expect(screen.queryByRole('dialog', { name: 'Keyboard shortcuts' })).toBeNull(),
    );
    await waitFor(() => expect(trigger).toHaveFocus());

    await act(async () => {
      useShortcutsHelpStore.getState().open();
    });
    const reopened = await screen.findByRole('dialog', { name: 'Keyboard shortcuts' });
    const closeButtons = within(reopened).getAllByRole('button', { name: 'Close' });
    fireEvent.click(closeButtons[closeButtons.length - 1]!);
    await waitFor(() => expect(useShortcutsHelpStore.getState().isOpen).toBe(false));
    trigger.remove();
  });
});

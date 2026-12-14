// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { defaultKeyboardShortcuts } from '@app/shared';
import { ReaderShortcutsDialog } from './reader-shortcuts-dialog.js';

describe('ReaderShortcutsDialog', () => {
  it('Given the configured bindings, When open, Then it groups them with Kbd hints on the stage tone', async () => {
    const shortcuts = defaultKeyboardShortcuts('ltr', 'default').map((shortcut) =>
      shortcut.action === 'nextPage' ? { ...shortcut, key: 'l' } : shortcut,
    );
    render(
      <ReaderShortcutsDialog
        open
        shortcuts={shortcuts}
        onOpenChange={vi.fn<(open: boolean) => void>()}
      />,
    );

    const dialog = await screen.findByRole('dialog', { name: 'Keyboard shortcuts' });
    expect(dialog.querySelector('[data-glass-tier="stage"]')).not.toBeNull();
    for (const group of ['Navigation', 'Chrome', 'Chapter']) {
      expect(screen.getByRole('region', { name: group })).toBeInTheDocument();
    }
    // The custom next-page binding replaces the default arrow in the help.
    expect(screen.getByText('L')).toBeInTheDocument();
    expect(screen.getByText('Show or hide controls')).toBeInTheDocument();
    expect(screen.getByText('?')).toBeInTheDocument();
  });

  it('Given the open help, When Close is pressed, Then it reports the close', async () => {
    const user = userEvent.setup();
    const onOpenChange = vi.fn<(open: boolean) => void>();
    render(
      <ReaderShortcutsDialog
        open
        shortcuts={defaultKeyboardShortcuts('rtl', 'default')}
        onOpenChange={onOpenChange}
      />,
    );

    // The footer Close (the DS top-end X carries the same name).
    const footerClose = document.querySelector('[data-slot="dialog-footer"] button');
    if (footerClose === null) throw new Error('footer Close not found');
    await user.click(footerClose);
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });
});

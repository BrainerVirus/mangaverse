/**
 * @vitest-environment jsdom
 */
import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { ConfirmRemoveFromLibraryDialog } from './ConfirmRemoveFromLibraryDialog.js';

describe('ConfirmRemoveFromLibraryDialog', () => {
  it('Given a destructive confirmation, Then it is announced as an alert dialog', () => {
    render(
      <ConfirmRemoveFromLibraryDialog
        open
        mangaTitle="Berserk"
        onOpenChange={vi.fn<(open: boolean) => void>()}
        onConfirm={vi.fn<() => void>()}
      />,
    );

    const dialog = screen.getByRole('alertdialog', { name: 'Remove “Berserk” from your library?' });
    expect(dialog).toHaveAttribute('aria-modal', 'true');
    expect(dialog).toHaveAccessibleDescription(
      'Its reading progress and favorite come back if you undo this or add the title again before you close or reload the app.',
    );
  });

  it('Given the removal is running, Then Cancel is disabled and Escape keeps the decision open', () => {
    const onOpenChange = vi.fn<(open: boolean) => void>();
    render(
      <ConfirmRemoveFromLibraryDialog
        open
        isRemoving
        mangaTitle="Berserk"
        onOpenChange={onOpenChange}
        onConfirm={vi.fn<() => void>()}
      />,
    );

    expect(screen.getByRole('button', { name: 'Keep in library' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Removing…' })).toBeDisabled();
    fireEvent.keyDown(screen.getByRole('alertdialog'), { key: 'Escape' });
    expect(onOpenChange).not.toHaveBeenCalled();
  });

  it('Given it is idle, Then Escape cancels it and no close button is shown', () => {
    const onOpenChange = vi.fn<(open: boolean) => void>();
    render(
      <ConfirmRemoveFromLibraryDialog
        open
        mangaTitle="Berserk"
        onOpenChange={onOpenChange}
        onConfirm={vi.fn<() => void>()}
      />,
    );

    expect(screen.queryByRole('button', { name: 'Close' })).not.toBeInTheDocument();
    fireEvent.keyDown(screen.getByRole('alertdialog'), { key: 'Escape' });
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });
});

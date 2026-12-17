/**
 * @vitest-environment jsdom
 */
import { describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { toCategoryId, type CategoryId, type LibraryCategory } from '@app/shared';
import { EntryCategoriesDialog } from '../EntryCategoriesDialog.js';

const categories: readonly LibraryCategory[] = [
  { id: toCategoryId('drama'), name: 'Drama' },
  { id: toCategoryId('fantasy'), name: 'Fantasy' },
];

describe('EntryCategoriesDialog', () => {
  it('preseeds the title categories, saves the changed set and closes on success', async () => {
    const onSave = vi.fn<(categoryIds: readonly CategoryId[]) => Promise<void>>(async () => {});
    const onOpenChange = vi.fn<(open: boolean) => void>();
    render(
      <EntryCategoriesDialog
        open
        categories={categories}
        selectedCategoryIds={[toCategoryId('drama')]}
        onOpenChange={onOpenChange}
        onSave={onSave}
      />,
    );
    expect(screen.getByRole('dialog', { name: 'Categories' })).toBeInTheDocument();
    expect(screen.getByLabelText('Drama')).toBeChecked();
    expect(screen.getByLabelText('Fantasy')).not.toBeChecked();

    fireEvent.click(screen.getByLabelText('Fantasy'));
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() =>
      expect(onSave).toHaveBeenCalledWith([toCategoryId('drama'), toCategoryId('fantasy')]),
    );
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
  });

  it('keeps the dialog open with user-safe inline copy when saving fails', async () => {
    const onSave = vi.fn<(categoryIds: readonly CategoryId[]) => Promise<void>>(async () => {
      throw new Error('INTERNAL_SECRET category write');
    });
    const onOpenChange = vi.fn<(open: boolean) => void>();
    render(
      <EntryCategoriesDialog
        open
        categories={categories}
        selectedCategoryIds={[]}
        onOpenChange={onOpenChange}
        onSave={onSave}
      />,
    );

    fireEvent.click(screen.getByLabelText('Drama'));
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('Could not update categories.');
    expect(screen.queryByText(/INTERNAL_SECRET/)).toBeNull();
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(onOpenChange).not.toHaveBeenCalledWith(false);
  });

  it('tells the user to create a category first when none exist and disables Save', () => {
    render(
      <EntryCategoriesDialog
        open
        categories={[]}
        selectedCategoryIds={[]}
        onOpenChange={() => {}}
        onSave={async () => {}}
      />,
    );
    expect(screen.getByText('Create a category first.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
  });

  it('ignores double saves and keeps the dialog open while saving', async () => {
    let finish: (() => void) | undefined;
    const onSave = vi.fn<(categoryIds: readonly CategoryId[]) => Promise<void>>(
      () =>
        new Promise<void>((resolve) => {
          finish = resolve;
        }),
    );
    const onOpenChange = vi.fn<(open: boolean) => void>();
    render(
      <EntryCategoriesDialog
        open
        categories={categories}
        selectedCategoryIds={[]}
        onOpenChange={onOpenChange}
        onSave={onSave}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(onSave).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
    await act(async () => {
      finish?.();
    });
  });
});

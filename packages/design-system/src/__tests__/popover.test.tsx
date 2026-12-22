import { beforeAll, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {
  Popover,
  PopoverClose,
  PopoverContent,
  PopoverDescription,
  PopoverTitle,
  PopoverTrigger,
} from '../components/ui/popover.js';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '../components/ui/dialog.js';
import { Button } from '../components/ui/button.js';

beforeAll(() => {
  if (typeof Element.prototype.scrollIntoView !== 'function') {
    Element.prototype.scrollIntoView = () => {};
  }
});

function SortAndView({ onOpenChange }: { onOpenChange?: (open: boolean) => void }) {
  return (
    <Popover {...(onOpenChange !== undefined ? { onOpenChange } : {})}>
      <PopoverTrigger asChild>
        <Button variant="outline">Sort and view</Button>
      </PopoverTrigger>
      <PopoverContent>
        <PopoverTitle>Sort and view</PopoverTitle>
        <PopoverDescription>Applies to this title only.</PopoverDescription>
        <label>
          <input type="checkbox" /> Unread only
        </label>
        <PopoverClose asChild>
          <Button size="sm">Done</Button>
        </PopoverClose>
      </PopoverContent>
    </Popover>
  );
}

describe('Popover', () => {
  it('opens a named dialog from its trigger and moves focus inside', async () => {
    const user = userEvent.setup();
    const onOpenChange = vi.fn<(open: boolean) => void>();
    render(<SortAndView onOpenChange={onOpenChange} />);
    const trigger = screen.getByRole('button', { name: 'Sort and view' });
    expect(trigger).toHaveAttribute('aria-expanded', 'false');

    await user.click(trigger);
    const dialog = await screen.findByRole('dialog', { name: 'Sort and view' });
    expect(dialog).toHaveAccessibleDescription('Applies to this title only.');
    expect(trigger).toHaveAttribute('aria-expanded', 'true');
    expect(onOpenChange).toHaveBeenLastCalledWith(true);
    await waitFor(() => expect(dialog.contains(document.activeElement)).toBe(true));
  });

  it('closes on Escape and returns focus to the trigger', async () => {
    const user = userEvent.setup();
    render(<SortAndView />);
    const trigger = screen.getByRole('button', { name: 'Sort and view' });
    trigger.focus();
    await user.keyboard('{Enter}');
    await screen.findByRole('dialog');
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(trigger).toHaveFocus();
  });

  it('closes from a Close part and returns focus to the trigger', async () => {
    const user = userEvent.setup();
    render(<SortAndView />);
    const trigger = screen.getByRole('button', { name: 'Sort and view' });
    await user.click(trigger);
    await user.click(await screen.findByRole('button', { name: 'Done' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(trigger).toHaveFocus();
  });

  it('is a thick glass surface outside other glass, with the popover box and padding', async () => {
    const user = userEvent.setup();
    render(<SortAndView />);
    await user.click(screen.getByRole('button', { name: 'Sort and view' }));
    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveAttribute('data-glass-tier', 'thick');
    expect(dialog).toHaveAttribute('data-surface', 'glass');
    expect(dialog.className.split(' ')).toEqual(
      expect.arrayContaining(['edge', 'p-4', 'max-w-80', 'shadow-lg']),
    );
  });

  it('inside a dialog, is a solid popover fill (no second imagery blur) and Escape closes only it', async () => {
    const user = userEvent.setup();
    render(
      <Dialog defaultOpen>
        <DialogContent>
          <DialogTitle>Filters</DialogTitle>
          <DialogDescription>Narrow the results.</DialogDescription>
          <SortAndView />
        </DialogContent>
      </Dialog>,
    );
    const trigger = await screen.findByRole('button', { name: 'Sort and view' });
    await user.click(trigger);
    const popover = await screen.findByRole('dialog', { name: 'Sort and view' });
    expect(popover).toHaveAttribute('data-surface', 'solid');
    expect(popover).not.toHaveAttribute('data-glass-tier');
    // The same shape as the glass panel: the theme's glass radius.
    expect(popover.className.split(' ')).toEqual(
      expect.arrayContaining(['bg-popover', 'rounded-glass']),
    );

    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Sort and view' })).toBeNull());
    expect(screen.getByRole('dialog', { name: 'Filters' })).toBeVisible();
    expect(trigger).toHaveFocus();
  });

  it('caps a scrollable panel and scrolls its content inside, only when asked', () => {
    render(
      <Popover defaultOpen>
        <PopoverTrigger>Theme</PopoverTrigger>
        <PopoverContent scrollable aria-label="Theme">
          <p>Hanko Pop</p>
        </PopoverContent>
      </Popover>,
    );
    expect(screen.getByRole('dialog', { name: 'Theme' })).toHaveClass('popover-scroll-max');
    expect(screen.getByText('Hanko Pop').parentElement).toHaveClass('overflow-y-auto', 'min-h-0');
  });
});

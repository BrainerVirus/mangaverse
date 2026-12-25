import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, cleanup, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { Sheet, SheetContent, SheetHeader, SheetTitle } from '../../components/ui/sheet.js';

function Harness({
  onOpenChange,
  surface,
  closeLabel,
}: {
  onOpenChange?: (open: boolean) => void;
  surface?: 'glass';
  closeLabel?: string;
}) {
  const [open, setOpen] = useState(false);
  return (
    <Sheet
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        onOpenChange?.(next);
      }}
    >
      <button type="button" onClick={() => setOpen(true)}>
        Settings
      </button>
      <SheetContent
        side="right"
        {...(surface !== undefined ? { surface } : {})}
        {...(closeLabel !== undefined ? { closeLabel } : {})}
      >
        <SheetHeader>
          <SheetTitle>Reader settings</SheetTitle>
        </SheetHeader>
        <button type="button">Left to right</button>
      </SheetContent>
    </Sheet>
  );
}

describe('Sheet', () => {
  beforeEach(() => {
    cleanup();
  });

  it('Given the desktop title bar, When a side sheet opens, Then it starts below the strip and runs to the bottom', async () => {
    const user = userEvent.setup();
    render(<Harness />);

    await user.click(screen.getByRole('button', { name: 'Settings' }));

    const dialog = screen.getByRole('dialog', { name: 'Reader settings' });
    expect(dialog.className).toContain('below-title-bar');
    expect(dialog.className).toContain('bottom-0');
    expect(dialog.className).not.toMatch(/(^|\s)(inset-y-0|top-0|h-full)(\s|$)/);
  });

  it('renders as a modal dialog in a portal, outside the render container', async () => {
    const user = userEvent.setup();
    const { container } = render(<Harness />);

    await user.click(screen.getByRole('button', { name: 'Settings' }));

    const dialog = screen.getByRole('dialog', { name: 'Reader settings' });
    expect(dialog).toHaveAttribute('aria-modal', 'true');
    expect(container.contains(dialog)).toBe(false);
  });

  it('composes a thick glass panel and readable close control for glass sheets', async () => {
    const user = userEvent.setup();
    render(<Harness surface="glass" />);

    await user.click(screen.getByRole('button', { name: 'Settings' }));

    const dialog = screen.getByRole('dialog', { name: 'Reader settings' });
    expect(dialog.querySelector('[data-glass-tier="thick"]')).toBeTruthy();
    const close = screen.getByRole('button', { name: 'Close' });
    expect(close).toHaveClass('text-foreground', 'size-10', 'focus-visible:ring-2');
    // The 16px, dimmed target failed 2.5.8; the icon button is 40px and never dimmed.
    expect(close).not.toHaveClass('opacity-70');
  });

  it('names the close control with the caller’s label, "Close" by default', async () => {
    const user = userEvent.setup();
    render(<Harness closeLabel="Cerrar" />);

    await user.click(screen.getByRole('button', { name: 'Settings' }));

    expect(screen.getByRole('button', { name: 'Cerrar' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Close' })).toBeNull();
  });

  it('moves focus into the sheet and returns it to the trigger on Escape', async () => {
    const user = userEvent.setup();
    const onOpenChange = vi.fn<(open: boolean) => void>();
    render(<Harness onOpenChange={onOpenChange} />);

    const trigger = screen.getByRole('button', { name: 'Settings' });
    await user.click(trigger);
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Left to right' })).toHaveFocus(),
    );

    await user.keyboard('{Escape}');

    expect(onOpenChange).toHaveBeenCalledWith(false);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    await waitFor(() => expect(trigger).toHaveFocus());
  });
});

describe('SheetContent closeOnArt', () => {
  it.each([
    [true, 'right'],
    ['start', 'left'],
  ] as const)('%s puts the close button over the art at the %s', (closeOnArt, side) => {
    render(
      <Sheet open>
        <SheetContent side="right" closeOnArt={closeOnArt}>
          <SheetTitle>Kumo Scans</SheetTitle>
        </SheetContent>
      </Sheet>,
    );
    const close = screen.getByRole('button', { name: 'Close' });
    expect(close).toHaveClass('poster-disc');
    expect(/(^| )left-3( |$)/.test(close.className)).toBe(side === 'left');
    cleanup();
  });
});
